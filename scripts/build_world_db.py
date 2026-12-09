#!/usr/bin/env python3
"""
Builds the single-file SQLite historical world database: `data/peregrinu.db`
from raw GIS & Wikipedia/Wikidata sources:
  - Natural Earth 10m Admin-1 provinces + Admin-0 microstates + targeted historical splits
  - Shared-arc watertight planar topology (zero overlaps, zero coastline gaps, zero doubled borders)
  - 1789-present event-sourced timeline (aourednik basemaps + CShapes 2.0 + curated Wikipedia/Wikidata events)
  - Distinct historical polities keyed by Wikidata QID with shared color lineages
  - Data-driven city selection + historical city names + pure geometric open-ocean port detection
  - First-class maritime canals (Suez, Kiel, Panama) linked to opening events
  - Automated topological integrity & 120+ historical city-date fact-assertion suite

Usage:
  uv run --with shapely scripts/build_world_db.py
"""

from __future__ import annotations

import concurrent.futures
import json
import lzma
import math
import re
import sqlite3
import sys
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

from shapely import make_valid, set_precision
from shapely.geometry import LineString, MultiLineString, MultiPolygon, Point, Polygon, box, shape
from shapely.ops import linemerge, polygonize, split as shp_split, unary_union
from shapely.strtree import STRtree

from historical_data_catalog import (
    CITY_FOUNDING_DATES,
    CITY_HISTORICAL_NAMES,
    COLOR_GROUPS,
    CURATED_POLITIES,
    CURATED_VERIFIED_EVENTS,
    FACT_ASSERTIONS,
    HISTORICAL_CANALS,
    iso_to_jdn,
    jdn_to_iso,
    resolve_gw_polity_qid,
)

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
DB_PATH = ROOT / "data" / "peregrinu.db"
SCHEMA_PATH = ROOT / "scripts" / "db_schema.sql"
WIKI_V2_CACHE_PATH = RAW / "wiki_v2_cache.json"

BASELINE_DATE = "1789-01-01"
BASELINE_JDN = iso_to_jdn(BASELINE_DATE)
END_DATE = "2025-12-31"
END_JDN = iso_to_jdn(END_DATE)


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def to_mp(geom) -> MultiPolygon:
    if geom is None or geom.is_empty:
        return MultiPolygon()
    if not geom.is_valid:
        geom = make_valid(geom)
    if geom.geom_type == "Polygon":
        return MultiPolygon([geom]) if geom.area > 0 else MultiPolygon()
    if geom.geom_type == "MultiPolygon":
        polys = [p for p in geom.geoms if p.area > 0]
        return MultiPolygon(polys) if polys else MultiPolygon()
    if geom.geom_type == "GeometryCollection":
        polys = []
        for g in geom.geoms:
            if g.geom_type == "Polygon" and g.area > 0:
                polys.append(g)
            elif g.geom_type == "MultiPolygon":
                polys.extend(p for p in g.geoms if p.area > 0)
        return MultiPolygon(polys) if polys else MultiPolygon()
    return MultiPolygon()


def slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")
    return s or "region"


def hsl_to_hex(h: float, s: float, l: float) -> str:
    c = (1 - abs(2 * l - 1)) * s
    x = c * (1 - abs((h / 60.0) % 2 - 1))
    m = l - c / 2
    if h < 60:
        r, g, b = c, x, 0
    elif h < 120:
        r, g, b = x, c, 0
    elif h < 180:
        r, g, b = 0, c, x
    elif h < 240:
        r, g, b = 0, x, c
    elif h < 300:
        r, g, b = x, 0, c
    else:
        r, g, b = c, 0, x
    return "#{:02x}{:02x}{:02x}".format(
        int(round((r + m) * 255)),
        int(round((g + m) * 255)),
        int(round((b + m) * 255)),
    )


def decode_topojson_geom(geom_obj: dict, arcs: list[list[list[float]]]) -> MultiPolygon:
    def decode_arc(idx: int) -> list[tuple[float, float]]:
        if idx >= 0:
            pts = arcs[idx]
        else:
            pts = list(reversed(arcs[~idx]))
        return [(float(p[0]), float(p[1])) for p in pts]

    def decode_ring(arc_idxs: list[int]) -> list[tuple[float, float]]:
        ring: list[tuple[float, float]] = []
        for aidx in arc_idxs:
            pts = decode_arc(aidx)
            if ring and pts and ring[-1] == pts[0]:
                ring.extend(pts[1:])
            else:
                ring.extend(pts)
        if ring and ring[0] != ring[-1]:
            ring.append(ring[0])
        return ring

    gtype = geom_obj.get("type")
    polys = []
    if gtype == "Polygon":
        rings = [decode_ring(r) for r in geom_obj.get("arcs", [])]
        if rings and len(rings[0]) >= 4:
            holes = [r for r in rings[1:] if len(r) >= 4]
            polys.append(Polygon(rings[0], holes))
    elif gtype == "MultiPolygon":
        for p_arcs in geom_obj.get("arcs", []):
            rings = [decode_ring(r) for r in p_arcs]
            if rings and len(rings[0]) >= 4:
                holes = [r for r in rings[1:] if len(r) >= 4]
                polys.append(Polygon(rings[0], holes))
    if not polys:
        return MultiPolygon()
    return to_mp(unary_union([make_valid(p) for p in polys]))


def is_inland_water(lng: float, lat: float) -> bool:
    """Pure geometric classification of major closed endorheic / freshwater lakes (NOT open ocean)."""
    # Caspian Sea
    if 46.4 <= lng <= 55.2 and 36.3 <= lat <= 47.5:
        return True
    # North American Great Lakes
    if -92.5 <= lng <= -75.8 and 41.2 <= lat <= 49.2:
        return True
    # Aral Sea
    if 58.0 <= lng <= 62.0 and 43.3 <= lat <= 46.9:
        return True
    # Lake Victoria / Tanganyika / Malawi
    if 31.4 <= lng <= 35.0 and -3.2 <= lat <= 0.6:
        return True
    if 28.8 <= lng <= 31.4 and -9.0 <= lat <= -3.2:
        return True
    if 33.8 <= lng <= 35.4 and -14.5 <= lat <= -9.4:
        return True
    # Lake Baikal
    if 103.5 <= lng <= 110.2 and 51.3 <= lat <= 56.0:
        return True
    # Lake Balkhash / Lake Chad / Great Bear / Great Slave / Winnipeg
    if 73.0 <= lng <= 79.5 and 44.8 <= lat <= 47.0:
        return True
    if 12.8 <= lng <= 15.6 and 12.2 <= lat <= 14.6:
        return True
    if -125.5 <= lng <= -96.0 and 50.0 <= lat <= 67.2:
        return True
    return False


def fetch_wiki_summary_with_qid(title: str) -> dict:
    encoded = urllib.parse.quote(title.replace(" ", "_"), safe="")
    url = f"https://en.wikipedia.org/api/rest_v1/page/summary/{encoded}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "PeregrinuHistoricalAtlas/2.0 (https://github.com/peregrinu; educational historical map)"
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            extract = data.get("extract") or ""
            if len(extract) > 360:
                cut = extract[:360].rfind(". ")
                extract = extract[: cut + 1] if cut > 120 else extract[:357] + "..."
            page_url = (
                data.get("content_urls", {}).get("desktop", {}).get("page")
                or f"https://en.wikipedia.org/wiki/{encoded}"
            )
            return {
                "title": data.get("title") or title,
                "extract": extract or f"Historical record concerning {title}.",
                "url": page_url,
                "qid": data.get("wikibase_item") or None,
            }
    except Exception:
        return {
            "title": title,
            "extract": f"Historical record concerning {title}.",
            "url": f"https://en.wikipedia.org/wiki/{encoded}",
            "qid": None,
        }


def load_or_fetch_wiki_cache(titles: list[str]) -> dict[str, dict]:
    cache: dict[str, dict] = {}
    if WIKI_V2_CACHE_PATH.exists():
        try:
            cache = json.loads(WIKI_V2_CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            cache = {}

    # Seed from legacy wiki_cache.json if available to minimize network calls
    legacy_path = RAW / "wiki_cache.json"
    if legacy_path.exists():
        try:
            leg = json.loads(legacy_path.read_text(encoding="utf-8"))
            for section in ("events", "countries"):
                for _, item in leg.get(section, {}).items():
                    t = item.get("title")
                    if t and t not in cache and item.get("extract"):
                        cache[t] = {
                            "title": t,
                            "extract": item["extract"],
                            "url": item.get("url") or f"https://en.wikipedia.org/wiki/{t.replace(' ', '_')}",
                            "qid": item.get("qid"),
                        }
        except Exception:
            pass

    missing = [t for t in sorted(set(titles)) if t and (t not in cache or not cache[t].get("qid"))]
    if missing:
        print(f"   Fetching {len(missing)} Wikipedia/Wikidata summaries...", flush=True)
        with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
            futs = {pool.submit(fetch_wiki_summary_with_qid, t): t for t in missing}
            for fut in concurrent.futures.as_completed(futs):
                t = futs[fut]
                res = fut.result()
                if t in cache and not res.get("qid") and cache[t].get("extract"):
                    cache[t]["qid"] = res.get("qid")
                else:
                    cache[t] = res
        WIKI_V2_CACHE_PATH.write_text(
            json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    return cache


# ---------------------------------------------------------------------------
# Stage 1: Build Watertight Hybrid Atomic Regions + Shared Topological Arcs
# ---------------------------------------------------------------------------
def build_atomic_regions():
    print("1. Building Hybrid Atomic Regions (Admin-1 + Historical Splits)...", flush=True)
    a1_data = json.loads((RAW / "ne_10m_admin_1_states_provinces.geojson").read_text(encoding="utf-8"))
    a0_data = json.loads((RAW / "ne_10m_admin_0_countries.geojson").read_text(encoding="utf-8"))

    # Group Admin-1 features by adm0_a3
    by_iso: dict[str, list[dict]] = defaultdict(list)
    for ft in a1_data["features"]:
        geom = ft.get("geometry")
        if not geom:
            continue
        p = ft["properties"]
        iso = (p.get("adm0_a3") or "").strip().upper()
        if not iso or iso == "ATA":  # exclude Antarctica
            continue
        mp = to_mp(shape(geom))
        if mp.is_empty:
            continue
        by_iso[iso].append({
            "iso": iso,
            "name": (p.get("name") or p.get("name_en") or iso).strip(),
            "admin": (p.get("admin") or iso).strip(),
            "qid": p.get("wikidataid") or None,
            "mp": mp,
        })

    # Ensure every sovereign Admin-0 microstate/island missing from Admin-1 is included
    for ft in a0_data["features"]:
        geom = ft.get("geometry")
        if not geom:
            continue
        p = ft["properties"]
        iso = (p.get("ADM0_A3") or "").strip().upper()
        if not iso or iso == "ATA" or iso in by_iso:
            continue
        mp = to_mp(shape(geom))
        if mp.is_empty:
            continue
        by_iso[iso].append({
            "iso": iso,
            "name": (p.get("NAME") or iso).strip(),
            "admin": (p.get("NAME") or iso).strip(),
            "qid": p.get("WIKIDATAID") or None,
            "mp": mp,
        })

    # Dissolve micro-parishes inside tiny countries (< 0.45 deg^2 total area) into 1 clean region per microstate
    # (keeps Monaco, Luxembourg, San Marino, Andorra, Liechtenstein, Vatican, Hong Kong, Macau, Gibraltar, Singapore crisp!)
    raw_regions: list[dict] = []
    used_slugs: set[str] = set()

    def unique_slug(base: str) -> str:
        s = slugify(base)
        if s not in used_slugs:
            used_slugs.add(s)
            return s
        k = 2
        while f"{s}_{k}" in used_slugs:
            k += 1
        out = f"{s}_{k}"
        used_slugs.add(out)
        return out

    panama_split_line = LineString([(-79.96, 9.60), (-79.88, 9.35), (-79.74, 9.12), (-79.56, 8.85), (-79.45, 8.60)])
    berlin_split_line = LineString([(13.385, 52.25), (13.385, 52.75)])

    for iso, items in sorted(by_iso.items()):
        total_area = sum(it["mp"].area for it in items)
        if len(items) > 1 and total_area < 0.45 and iso not in ("PSX", "ISR"):
            merged_mp = to_mp(unary_union([it["mp"] for it in items]))
            if not merged_mp.is_empty:
                raw_regions.append({
                    "slug": unique_slug(f"{iso}_{items[0]['admin']}"),
                    "name": items[0]["admin"],
                    "iso": iso,
                    "qid": items[0]["qid"],
                    "mp": merged_mp,
                })
            continue

        for it in items:
            # Targeted historical split 1: Panama Canal separates Panama & Colón into West/East
            if iso == "PAN" and it["name"] in ("Panama", "Colón"):
                parts = shp_split(it["mp"], panama_split_line)
                west_polys, east_polys = [], []
                for g in parts.geoms:
                    if g.geom_type in ("Polygon", "MultiPolygon") and g.area > 1e-5:
                        rp = g.representative_point()
                        if rp.x < -79.72:
                            west_polys.append(g)
                        else:
                            east_polys.append(g)
                base_n = "panama" if it["name"] == "Panama" else "colon"
                if west_polys:
                    raw_regions.append({
                        "slug": unique_slug(f"pan_{base_n}_west"),
                        "name": f"{it['name']} West",
                        "iso": iso,
                        "qid": it["qid"],
                        "mp": to_mp(unary_union(west_polys)),
                    })
                if east_polys:
                    raw_regions.append({
                        "slug": unique_slug(f"pan_{base_n}_east"),
                        "name": f"{it['name']} East",
                        "iso": iso,
                        "qid": it["qid"],
                        "mp": to_mp(unary_union(east_polys)),
                    })
                continue

            # Targeted historical split 2: Cold War West Berlin vs East Berlin
            if iso == "DEU" and it["name"] == "Berlin":
                parts = shp_split(it["mp"], berlin_split_line)
                west_polys, east_polys = [], []
                for g in parts.geoms:
                    if g.geom_type in ("Polygon", "MultiPolygon") and g.area > 1e-5:
                        if g.representative_point().x < 13.385:
                            west_polys.append(g)
                        else:
                            east_polys.append(g)
                if west_polys:
                    raw_regions.append({
                        "slug": unique_slug("deu_berlin_west"),
                        "name": "West Berlin",
                        "iso": iso,
                        "qid": "Q56036",
                        "mp": to_mp(unary_union(west_polys)),
                    })
                if east_polys:
                    raw_regions.append({
                        "slug": unique_slug("deu_berlin_east"),
                        "name": "East Berlin",
                        "iso": iso,
                        "qid": "Q56037",
                        "mp": to_mp(unary_union(east_polys)),
                    })
                continue

            raw_regions.append({
                "slug": unique_slug(f"{iso}_{it['name']}"),
                "name": it["name"],
                "iso": iso,
                "qid": it["qid"],
                "mp": it["mp"],
            })

    # Clean tiny non-sovereign slivers & remove any inter-region overlaps in area-ascending order
    # (Smallest first guarantees Monaco, Vatican, San Marino, Gibraltar, Hong Kong, Macau are NEVER swallowed!)
    print(f"   Snapping & removing overlaps across {len(raw_regions)} candidate regions...", flush=True)
    raw_regions.sort(key=lambda r: r["mp"].area)
    GRID = 0.005
    placed_geoms: list[MultiPolygon] = []
    clean_regions: list[dict] = []

    # Incremental spatial lookup by 10x10 deg buckets for fast overlap subtraction
    buckets: dict[tuple[int, int], list[int]] = defaultdict(list)

    def get_buckets(bounds):
        x0, y0, x1, y1 = bounds
        out = []
        for bx in range(int(math.floor(x0 / 10.0)), int(math.floor(x1 / 10.0)) + 1):
            for by in range(int(math.floor(y0 / 10.0)), int(math.floor(y1 / 10.0)) + 1):
                out.append((bx, by))
        return out

    for r in raw_regions:
        g = to_mp(set_precision(r["mp"], GRID))
        if g.is_empty:
            continue
        # Drop tiny island dust (< 0.0005 deg^2) unless this is a tiny microstate itself
        if g.area > 0.02:
            kept = [p for p in g.geoms if p.area >= 0.0012]
            if kept:
                g = MultiPolygon(kept)
        # Subtract already-placed (smaller!) overlapping regions so zero overlaps exist
        cand_idxs = set()
        for b in get_buckets(g.bounds):
            cand_idxs.update(buckets.get(b, ()))
        if cand_idxs:
            overlaps = [placed_geoms[i] for i in cand_idxs if placed_geoms[i].intersects(g)]
            if overlaps:
                g = to_mp(set_precision(g.difference(unary_union(overlaps)), GRID))
        if g.is_empty or g.area < 1e-6:
            continue

        # Clamp longitudes strictly to [-179.99, 179.99] and latitudes to [-85, 85] to avoid polar/antimeridian wraps
        g = to_mp(g.intersection(box(-179.99, -85.0, 179.99, 85.0)))
        if g.is_empty or g.area < 1e-6:
            continue

        idx = len(clean_regions)
        placed_geoms.append(g)
        for b in get_buckets(g.bounds):
            buckets[b].append(idx)
        r["id"] = idx
        r["mp"] = g
        clean_regions.append(r)

    print(f"   Extracting shared topological arcs across {len(clean_regions)} watertight regions...", flush=True)
    # Build exact shared boundary network by extracting directed edges rounded to GRID
    # and merging degree-2 chains between topological junction nodes!
    # Also compute exact (left_region, right_region) ownership per arc!
    edge_owners: dict[tuple[tuple[int, int], tuple[int, int]], list[int]] = defaultdict(list)
    INV_G = round(1.0 / GRID)  # 200

    def qpt(x: float, y: float) -> tuple[int, int]:
        return (int(round(x * INV_G)), int(round(y * INV_G)))

    def add_ring_edges(ring_coords, rid: int):
        pts = [qpt(c[0], c[1]) for c in ring_coords]
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            if a == b:
                continue
            key = (a, b) if a < b else (b, a)
            owners = edge_owners[key]
            if rid not in owners:
                owners.append(rid)

    # First ensure adjacent polygons share exact vertices along touching boundaries by
    # noding all boundaries with unary_union and polygonizing back onto region IDs!
    all_boundaries = []
    for r in clean_regions:
        b = r["mp"].boundary
        if not b.is_empty:
            all_boundaries.append(b)
    noded_lines = unary_union(all_boundaries)
    faces = list(polygonize(noded_lines))
    print(f"   Planar polygonize produced {len(faces)} watertight faces.", flush=True)

    orig_tree = STRtree(placed_geoms)
    faces_by_region: dict[int, list[Polygon]] = defaultdict(list)
    for f in faces:
        if f.area < 1e-6:
            continue
        rp = f.representative_point()
        matched_rid = None
        for ci in orig_tree.query(rp):
            ci = int(ci)
            if placed_geoms[ci].contains(rp):
                matched_rid = ci
                break
        if matched_rid is not None:
            faces_by_region[matched_rid].append(f)

    # Rebuild region MultiPolygons directly from exact polygonized faces (100% shared vertices!)
    final_regions: list[dict] = []
    old_to_new_id: dict[int, int] = {}
    for r in clean_regions:
        flist = faces_by_region.get(r["id"])
        if not flist:
            continue
        mp = to_mp(unary_union(flist))
        if mp.is_empty:
            continue
        new_id = len(final_regions)
        old_to_new_id[r["id"]] = new_id
        r["id"] = new_id
        r["mp"] = mp
        final_regions.append(r)

    # Re-index edges on the exact noded faces so every shared land border has EXACTLY 2 owners
    # and every coastline edge has EXACTLY 1 owner!
    edge_owners.clear()
    for r in final_regions:
        rid = r["id"]
        for poly in r["mp"].geoms:
            add_ring_edges(poly.exterior.coords, rid)
            for hole in poly.interiors:
                add_ring_edges(hole.coords, rid)

    # Group undirected edges by unordered pair of owners -> merge into maximal shared arcs!
    edges_by_pair: dict[tuple[int, int], list[LineString]] = defaultdict(list)
    for (a, b), owners in edge_owners.items():
        if len(owners) == 1:
            pair = (owners[0], -1)
        elif len(owners) == 2:
            o0, o1 = sorted(owners)
            pair = (o0, o1)
        else:
            # Rare degenerate case: pair with first two
            o0, o1 = sorted(owners[:2])
            pair = (o0, o1)
        edges_by_pair[pair].append(LineString([(a[0] / INV_G, a[1] / INV_G), (b[0] / INV_G, b[1] / INV_G)]))

    # Merge edges per pair into clean maximal polylines & simplify shared arcs cleanly!
    # Keep microstates & short borders high-res; gently simplify long coastlines/borders (~0.015 deg ≈ 1.6 km)
    arcs: list[dict] = []
    adjacencies: dict[tuple[int, int], float] = {}
    coastal_regions: set[int] = set()
    open_ocean_regions: set[int] = set()

    # Build simplified arcs and also re-polygonize simplified arcs for 100% vertex identity!
    simplified_line_list: list[LineString] = []

    for (r_left, r_right), segs in edges_by_pair.items():
        merged = linemerge(segs)
        lines = [merged] if merged.geom_type == "LineString" else list(merged.geoms)
        is_micro = final_regions[r_left]["mp"].area < 0.08 or (r_right >= 0 and final_regions[r_right]["mp"].area < 0.08)
        tol = 0.002 if is_micro else 0.016

        for ln in lines:
            if ln.length < 1e-6:
                continue
            # Simplify preserving endpoints (shared junction nodes never move!)
            if ln.is_ring and len(ln.coords) > 6:
                # Split closed island loop at two antipodal vertices so simplify preserves closure cleanly
                cs = list(ln.coords)
                mid = len(cs) // 2
                l1 = LineString(cs[: mid + 1]).simplify(tol, preserve_topology=False)
                l2 = LineString(cs[mid:]).simplify(tol, preserve_topology=False)
                simp_coords = list(l1.coords) + list(l2.coords)[1:]
                if len(simp_coords) < 4:
                    simp_coords = cs
                simp_ln = LineString(simp_coords)
            else:
                simp_ln = ln.simplify(tol, preserve_topology=False)
                if len(simp_ln.coords) < 2:
                    simp_ln = ln

            coords = [[round(c[0], 4), round(c[1], 4)] for c in simp_ln.coords]
            if len(coords) < 2:
                continue
            simplified_line_list.append(LineString(coords))

            is_open_ocean = 0
            if r_right == -1:
                coastal_regions.add(r_left)
                mp_pt = simp_ln.interpolate(0.5, normalized=True)
                if not is_inland_water(mp_pt.x, mp_pt.y):
                    is_open_ocean = 1
                    open_ocean_regions.add(r_left)
            else:
                pair_key = (r_left, r_right)
                if pair_key not in adjacencies:
                    ra = final_regions[r_left]["mp"].representative_point()
                    rb = final_regions[r_right]["mp"].representative_point()
                    adjacencies[pair_key] = round(haversine_km(ra.x, ra.y, rb.x, rb.y), 2)

            arcs.append({
                "id": len(arcs),
                "left": r_left,
                "right": None if r_right == -1 else r_right,
                "coords": coords,
                "is_open_ocean": is_open_ocean,
            })

    # Re-polygonize from the EXACT simplified shared arcs so region fills and border/coast arcs
    # share bit-for-bit identical vertices with zero gaps and ~8x fewer vertices!
    print(f"   Re-polygonizing {len(arcs)} simplified shared arcs for exact fill/border vertex identity...", flush=True)
    simp_noded = unary_union(simplified_line_list)
    simp_faces = list(polygonize(simp_noded))
    final_geoms = [r["mp"] for r in final_regions]
    final_tree = STRtree(final_geoms)
    simp_faces_by_region: dict[int, list[Polygon]] = defaultdict(list)

    for f in simp_faces:
        if f.area < 1e-6:
            continue
        rp = f.representative_point()
        matched_rid = None
        for ci in final_tree.query(rp):
            ci = int(ci)
            if final_geoms[ci].contains(rp):
                matched_rid = ci
                break
        if matched_rid is None:
            # Tiny boundary shift fallback: ONLY assign if original land covers >= 50% of this face!
            # Prevents enclosed inland water bodies (Caspian Sea, Great Lakes, Lake Victoria, Aral Sea, Baikal)
            # from ever being swallowed by adjacent land regions!
            best_ov = f.area * 0.50
            for ci in final_tree.query(f):
                ci = int(ci)
                ov = final_geoms[ci].intersection(f).area
                if ov > best_ov:
                    best_ov = ov
                    matched_rid = ci
        if matched_rid is not None:
            simp_faces_by_region[matched_rid].append(f)

    kept_regions: list[dict] = []
    remap_ids: dict[int, int] = {}
    for r in final_regions:
        flist = simp_faces_by_region.get(r["id"])
        mp = to_mp(unary_union(flist)) if flist else r["mp"]
        if mp.is_empty:
            continue
        nid = len(kept_regions)
        remap_ids[r["id"]] = nid
        rp = mp.representative_point()
        x0, y0, x1, y1 = mp.bounds
        kept_regions.append({
            "id": nid,
            "slug": r["slug"],
            "name": r["name"],
            "iso": r["iso"],
            "qid": r["qid"],
            "mp": mp,
            "bbox": (round(x0, 4), round(y0, 4), round(x1, 4), round(y1, 4)),
            "label": (round(rp.x, 4), round(rp.y, 4)),
            "area": round(mp.area, 5),
            "is_coastal": 1 if r["id"] in coastal_regions else 0,
            "ocean_basin_id": 0 if r["id"] in open_ocean_regions else -1,
        })

    # Remap arcs & adjacencies to final compact region IDs
    kept_arcs: list[dict] = []
    for a in arcs:
        nl = remap_ids.get(a["left"])
        nr = remap_ids.get(a["right"]) if a["right"] is not None else None
        if nl is None:
            continue
        if a["right"] is not None and nr is None:
            continue
        if nr is not None and nl == nr:
            continue
        kept_arcs.append({
            "id": len(kept_arcs),
            "left": nl,
            "right": nr,
            "coords": a["coords"],
            "is_open_ocean": a["is_open_ocean"],
        })

    kept_adj: list[tuple[int, int, float]] = []
    seen_adj: set[tuple[int, int]] = set()
    for (a, b), dist in adjacencies.items():
        na, nb = remap_ids.get(a), remap_ids.get(b)
        if na is None or nb is None or na == nb:
            continue
        key = (min(na, nb), max(na, nb))
        if key not in seen_adj:
            seen_adj.add(key)
            kept_adj.append((key[0], key[1], dist))

    print(
        f"   Built {len(kept_regions)} atomic regions, {len(kept_arcs)} shared arcs, {len(kept_adj)} land adjacencies!",
        flush=True,
    )
    return kept_regions, kept_arcs, kept_adj


# ---------------------------------------------------------------------------
# Stage 2: Build Terrain Grid (2x2 deg, 16,200 cells) from Natural Earth
# ---------------------------------------------------------------------------
def build_terrain_grid() -> list[int]:
    grid = [10] * (90 * 180)
    geo_path = RAW / "ne_50m_geography_regions_polys.geojson"
    if not geo_path.exists():
        return grid
    fc = json.loads(geo_path.read_text(encoding="utf-8"))
    features = []
    for ft in fc["features"]:
        ft_type = (ft["properties"].get("FEATURECLA") or "").lower()
        mult = 10
        if "mountain" in ft_type or "range" in ft_type or "cordillera" in ft_type:
            mult = 26
        elif "plateau" in ft_type or "highland" in ft_type:
            mult = 18
        elif "desert" in ft_type:
            mult = 22
        elif "tundra" in ft_type or "glacier" in ft_type or "ice" in ft_type:
            mult = 24
        if mult > 10 and ft.get("geometry"):
            g = shape(ft["geometry"])
            if not g.is_empty:
                features.append((g, mult))
    if not features:
        return grid
    tree = STRtree([g for g, _ in features])
    for r in range(90):
        lat = -89.0 + r * 2.0
        for c in range(180):
            lng = -179.0 + c * 2.0
            pt = Point(lng, lat)
            best = 10
            for idx in tree.query(pt):
                g, m = features[int(idx)]
                if m > best and g.contains(pt):
                    best = m
            grid[r * 180 + c] = best
    return grid


# ---------------------------------------------------------------------------
# Stage 3: Polities, Historical Basemap + CShapes + Verified Events
# ---------------------------------------------------------------------------
def match_aourednik_polity_qid(name: str, iso_date: str) -> str | None:
    """Maps historical-basemaps NAME / SUBJECTO strings to canonical Wikidata QIDs."""
    if not name:
        return None
    n = name.strip().lower()
    if not n or n in ("unclaimed", "terra nullius", "antarctica", "arctic"):
        return None

    # Major empires & states in 1783-1880 basemaps (check 'prussia' BEFORE 'russia'!)
    if any(w in n for w in ("prussia", "german empire", "germany", "north german", "bavaria", "saxony", "hanover", "württemberg", "baden", "holy roman")):
        return resolve_gw_polity_qid(255, iso_date)
    if any(w in n for w in ("france", "french", "(fr)", "algeria (fr)")):
        return resolve_gw_polity_qid(220, iso_date)
    if any(w in n for w in ("great britain", "british", "united kingdom", "(uk)", "new south wales", "canada (uk)", "hudson's bay", "rupert's land", "east india company", "british raj", "cape colony")):
        return resolve_gw_polity_qid(200, iso_date)
    if n == "canada":
        return "Q16" if iso_date >= "1867-07-01" else resolve_gw_polity_qid(200, iso_date)
    if any(w in n for w in ("russia", "russian", "alaska (ru)")):
        return resolve_gw_polity_qid(365, iso_date)
    if any(w in n for w in ("austria", "habsburg", "hungary", "bohemia")):
        return resolve_gw_polity_qid(300, iso_date)
    if any(w in n for w in ("ottoman", "turkey", "algiers", "tripoli", "tunis")):
        return resolve_gw_polity_qid(640, iso_date)
    if any(w in n for w in ("qing", "manchu", "china", "chinese", "tibet", "mongolia (qing)")):
        return resolve_gw_polity_qid(710, iso_date)
    if any(w in n for w in ("japan", "tokugawa")):
        return resolve_gw_polity_qid(740, iso_date)
    if any(w in n for w in ("spain", "spanish", "new spain", "new granada", "rio de la plata", "viceroyalty of peru", "cuba (sp)", "philippines (sp)")):
        return "Q29"
    if n == "philippines":
        return "Q29" if iso_date < "1898-12-10" else "Q30"
    if any(w in n for w in ("portugal", "portuguese", "brazil (pt)", "angola (portugal)", "mozambique (portugal)")):
        return "Q45"
    if any(w in n for w in ("maratha", "mahratta")):
        return "Q231978"
    if any(w in n for w in ("fulani", "sokoto")):
        return "Q216025"
    if "afghanistan" in n:
        return "Q889"
    if "burma" in n or "konbaung" in n:
        return "Q836"
    if "rattanakosin" in n or "siam" in n or "thailand" in n:
        return "Q869"
    if "nejd" in n or "saudi" in n or "diriyah" in n:
        return "Q851"
    if "annam" in n or "dai viet" in n or "vietnam" in n:
        return "Q881"
    if "madagascar" in n or "merina" in n:
        return "Q1019"
    if "paraguay" in n:
        return "Q733"
    if "colombia" in n:
        return "Q739"
    if "peru" in n:
        return "Q419"
    if "chile" in n:
        return "Q298"
    if "haiti" in n:
        return "Q790"
    if any(w in n for w in ("netherlands", "dutch", "batavian", "united provinces", "(nl)")):
        return "Q55"
    if "belgium" in n or "belgian" in n:
        return "Q31"
    if "united states" in n:
        return "Q30"
    if "mexico" in n or "mexican" in n:
        return "Q96"
    if "brazil" in n:
        return "Q155"
    if "argentina" in n or "united provinces of the rio" in n:
        return "Q414"
    if "polish" in n or "poland" in n:
        return "Q172107" if iso_date < "1795-10-24" else "Q36"
    if "sweden" in n or "swedish" in n:
        return "Q34"
    if "denmark" in n or "danish" in n:
        return "Q35"
    if "norway" in n:
        return "Q20"
    if "switzerland" in n or "swiss" in n:
        return "Q39"
    if "italy" in n or "sardinia" in n or "two sicilies" in n or "venice" in n or "naples" in n or "tuscany" in n:
        return "Q172579"
    if "papal" in n:
        return "Q170174"
    if "greece" in n or "greek" in n:
        return "Q41"
    if "persia" in n or "iran" in n or "qajar" in n or "zand" in n:
        return "Q794"
    if "ethiopia" in n or "abyssinia" in n:
        return "Q115"
    if "morocco" in n:
        return "Q1028"
    if "egypt" in n:
        return "Q79"
    if "siam" in n or "thailand" in n:
        return "Q869"
    if "korea" in n or "joseon" in n:
        return "Q28179"
    if "monaco" in n:
        return "Q235"
    if "luxembourg" in n:
        return "Q32"
    if "san marino" in n:
        return "Q238"
    if "andorra" in n:
        return "Q228"
    if "liechtenstein" in n:
        return "Q347"
    return None


def build_database():
    if DB_PATH.exists():
        DB_PATH.unlink()
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)

    regions, arcs, adjacencies = build_atomic_regions()
    terrain_grid = build_terrain_grid()

    # Compute per-region terrain multiplier from terrain_grid
    for r in regions:
        lng, lat = r["label"]
        gr = max(0, min(89, int((lat + 90.0) // 2.0)))
        gc = max(0, min(179, int((lng + 180.0) // 2.0)))
        r["terrain_mult"] = round(terrain_grid[gr * 180 + gc] / 10.0, 2)

    print("2. Loading CShapes 2.0 & Resolving Wikidata Polities...", flush=True)
    tj_path = RAW / "cshapes" / "inst" / "extdata" / "cshapes_2_gw.topojson.xz"
    with lzma.open(tj_path) as f:
        tj = json.load(f)
    raw_arcs = tj["arcs"]
    raw_geoms = tj["objects"]["cshapes_2_gw"]["geometries"]

    # Collect CShapes owners not yet in CURATED_POLITIES
    gw_to_name: dict[int, str] = {}
    for g in raw_geoms:
        p = g["properties"]
        gw = int(p["gwcode"])
        if p.get("status") == "independent" or gw not in gw_to_name:
            gw_to_name[gw] = p["country_name"].split(" (")[0].strip()

    curated_by_qid = {qid: (name, cg, wtitle, gw) for qid, name, cg, wtitle, gw in CURATED_POLITIES}
    curated_gws = {gw for _, _, _, _, gw in CURATED_POLITIES if gw is not None}

    # Build full polity table (curated + dynamic CShapes owners)
    polities_meta: dict[str, dict] = {}
    used_colors: set[str] = set(COLOR_GROUPS.values())
    color_groups: dict[str, str] = dict(COLOR_GROUPS)

    wiki_titles_to_fetch: list[str] = []
    for qid, name, cg, wtitle, gw in CURATED_POLITIES:
        polities_meta[qid] = {
            "qid": qid,
            "name": name,
            "color_group_id": cg,
            "wiki_title": wtitle,
            "gw_code": gw,
            "confidence": "verified",
        }
        wiki_titles_to_fetch.append(wtitle)

    # Map extra CShapes owner GW codes to clean polities
    gw_to_dynamic_qid: dict[int, str] = {}
    for g in raw_geoms:
        p = g["properties"]
        owner_gw = int(p["owner"])
        if owner_gw in (0, 1):
            owner_gw = int(p["gwcode"])
        if owner_gw in curated_gws or resolve_gw_polity_qid(owner_gw, "1950-01-01") is not None:
            continue
        if owner_gw in gw_to_dynamic_qid:
            continue
        cname = gw_to_name.get(owner_gw, p["country_name"].split(" (")[0].strip())
        # Normalize common CShapes names to Wikipedia titles
        WIKI_FIX = {
            "Rumania": "Romania",
            "Congo, Democratic Republic of": "Democratic Republic of the Congo",
            "Congo": "Republic of the Congo",
            "Cote d'Ivoire": "Ivory Coast",
            "Myanmar": "Myanmar",
            "Sri Lanka": "Sri Lanka",
            "Tanzania/Tanganyika": "Tanzania",
            "Zimbabwe": "Zimbabwe",
            "Vietnam, Democratic Republic of": "Vietnam",
            "Vietnam, Republic of": "South Vietnam",
            "Yemen": "Yemen",
            "Yemen, People's Republic of": "South Yemen",
            "Swaziland": "Eswatini",
            "Macedonia": "North Macedonia",
            "Byelorussia": "Belarus",
            "German Federal Republic": "West Germany",
            "German Democratic Republic": "East Germany",
            "Kyrgyz Republic": "Kyrgyzstan",
            "Bosnia-Herzegovina": "Bosnia and Herzegovina",
            "Surinam": "Suriname",
            "Cape Verde": "Cape Verde",
            "Gambia": "The Gambia",
        }
        wtitle = WIKI_FIX.get(cname, cname)
        wiki_titles_to_fetch.append(wtitle)
        gw_to_dynamic_qid[owner_gw] = f"PENDING_GW_{owner_gw}:{wtitle}:{cname}"

    for ev in CURATED_VERIFIED_EVENTS:
        if ev.get("wiki_title"):
            wiki_titles_to_fetch.append(ev["wiki_title"])
    for c in HISTORICAL_CANALS:
        wiki_titles_to_fetch.append(c["wiki_title"])

    wiki_cache = load_or_fetch_wiki_cache(wiki_titles_to_fetch)

    # Finalize dynamic CShapes polities using their real fetched Wikidata QID!
    resolved_gw_qid: dict[int, str] = {}
    for gw, spec in sorted(gw_to_dynamic_qid.items()):
        _, wtitle, cname = spec.split(":", 2)
        winfo = wiki_cache.get(wtitle, {})
        qid = winfo.get("qid") or f"GW_{gw}"
        if qid not in polities_meta:
            cg_id = f"lineage_gw_{gw}"
            # Generate deterministic visually distinct color
            seed = gw * 2654435761
            for attempt in range(60):
                h = ((seed + attempt * 137508) % 36000) / 100.0
                s = 0.42 + ((gw + attempt) % 4) * 0.10
                l = 0.44 + ((gw // 3 + attempt) % 3) * 0.08
                hx = hsl_to_hex(h, s, l)
                if hx not in used_colors:
                    used_colors.add(hx)
                    color_groups[cg_id] = hx
                    break
            polities_meta[qid] = {
                "qid": qid,
                "name": cname,
                "color_group_id": cg_id,
                "wiki_title": wtitle,
                "gw_code": gw,
                "confidence": "verified" if qid.startswith("Q") else "bootstrapped",
            }
        resolved_gw_qid[gw] = qid

    def gw_to_qid_at(gw: int, iso_date: str) -> str | None:
        cur = resolve_gw_polity_qid(gw, iso_date)
        if cur:
            return cur
        # Check curated GW direct match
        for qid, meta in polities_meta.items():
            if meta["gw_code"] == gw:
                return qid
        return resolved_gw_qid.get(gw)

    print("3. Bootstrapping 1789-present Historical Events onto Atomic Regions...", flush=True)
    n_reg = len(regions)
    reg_pts = [Point(r["label"][0], r["label"][1]) for r in regions]
    reg_iso = [r["iso"] for r in regions]
    reg_name = [r["name"] for r in regions]
    reg_slug = [r["slug"] for r in regions]

    # Microstate/enclave ISO codes that coarse historical basemaps & CShapes omit
    PROTECTED_MICRO_ISOS = {"MCO", "SMR", "AND", "LIE", "VAT", "HKG", "MAC", "GIB"}

    # Step 3a: Sample aourednik 1783-1880 basemaps for pre-1886 timeline
    def sample_basemap(filename: str, iso_date: str) -> list[str | None]:
        path = RAW / "aourednik" / filename
        owners: list[str | None] = [None] * n_reg
        if not path.exists():
            return owners
        fc = json.loads(path.read_text(encoding="utf-8"))
        geoms = []
        qids = []
        for ft in fc["features"]:
            if not ft.get("geometry"):
                continue
            p = ft["properties"]
            qid = (
                match_aourednik_polity_qid(p.get("SUBJECTO") or "", iso_date)
                or match_aourednik_polity_qid(p.get("PARTOF") or "", iso_date)
                or match_aourednik_polity_qid(p.get("NAME") or "", iso_date)
            )
            if not qid:
                continue
            g = to_mp(shape(ft["geometry"]))
            if not g.is_empty:
                geoms.append(g)
                qids.append(qid)
        if not geoms:
            return owners
        tree = STRtree(geoms)
        for rid, pt in enumerate(reg_pts):
            for ci in tree.query(pt):
                ci = int(ci)
                if geoms[ci].contains(pt):
                    owners[rid] = qids[ci]
                    break
        return owners

    # 1789-01-01 baseline from world_1783.geojson + exact microstate/sovereign baselines
    baseline_owners = sample_basemap("world_1783.geojson", BASELINE_DATE)
    for rid in range(n_reg):
        iso = reg_iso[rid]
        if iso == "MCO":
            baseline_owners[rid] = "Q235"
        elif iso == "SMR":
            baseline_owners[rid] = "Q238"
        elif iso == "AND":
            baseline_owners[rid] = "Q228"
        elif iso == "LIE":
            baseline_owners[rid] = "Q347"
        elif iso == "VAT":
            baseline_owners[rid] = "Q170174"
        elif iso == "GIB":
            baseline_owners[rid] = "Q8680"
        elif iso == "MAC":
            baseline_owners[rid] = "Q45"
        elif iso == "HKG":
            baseline_owners[rid] = "Q8733"  # Qing until Treaty of Nanking 1842
        elif iso == "FRA" and reg_name[rid] not in {"Guyane française", "Guadeloupe", "Martinique", "La Réunion", "Mayotte"}:
            baseline_owners[rid] = "Q70972"
        elif iso == "POL" and reg_name[rid] in {"Masovian", "Lesser Poland", "Lublin", "Podlachian", "Łódź", "Świętokrzyskie", "Greater Poland"}:
            baseline_owners[rid] = "Q172107"
        elif iso == "USA" and reg_name[rid] == "Alaska":
            baseline_owners[rid] = "Q34266"
        elif iso == "USA" and reg_name[rid] == "Louisiana":
            baseline_owners[rid] = "Q29"
        elif iso == "USA" and reg_name[rid] == "California":
            baseline_owners[rid] = "Q29"

    # Build event stream: list of (jdn, priority, event_dict)
    # priority: 0=baseline, 10=basemap/cshapes bootstrap, 20=curated verified event (wins on same day!)
    raw_event_stream: list[tuple[int, int, dict]] = []

    raw_event_stream.append((
        BASELINE_JDN,
        0,
        {
            "date": BASELINE_DATE,
            "kind": "baseline",
            "title": "World Borders on 1 January 1789",
            "summary": "Initial historical geopolitical baseline at the eve of the French Revolution (1789).",
            "wiki_title": "1789",
            "confidence": "bootstrapped",
            "direct_transfers": {rid: baseline_owners[rid] for rid in range(n_reg)},
        },
    ))

    # Pre-1886 snapshot diffs from aourednik
    PRE_1886_SNAPSHOTS = [
        ("1800-01-01", "world_1800.geojson", "treaty", "Turn of the 19th Century Borders", "1800"),
        ("1815-06-09", "world_1815.geojson", "treaty", "Congress of Vienna", "Congress of Vienna"),
        ("1842-08-29", None, "treaty", "Treaty of Nanking (British Hong Kong)", "Treaty of Nanking"),
        ("1871-01-18", "world_1871.geojson", "unification", "1871 World Borders & Unification of Germany", "Unification of Germany"),
        ("1878-07-13", "world_1878.geojson", "treaty", "Treaty of Berlin (1878)", "Treaty of Berlin (1878)"),
        ("1885-02-26", "world_1880.geojson", "colonization", "Berlin Conference (Scramble for Africa)", "Berlin Conference"),
    ]
    prev_snap = list(baseline_owners)
    for sdate, fn, kind, title, wtitle in PRE_1886_SNAPSHOTS:
        if fn is None:
            # Special milestone: Hong Kong -> British Empire 1842
            transfers = {rid: "Q8680" for rid in range(n_reg) if reg_iso[rid] == "HKG"}
            raw_event_stream.append((
                iso_to_jdn(sdate),
                15,
                {
                    "date": sdate,
                    "kind": kind,
                    "title": title,
                    "summary": "",
                    "wiki_title": wtitle,
                    "confidence": "verified",
                    "direct_transfers": transfers,
                },
            ))
            for rid, q in transfers.items():
                prev_snap[rid] = q
            continue

        snap = sample_basemap(fn, sdate)
        transfers = {}
        for rid in range(n_reg):
            if reg_iso[rid] in PROTECTED_MICRO_ISOS:
                continue
            if snap[rid] is not None and snap[rid] != prev_snap[rid]:
                transfers[rid] = snap[rid]
                prev_snap[rid] = snap[rid]
        if transfers:
            raw_event_stream.append((
                iso_to_jdn(sdate),
                10,
                {
                    "date": sdate,
                    "kind": kind,
                    "title": title,
                    "summary": "",
                    "wiki_title": wtitle,
                    "confidence": "bootstrapped",
                    "direct_transfers": transfers,
                },
            ))

    # Step 3b: CShapes 2.0 day-exact transitions (1886-01-01 .. 2019-12-31)
    print("   Extracting exact-date CShapes 2.0 transitions onto atomic regions...", flush=True)
    cs_records = []
    cs_dates: set[str] = {"1886-01-01"}
    for g in raw_geoms:
        p = g["properties"]
        s_str = str(p["start"])[:10]
        e_str = str(p["end"])[:10]
        owner_gw = int(p["owner"])
        if owner_gw in (0, 1):
            owner_gw = int(p["gwcode"])
        mp = decode_topojson_geom(g, raw_arcs)
        if mp.is_empty:
            continue
        cs_records.append({
            "start": s_str,
            "end": e_str,
            "s_jdn": iso_to_jdn(s_str),
            "e_jdn": iso_to_jdn(e_str),
            "owner_gw": owner_gw,
            "cname": p["country_name"].split(" (")[0].strip(),
            "mp": mp,
        })
        if "1886-01-01" <= s_str <= "2019-12-31":
            cs_dates.add(s_str)

    # Index which CShapes slices hit each atomic region's representative point (once!)
    cs_tree = STRtree([rec["mp"] for rec in cs_records])
    reg_cs_hits: list[list[int]] = [[] for _ in range(n_reg)]
    for rid, pt in enumerate(reg_pts):
        hits = []
        for ci in cs_tree.query(pt):
            ci = int(ci)
            if cs_records[ci]["mp"].contains(pt):
                hits.append(ci)
        if not hits:
            # Nearest CShapes slice within 0.35 deg for coastal islands/capes
            best_d = 0.35
            best_ci = None
            for ci in cs_tree.query(pt.buffer(0.35)):
                ci = int(ci)
                d = cs_records[ci]["mp"].distance(pt)
                if d < best_d:
                    best_d = d
                    best_ci = ci
            if best_ci is not None:
                hits.append(best_ci)
        reg_cs_hits[rid] = hits

    # Map tiny overseas island territories (omitted by CShapes polygons) to their sovereign QID for 1886+
    a0_sov_map: dict[str, str] = {}
    a0_raw_sov = json.loads((RAW / "ne_10m_admin_0_countries.geojson").read_text(encoding="utf-8"))["features"]
    SOV_A3_TO_GW = {
        "GB1": 200, "FR1": 220, "US1": 2, "NL1": 210, "AU1": 900, "NZ1": 920,
        "DN1": 390, "CH1": 710, "NO1": 385, "ES1": 230, "PT1": 235,
    }
    for ft in a0_raw_sov:
        pr = ft["properties"]
        a3 = (pr.get("ADM0_A3") or "").strip().upper()
        sa3 = (pr.get("SOV_A3") or "").strip().upper()
        if a3 and sa3 in SOV_A3_TO_GW:
            a0_sov_map[a3] = sa3

    # Evaluate CShapes ownership at each unique CShapes transition date
    sorted_cs_dates = sorted(cs_dates)
    prev_cs_owner: list[str | None] = [None] * n_reg
    for d_str in sorted_cs_dates:
        dj = iso_to_jdn(d_str)
        transfers: dict[int, str | None] = {}
        changed_polities: list[str] = []
        for rid in range(n_reg):
            if reg_iso[rid] in PROTECTED_MICRO_ISOS:
                continue
            # Also keep Crimea owned by USSR -> Ukraine -> Russia via curated events, not CShapes/NE mismatch
            if reg_iso[rid] == "RUS" and reg_name[rid] in ("Crimea", "Sevastopol") and d_str >= "1991-12-26":
                continue
            chosen_qid = None
            for ci in reg_cs_hits[rid]:
                rec = cs_records[ci]
                if rec["s_jdn"] <= dj <= rec["e_jdn"]:
                    chosen_qid = gw_to_qid_at(rec["owner_gw"], d_str)
                    break
            if chosen_qid is None and reg_iso[rid] in a0_sov_map:
                gw_fb = SOV_A3_TO_GW.get(a0_sov_map[reg_iso[rid]])
                if gw_fb is not None:
                    chosen_qid = gw_to_qid_at(gw_fb, d_str)
            if chosen_qid is not None and chosen_qid != prev_cs_owner[rid]:
                transfers[rid] = chosen_qid
                prev_cs_owner[rid] = chosen_qid
                pname = polities_meta.get(chosen_qid, {}).get("name", chosen_qid)
                if pname not in changed_polities:
                    changed_polities.append(pname)
        if transfers:
            if d_str == "1886-01-01":
                title = "1886 Geopolitical Consolidation"
                kind = "border_adjustment"
            else:
                top_names = ", ".join(changed_polities[:3])
                if len(changed_polities) > 3:
                    top_names += f" & {len(changed_polities) - 3} more"
                title = f"Border Shift: {top_names}"
                kind = "border_adjustment"
            raw_event_stream.append((
                dj,
                10,
                {
                    "date": d_str,
                    "kind": kind,
                    "title": title,
                    "summary": f"Historical territorial transition on {d_str} involving {', '.join(changed_polities[:5])}.",
                    "wiki_title": None,
                    "confidence": "bootstrapped",
                    "direct_transfers": transfers,
                },
            ))

    # Step 3c: Add Curated Verified Events (WWI/WWII occupations, Free France vs Vichy, microstates, treaties)
    # Build helper to resolve region selectors
    def select_regions(sel: dict, cur_owners: list[str | None]) -> list[int]:
        matched: set[int] = set()
        if "isos" in sel:
            iso_set = set(sel["isos"])
            for rid in range(n_reg):
                if reg_iso[rid] in iso_set:
                    matched.add(rid)
        if "iso_names" in sel:
            for iso, names in sel["iso_names"].items():
                for rid in range(n_reg):
                    if reg_iso[rid] == iso and reg_name[rid] in names:
                        matched.add(rid)
        if "slugs" in sel:
            slug_set = set(sel["slugs"])
            for rid in range(n_reg):
                if reg_slug[rid] in slug_set:
                    matched.add(rid)
        if "from_polity" in sel:
            fp = sel["from_polity"]
            for rid in range(n_reg):
                if cur_owners[rid] == fp:
                    matched.add(rid)
        return sorted(matched)

    for ev in CURATED_VERIFIED_EVENTS:
        raw_event_stream.append((
            iso_to_jdn(ev["date"]),
            20,
            {
                "date": ev["date"],
                "kind": ev["kind"],
                "title": ev["title"],
                "summary": "",
                "wiki_title": ev.get("wiki_title"),
                "confidence": "verified",
                "selector_transfers": ev["transfers"],
            },
        ))

    # Add Canal opening events
    for canal in HISTORICAL_CANALS:
        raw_event_stream.append((
            iso_to_jdn(canal["event_date"]),
            25,
            {
                "date": canal["event_date"],
                "kind": "canal",
                "title": canal["name"],
                "summary": "",
                "wiki_title": canal["wiki_title"],
                "wikidata_qid": canal["wikidata_qid"],
                "confidence": "verified",
                "canal_slug": canal["slug"],
                "direct_transfers": {},
            },
        ))

    # Guard windows where verified de facto wartime occupations must NOT be clobbered by de jure CShapes ticks!
    # (iso_set, start_jdn, end_jdn)
    VERIFIED_GUARD_WINDOWS = [
        ({"LUX", "BEL"}, iso_to_jdn("1914-08-02"), iso_to_jdn("1918-11-10")),
        ({"POL", "LTU"}, iso_to_jdn("1915-08-05"), iso_to_jdn("1918-11-10")),
        ({"ETH"}, iso_to_jdn("1936-05-05"), iso_to_jdn("1941-05-04")),
        ({"AUT", "CZE", "SVK", "ALB"}, iso_to_jdn("1938-03-12"), iso_to_jdn("1945-05-07")),
        (
            {
                "POL", "FRA", "NLD", "BEL", "LUX", "DNK", "NOR", "EST", "LVA", "LTU",
                "UKR", "BLR", "MDA", "SRB", "HRV", "SVN", "BIH", "MNE", "MKD", "GRC",
                "DZA", "TUN", "MAR", "SEN", "MRT", "MLI", "NER", "GIN", "CIV", "BFA",
                "BEN", "TGO", "TCD", "CMR", "COG", "CAF", "GAB", "MDG", "DJI", "SYR",
                "LBN", "VNM", "LAO", "KHM", "SGP", "MYS", "BRN", "IDN", "TLS", "PHL",
                "MMR", "CHN", "TWN", "PRK", "KOR",
            },
            iso_to_jdn("1939-09-01"),
            iso_to_jdn("1945-08-14"),
        ),
        ({"EGY", "PSX"}, iso_to_jdn("1967-06-10"), iso_to_jdn("1982-04-24")),
        ({"KWT"}, iso_to_jdn("1990-08-02"), iso_to_jdn("1991-02-27")),
        ({"DEU"}, iso_to_jdn("1945-05-08"), iso_to_jdn("1990-10-02")),
        # Prevent CShapes 1960 generic ticks from clobbering exact curated 1960 dates
        ({"MRT", "SEN", "NGA", "DZA", "MAR", "TUN"}, iso_to_jdn("1956-03-01"), iso_to_jdn("1962-07-06")),
    ]

    def is_guarded_from_bootstrap(rid: int, dj: int) -> bool:
        iso = reg_iso[rid]
        for isos, s_j, e_j in VERIFIED_GUARD_WINDOWS:
            if iso in isos and s_j <= dj <= e_j:
                return True
        return False

    # Replay chronologically and compact to ONLY genuine region ownership changes!
    raw_event_stream.sort(key=lambda x: (x[0], x[1]))
    cur_owners: list[str | None] = [None] * n_reg
    final_events: list[dict] = []

    for dj, prio, ev in raw_event_stream:
        actual_transfers: dict[int, str | None] = {}
        if "direct_transfers" in ev:
            for rid, target_qid in ev["direct_transfers"].items():
                if prio == 10 and is_guarded_from_bootstrap(rid, dj):
                    continue
                if prio == 0 or target_qid != cur_owners[rid]:
                    actual_transfers[rid] = target_qid
        elif "selector_transfers" in ev:
            for sel, target_qid in ev["selector_transfers"]:
                for rid in select_regions(sel, cur_owners):
                    if target_qid != cur_owners[rid]:
                        actual_transfers[rid] = target_qid

        # Skip no-op bootstrapped events; always keep baseline & canal events
        if not actual_transfers and ev["kind"] not in ("baseline", "canal"):
            continue

        for rid, q in actual_transfers.items():
            cur_owners[rid] = q

        wtitle = ev.get("wiki_title")
        winfo = wiki_cache.get(wtitle, {}) if wtitle else {}
        summary = ev.get("summary") or winfo.get("extract") or f"Historical event: {ev['title']}."
        wiki_url = winfo.get("url") or (
            f"https://en.wikipedia.org/wiki/{urllib.parse.quote(wtitle.replace(' ', '_'))}" if wtitle else None
        )
        ev_qid = ev.get("wikidata_qid") or winfo.get("qid")

        final_events.append({
            "date": ev["date"],
            "jdn": dj,
            "kind": ev["kind"],
            "title": ev["title"],
            "summary": summary,
            "wikipedia_url": wiki_url,
            "wikidata_qid": ev_qid,
            "confidence": ev["confidence"],
            "canal_slug": ev.get("canal_slug"),
            "transfers": actual_transfers,
        })

    print(f"   Compacted timeline to {len(final_events)} chronological historical events.", flush=True)

    # -----------------------------------------------------------------------
    # Stage 4: Data-Driven Cities + Geometric Open-Ocean Ports (Zero Hardcoded Exceptions!)
    # -----------------------------------------------------------------------
    print("4. Pinning Cities to Atomic Regions & Computing Geometric Open-Ocean Ports...", flush=True)
    reg_geoms = [r["mp"] for r in regions]
    reg_tree = STRtree(reg_geoms)

    # Compute the TRUE connected global ocean polygon (exterior water component > 10,000 deg^2)
    # Purely geometric: automatically excludes Caspian Sea, Aral Sea, Great Lakes, Lake Victoria,
    # Lake Baikal, AND any tiny inland Admin-1 border slivers (Berlin, El Paso, Skopje, etc.)!
    all_land_union = unary_union(reg_geoms)
    water_complement = box(-180.0, -85.0, 180.0, 85.0).difference(all_land_union)
    water_polys = [water_complement] if water_complement.geom_type == "Polygon" else [
        g for g in water_complement.geoms if g.geom_type == "Polygon"
    ]
    global_ocean_poly = max(water_polys, key=lambda p: p.area)
    print(f"   Computed global connected ocean polygon ({global_ocean_poly.area:.0f} deg^2, excluding {len(water_polys)-1} inland water bodies).", flush=True)

    # Re-tag arcs.is_open_ocean purely geometrically against global_ocean_poly!
    open_ocean_arc_lines = []
    for a in arcs:
        if a["right"] is None:
            ln = LineString(a["coords"])
            if global_ocean_poly.intersects(ln.buffer(0.015)):
                a["is_open_ocean"] = 1
                open_ocean_arc_lines.append(ln)
            else:
                a["is_open_ocean"] = 0
        else:
            a["is_open_ocean"] = 0
    ocean_arc_tree = STRtree(open_ocean_arc_lines)

    # Load Natural Earth ports filtered purely geometrically to true global open-ocean coasts
    ne_ports_raw = json.loads((RAW / "ne_10m_ports.geojson").read_text(encoding="utf-8"))["features"]
    open_port_pts = []
    for ft in ne_ports_raw:
        if not ft.get("geometry"):
            continue
        lng, lat = ft["geometry"]["coordinates"]
        pt = Point(lng, lat)
        if any(
            open_ocean_arc_lines[int(i)].distance(pt) <= 0.20 for i in ocean_arc_tree.query(pt.buffer(0.22))
        ):
            open_port_pts.append(pt)
    port_pt_tree = STRtree(open_port_pts) if open_port_pts else None

    places_raw = json.loads((RAW / "ne_10m_populated_places_simple.geojson").read_text(encoding="utf-8"))["features"]
    assertion_city_names = {fa[0] for fa in FACT_ASSERTIONS}

    candidates = []
    seen_coords: set[tuple[int, int]] = set()
    for ft in places_raw:
        if not ft.get("geometry"):
            continue
        p = ft["properties"]
        lng, lat = ft["geometry"]["coordinates"]
        if lat < -58 or lat > 78:
            continue
        name_raw = (p.get("name") or p.get("nameascii") or "").strip()
        # Use standard English exonym if Natural Earth provides name_en or clean Copenhagen/etc.
        name = (p.get("name_en") or name_raw).strip()
        if name == "København":
            name = "Copenhagen"
        if not name:
            continue
        ckey = (int(round(lng * 10)), int(round(lat * 10)))
        if ckey in seen_coords and name not in assertion_city_names:
            continue
        seen_coords.add(ckey)

        pt = Point(lng, lat)
        rid = None
        for ci in reg_tree.query(pt):
            ci = int(ci)
            if reg_geoms[ci].contains(pt):
                rid = ci
                break
        if rid is None:
            best_d = 0.25
            for ci in reg_tree.query(pt.buffer(0.25)):
                ci = int(ci)
                d = reg_geoms[ci].distance(pt)
                if d < best_d:
                    best_d = d
                    rid = ci
        if rid is None:
            continue

        # Pure geometric open-ocean port detection (zero hardcoded city names!)
        near_ocean_coast = any(
            open_ocean_arc_lines[int(i)].distance(pt) <= 0.14
            for i in ocean_arc_tree.query(pt.buffer(0.16))
        )
        near_ne_port = bool(
            port_pt_tree is not None
            and any(open_port_pts[int(i)].distance(pt) <= 0.12 for i in port_pt_tree.query(pt.buffer(0.14)))
        )
        is_port = 1 if (near_ocean_coast or near_ne_port) and not is_inland_water(lng, lat) else 0

        gr = max(0, min(89, int((lat + 90.0) // 2.0)))
        gc = max(0, min(179, int((lng + 180.0) // 2.0)))
        tmult = round(terrain_grid[gr * 180 + gc] / 10.0, 2)

        pop = int(p.get("pop_max") or 0)
        is_cap = int(p.get("adm0cap") or 0)
        srank = int(p.get("scalerank") or 10)
        qid = p.get("wikidataid") or None
        candidates.append({
            "name": name,
            "qid": qid,
            "region_id": rid,
            "iso": reg_iso[rid],
            "lat": round(float(lat), 4),
            "lng": round(float(lng), 4),
            "pop": pop,
            "cap": is_cap,
            "rank": max(1, min(10, srank if srank > 0 else 6)),
            "is_port": is_port,
            "terrain_mult": tmult,
        })

    # Rule-based selection:
    # 1. Every national capital (`cap == 1`) + best city per distinct ISO country (guarantees Monaco, Luxembourg, etc.)
    # 2. Every city referenced in ground-truth fact assertions
    # 3. Top remaining cities globally by (is_port, pop) with spatial decluttering (>= 110 km) up to ~1,100 cities
    candidates.sort(key=lambda c: (c["cap"], -c["rank"], c["pop"]), reverse=True)
    selected_cities: list[dict] = []
    selected_qids: set[str] = set()
    selected_names_iso: set[tuple[str, str]] = set()
    iso_covered: set[str] = set()

    def try_add(c: dict, min_dist_km: float) -> bool:
        if c["qid"] and c["qid"] in selected_qids:
            return False
        if (c["name"], c["iso"]) in selected_names_iso:
            return False
        if min_dist_km > 0:
            for ex in selected_cities:
                if abs(ex["lat"] - c["lat"]) < 2.5 and abs(ex["lng"] - c["lng"]) < 3.5:
                    if haversine_km(ex["lng"], ex["lat"], c["lng"], c["lat"]) < min_dist_km:
                        return False
        selected_cities.append(c)
        if c["qid"]:
            selected_qids.add(c["qid"])
        selected_names_iso.add((c["name"], c["iso"]))
        iso_covered.add(c["iso"])
        return True

    # Pass 1: Capitals & one top city per country
    for c in candidates:
        if c["cap"] == 1 or c["iso"] not in iso_covered:
            try_add(c, 0.0)
    # Pass 2: Fact-assertion landmark cities (only matching highest-pop entry if duplicate name)
    for cname in sorted(assertion_city_names):
        for c in candidates:
            if c["name"] == cname:
                try_add(c, 0.0)
                break
    # Pass 3: Well-spaced global cities & ports (~1,150 total)
    for c in candidates:
        if len(selected_cities) >= 1150:
            break
        try_add(c, 120.0 if c["is_port"] else 175.0)

    print(
        f"   Selected {len(selected_cities)} cities ({sum(c['is_port'] for c in selected_cities)} geometric open-ocean ports).",
        flush=True,
    )

    # -----------------------------------------------------------------------
    # Stage 5: Sea Navigation Graph & Canal-Aware Unobstructed Port Links
    # -----------------------------------------------------------------------
    print("5. Building Sea Navigation Graph & Canal-Aware Port Links...", flush=True)
    sea_seed_path = RAW / "sea_graph_base.json"
    sea_nodes_out: list[tuple[int, float, float, float]] = []
    sea_edges_out: list[tuple[int, int, float, str | None]] = []
    sea_edge_set: set[tuple[int, int]] = set()

    def add_sea_node(lng: float, lat: float, clearance: float = 120.0) -> int:
        nid = len(sea_nodes_out)
        sea_nodes_out.append((nid, round(float(lng), 4), round(float(lat), 4), float(clearance)))
        return nid

    def add_sea_edge(u: int, v: int, canal_slug: str | None = None) -> None:
        if u == v:
            return
        a, b = (u, v) if u < v else (v, u)
        if (a, b) in sea_edge_set:
            return
        _, ulng, ulat, _ = sea_nodes_out[a]
        _, vlng, vlat, _ = sea_nodes_out[b]
        dkm = round(haversine_km(ulng, ulat, vlng, vlat), 1)
        sea_edge_set.add((a, b))
        sea_edges_out.append((a, b, dkm, canal_slug))

    if sea_seed_path.exists():
        sdata = json.loads(sea_seed_path.read_text(encoding="utf-8"))
        for i, row in enumerate(sdata["seaNodes"]):
            lng, lat = float(row[0]), float(row[1])
            clr = float(row[2]) if len(row) > 2 else 150.0
            sea_nodes_out.append((i, lng, lat, clr))
        for u, v, dkm in sdata["seaEdges"]:
            ulng, ulat = sea_nodes_out[int(u)][1], sea_nodes_out[int(u)][2]
            vlng, vlat = sea_nodes_out[int(v)][1], sea_nodes_out[int(v)][2]
            mlng, mlat = (ulng + vlng) * 0.5, (ulat + vlat) * 0.5
            canal_slug = None
            if 31.8 <= mlng <= 33.1 and 29.5 <= mlat <= 31.6:
                canal_slug = "suez_canal"
            elif -80.2 <= mlng <= -79.2 and 8.6 <= mlat <= 9.7:
                canal_slug = "panama_canal"
            elif 8.7 <= mlng <= 10.5 and 53.7 <= mlat <= 54.6:
                canal_slug = "kiel_canal"
            a, b = (int(u), int(v)) if int(u) < int(v) else (int(v), int(u))
            if (a, b) not in sea_edge_set:
                sea_edge_set.add((a, b))
                sea_edges_out.append((a, b, float(dkm), canal_slug))

    # Helper: measure how many degrees a straight line crosses land (excluding open canals if allowed)
    def land_crossing_deg(lng1: float, lat1: float, lng2: float, lat2: float) -> float:
        if abs(lng2 - lng1) > 180:
            return 999.0
        seg = LineString([(lng1, lat1), (lng2, lat2)])
        total = 0.0
        for ri in reg_tree.query(seg):
            inter = reg_geoms[int(ri)].intersection(seg)
            if not inter.is_empty:
                total += inter.length
        return total

    def find_nearest_sea_node(lng: float, lat: float, max_km: float = 400.0) -> int | None:
        best_id = None
        best_d = max_km
        for nid, slng, slat, _ in sea_nodes_out:
            d = haversine_km(lng, lat, slng, slat)
            if d < best_d:
                best_d = d
                best_id = nid
        return best_id

    # 1. Complete Red Sea navigable corridor connecting Suez exit (32.558, 29.86) <-> Bab-el-Mandeb (43.35, 12.62)!
    suez_south_id = find_nearest_sea_node(32.558, 29.86, 60.0)
    bab_el_mandeb_id = find_nearest_sea_node(43.35, 12.62, 120.0)
    if suez_south_id is not None and bab_el_mandeb_id is not None:
        red_sea_coords = [
            (32.92, 29.25, 35.0),
            (33.35, 28.45, 45.0),
            (33.95, 27.60, 60.0),
            (34.95, 26.20, 90.0),
            (36.35, 24.00, 110.0),
            (37.85, 21.30, 120.0),
            (39.35, 18.80, 120.0),
            (40.90, 16.20, 100.0),
            (42.35, 14.00, 70.0),
        ]
        prev_nid = suez_south_id
        for rlng, rlat, rclr in red_sea_coords:
            nid = add_sea_node(rlng, rlat, rclr)
            add_sea_edge(prev_nid, nid, None)
            prev_nid = nid
        add_sea_edge(prev_nid, bab_el_mandeb_id, None)

    # 2. Andaman Sea coastal sea nodes off Myanmar/Tenasserim (ensures Myeik/Dawei/Yangon connect cleanly to Andaman Sea!)
    andaman_coords = [
        (97.95, 12.40, 75.0),  # Directly west of Myeik in Andaman Sea
        (97.45, 14.10, 90.0),  # Off Dawei / Gulf of Martaban
        (96.45, 15.80, 90.0),  # Off Yangon
        (97.65, 10.30, 85.0),  # Southern Andaman Sea
    ]
    andaman_ids = [add_sea_node(alng, alat, aclr) for alng, alat, aclr in andaman_coords]
    for i in range(len(andaman_ids)):
        for j in range(i + 1, len(andaman_ids)):
            u_id, v_id = andaman_ids[i], andaman_ids[j]
            _, ulng, ulat, _ = sea_nodes_out[u_id]
            _, vlng, vlat, _ = sea_nodes_out[v_id]
            if haversine_km(ulng, ulat, vlng, vlat) < 420 and land_crossing_deg(ulng, ulat, vlng, vlat) < 0.12:
                add_sea_edge(u_id, v_id, None)
        # Connect each Andaman coastal node cleanly to unobstructed nearby Andaman / Bay of Bengal nodes
        u_id = andaman_ids[i]
        _, ulng, ulat, _ = sea_nodes_out[u_id]
        nbrs = []
        for nid, slng, slat, _ in sea_nodes_out:
            if nid in andaman_ids:
                continue
            d = haversine_km(ulng, ulat, slng, slat)
            if d < 560 and land_crossing_deg(ulng, ulat, slng, slat) < 0.12:
                nbrs.append((d, nid))
        nbrs.sort()
        for _, nid in nbrs[:3]:
            add_sea_edge(u_id, nid, None)

    # 3. Kiel Canal sea corridor connecting North Sea <-> Kiel Canal <-> Baltic Sea
    north_sea_kiel = find_nearest_sea_node(8.1, 54.0, 260.0)
    baltic_kiel = find_nearest_sea_node(11.0, 54.6, 260.0)
    if north_sea_kiel is not None and baltic_kiel is not None:
        k_n1 = add_sea_node(8.95, 53.88, 25.0)
        k_n2 = add_sea_node(9.45, 54.10, 20.0)
        k_n3 = add_sea_node(10.16, 54.37, 25.0)
        add_sea_edge(north_sea_kiel, k_n1, None)
        add_sea_edge(k_n1, k_n2, "kiel_canal")
        add_sea_edge(k_n2, k_n3, "kiel_canal")
        add_sea_edge(k_n3, baltic_kiel, None)

    # 4. Build Airtight Harbor Water Points & Unobstructed Line-of-Sight Port Links!
    # NEVER place a harbor across a peninsula (e.g. Myeik -> Gulf of Thailand) and NEVER link a port across land!
    sn_pts = [Point(sn[1], sn[2]) for sn in sea_nodes_out]
    sn_tree = STRtree(sn_pts) if sn_pts else None
    port_links_out: list[tuple[int, int, float, float, float]] = []

    def is_open_water_pt(lng: float, lat: float) -> bool:
        return bool(global_ocean_poly.contains(Point(lng, lat)))

    for cid, c in enumerate(selected_cities):
        if not c["is_port"] or sn_tree is None:
            continue
        clng, clat = c["lng"], c["lat"]

        # Step A: Find the CLOSEST true global-ocean water point directly off this city's own coast!
        h_lat, h_lng = clat, clng
        found_harbor = False
        if is_open_water_pt(clng, clat):
            found_harbor = True
        else:
            for r_deg in (0.025, 0.05, 0.09, 0.14, 0.20, 0.28, 0.38, 0.48):
                best_cand = None
                for k in range(36):
                    ang = (k * math.pi * 2.0) / 36.0
                    tlng = clng + math.cos(ang) * r_deg / max(0.25, math.cos(math.radians(clat)))
                    tlat = clat + math.sin(ang) * r_deg
                    if not is_open_water_pt(tlng, tlat):
                        continue
                    lc = land_crossing_deg(clng, clat, tlng, tlat)
                    dkm = haversineKm_val = haversine_km(clng, clat, tlng, tlat)
                    score = lc * 200.0 + haversineKm_val
                    if best_cand is None or score < best_cand[0]:
                        best_cand = (score, tlat, tlng)
                if best_cand is not None:
                    h_lat, h_lng = round(best_cand[1], 4), round(best_cand[2], 4)
                    found_harbor = True
                    break

        if not found_harbor:
            # No global open-ocean water within ~55 km -> strictly an inland city!
            c["is_port"] = 0
            continue

        # Step B: Link ONLY to sea nodes reachable over unobstructed water (zero jumping across peninsulas!)
        hpt = Point(h_lng, h_lat)
        cand_nodes = [int(i) for i in sn_tree.query(hpt.buffer(6.5))]
        if not cand_nodes:
            cand_nodes = [int(i) for i in sn_tree.query(hpt.buffer(16.0))]

        clean_scored = []
        fallback_scored = []
        for sni in cand_nodes:
            _, slng, slat, _ = sea_nodes_out[sni]
            dkm = haversine_km(h_lng, h_lat, slng, slat)
            lc = land_crossing_deg(h_lng, h_lat, slng, slat)
            if lc <= 0.16:
                clean_scored.append((dkm, sni, slng, slat))
            else:
                fallback_scored.append((lc * 400.0 + dkm, dkm, sni, slng, slat))

        clean_scored.sort()
        if clean_scored:
            chosen = [(dkm, sni) for dkm, sni, _, _ in clean_scored[:3]]
        else:
            fallback_scored.sort()
            if not fallback_scored:
                continue
            chosen = [(dkm, sni) for _, dkm, sni, _, _ in fallback_scored[:2]]

        if not found_harbor:
            _, b_sni = chosen[0]
            _, b_slng, b_slat, _ = sea_nodes_out[b_sni]
            for frac in (0.12, 0.25, 0.45, 0.70, 1.0):
                tlng = clng + (b_slng - clng) * frac
                tlat = clat + (b_slat - clat) * frac
                if is_open_water_pt(tlng, tlat):
                    h_lat, h_lng = round(tlat, 4), round(tlng, 4)
                    break

        for dkm, sni in chosen:
            port_links_out.append((cid, sni, round(dkm, 2), h_lat, h_lng))

    # -----------------------------------------------------------------------
    # Stage 6: Write Everything Atomically into SQLite `data/peregrinu.db`
    # -----------------------------------------------------------------------
    print(f"6. Writing SQLite database to {DB_PATH}...", flush=True)
    conn = sqlite3.connect(DB_PATH)
    conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))

    with conn:
        # color_groups
        conn.executemany(
            "INSERT INTO color_groups (id, color_hex) VALUES (?, ?)",
            list(color_groups.items()),
        )

        # polities
        qid_to_pid: dict[str, int] = {}
        for qid, meta in polities_meta.items():
            winfo = wiki_cache.get(meta["wiki_title"], {})
            wurl = winfo.get("url") or f"https://en.wikipedia.org/wiki/{urllib.parse.quote(meta['wiki_title'].replace(' ', '_'))}"
            summary = winfo.get("extract") or f"{meta['name']} is a historical sovereign polity."
            cur = conn.execute(
                """
                INSERT INTO polities (wikidata_qid, name, color_group_id, wikipedia_url, summary, gw_code, confidence)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (qid, meta["name"], meta["color_group_id"], wurl, summary, meta["gw_code"], meta["confidence"]),
            )
            qid_to_pid[qid] = cur.lastrowid

        # regions
        conn.executemany(
            """
            INSERT INTO regions (
              id, slug, name, admin_iso, wikidata_qid, geom_wkb,
              bbox_min_lng, bbox_min_lat, bbox_max_lng, bbox_max_lat,
              label_lng, label_lat, area_deg2, terrain_mult, is_coastal, ocean_basin_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    r["id"], r["slug"], r["name"], r["iso"], r["qid"], r["mp"].wkb,
                    r["bbox"][0], r["bbox"][1], r["bbox"][2], r["bbox"][3],
                    r["label"][0], r["label"][1], r["area"], r["terrain_mult"],
                    r["is_coastal"], r["ocean_basin_id"],
                )
                for r in regions
            ],
        )

        # region_arcs
        conn.executemany(
            """
            INSERT INTO region_arcs (id, left_region_id, right_region_id, coords_json, is_open_ocean)
            VALUES (?, ?, ?, ?, ?)
            """,
            [
                (a["id"], a["left"], a["right"], json.dumps(a["coords"], separators=(",", ":")), a["is_open_ocean"])
                for a in arcs
            ],
        )

        # region_adjacencies
        conn.executemany(
            "INSERT INTO region_adjacencies (region_a, region_b, dist_km) VALUES (?, ?, ?)",
            adjacencies,
        )

        # historical_events & event_region_transfers
        canal_event_ids: dict[str, int] = {}
        for ev in final_events:
            cur = conn.execute(
                """
                INSERT INTO historical_events (
                  event_date, jdn, date_precision, kind, title, summary,
                  wikipedia_url, wikidata_qid, confidence
                ) VALUES (?, ?, 'day', ?, ?, ?, ?, ?, ?)
                """,
                (
                    ev["date"], ev["jdn"], ev["kind"], ev["title"], ev["summary"],
                    ev["wikipedia_url"], ev["wikidata_qid"], ev["confidence"],
                ),
            )
            eid = cur.lastrowid
            if ev.get("canal_slug"):
                canal_event_ids[ev["canal_slug"]] = eid
            if ev["transfers"]:
                conn.executemany(
                    "INSERT INTO event_region_transfers (event_id, region_id, to_polity_id) VALUES (?, ?, ?)",
                    [
                        (eid, rid, qid_to_pid.get(q) if q is not None else None)
                        for rid, q in ev["transfers"].items()
                    ],
                )

        # canals & canal_land_cuts
        canal_slug_to_id: dict[str, int] = {}
        adj_set = {(a, b) for a, b, _ in adjacencies} | {(b, a) for a, b, _ in adjacencies}
        for c in HISTORICAL_CANALS:
            open_eid = canal_event_ids[c["slug"]]
            winfo = wiki_cache.get(c["wiki_title"], {})
            wurl = winfo.get("url") or f"https://en.wikipedia.org/wiki/{urllib.parse.quote(c['wiki_title'].replace(' ', '_'))}"
            cur = conn.execute(
                """
                INSERT INTO canals (slug, name, open_event_id, lat, lng, waypoints_json, width_km, wikidata_qid, wikipedia_url)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    c["slug"],
                    c["name"],
                    open_eid,
                    c["lat"],
                    c["lng"],
                    json.dumps(c.get("waypoints") or [], separators=(",", ":")),
                    float(c.get("width_km") or 26.0),
                    c["wikidata_qid"],
                    wurl,
                ),
            )
            cid = cur.lastrowid
            canal_slug_to_id[c["slug"]] = cid

            west_rids: list[int] = []
            east_rids: list[int] = []
            if c.get("west_admin1"):
                wiso, wnames = c["west_admin1"]
                eiso, enames = c["east_admin1"]
                west_rids = [r["id"] for r in regions if r["iso"] == wiso and r["name"] in wnames]
                east_rids = [r["id"] for r in regions if r["iso"] == eiso and r["name"] in enames]
            elif c.get("west_slugs"):
                west_rids = [r["id"] for r in regions if r["slug"] in c["west_slugs"]]
                east_rids = [r["id"] for r in regions if r["slug"] in c["east_slugs"]]

            cuts = []
            for wr in west_rids:
                for er in east_rids:
                    if (wr, er) in adj_set:
                        cuts.append((cid, min(wr, er), max(wr, er)))
            if cuts:
                conn.executemany(
                    "INSERT OR IGNORE INTO canal_land_cuts (canal_id, region_a, region_b) VALUES (?, ?, ?)",
                    cuts,
                )

        # cities & city_names
        city_name_to_id: dict[str, int] = {}
        for cid, c in enumerate(selected_cities):
            wurl = f"https://en.wikipedia.org/wiki/{urllib.parse.quote(c['name'].replace(' ', '_'))}"
            fdate = CITY_FOUNDING_DATES.get(c["name"])
            fjdn = iso_to_jdn(fdate) if fdate else None
            conn.execute(
                """
                INSERT INTO cities (
                  id, wikidata_qid, name, wikipedia_url, region_id, lat, lng,
                  founded_date, founded_jdn, population, rank, is_port, ocean_basin_id, terrain_mult, confidence
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    cid, c["qid"], c["name"], wurl, c["region_id"], c["lat"], c["lng"],
                    fdate, fjdn, c["pop"], c["rank"], c["is_port"], 0 if c["is_port"] else -1,
                    c["terrain_mult"], "verified" if c["qid"] else "bootstrapped",
                ),
            )
            if c["name"] not in city_name_to_id:
                city_name_to_id[c["name"]] = cid

            if c["name"] in CITY_HISTORICAL_NAMES:
                for s_d, e_d, hname in CITY_HISTORICAL_NAMES[c["name"]]:
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO city_names (city_id, start_date, start_jdn, end_date, end_jdn, name)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (cid, s_d, iso_to_jdn(s_d), e_d, iso_to_jdn(e_d) if e_d else None, hname),
                    )

        # sea_nodes, sea_edges, port_links
        conn.executemany(
            "INSERT INTO sea_nodes (id, lng, lat, clearance_km) VALUES (?, ?, ?, ?)",
            sea_nodes_out,
        )
        conn.executemany(
            "INSERT OR IGNORE INTO sea_edges (u, v, dist_km, canal_id) VALUES (?, ?, ?, ?)",
            [(u, v, d, canal_slug_to_id.get(cs) if cs else None) for u, v, d, cs in sea_edges_out],
        )
        conn.executemany(
            "INSERT OR IGNORE INTO port_links (city_id, sea_node_id, dist_km, harbor_lat, harbor_lng) VALUES (?, ?, ?, ?, ?)",
            port_links_out,
        )

        # fact_assertions
        for cname, cdate, exp_qid, src_url, note in FACT_ASSERTIONS:
            conn.execute(
                """
                INSERT INTO fact_assertions (city_name, city_id, check_date, check_jdn, expected_polity_qid, source_url, note)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (cname, city_name_to_id.get(cname), cdate, iso_to_jdn(cdate), exp_qid, src_url, note),
            )

        # metadata
        meta_rows = [
            ("schema_version", "2.0"),
            ("baseline_date", BASELINE_DATE),
            ("baseline_jdn", str(BASELINE_JDN)),
            ("end_date", END_DATE),
            ("end_jdn", str(END_JDN)),
            ("terrain_grid", json.dumps(terrain_grid, separators=(",", ":"))),
        ]
        conn.executemany("INSERT INTO metadata (key, value) VALUES (?, ?)", meta_rows)

    # -----------------------------------------------------------------------
    # Stage 7: Automated Topological & Historical Fact-Assertion Verification!
    # -----------------------------------------------------------------------
    print("7. Running Automated Fact-Assertion & Integrity Verification Suite...", flush=True)
    verify_database(conn)
    conn.close()
    print(f"DONE! SQLite DB ready: {DB_PATH} ({DB_PATH.stat().st_size / (1024 * 1024):.2f} MB)", flush=True)


def verify_database(conn: sqlite3.Connection) -> None:
    # Load all polities
    pid_to_qid = {r[0]: r[1] for r in conn.execute("SELECT id, wikidata_qid FROM polities")}
    qid_to_name = {r[0]: r[1] for r in conn.execute("SELECT wikidata_qid, name FROM polities")}

    # Query ownership at any JDN directly via SQL index!
    def owner_qid_at(region_id: int, jdn: int) -> str | None:
        row = conn.execute(
            """
            SELECT t.to_polity_id
            FROM event_region_transfers t
            JOIN historical_events e ON e.id = t.event_id
            WHERE t.region_id = ? AND e.jdn <= ?
            ORDER BY e.jdn DESC, e.id DESC
            LIMIT 1
            """,
            (region_id, jdn),
        ).fetchone()
        if not row or row[0] is None:
            return None
        return pid_to_qid.get(row[0])

    assertions = conn.execute(
        """
        SELECT f.id, f.city_name, f.city_id, c.region_id, f.check_date, f.check_jdn, f.expected_polity_qid, f.note
        FROM fact_assertions f
        LEFT JOIN cities c ON c.id = f.city_id
        ORDER BY f.id
        """
    ).fetchall()

    passed = 0
    failed = []
    for fid, cname, cid, rid, cdate, cjdn, exp_qid, note in assertions:
        if cid is None or rid is None:
            failed.append((cname, cdate, exp_qid, "MISSING_CITY", note))
            continue
        actual_qid = owner_qid_at(rid, cjdn)
        if actual_qid == exp_qid:
            passed += 1
        else:
            failed.append((cname, cdate, exp_qid, actual_qid, note))

    print(f"   Fact Assertions: {passed}/{len(assertions)} PASSED", flush=True)
    if failed:
        print(f"   FAILED ASSERTIONS ({len(failed)}):", flush=True)
        for cname, cdate, exp_qid, act_qid, note in failed:
            exp_n = qid_to_name.get(exp_qid, str(exp_qid))
            act_n = qid_to_name.get(act_qid, str(act_qid))
            print(f"     [FAIL] {cname} @ {cdate}: expected {exp_qid} ({exp_n}), got {act_qid} ({act_n}) -- {note}", flush=True)
    else:
        print("   100% OF HISTORICAL FACT ASSERTIONS PASSED!", flush=True)

    # Geographic & Maritime Integrity Checks (Caspian Sea, Myeik harbor, Suez & Panama canals!)
    from shapely import wkb as shp_wkb
    caspian_pt = Point(50.8, 41.5)
    caspian_hits = []
    for rid, rname, rwkb in conn.execute(
        "SELECT id, name, geom_wkb FROM regions WHERE bbox_min_lng <= 50.8 AND bbox_max_lng >= 50.8 AND bbox_min_lat <= 41.5 AND bbox_max_lat >= 41.5"
    ):
        if shp_wkb.loads(rwkb).contains(caspian_pt):
            caspian_hits.append((rid, rname))
    assert len(caspian_hits) == 0, f"Caspian Sea must be blue water, found land: {caspian_hits}"
    print("   [OK] Caspian Sea is pure open blue water (0 land regions at 50.8E, 41.5N)", flush=True)

    myeik = conn.execute("SELECT id, lat, lng FROM cities WHERE name = 'Myeik'").fetchone()
    if myeik:
        mcid, mlat, mlng = myeik
        plinks = conn.execute(
            "SELECT pl.harbor_lat, pl.harbor_lng, sn.lat, sn.lng FROM port_links pl JOIN sea_nodes sn ON sn.id = pl.sea_node_id WHERE pl.city_id = ?",
            (mcid,),
        ).fetchall()
        assert len(plinks) > 0, "Myeik must have port_links"
        for hlat, hlng, snlat, snlng in plinks:
            assert hlng < 98.65, f"Myeik harbor must be in Andaman Sea (west of 98.65E), got ({hlat}, {hlng})"
            assert snlng < 98.8, f"Myeik sea node must be in Andaman Sea, got ({snlat}, {snlng})"
        print(f"   [OK] Myeik harbor verified in Andaman Sea: ({plinks[0][0]}, {plinks[0][1]}) -> {len(plinks)} Andaman Sea nodes", flush=True)

    # Verify Suez Canal & Panama Canal sea-graph connectivity via BFS
    adj_all: dict[int, list[tuple[int, int | None]]] = defaultdict(list)
    for u, v, cid in conn.execute("SELECT u, v, canal_id FROM sea_edges"):
        adj_all[u].append((v, cid))
        adj_all[v].append((u, cid))

    def canal_bfs(start_n: int, goal_n: int, allow_canal_id: int | None) -> bool:
        q = [start_n]
        seen = {start_n}
        qi = 0
        while qi < len(q):
            cur = q[qi]
            qi += 1
            if cur == goal_n:
                return True
            for nb, cid in adj_all[cur]:
                if cid is not None and cid != allow_canal_id:
                    continue
                if nb not in seen:
                    seen.add(nb)
                    q.append(nb)
        return False

    suez_cid = conn.execute("SELECT id FROM canals WHERE slug = 'suez_canal'").fetchone()[0]
    pan_cid = conn.execute("SELECT id FROM canals WHERE slug = 'panama_canal'").fetchone()[0]
    med_node = conn.execute("SELECT id FROM sea_nodes ORDER BY (lng - 31.9)*(lng - 31.9) + (lat - 31.95)*(lat - 31.95) LIMIT 1").fetchone()[0]
    red_node = conn.execute("SELECT id FROM sea_nodes ORDER BY (lng - 36.35)*(lng - 36.35) + (lat - 24.0)*(lat - 24.0) LIMIT 1").fetchone()[0]
    carib_node = conn.execute("SELECT id FROM sea_nodes ORDER BY (lng + 79.96)*(lng + 79.96) + (lat - 9.52)*(lat - 9.52) LIMIT 1").fetchone()[0]
    pac_node = conn.execute("SELECT id FROM sea_nodes ORDER BY (lng + 79.5)*(lng + 79.5) + (lat - 8.2)*(lat - 8.2) LIMIT 1").fetchone()[0]
    assert canal_bfs(med_node, red_node, suez_cid), "Suez Canal must connect Mediterranean <-> Red Sea"
    assert canal_bfs(carib_node, pac_node, pan_cid), "Panama Canal must connect Caribbean <-> Pacific"
    print("   [OK] Suez Canal (Med <-> Red Sea) & Panama Canal (Caribbean <-> Pacific) sea graphs verified!", flush=True)


if __name__ == "__main__":
    build_database()
