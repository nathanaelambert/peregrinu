#!/usr/bin/env python3
"""
Compiles `data/peregrinu.db` (SQLite source-of-truth) into compact static runtime
bundles in `public/data/`:
  - `world-topology.json` : quantized delta-encoded shared arcs, atomic region rings,
                            arc left/right region links, and static land adjacency graph
  - `world-timeline.json` : 1789-01-01 baseline ownership + exact-ISO/JDN event diffs & canals
  - `world-meta.json`     : polities (with lineage colors & Wikipedia metadata), cities
                            (with regionId, founding date, historical names), terrain grid,
                            and canal-aware maritime navigation graph

Usage:
  uv run --with shapely scripts/compile_world_bundles.py
"""

from __future__ import annotations

import gzip
import hashlib
import json
import sqlite3
import subprocess
from collections import defaultdict
from pathlib import Path

from shapely import wkb

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "peregrinu.db"
OUT_DIR = ROOT / "public" / "data"

SCALE = 1e-3  # 0.001 deg (~110 m precision, 10x finer than simplification tol)
INV_SCALE = 1000
ORIGIN_LNG = -180.0
ORIGIN_LAT = -90.0


def encode_delta_coords(coords: list[tuple[float, float]] | list[list[float]]) -> list[int]:
    """Quantizes [(lng, lat), ...] into flat delta-encoded int array [qx0, qy0, dx1, dy1, ...]."""
    out: list[int] = []
    px = 0
    py = 0
    for i, pt in enumerate(coords):
        qx = int(round((float(pt[0]) - ORIGIN_LNG) * INV_SCALE))
        qy = int(round((float(pt[1]) - ORIGIN_LAT) * INV_SCALE))
        if i == 0:
            out.append(qx)
            out.append(qy)
            px, py = qx, qy
        else:
            dx = qx - px
            dy = qy - py
            if dx == 0 and dy == 0:
                continue
            out.append(dx)
            out.append(dy)
            px, py = qx, qy
    return out


def compile_bundles() -> None:
    if not DB_PATH.exists():
        raise FileNotFoundError(f"SQLite DB not found at {DB_PATH}. Run build_world_db.py first.")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row

    meta_kv = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM metadata")}
    baseline_date = meta_kv["baseline_date"]
    baseline_jdn = int(meta_kv["baseline_jdn"])
    end_date = meta_kv["end_date"]
    end_jdn = int(meta_kv["end_jdn"])
    terrain_grid = json.loads(meta_kv["terrain_grid"])

    # -----------------------------------------------------------------------
    # 1. Compile `world-topology.json`
    # -----------------------------------------------------------------------
    print("1. Compiling world-topology.json (quantized shared arcs & atomic regions)...", flush=True)
    reg_rows = conn.execute("SELECT * FROM regions ORDER BY id").fetchall()
    regions_out = []
    for r in reg_rows:
        mp = wkb.loads(r["geom_wkb"])
        geoms = [mp] if mp.geom_type == "Polygon" else list(mp.geoms)
        encoded_polys = []
        for poly in geoms:
            ext = encode_delta_coords(list(poly.exterior.coords))
            if len(ext) < 6:
                continue
            rings = [ext]
            for hole in poly.interiors:
                h_enc = encode_delta_coords(list(hole.coords))
                if len(h_enc) >= 6:
                    rings.append(h_enc)
            encoded_polys.append(rings)

        regions_out.append({
            "id": r["id"],
            "slug": r["slug"],
            "name": r["name"],
            "iso": r["admin_iso"],
            "qid": r["wikidata_qid"],
            "bbox": [r["bbox_min_lng"], r["bbox_min_lat"], r["bbox_max_lng"], r["bbox_max_lat"]],
            "label": [r["label_lng"], r["label_lat"]],
            "area": r["area_deg2"],
            "terrain": r["terrain_mult"],
            "coastal": bool(r["is_coastal"]),
            "basin": r["ocean_basin_id"],
            "polys": encoded_polys,
        })

    arc_rows = conn.execute("SELECT * FROM region_arcs ORDER BY id").fetchall()
    encoded_arcs = []
    arc_meta: list[int] = []  # flat triples [leftId, rightId_or_-1, isOpenOcean]
    for a in arc_rows:
        coords = json.loads(a["coords_json"])
        enc = encode_delta_coords(coords)
        if len(enc) < 4:
            continue
        encoded_arcs.append(enc)
        arc_meta.append(int(a["left_region_id"]))
        arc_meta.append(-1 if a["right_region_id"] is None else int(a["right_region_id"]))
        arc_meta.append(int(a["is_open_ocean"]))

    adj_flat: list[int] = []
    for a in conn.execute("SELECT region_a, region_b, dist_km FROM region_adjacencies ORDER BY region_a, region_b"):
        adj_flat.append(int(a["region_a"]))
        adj_flat.append(int(a["region_b"]))
        adj_flat.append(int(round(float(a["dist_km"]))))

    topology_obj = {
        "scale": SCALE,
        "origin": [ORIGIN_LNG, ORIGIN_LAT],
        "regions": regions_out,
        "arcs": encoded_arcs,
        "arcMeta": arc_meta,
        "adjacencies": adj_flat,
    }
    topo_path = OUT_DIR / "world-topology.json"
    topo_bytes = json.dumps(topology_obj, separators=(",", ":")).encode("utf-8")
    topo_path.write_bytes(topo_bytes)
    topo_gz = len(gzip.compress(topo_bytes, compresslevel=6))
    print(f"   Wrote {topo_path.name}: {len(topo_bytes)/1024/1024:.2f} MB raw ({topo_gz/1024:.0f} KB gzip)", flush=True)

    # -----------------------------------------------------------------------
    # 2. Compile `world-timeline.json`
    # -----------------------------------------------------------------------
    print("2. Compiling world-timeline.json (exact ISO/JDN event diffs & canals)...", flush=True)
    n_reg = len(regions_out)
    baseline_owners = [-1] * n_reg

    canal_by_event: dict[int, int] = {}
    canals_out = []
    for c in conn.execute(
        """
        SELECT c.*, e.event_date, e.jdn
        FROM canals c
        JOIN historical_events e ON e.id = c.open_event_id
        ORDER BY e.jdn, c.id
        """
    ):
        cuts = [
            [int(r["region_a"]), int(r["region_b"])]
            for r in conn.execute("SELECT region_a, region_b FROM canal_land_cuts WHERE canal_id = ?", (c["id"],))
        ]
        canal_by_event[int(c["open_event_id"])] = int(c["id"])
        canals_out.append({
            "id": int(c["id"]),
            "slug": c["slug"],
            "name": c["name"],
            "openEventId": int(c["open_event_id"]),
            "openDate": c["event_date"],
            "openJdn": int(c["jdn"]),
            "lat": float(c["lat"]),
            "lng": float(c["lng"]),
            "waypoints": json.loads(c["waypoints_json"] or "[]"),
            "widthKm": float(c["width_km"] or 26.0),
            "wikipediaUrl": c["wikipedia_url"],
            "landCuts": cuts,
        })

    transfers_by_event: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for t in conn.execute("SELECT event_id, region_id, to_polity_id FROM event_region_transfers ORDER BY event_id, region_id"):
        pid = -1 if t["to_polity_id"] is None else int(t["to_polity_id"])
        transfers_by_event[int(t["event_id"])].append((int(t["region_id"]), pid))

    # Track polity lifespans (firstJdn, lastJdn) and involved event IDs while replaying!
    polity_first_jdn: dict[int, int] = {}
    polity_last_jdn: dict[int, int] = {}
    polity_region_count: dict[int, int] = defaultdict(int)
    polity_events: dict[int, list[int]] = defaultdict(list)
    cur_owners = [-1] * n_reg

    events_out = []
    for ev in conn.execute("SELECT * FROM historical_events ORDER BY jdn, id"):
        eid = int(ev["id"])
        ejdn = int(ev["jdn"])
        tlist = transfers_by_event.get(eid, [])

        if ev["kind"] == "baseline":
            for rid, pid in tlist:
                baseline_owners[rid] = pid
                cur_owners[rid] = pid
                if pid >= 0:
                    polity_region_count[pid] += 1
                    polity_first_jdn[pid] = min(polity_first_jdn.get(pid, ejdn), ejdn)
            continue

        flat_t: list[int] = []
        touched_polities: set[int] = set()
        for rid, new_pid in tlist:
            old_pid = cur_owners[rid]
            if old_pid == new_pid:
                continue
            flat_t.append(rid)
            flat_t.append(new_pid)
            if old_pid >= 0:
                touched_polities.add(old_pid)
                polity_region_count[old_pid] -= 1
                if polity_region_count[old_pid] <= 0:
                    polity_last_jdn[old_pid] = ejdn
            if new_pid >= 0:
                touched_polities.add(new_pid)
                if polity_region_count[new_pid] == 0 and new_pid not in polity_first_jdn:
                    polity_first_jdn[new_pid] = ejdn
                polity_region_count[new_pid] += 1
                polity_last_jdn.pop(new_pid, None)
            cur_owners[rid] = new_pid

        cid_open = canal_by_event.get(eid)
        if not flat_t and cid_open is None:
            continue

        for pid in touched_polities:
            polity_events[pid].append(eid)

        ev_obj = {
            "id": eid,
            "date": ev["event_date"],
            "jdn": ejdn,
            "kind": ev["kind"],
            "title": ev["title"],
            "summary": ev["summary"],
            "wikipediaUrl": ev["wikipedia_url"] or "",
            "wikidataQid": ev["wikidata_qid"],
            "confidence": ev["confidence"],
            "transfers": flat_t,
        }
        if cid_open is not None:
            ev_obj["canalId"] = cid_open
        events_out.append(ev_obj)

    for pid, cnt in polity_region_count.items():
        if cnt > 0:
            polity_last_jdn[pid] = end_jdn

    timeline_obj = {
        "baselineDate": baseline_date,
        "baselineJdn": baseline_jdn,
        "endDate": end_date,
        "endJdn": end_jdn,
        "regionCount": n_reg,
        "baselineOwners": baseline_owners,
        "canals": canals_out,
        "events": events_out,
    }
    tl_path = OUT_DIR / "world-timeline.json"
    tl_bytes = json.dumps(timeline_obj, separators=(",", ":")).encode("utf-8")
    tl_path.write_bytes(tl_bytes)
    tl_gz = len(gzip.compress(tl_bytes, compresslevel=6))
    print(f"   Wrote {tl_path.name}: {len(tl_bytes)/1024:.0f} KB raw ({tl_gz/1024:.0f} KB gzip)", flush=True)

    # -----------------------------------------------------------------------
    # 3. Compile `world-meta.json`
    # -----------------------------------------------------------------------
    print("3. Compiling world-meta.json (polities, cities, terrainGrid, seaNav)...", flush=True)
    polities_out = {}
    for p in conn.execute(
        """
        SELECT p.*, cg.color_hex
        FROM polities p
        JOIN color_groups cg ON cg.id = p.color_group_id
        ORDER BY p.id
        """
    ):
        pid = int(p["id"])
        if pid not in polity_first_jdn:
            continue
        polities_out[str(pid)] = {
            "id": pid,
            "qid": p["wikidata_qid"],
            "name": p["name"],
            "colorGroupId": p["color_group_id"],
            "color": p["color_hex"],
            "wikipediaUrl": p["wikipedia_url"],
            "summary": p["summary"],
            "confidence": p["confidence"],
            "firstJdn": polity_first_jdn.get(pid, baseline_jdn),
            "lastJdn": polity_last_jdn.get(pid, end_jdn),
            "eventIds": polity_events.get(pid, []),
        }

    city_names_map: dict[int, list[list]] = defaultdict(list)
    for cn in conn.execute("SELECT city_id, start_jdn, end_jdn, name FROM city_names ORDER BY city_id, start_jdn"):
        city_names_map[int(cn["city_id"])].append([
            int(cn["start_jdn"]),
            None if cn["end_jdn"] is None else int(cn["end_jdn"]),
            cn["name"],
        ])

    cities_out = []
    for c in conn.execute("SELECT * FROM cities ORDER BY id"):
        cid = int(c["id"])
        obj = {
            "id": cid,
            "qid": c["wikidata_qid"],
            "name": c["name"],
            "wikipediaUrl": c["wikipedia_url"],
            "regionId": int(c["region_id"]),
            "lat": float(c["lat"]),
            "lng": float(c["lng"]),
            "foundedJdn": None if c["founded_jdn"] is None else int(c["founded_jdn"]),
            "pop": int(c["population"]),
            "rank": int(c["rank"]),
            "isPort": bool(c["is_port"]),
            "basin": int(c["ocean_basin_id"]),
            "terrain": float(c["terrain_mult"]),
        }
        if cid in city_names_map:
            obj["nameHistory"] = city_names_map[cid]
        cities_out.append(obj)

    sea_nodes = []
    sea_clear = []
    for sn in conn.execute("SELECT id, lng, lat, clearance_km FROM sea_nodes ORDER BY id"):
        sea_nodes.append([round(float(sn["lng"]), 3), round(float(sn["lat"]), 3)])
        sea_clear.append(round(float(sn["clearance_km"]), 1))

    sea_edges = [
        [int(e["u"]), int(e["v"]), round(float(e["dist_km"]), 1), None if e["canal_id"] is None else int(e["canal_id"])]
        for e in conn.execute("SELECT u, v, dist_km, canal_id FROM sea_edges")
    ]

    port_links: dict[str, list[list]] = defaultdict(list)
    port_harbors: dict[str, list[float]] = {}
    for pl in conn.execute("SELECT city_id, sea_node_id, dist_km, harbor_lat, harbor_lng FROM port_links ORDER BY city_id, dist_km"):
        k = str(pl["city_id"])
        port_links[k].append([int(pl["sea_node_id"]), round(float(pl["dist_km"]), 1)])
        if k not in port_harbors:
            port_harbors[k] = [round(float(pl["harbor_lat"]), 4), round(float(pl["harbor_lng"]), 4)]

    meta_obj = {
        "schemaVersion": 2,
        "baselineDate": baseline_date,
        "baselineJdn": baseline_jdn,
        "endDate": end_date,
        "endJdn": end_jdn,
        "polities": polities_out,
        "cities": cities_out,
        "terrainGrid": terrain_grid,
        "seaNav": {
            "seaNodes": sea_nodes,
            "seaNodeClearance": sea_clear,
            "seaEdges": sea_edges,
            "portLinks": dict(port_links),
            "portHarbors": port_harbors,
        },
    }
    meta_path = OUT_DIR / "world-meta.json"
    meta_bytes = json.dumps(meta_obj, separators=(",", ":")).encode("utf-8")
    meta_path.write_bytes(meta_bytes)
    meta_gz = len(gzip.compress(meta_bytes, compresslevel=6))
    print(f"   Wrote {meta_path.name}: {len(meta_bytes)/1024:.0f} KB raw ({meta_gz/1024:.0f} KB gzip)", flush=True)

    total_raw = len(topo_bytes) + len(tl_bytes) + len(meta_bytes)
    total_gz = topo_gz + tl_gz + meta_gz

    h = hashlib.sha256()
    h.update(topo_bytes)
    h.update(tl_bytes)
    h.update(meta_bytes)
    manifest = {
        "version": h.hexdigest()[:12],
        "schemaVersion": 2,
        "totalRawBytes": total_raw,
        "totalGzipBytes": total_gz,
        "files": {
            "topology": "world-topology.json",
            "timeline": "world-timeline.json",
            "meta": "world-meta.json",
        },
    }
    manifest_path = OUT_DIR / "world-manifest.json"
    manifest_path.write_text(json.dumps(manifest, separators=(",", ":")), encoding="utf-8")
    print(f"   Wrote {manifest_path.name}: version={manifest['version']}", flush=True)

    print(
        f"TOTAL COMPILED PAYLOAD: {total_raw/1024/1024:.2f} MB raw ({total_gz/1024/1024:.2f} MB gzipped) "
        f"[down from ~25.5 MB legacy!]",
        flush=True,
    )
    conn.close()

    precompile_script = ROOT / "scripts" / "precompile_world_mesh.mjs"
    if precompile_script.exists():
        print("4. Precompiling binary GPU mesh (world-mesh.bin)...", flush=True)
        subprocess.run(["node", str(precompile_script)], cwd=str(ROOT), check=True)


if __name__ == "__main__":
    compile_bundles()
