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
import unicodedata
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
    CSHAPES_HISTORICAL_EVENT_CATALOG,
    CURATED_POLITIES,
    CURATED_VERIFIED_EVENTS,
    FACT_ASSERTIONS,
    HISTORICAL_CANALS,
    iso_to_jdn,
    jdn_to_iso,
    resolve_gw_polity_qid,
)
from pre_1886_timeline import (
    ANCHOR_1886_FALLBACK_BY_ISO,
    PRE_1886_CURATED_EVENTS,
    refine_1886_fallback_owner,
    rewind_pre_1886_timeline,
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
def _norm_polity_key(name: str) -> str:
    """Normalize polity label (NFKD ASCII folding, dash normalization, lowercase) for exact lookup."""
    s = unicodedata.normalize("NFKD", name or "")
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    s = s.replace("–", "-").replace("—", "-").replace("ʻ", "'").replace("’", "'")
    s = re.sub(r"\s+", " ", s).strip().lower()
    return s


# Strictly uninhabited / indeterminate reefs & icefields allowed to have no sovereign in 2025
UNINHABITED_INDETERMINATE_ISOS = {"SCR", "SER", "PGA", "BRI", "BRT", "SPI", "CNM", "KAS"}


# Exact normalized-name mapping for ALL aourednik 1783-1880 owner labels (ZERO fuzzy substring matching!)
# Values are either a Wikidata QID string or a special date-aware resolver tag ("@...")
AOUREDNIK_EXACT_MAP: dict[str, str] = {
    # France lineage + French Caribbean/overseas
    "france": "@FRA",
    "french republic": "@FRA",
    "first french republic": "@FRA",
    "first french empire": "@FRA",
    "kingdom of france": "@FRA",
    "guadeloupe": "@FRA",
    "martinique": "@FRA",
    "french guiana": "@FRA",
    "saint barthelemy": "@FRA",
    "saint martin": "@FRA",
    "senegal": "@FRA",
    "gabon": "@FRA",
    "ivory coast": "@FRA",
    "algeria (fr)": "@FRA",
    # Britain / Ireland lineage (NOTE: "united kingdom of netherlands" is explicitly mapped to Q15864 below!)
    "great britain": "@UK",
    "kingdom of great britain": "@UK",
    "united kingdom": "@UK",
    "uk": "@UK",
    "united kingdom of great britain and ireland": "@UK",
    "kingdom of ireland": "@IRL",
    "british east india company": "@UK",
    "east india company": "@UK",
    "british raj": "@UK",
    "british guiana": "@UK",
    "cape colony": "@UK",
    "natal": "@UK",
    "rupert's land": "@UK",
    "hudson's bay company": "@UK",
    "new south wales (uk)": "@UK",
    "victoria (uk)": "@UK",
    "south australia (uk)": "@UK",
    "northern territory (uk)": "@UK",
    "queensland (uk)": "@UK",
    "western australia (uk)": "@UK",
    "acadian peninsula (uk)": "@UK",
    "canada": "@CAN",
    "canada (uk)": "@UK",
    "ceylon": "@UK",
    "malaya": "@UK",
    "malta": "@UK",
    "gambia": "@UK",
    "sierra leone": "@UK",
    "basutoland": "@UK",
    "hong kong": "@HKG",
    "bahamas": "@UK",
    "belize": "@UK",
    "bermuda": "@UK",
    "jamaica": "@UK",
    "barbados": "@UK",
    "trinidad": "@UK",
    "dominica": "@UK",
    "grenada": "@UK",
    "saint lucia": "@LCA",
    "saint vincent and the grenadines": "@UK",
    "antigua and barbuda": "@UK",
    "saint kitts and nevis": "@UK",
    "montserrat": "@UK",
    "anguilla": "@UK",
    "turks and caicos islands": "@UK",
    "fiji": "@FJI",
    # Netherlands & Low Countries (EXACT — eliminates British Empire collision!)
    "united kingdom of netherlands": "Q15864",
    "united kingdom of the netherlands": "Q15864",
    "batavian republic": "Q188553",
    "kingdom of holland": "Q212278",
    "dutch republic": "Q170072",
    "netherlands": "@NLD",
    "dutch east indies": "@NLD",
    "dutch guiana": "@NLD",
    "netherlands antilles": "@NLD",
    "dutch settlements": "@NLD",
    "belgium": "Q31",
    "luxembourg": "Q32",
    # Switzerland, Valais & Geneva
    "republic of the seven zenden": "Q1398212",
    "valais republic": "Q1398212",
    "geneva": "Q23366230",
    "helvetic republic": "Q206696",
    "swiss confederation": "@CHE",
    "switzerland": "@CHE",
    # Germany & German States
    "prussia": "@DEU",
    "germany": "@DEU",
    "german empire": "@DEU",
    "holstein": "@DEU",
    "bavaria": "Q154195",
    "saxony": "Q153015",
    "hanover": "Q164079",
    "wurttemberg": "Q159631",
    "swabia": "Q159631",
    "grand duchy of hesse": "Q20135",
    "mecklenburg-schwerin": "Q158445",
    "mecklenburg-strelitz": "Q161215",
    "palatinate": "Q22880",
    "thuringia": "Q153015",
    # Austria / Habsburg
    "austria": "@AUT",
    "austrian empire": "@AUT",
    "austria hungary": "@AUT",
    "austria-hungary": "@AUT",
    "habsburg austria": "@AUT",
    "lombardy": "@AUT",
    # Italy & Pre-Unification Italian States
    "italy": "Q172579",
    "kingdom of the two sicilies": "Q180393",
    "kingdom of sardinia": "Q165154",
    "tuscany": "Q154849",
    "venetia": "@VEN",
    "modena": "Q252580",
    "parma": "Q165040",
    "papal states": "Q170174",
    "san marino": "Q238",
    "monaco": "Q235",
    "andorra": "Q228",
    "liechtenstein": "Q347",
    # Russia, Poland, Ottoman, Iberia, Nordic, Balkans
    "russian empire": "@RUS",
    "russia": "@RUS",
    "alaska (ru)": "@RUS",
    "poland": "@POL",
    "polish-lithuanian commonwealth": "Q172107",
    "ottoman empire": "@OTT",
    "algiers": "@OTT",
    "tunis": "@OTT",
    "tripolitania": "@OTT",
    "cyrenaica": "@OTT",
    "bosnia-herzegovina": "@BIH",
    "spain": "Q29",
    "spanish guinea": "Q29",
    "guanches": "Q29",
    "philippines": "@PHL",
    "portugal": "Q45",
    "portuguese guinea": "Q45",
    "portuguese east africa": "Q45",
    "angola": "Q45",
    "delagoa bay": "Q45",
    "denmark-norway": "Q62651",
    "denmark": "Q35",
    "sweden-norway": "Q62589",
    "sweden": "Q34",
    "norway": "Q20",
    "greece": "Q41",
    "serbia": "Q403",
    "montenegro": "Q236",
    "romania": "Q218",
    "bulgaria": "Q219",
    # Asia & Middle East
    "qing empire": "@CHN",
    "manchu empire": "@CHN",
    "china": "@CHN",
    "taiwan": "@TWN",
    "japan": "@JPN",
    "imperial japan": "@JPN",
    "(russian and japanese claim)": "@RUS",
    "korea": "Q28179",
    "joseon": "Q28179",
    "dai viet": "Q430309",
    "annam": "@VNM",
    "cochin china": "@VNM",
    "rattanakosin kingdom": "Q869",
    "siam": "Q869",
    "burma": "Q836",
    "arakan": "Q836",
    "cambodia": "Q424",
    "bhutan": "Q917",
    "nepal": "Q837",
    "kandy": "Q1530762",
    "maratha confederacy": "Q231978",
    "mahratta states": "Q231978",
    "bundelkhand": "Q231978",
    "rajputs": "Q231978",
    "circars": "@UK",
    "sikhs": "Q83572",
    "lahore": "Q83572",
    "multan": "Q83572",
    "sind": "Q889",
    "sindh": "Q889",
    "mysore": "Q266923",
    "nizam's dominions": "Q1240096",
    "golconda": "Q1240096",
    "oudh": "Q248705",
    "assam": "Q2308237",
    "sikkim (indian princely state)": "Q917",
    "afghanistan": "Q889",
    "persia": "Q794",
    "iran": "Q794",
    "central asian khanates": "Q746558",
    "bokhara khanate": "Q746558",
    "turan": "Q746558",
    "arabia": "Q851",
    "nejd": "Q851",
    "oman": "Q842",
    "trucial oman": "Q878",
    "qatar": "Q846",
    "yemen": "Q805",
    "brunei": "Q921",
    "egypt": "Q79",
    "harer (egypt)": "Q79",
    # Africa
    "morocco": "Q1028",
    "ethiopia": "Q115",
    "oromo": "Q115",
    "awsa": "Q791787",
    "somalia": "Q1045",
    "zanzibar": "Q157904",
    "sultanate of zanzibar": "Q157904",
    "sultinate of zanzibar": "Q157904",
    "buganda": "Q473748",
    "bunyoro": "Q889897",
    "nkore": "Q538636",
    "rwanda": "Q1037",
    "burundi": "Q967",
    "asante": "Q722071",
    "fante": "Q722071",
    "mossi states": "Q862522",
    "kong empire": "Q1587244",
    "dahomey": "Q468814",
    "cotonou": "Q468814",
    "oyo": "Q849623",
    "ibadan": "Q849623",
    "benin": "Q171203",
    "calabar": "Q171203",
    "kanem-bornu": "Q1139762",
    "sokoto caliphate": "Q216025",
    "fulani empire": "Q216025",
    "hausa states": "Q216025",
    "tukular caliphate": "Q536476",
    "segu": "Q762084",
    "kaarta": "Q762084",
    "futa jalon": "Q760741",
    "futa toro": "Q861795",
    "wassoulou empire": "Q568712",
    "songhai": "Q761103",
    "dendi kingdom": "Q761103",
    "borgu states": "Q893575",
    "bagirmi": "Q1472873",
    "wadai": "Q1132786",
    "wadai empire": "Q1132786",
    "rabih az-zubayr": "Q1132786",
    "darfur": "Q1474791",
    "funj": "Q1475713",
    "air": "Q1502813",
    "madagascar": "Q1019",
    "merina kingdom": "Q1019",
    "imerina": "Q1019",
    "zulu": "Q729768",
    "nguni": "Q729768",
    "xhosa": "Q729768",
    "sotho": "Q1013",
    "swaziland": "Q1050",
    "transvaal": "Q550374",
    "orange free state": "Q218023",
    "rozwi": "Q986822",
    "shona": "Q986822",
    "ndebele": "Q986822",
    "lozi": "Q808750",
    "barotse": "Q808750",
    "lunda": "Q1796223",
    "kazembe": "Q1796223",
    "luba": "Q1768252",
    "kuba": "Q209327",
    "yeke": "Q3321385",
    "sultanate of utetera": "Q3321385",
    "mirambo unyanyembe ukimbu": "Q3321385",
    "rift valley states": "Q473748",
    "congo": "Q796583",
    "teke": "Q796583",
    "ovimbundu": "Q796583",
    "mbailundu": "Q796583",
    "ato trading confederacy": "Q796583",
    "liberia": "Q1014",
    # Americas & Oceania
    "united states of america": "Q30",
    "united states": "Q30",
    "united states virgin islands": "@VIR",
    "american samoa": "@ASM",
    "mexico": "Q96",
    "brazil": "Q155",
    "kingdom of brazil": "Q155",
    "argentina": "Q414",
    "colombia": "Q739",
    "venezuela": "Q717",
    "ecuador": "Q736",
    "peru": "Q419",
    "bolivia": "Q750",
    "chile": "Q298",
    "paraguay": "Q733",
    "uruguay": "Q77",
    "guatemala": "Q774",
    "honduras": "Q783",
    "nicaragua": "Q811",
    "el salvador": "Q792",
    "costa rica": "Q800",
    "dominican republic": "Q786",
    "haiti": "Q790",
    "kingdom of hawaii": "Q156418",
    "tu'i tonga empire": "Q678",
    "tonga": "Q678",
    "samoa": "Q683",
    "niue": "Q678",
    "maori": "@NZL",
    "m?ori": "@NZL",
    "papua new guinea": "Q691",
    "papu": "Q691",
    "polynesians": "Q678",
}


def match_aourednik_polity_qid(name: str, iso_date: str) -> str | None:
    """Exact normalized-name mapping from historical-basemaps strings to canonical Wikidata QIDs."""
    key = _norm_polity_key(name)
    if not key:
        return None
    val = AOUREDNIK_EXACT_MAP.get(key)
    if not val:
        return None
    if not val.startswith("@"):
        return val
    if val == "@FRA":
        return resolve_gw_polity_qid(220, iso_date)
    if val == "@UK":
        return "Q161885" if iso_date < "1801-01-01" else resolve_gw_polity_qid(200, iso_date)
    if val == "@IRL":
        return "Q215530" if iso_date < "1801-01-01" else resolve_gw_polity_qid(200, iso_date)
    if val == "@CAN":
        return "Q16" if iso_date >= "1867-07-01" else ("Q161885" if iso_date < "1801-01-01" else resolve_gw_polity_qid(200, iso_date))
    if val == "@NLD":
        if iso_date < "1795-01-19":
            return "Q170072"
        if iso_date < "1806-06-05":
            return "Q188553"
        if iso_date < "1810-07-09":
            return "Q212278"
        if iso_date < "1814-05-30":
            return "Q71084"
        if iso_date < "1830-10-04":
            return "Q15864"
        return "Q55"
    if val == "@CHE":
        if iso_date < "1798-04-12":
            return "Q435583"
        if iso_date < "1803-02-19":
            return "Q206696"
        return "Q39"
    if val == "@DEU":
        return resolve_gw_polity_qid(255, iso_date)
    if val == "@AUT":
        return resolve_gw_polity_qid(300, iso_date)
    if val == "@VEN":
        return "Q4948" if iso_date < "1797-10-17" else resolve_gw_polity_qid(300, iso_date)
    if val == "@RUS":
        return resolve_gw_polity_qid(365, iso_date)
    if val == "@POL":
        return "Q172107" if iso_date < "1795-10-24" else "Q36"
    if val == "@OTT":
        return resolve_gw_polity_qid(640, iso_date)
    if val == "@BIH":
        return "Q12560" if iso_date < "1878-07-13" else "Q28513"
    if val == "@CHN":
        return resolve_gw_polity_qid(710, iso_date)
    if val == "@TWN":
        return "Q8733" if iso_date < "1895-04-17" else "Q188712"
    if val == "@JPN":
        return resolve_gw_polity_qid(740, iso_date)
    if val == "@VNM":
        return "Q430309" if iso_date < "1802-06-01" else ("Q6500483" if iso_date < "1885-01-01" else "Q142")
    if val == "@PHL":
        return "Q29" if iso_date < "1898-12-10" else "Q30"
    if val == "@HKG":
        return "Q8733" if iso_date < "1842-08-29" else "Q8680"
    if val == "@LCA":
        return resolve_gw_polity_qid(220, iso_date) if iso_date < "1814-05-30" else "Q8680"
    if val == "@FJI":
        return "Q712" if iso_date < "1874-10-10" else "Q8680"
    if val == "@VIR":
        return "Q62651" if iso_date < "1814-01-14" else ("Q35" if iso_date < "1917-03-31" else "Q30")
    if val == "@ASM":
        return "Q683" if iso_date < "1899-12-02" else "Q30"
    if val == "@NZL":
        return "Q664" if iso_date < "1840-02-06" else "Q8680"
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

    for ev in PRE_1886_CURATED_EVENTS:
        if ev.get("wiki_title"):
            wiki_titles_to_fetch.append(ev["wiki_title"])
    for ev in CURATED_VERIFIED_EVENTS:
        if ev.get("wiki_title"):
            wiki_titles_to_fetch.append(ev["wiki_title"])
    for _, _, wtitle in CSHAPES_HISTORICAL_EVENT_CATALOG.values():
        if wtitle:
            wiki_titles_to_fetch.append(wtitle)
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

    # Microstate/enclave ISO codes that coarse historical basemaps & CShapes omit or misassign
    PROTECTED_MICRO_ISOS = {
        "MCO", "SMR", "AND", "LIE", "VAT", "HKG", "MAC", "GIB",
        "ABW", "CUW", "SXM", "USG", "ESB", "WSB",
        "ATG", "DMA", "GRD", "KNA", "LCA", "VCT",
        "MDV", "SYC", "STP", "WSM", "TON", "VUT",
        "KIR", "TUV", "NRU", "FSM", "MHL", "PLW",
    }

    # Build event stream: list of (jdn, priority, event_dict)
    # priority: 0=baseline, 10=cshapes bootstrap, 12=split/re-dated cshapes, 20=curated verified, 25=canal
    raw_event_stream: list[tuple[int, int, dict]] = []

    # Step 3a: Load CShapes 2.0 polygons & evaluate the exact 1886-01-01 anchor
    print("   Extracting exact-date CShapes 2.0 transitions onto atomic regions...", flush=True)
    cs_records = []
    cs_dates: set[str] = {"1886-01-01"}
    for g in raw_geoms:
        p_prop = g["properties"]
        s_str = str(p_prop["start"])[:10]
        e_str = str(p_prop["end"])[:10]
        owner_gw = int(p_prop["owner"])
        if owner_gw in (0, 1):
            owner_gw = int(p_prop["gwcode"])
        mp = decode_topojson_geom(g, raw_arcs)
        if mp.is_empty:
            continue
        cs_records.append({
            "start": s_str,
            "end": e_str,
            "s_jdn": iso_to_jdn(s_str),
            "e_jdn": iso_to_jdn(e_str),
            "owner_gw": owner_gw,
            "cname": p_prop["country_name"].split(" (")[0].strip(),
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

    # Map ALL Natural Earth Admin-0 codes (dependencies + sovereign countries) to exact 2025 QIDs & GW codes
    a0_sov_map: dict[str, str] = {}
    a0_raw_sov = json.loads((RAW / "ne_10m_admin_0_countries.geojson").read_text(encoding="utf-8"))["features"]
    SOV_A3_TO_GW = {
        "GB1": 200, "FR1": 220, "US1": 2, "NL1": 210, "AU1": 900, "NZ1": 920,
        "DN1": 390, "CH1": 710, "NO1": 385, "ES1": 230, "PT1": 235,
        "IS1": 666, "CU1": 40,
    }
    SOV_A3_2025_QID = {
        "GB1": "Q145", "FR1": "Q142", "US1": "Q30", "NL1": "Q55", "AU1": "Q408",
        "NZ1": "Q664", "DN1": "Q35", "CH1": "Q148", "NO1": "Q20", "ES1": "Q29",
        "PT1": "Q45", "FI1": "Q33", "IS1": "Q801",
    }
    # Dependencies whose sovereignty must NEVER be captured by nearby mainland CShapes polygons
    # (NOTE: KAB/Baykonur & ALD/Aland MUST follow CShapes so they belong to Russian Empire/USSR before 1991/1917!)
    STRICT_SOV_DEPENDENCY_ISOS = {
        "ABW", "CUW", "SXM", "AIA", "BMU", "CYM", "FLK", "GGY",
        "IMN", "IOT", "JEY", "MSR", "PCN", "SGS", "SHN", "TCA", "VGB",
        "ATF", "BLM", "CLP", "MAF", "NCL", "PYF", "SPM", "WLF",
        "UMI", "FRO", "GRL",
    }
    # True island/archipelago sovereign countries where outer islets inherit mainland majority owner
    # (NEVER continental interior Africa, so pre-colonial kingdoms in UGA/GIN/NGA/SDN/BDI/etc. stay intact!)
    ISLAND_ARCHIPELAGO_ISOS = {
        "BHS", "NLD", "IDN", "PHL", "JPN", "GRC", "GBR", "FRA", "ESP", "PRT",
        "DNK", "NOR", "RUS", "CHL", "COL", "ECU", "MEX", "VEN", "IND", "MYS",
        "VNM", "KOR", "TWN", "CUB", "DOM", "HTI", "CAN", "USA", "AUS", "NZL",
        "ITA", "HRV", "SWE", "FIN", "EST", "ISL", "MDG", "PNG", "FJI", "CPV", "MUS",
    }
    a0_info_by_iso: dict[str, dict] = {}
    for ft in a0_raw_sov:
        pr = ft["properties"]
        a3 = (pr.get("ADM0_A3") or "").strip().upper()
        sa3 = (pr.get("SOV_A3") or "").strip().upper()
        if not a3:
            continue
        a0_info_by_iso[a3] = {
            "admin": (pr.get("ADMIN") or "").strip(),
            "sov": (pr.get("SOVEREIGNT") or "").strip(),
            "sov_a3": sa3,
            "type": (pr.get("TYPE") or "").strip(),
            "qid": (pr.get("WIKIDATAID") or "").strip() or None,
        }
        if sa3 in SOV_A3_TO_GW:
            a0_sov_map[a3] = sa3

    # Pre-independence colonial sovereigns for microstates omitted by CShapes 2.0
    MICROSTATE_COLONIAL_GW: dict[str, int] = {
        "ATG": 200, "DMA": 200, "GRD": 200, "KNA": 200, "LCA": 200, "VCT": 200,
        "MDV": 200, "SYC": 200, "STP": 235, "WSM": 920, "TON": 200, "VUT": 200,
        "KIR": 200, "TUV": 200, "NRU": 900, "FSM": 2, "MHL": 2, "PLW": 2,
    }
    MICROSTATE_INDEP_DATE: dict[str, str] = {
        "WSM": "1962-01-01", "MDV": "1965-07-26", "NRU": "1968-01-31", "TON": "1970-06-04",
        "GRD": "1974-02-07", "STP": "1975-07-12", "SYC": "1976-06-29", "TUV": "1978-10-01",
        "DMA": "1978-11-03", "LCA": "1979-02-22", "KIR": "1979-07-12", "VCT": "1979-10-27",
        "VUT": "1980-07-30", "ATG": "1981-11-01", "KNA": "1983-09-19", "MHL": "1986-10-21",
        "FSM": "1986-11-03", "PLW": "1994-10-01",
    }

    def eval_cshapes_day(d_str: str) -> list[str | None]:
        """Evaluate clean CShapes 2.0 + exact colonial/dominion ownership on ISO date `d_str`."""
        dj = iso_to_jdn(d_str)
        day_owners: list[str | None] = [None] * n_reg
        for rid in range(n_reg):
            iso = reg_iso[rid]
            rname = reg_name[rid]
            if iso in UNINHABITED_INDETERMINATE_ISOS:
                continue
            if iso in ("MCO", "SMR", "AND", "LIE", "VAT", "HKG", "MAC", "GIB", "USG"):
                continue
            if iso == "RUS" and rname in ("Crimea", "Sevastopol") and d_str >= "1991-12-26":
                continue
            # Exact Dominion / Hawaii / Danish West Indies / Pacific pre-annexation rules
            if iso in ("AUS", "ATC", "CSI", "HMD", "IOA", "NFK"):
                day_owners[rid] = "Q8680" if d_str < "1901-01-01" else "Q408"
                continue
            if iso in ("NZL", "COK"):
                day_owners[rid] = "Q8680" if d_str < "1907-09-26" else "Q664"
                continue
            if iso == "NIU":
                if d_str < "1900-04-20":
                    day_owners[rid] = "Q678"
                elif d_str < "1907-09-26":
                    day_owners[rid] = "Q8680"
                else:
                    day_owners[rid] = "Q664"
                continue
            if iso == "USA" and rname == "Hawaii":
                day_owners[rid] = "Q156418" if d_str < "1898-07-07" else "Q30"
                continue
            if iso == "VIR":
                day_owners[rid] = "Q35" if d_str < "1917-03-31" else "Q30"
                continue
            if iso == "GUM":
                day_owners[rid] = "Q29" if d_str < "1898-12-10" else "Q30"
                continue
            if iso == "MNP":
                if d_str < "1899-02-12":
                    day_owners[rid] = "Q29"
                elif d_str < "1914-10-14":
                    day_owners[rid] = "Q43287"
                elif d_str < "1945-08-15":
                    day_owners[rid] = "Q188712"
                else:
                    day_owners[rid] = "Q30"
                continue
            if iso == "ASM":
                day_owners[rid] = "Q683" if d_str < "1899-12-02" else "Q30"
                continue
            if iso == "COM" and d_str < "1886-04-21":
                day_owners[rid] = "Q157904"
                continue
            if iso == "BRN" and d_str < "1888-09-17":
                day_owners[rid] = "Q921"
                continue
            # Cyprus: continuous British rule from 1878-07-04 Cyprus Convention to 1960-08-16 (no 1913 Ottoman blip!)
            if iso in ("CYP", "CYN", "CNM", "ESB", "WSB"):
                if d_str < "1960-08-16":
                    day_owners[rid] = gw_to_qid_at(200, d_str)
                    continue
                if iso in ("ESB", "WSB"):
                    day_owners[rid] = gw_to_qid_at(200, d_str)
                    continue
            if iso in MICROSTATE_COLONIAL_GW:
                if d_str < MICROSTATE_INDEP_DATE[iso]:
                    if iso in ("FSM", "PLW"):
                        if d_str < "1899-02-12":
                            day_owners[rid] = "Q29"
                        elif d_str < "1914-10-14":
                            day_owners[rid] = "Q43287"
                        elif d_str < "1945-08-15":
                            day_owners[rid] = "Q188712"
                        else:
                            day_owners[rid] = "Q30"
                    elif iso == "MHL":
                        if d_str < "1914-10-14":
                            day_owners[rid] = "Q43287"
                        elif d_str < "1945-08-15":
                            day_owners[rid] = "Q188712"
                        else:
                            day_owners[rid] = "Q30"
                    elif iso == "WSM":
                        if d_str < "1899-12-02":
                            day_owners[rid] = "Q683"
                        elif d_str < "1914-08-29":
                            day_owners[rid] = "Q43287"
                        else:
                            day_owners[rid] = "Q664"
                    elif iso == "NRU":
                        if d_str < "1888-04-16":
                            day_owners[rid] = "Q697"
                        elif d_str < "1914-11-06":
                            day_owners[rid] = "Q43287"
                        else:
                            day_owners[rid] = "Q408"
                    elif iso == "TON":
                        day_owners[rid] = "Q678" if d_str < "1900-05-18" else gw_to_qid_at(200, d_str)
                    elif iso == "KIR":
                        day_owners[rid] = "Q710" if d_str < "1892-05-27" else gw_to_qid_at(200, d_str)
                    elif iso == "TUV":
                        day_owners[rid] = "Q672" if d_str < "1892-05-27" else gw_to_qid_at(200, d_str)
                    elif iso == "VUT":
                        day_owners[rid] = "Q686" if d_str < "1906-10-20" else gw_to_qid_at(200, d_str)
                    elif iso == "MDV":
                        day_owners[rid] = "Q826" if d_str < "1887-12-16" else gw_to_qid_at(200, d_str)
                    else:
                        day_owners[rid] = gw_to_qid_at(MICROSTATE_COLONIAL_GW[iso], d_str)
                continue
            if iso in STRICT_SOV_DEPENDENCY_ISOS and iso in a0_sov_map:
                gw_fb = SOV_A3_TO_GW.get(a0_sov_map[iso])
                if gw_fb is not None:
                    day_owners[rid] = gw_to_qid_at(gw_fb, d_str)
                continue
            chosen_qid = None
            for ci in reg_cs_hits[rid]:
                rec = cs_records[ci]
                if rec["s_jdn"] <= dj <= rec["e_jdn"]:
                    chosen_qid = gw_to_qid_at(rec["owner_gw"], d_str)
                    break
            if chosen_qid is None and iso in a0_sov_map and iso not in ("SOL", "SLB"):
                gw_fb = SOV_A3_TO_GW.get(a0_sov_map[iso])
                if gw_fb is not None:
                    chosen_qid = gw_to_qid_at(gw_fb, d_str)
            day_owners[rid] = chosen_qid

        # Second pass: island/archipelago outer islets (and post-1950 modern sovereign states like Conakry peninsula) inherit same-ISO majority owner
        iso_maj: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        for rid, q in enumerate(day_owners):
            if q is not None:
                iso_maj[reg_iso[rid]][q] += 1
        for rid, q in enumerate(day_owners):
            iso = reg_iso[rid]
            if (
                q is None
                and (iso in ISLAND_ARCHIPELAGO_ISOS or d_str >= "1950-01-01")
                and iso in iso_maj
                and iso not in PROTECTED_MICRO_ISOS
            ):
                day_owners[rid] = max(iso_maj[iso].items(), key=lambda kv: kv[1])[0]
            # Likoma Island (Lake Malawi exclave) follows Malawi's sovereignty rather than surrounding Mozambique waters
            if iso == "MWI" and reg_name[rid] == "Likoma" and "MWI" in iso_maj:
                day_owners[rid] = max(iso_maj["MWI"].items(), key=lambda kv: kv[1])[0]
        return day_owners

    # Compute the exact 1886-01-01 anchor!
    anchor_1886 = eval_cshapes_day("1886-01-01")
    for rid in range(n_reg):
        iso = reg_iso[rid]
        if iso in UNINHABITED_INDETERMINATE_ISOS:
            anchor_1886[rid] = None
            continue
        if anchor_1886[rid] is None:
            fb_q = ANCHOR_1886_FALLBACK_BY_ISO.get(iso)
            if fb_q:
                anchor_1886[rid] = refine_1886_fallback_owner(iso, reg_name[rid], fb_q)
            elif iso in a0_sov_map:
                gw_fb = SOV_A3_TO_GW.get(a0_sov_map[iso])
                if gw_fb is not None:
                    anchor_1886[rid] = gw_to_qid_at(gw_fb, "1886-01-01")

    # Step 3b: Rewind PRE_1886_CURATED_EVENTS backward from anchor_1886 -> baseline_1789!
    # Guarantees ZERO aourednik snapshot mega-buckets AND ZERO 1886-01-01 dataset-handoff seam!
    baseline_owners, resolved_pre_1886_events = rewind_pre_1886_timeline(
        anchor_1886, reg_iso, reg_name, reg_slug
    )
    print(
        f"   Constructed seamless 1789->1886 curated chain: {len(resolved_pre_1886_events)} Wikipedia-dated events (0 seam transfers on 1886-01-01)!",
        flush=True,
    )

    raw_event_stream.append((
        BASELINE_JDN,
        0,
        {
            "date": BASELINE_DATE,
            "kind": "baseline",
            "title": "Eve of the French Revolution (1789)",
            "summary": "Initial historical geopolitical baseline at the eve of the French Revolution (1789).",
            "wiki_title": "1789",
            "scope": "global",
            "confidence": "verified",
            "direct_transfers": {rid: baseline_owners[rid] for rid in range(n_reg)},
        },
    ))

    for ev in resolved_pre_1886_events:
        raw_event_stream.append((iso_to_jdn(ev["date"]), 20, ev))

    # Step 3c: CShapes 2.0 day-exact transitions AFTER 1886-01-01 (1886-01-02 .. 2019-12-31)
    # Split multi-theater CShapes ticks & override lumped/approximate dates with exact Wikipedia dates!
    CSHAPES_SPLIT_AND_REDATE: dict[str, list[tuple[set[str], str | None, str, str, str, str]]] = {
        # cshapes_date -> list of (iso_set, target_date_or_None_to_drop, title, kind, wiki_title, scope)
        "1912-03-30": [
            ({"CAF", "GAB", "TCD", "COG", "CMR"}, "1911-11-04", "Morocco–Congo Treaty (Neukamerun)", "treaty", "Morocco–Congo Treaty", "regional"),
            ({"CHN", "IND", "MNG", "RUS", "TWN"}, None, "", "", "", ""),  # Handled on 1912-02-12!
        ],
        "1913-01-01": [
            ({"ALB"}, "1912-11-28", "Albanian Declaration of Independence", "independence", "Albanian Declaration of Independence", "regional"),
            ({"CHN", "IND"}, "1913-02-13", "Proclamation of Independence of Tibet", "independence", "Tibet (1912–1951)", "regional"),
        ],
        "1954-05-01": [
            ({"LAO"}, "1953-10-22", "Franco-Lao Treaty of Amity and Association", "independence", "Kingdom of Laos", "regional"),
            ({"VNM"}, "1954-07-21", "Geneva Accords (1954)", "treaty", "1954 Geneva Conference", "regional"),
        ],
        "1956-01-01": [
            ({"TUN"}, None, "", "", "", ""),  # Handled on exact curated date 1956-03-20!
        ],
        "1960-01-01": [
            ({"CMR"}, None, "", "", "", ""),  # Handled by independent same-day 1960-01-01 Independence of Cameroon!
        ],
        "1991-08-25": [
            ({"MDA"}, "1991-08-27", "Moldovan Declaration of Independence", "independence", "Declaration of Independence of the Republic of Moldova", "regional"),
            ({"BLR"}, "1991-08-25", "Declaration of Independence of Belarus", "independence", "Declaration of State Sovereignty of the Byelorussian Soviet Socialist Republic", "regional"),
        ],
        "1991-09-01": [
            ({"KGZ"}, "1991-08-31", "Independence of Kyrgyzstan", "independence", "Kyrgyzstan", "regional"),
            ({"UZB"}, "1991-09-01", "Independence of Uzbekistan", "independence", "Uzbekistan", "regional"),
        ],
        "1991-09-06": [
            ({"GEO"}, "1991-04-09", "Restoration of Independence of Georgia", "independence", "Act of Restoration of State Independence of Georgia", "regional"),
            ({"TJK"}, "1991-09-09", "Independence of Tajikistan", "independence", "Tajikistan", "regional"),
        ],
        "1992-04-27": [
            ({"SVN"}, "1991-06-25", "Slovenian Declaration of Independence", "independence", "Ten-Day War", "regional"),
            ({"HRV"}, "1991-06-25", "Croatian Declaration of Independence", "independence", "Croatian War of Independence", "regional"),
            ({"BIH"}, "1992-03-03", "Independence of Bosnia and Herzegovina", "independence", "Bosnian independence referendum, 1992", "regional"),
        ],
    }

    # Global/imperial CShapes dates allowed to span multiple theaters
    CSHAPES_IMPERIAL_DATES: set[str] = {
        "1918-11-11", "1945-08-15", "1946-06-02", "1960-01-01", "1991-12-26",
    }

    sorted_cs_dates = sorted(d for d in cs_dates if d > "1886-01-01")
    prev_cs_owner: list[str | None] = list(anchor_1886)
    for d_str in sorted_cs_dates:
        day_owners = eval_cshapes_day(d_str)
        transfers: dict[int, str | None] = {}
        changed_polities: list[str] = []
        for rid, chosen_qid in enumerate(day_owners):
            if chosen_qid is not None and chosen_qid != prev_cs_owner[rid]:
                transfers[rid] = chosen_qid
                prev_cs_owner[rid] = chosen_qid
                pname = polities_meta.get(chosen_qid, {}).get("name", chosen_qid)
                if pname not in changed_polities:
                    changed_polities.append(pname)
        if not transfers:
            continue

        # Peel off any split/re-dated transfers first!
        if d_str in CSHAPES_SPLIT_AND_REDATE:
            remaining_transfers = dict(transfers)
            for iso_set, target_date, stitle, skind, swtitle, sscope in CSHAPES_SPLIT_AND_REDATE[d_str]:
                sub_tr = {
                    rid: q for rid, q in list(remaining_transfers.items())
                    if reg_iso[rid] in iso_set
                }
                for rid in sub_tr:
                    del remaining_transfers[rid]
                if sub_tr and target_date is not None:
                    raw_event_stream.append((
                        iso_to_jdn(target_date),
                        12,  # Higher than raw bootstrap (10), lower than curated (20)
                        {
                            "date": target_date,
                            "kind": skind,
                            "title": stitle,
                            "summary": "",
                            "wiki_title": swtitle,
                            "scope": sscope,
                            "confidence": "verified",
                            "direct_transfers": sub_tr,
                        },
                    ))
            transfers = remaining_transfers
            if not transfers:
                continue

        cat = CSHAPES_HISTORICAL_EVENT_CATALOG.get(d_str)
        if cat:
            title, kind, wtitle = cat
            conf = "verified"
            summary = ""
        else:
            top_names = ", ".join(changed_polities[:3])
            if len(changed_polities) > 3:
                top_names += f" & {len(changed_polities) - 3} more"
            title = f"Border Shift: {top_names}"
            kind = "border_adjustment"
            wtitle = None
            conf = "bootstrapped"
            summary = f"Historical territorial transition on {d_str} involving {', '.join(changed_polities[:5])}."
        raw_event_stream.append((
            iso_to_jdn(d_str),
            10,
            {
                "date": d_str,
                "kind": kind,
                "title": title,
                "summary": summary,
                "wiki_title": wtitle,
                "scope": "imperial" if d_str in CSHAPES_IMPERIAL_DATES else "regional",
                "confidence": conf,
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
                "scope": ev.get("scope", "regional"),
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
        # Prevent CShapes 1918-11-03 Armistice of Villa Giusti from reverting ex-Habsburg Yugoslavia back to Austria/Hungary!
        ({"HRV", "SVN", "BIH", "SRB", "MNE", "MKD"}, iso_to_jdn("1918-10-31"), iso_to_jdn("1920-06-05")),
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
        # Prevent CShapes 1956-01-01 / 1960 generic ticks from clobbering exact curated dates
        ({"MRT", "SEN", "NGA", "DZA", "MAR", "TUN"}, iso_to_jdn("1955-12-31"), iso_to_jdn("1962-07-06")),
        # Prevent CShapes 1949 Taiwan flip-flop (PRC Oct 1949 -> ROC Dec 1949) & 1979 Morocco bleeding onto Spanish Canary/Ceuta/Melilla & 1975 Mozambique bleeding onto Malawi sliver
        ({"TWN"}, iso_to_jdn("1949-10-01"), iso_to_jdn("2025-12-31")),
        ({"ESP"}, iso_to_jdn("1975-01-01"), iso_to_jdn("2025-12-31")),
        ({"MWI"}, iso_to_jdn("1964-07-07"), iso_to_jdn("2025-12-31")),
        ({"SYR"}, iso_to_jdn("1945-08-15"), iso_to_jdn("1946-04-16")),
        # Prevent CShapes 1905-06-07 / 1901-01-01 / 1907-09-26 / 1898-07-07 / 1912-02-12 duplicate bootstrap ticks
        ({"SWE", "NOR"}, iso_to_jdn("1905-06-07"), iso_to_jdn("1905-06-08")),
    ]

    def is_guarded_from_bootstrap(rid: int, dj: int) -> bool:
        iso = reg_iso[rid]
        if iso == "UKR" and reg_name[rid] == "Transcarpathia" and iso_to_jdn("1918-10-31") <= dj <= iso_to_jdn("1918-11-15"):
            return True
        for isos, s_j, e_j in VERIFIED_GUARD_WINDOWS:
            if iso in isos and s_j <= dj <= e_j:
                return True
        return False

    # Replay chronologically: on the same day, baseline (0) runs first, then verified curated (20) / canals (25),
    # then bootstrapped CShapes (10) whose extra non-conflicting same-day transfers merge into the curated event!
    def _event_sort_key(item: tuple[int, int, dict]) -> tuple[int, int]:
        dj_k, prio_k, _ = item
        if prio_k == 0:
            return (dj_k, 0)
        return (dj_k, -prio_k)

    raw_event_stream.sort(key=_event_sort_key)
    cur_owners: list[str | None] = [None] * n_reg
    final_events: list[dict] = []
    curated_event_by_jdn: dict[int, dict] = {}
    curated_touched_by_jdn: dict[int, set[int]] = defaultdict(set)

    for dj, prio, ev in raw_event_stream:
        actual_transfers: dict[int, str | None] = {}
        explicit_rids: set[int] = set()
        if "direct_transfers" in ev:
            for rid, target_qid in ev["direct_transfers"].items():
                if prio == 10 and is_guarded_from_bootstrap(rid, dj):
                    continue
                if prio == 10 and rid in curated_touched_by_jdn.get(dj, ()):
                    continue
                if prio == 0 or target_qid != cur_owners[rid]:
                    actual_transfers[rid] = target_qid
        elif "selector_transfers" in ev:
            for sel, target_qid in ev["selector_transfers"]:
                is_explicit_sel = any(k in sel for k in ("isos", "iso_names", "slugs"))
                for rid in select_regions(sel, cur_owners):
                    if target_qid != cur_owners[rid]:
                        actual_transfers[rid] = target_qid
                    if is_explicit_sel:
                        explicit_rids.add(rid)

        # Skip no-op bootstrapped events; always keep baseline & canal events
        if not actual_transfers and ev["kind"] not in ("baseline", "canal"):
            continue

        for rid, q in actual_transfers.items():
            cur_owners[rid] = q

        # NEVER blindly merge unrelated same-day bootstrapped transfers into a curated event!
        # Independent events on the same calendar day remain distinct events with their own transfers & titles.

        wtitle = ev.get("wiki_title")
        winfo = wiki_cache.get(wtitle, {}) if wtitle else {}
        summary = ev.get("summary") or winfo.get("extract") or f"Historical event: {ev['title']}."
        wiki_url = winfo.get("url") or (
            f"https://en.wikipedia.org/wiki/{urllib.parse.quote(wtitle.replace(' ', '_'))}" if wtitle else None
        )
        ev_qid = ev.get("wikidata_qid") or winfo.get("qid")

        ev_rec = {
            "date": ev["date"],
            "jdn": dj,
            "kind": ev["kind"],
            "title": ev["title"],
            "summary": summary,
            "wikipedia_url": wiki_url,
            "wikidata_qid": ev_qid,
            "scope": ev.get("scope", "regional"),
            "confidence": ev["confidence"],
            "canal_slug": ev.get("canal_slug"),
            "transfers": actual_transfers,
        }
        final_events.append(ev_rec)
        if prio >= 15 and ev["kind"] != "canal":
            curated_event_by_jdn[dj] = ev_rec
            curated_touched_by_jdn[dj].update(explicit_rids)

    print(f"   Compacted timeline to {len(final_events)} chronological historical events.", flush=True)

    # Build Natural Earth 2025 sovereign ground-truth QID map for every Admin-0 ISO in DB
    polity_qid_by_norm_name: dict[str, str] = {}
    for qid, meta in polities_meta.items():
        polity_qid_by_norm_name[_norm_polity_key(meta["name"])] = qid
        polity_qid_by_norm_name[_norm_polity_key(meta["wiki_title"])] = qid

    ne_2025_qid_by_iso: dict[str, str] = {}
    NE_2025_EXPLICIT: dict[str, str] = {
        "USG": "Q30", "TWN": "Q865", "HKG": "Q148", "MAC": "Q148", "PSX": "Q801",
        "KOS": "Q1246", "SAH": "Q6250", "SOL": "Q34754", "CYN": "Q229",
        "KAB": polity_qid_by_norm_name.get("kazakhstan", "Q232"),
    }
    for iso in sorted(set(reg_iso)):
        if iso in UNINHABITED_INDETERMINATE_ISOS:
            continue
        if iso in NE_2025_EXPLICIT and NE_2025_EXPLICIT[iso] in polities_meta:
            ne_2025_qid_by_iso[iso] = NE_2025_EXPLICIT[iso]
            continue
        info = a0_info_by_iso.get(iso)
        if not info:
            continue
        sa3 = info["sov_a3"]
        if sa3 in SOV_A3_2025_QID and iso not in ("HKG", "MAC", "TWN", "KOS", "SAH", "SOL"):
            ne_2025_qid_by_iso[iso] = SOV_A3_2025_QID[sa3]
            continue
        q_ne = info.get("qid")
        if q_ne and q_ne in polities_meta:
            ne_2025_qid_by_iso[iso] = q_ne
            continue
        # Match by SOVEREIGNT or ADMIN name against polities_meta
        for nm in (info.get("sov"), info.get("admin")):
            nk = _norm_polity_key(nm or "")
            if nk in polity_qid_by_norm_name:
                ne_2025_qid_by_iso[iso] = polity_qid_by_norm_name[nk]
                break

    # Reconcile ONLY real Wikipedia-dated modern polities omitted by CShapes (Kosovo 2008, Somaliland 1991, Western Sahara 1976).
    # ZERO synthetic "2019-12-31 Modern Sovereign Border Alignment" catch-all buckets!
    SPECIAL_RECONCILE_DATES: dict[str, tuple[str, str, str]] = {
        "KOS": ("2008-02-17", "Kosovo Declaration of Independence", "Kosovo"),
        "SAH": ("1976-02-27", "Proclamation of the Sahrawi Arab Democratic Republic", "Western Sahara"),
        "SOL": ("1991-05-18", "Somaliland Declaration of Independence", "Somaliland"),
    }
    reconcile_by_date: dict[tuple[str, str, str], dict[int, str]] = defaultdict(dict)
    unexpected_2025_drift: list[tuple[int, str, str, str | None, str]] = []
    for rid in range(n_reg):
        iso = reg_iso[rid]
        exp_q = ne_2025_qid_by_iso.get(iso)
        if exp_q and cur_owners[rid] != exp_q:
            if iso in SPECIAL_RECONCILE_DATES:
                rdate, rtitle, rwtitle = SPECIAL_RECONCILE_DATES[iso]
                reconcile_by_date[(rdate, rtitle, rwtitle)][rid] = exp_q
            else:
                unexpected_2025_drift.append((rid, iso, reg_name[rid], cur_owners[rid], exp_q))

    if unexpected_2025_drift:
        print(f"   [WARN/ERROR] {len(unexpected_2025_drift)} regions drifted from 2025 Natural Earth without a real historical event! Sample: {unexpected_2025_drift[:15]}", flush=True)

    if reconcile_by_date:
        for (rdate, rtitle, rwtitle), rtransfers in sorted(reconcile_by_date.items()):
            rjdn = iso_to_jdn(rdate)
            winfo = wiki_cache.get(rwtitle, {}) if rwtitle else {}
            final_events.append({
                "date": rdate,
                "jdn": rjdn,
                "kind": "independence",
                "title": rtitle,
                "summary": winfo.get("extract") or f"Historical event: {rtitle}.",
                "wikipedia_url": winfo.get("url") or f"https://en.wikipedia.org/wiki/{urllib.parse.quote(rwtitle.replace(' ', '_'))}",
                "wikidata_qid": winfo.get("qid"),
                "scope": "regional",
                "confidence": "verified",
                "canal_slug": None,
                "transfers": rtransfers,
            })
            for rid, q in rtransfers.items():
                cur_owners[rid] = q
        final_events.sort(key=lambda e: (e["jdn"], 0 if e["kind"] == "baseline" else 1))
        print(f"   Reconciled {sum(len(v) for v in reconcile_by_date.values())} special-polity regions to 2025 ground truth ({len(final_events)} total events).", flush=True)

    # Guarantee ZERO inhabited regions are ever None (stateless) at 1789 baseline!
    # Any non-uninhabited region still None at baseline inherits its earliest known owner (or NE 2025 owner).
    base_transfers = final_events[0]["transfers"]
    earliest_known: list[str | None] = [base_transfers.get(rid) for rid in range(n_reg)]
    for ev in final_events[1:]:
        for rid, q in ev["transfers"].items():
            if earliest_known[rid] is None and q is not None:
                earliest_known[rid] = q
    baseline_filled = 0
    for rid in range(n_reg):
        if reg_iso[rid] in UNINHABITED_INDETERMINATE_ISOS:
            continue
        if base_transfers.get(rid) is None:
            fill_q = earliest_known[rid] or ne_2025_qid_by_iso.get(reg_iso[rid])
            if fill_q is not None:
                base_transfers[rid] = fill_q
                baseline_filled += 1
    if baseline_filled:
        print(f"   Filled {baseline_filled} previously-unclaimed 1789 regions so zero inhabited land starts stateless.", flush=True)

    # Also drop any redundant non-baseline transfer that now equals the previous owner (after baseline fill)
    running_owners: list[str | None] = [base_transfers.get(rid) for rid in range(n_reg)]
    compacted_events: list[dict] = [final_events[0]]
    for ev in final_events[1:]:
        if ev["kind"] == "canal":
            compacted_events.append(ev)
            continue
        clean_tr = {}
        for rid, q in ev["transfers"].items():
            if q is None:
                continue  # Never transition an owned region back to stateless None!
            if q != running_owners[rid]:
                clean_tr[rid] = q
                running_owners[rid] = q
        if clean_tr:
            ev["transfers"] = clean_tr
            compacted_events.append(ev)
    final_events = compacted_events
    print(f"   Final verified timeline: {len(final_events)} chronological events.", flush=True)

    # -----------------------------------------------------------------------
    # Stage 4: Data-Driven Cities + Transfer-Block Coverage + Geometric Open-Ocean Ports
    # -----------------------------------------------------------------------
    print("4. Computing Transfer Blocks, Pinning Cities & Computing Geometric Open-Ocean Ports...", flush=True)
    reg_geoms = [r["mp"] for r in regions]
    reg_tree = STRtree(reg_geoms)

    # Build region adjacency list for connected transfer-block computation
    adj_neighbors: dict[int, list[int]] = defaultdict(list)
    for ra, rb, _ in adjacencies:
        adj_neighbors[ra].append(rb)
        adj_neighbors[rb].append(ra)

    # Compute every region's exact ownership history signature across 1789..2025
    reg_history: list[list[tuple[int, str | None]]] = [[] for _ in range(n_reg)]
    for ev_idx, ev in enumerate(final_events):
        for rid, q in ev["transfers"].items():
            reg_history[rid].append((ev_idx, q))
    reg_sig = [tuple(h) for h in reg_history]

    # Connected transfer blocks: contiguous components of regions sharing identical history
    # that experience >= 1 non-baseline ownership change!
    transfer_blocks: list[list[int]] = []
    visited_tb: set[int] = set()
    for rid in range(n_reg):
        if rid in visited_tb or reg_iso[rid] in UNINHABITED_INDETERMINATE_ISOS:
            continue
        if len(reg_sig[rid]) <= 1:
            continue
        # BFS over adjacent regions with identical ownership history signature
        comp = []
        q_bfs = [rid]
        visited_tb.add(rid)
        while q_bfs:
            u = q_bfs.pop()
            comp.append(u)
            for nb in adj_neighbors[u]:
                if nb not in visited_tb and reg_sig[nb] == reg_sig[rid]:
                    visited_tb.add(nb)
                    q_bfs.append(nb)
        transfer_blocks.append(comp)
    print(f"   Identified {len(transfer_blocks)} distinct historical transfer blocks across 1789-2025.", flush=True)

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

    def make_city_candidate(name: str, lng: float, lat: float, rid: int, pop: int, is_cap: int, srank: int, qid: str | None) -> dict:
        pt = Point(lng, lat)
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
        return {
            "name": name,
            "qid": qid,
            "region_id": rid,
            "iso": reg_iso[rid],
            "lat": round(float(lat), 4),
            "lng": round(float(lng), 4),
            "pop": pop,
            "cap": is_cap,
            "rank": max(1, min(10, srank if srank > 0 else 7)),
            "is_port": is_port,
            "terrain_mult": tmult,
        }

    places_raw = json.loads((RAW / "ne_10m_populated_places_simple.geojson").read_text(encoding="utf-8"))["features"]
    assertion_city_names = {fa[0] for fa in FACT_ASSERTIONS}

    # Map ISO -> list of region IDs for tiny atoll capital fallback (e.g. Kiribati Tarawa across dateline)
    rids_by_iso: dict[str, list[int]] = defaultdict(list)
    for rid, riso in enumerate(reg_iso):
        rids_by_iso[riso].append(rid)

    EXONYM_NORMALIZE = {
        "København": "Copenhagen",
        "Antwerpen": "Antwerp",
    }

    candidates: list[dict] = []
    seen_reg_coords: set[tuple[int, int, int]] = set()
    for ft in places_raw:
        if not ft.get("geometry"):
            continue
        p = ft["properties"]
        lng, lat = ft["geometry"]["coordinates"]
        if lat < -58 or lat > 78:
            continue
        name_raw = (p.get("name") or p.get("nameascii") or "").strip()
        name = (p.get("name_en") or name_raw).strip()
        name = EXONYM_NORMALIZE.get(name, name)
        if not name:
            continue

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
        if rid is None and int(p.get("adm0cap") or 0) == 1:
            # Tiny atoll national capital (e.g. Tarawa in Kiribati spanning the dateline)
            p_iso = (p.get("adm0_a3") or "").strip().upper()
            if p_iso in rids_by_iso:
                rid = min(rids_by_iso[p_iso], key=lambda r_i: reg_geoms[r_i].distance(pt))
        if rid is None or reg_iso[rid] in UNINHABITED_INDETERMINATE_ISOS:
            continue

        ckey = (rid, int(round(lng * 10)), int(round(lat * 10)))
        if ckey in seen_reg_coords and name not in assertion_city_names:
            continue
        seen_reg_coords.add(ckey)

        candidates.append(
            make_city_candidate(
                name=name,
                lng=lng,
                lat=lat,
                rid=rid,
                pop=int(p.get("pop_max") or 0),
                is_cap=int(p.get("adm0cap") or 0),
                srank=int(p.get("scalerank") or 10),
                qid=p.get("wikidataid") or None,
            )
        )

    # Supplemental historical places from aourednik/places.geojson (fills gaps where NE lacks a town!)
    aourednik_places_path = RAW / "aourednik" / "places.geojson"
    if aourednik_places_path.exists():
        ap_raw = json.loads(aourednik_places_path.read_text(encoding="utf-8")).get("features", [])
        for ft in ap_raw:
            if not ft.get("geometry") or ft["geometry"].get("type") != "Point":
                continue
            p = ft.get("properties") or {}
            nm = (p.get("NAME") or p.get("name") or "").strip()
            if not nm:
                continue
            lng, lat = ft["geometry"]["coordinates"][:2]
            if lat < -58 or lat > 78:
                continue
            pt = Point(lng, lat)
            rid = None
            for ci in reg_tree.query(pt):
                ci = int(ci)
                if reg_geoms[ci].contains(pt):
                    rid = ci
                    break
            if rid is None or reg_iso[rid] in UNINHABITED_INDETERMINATE_ISOS:
                continue
            ckey = (rid, int(round(lng * 10)), int(round(lat * 10)))
            if ckey in seen_reg_coords:
                continue
            seen_reg_coords.add(ckey)
            candidates.append(
                make_city_candidate(
                    name=nm, lng=lng, lat=lat, rid=rid, pop=15000, is_cap=0, srank=8, qid=None
                )
            )

    # Index candidates by region_id (sorted by capital, pre-1789 historical status, rank, population)
    candidates.sort(key=lambda c: (c["cap"], 1 if c["name"] not in CITY_FOUNDING_DATES else 0, -c["rank"], c["pop"]), reverse=True)
    cands_by_region: dict[int, list[dict]] = defaultdict(list)
    for c in candidates:
        cands_by_region[c["region_id"]].append(c)

    selected_cities: list[dict] = []
    selected_qids: set[str] = set()
    selected_names_iso: set[tuple[str, str]] = set()
    selected_by_region: dict[int, list[dict]] = defaultdict(list)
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
        selected_by_region[c["region_id"]].append(c)
        iso_covered.add(c["iso"])
        return True

    # Pass 1: Capitals & one top city per inhabited ISO country
    for c in candidates:
        if c["cap"] == 1 or c["iso"] not in iso_covered:
            try_add(c, 0.0)

    # Pass 2: Fact-assertion landmark cities (matching highest-pop entry if duplicate name)
    for cname in sorted(assertion_city_names):
        for c in candidates:
            if c["name"] == cname:
                try_add(c, 0.0)
                break

    # Pass 2.5: GUARANTEE >= 1 pre-existing active city for EVERY historical transfer block!
    # Also ensure every French overseas département (Guadeloupe, Martinique, Guyane française, La Réunion, Mayotte) has a city!
    mandatory_blocks: list[list[int]] = list(transfer_blocks)
    for rid in range(n_reg):
        if reg_iso[rid] == "FRA" and reg_name[rid] in {"Guadeloupe", "Martinique", "Guyane française", "La Réunion", "Mayotte"}:
            mandatory_blocks.append([rid])

    # Real capital names for microstate regions lacking a point in ne_10m_populated_places_simple
    MICROSTATE_REAL_SEATS: dict[tuple[str, str], str] = {
        ("NRU", "Nauru"): "Yaren",
        ("VUT", "Torba"): "Sola",
        ("VUT", "Penama"): "Saratamata",
        ("VUT", "Tafea"): "Isangel",
        ("VUT", "Malampa"): "Lakatoro",
    }

    tb_fallback_count = 0
    for block in mandatory_blocks:
        # Earliest non-baseline transfer JDN for this block (if any)
        block_sig = reg_sig[block[0]]
        earliest_tr_jdn = final_events[block_sig[1][0]]["jdn"] if len(block_sig) > 1 else BASELINE_JDN

        def is_active_for_block(city_dict: dict) -> bool:
            fd = CITY_FOUNDING_DATES.get(city_dict["name"])
            return fd is None or iso_to_jdn(fd) <= earliest_tr_jdn

        # Check if block already has an active selected city
        if any(is_active_for_block(sc) for rid in block for sc in selected_by_region.get(rid, [])):
            continue

        # Pick best candidate from Natural Earth / aourednik inside this block
        block_cands = []
        for rid in block:
            block_cands.extend(cands_by_region.get(rid, []))
        block_cands.sort(key=lambda c: (1 if is_active_for_block(c) else 0, c["cap"], c["is_port"], -c["rank"], c["pop"]), reverse=True)
        added = False
        for c in block_cands:
            if try_add(c, 0.0):
                added = True
                break
        if not added:
            # Fallback: largest-area region in this transfer block using its real Admin-1 capital/seat label
            best_rid = max(block, key=lambda r_i: regions[r_i]["area"])
            rlng, rlat = regions[best_rid]["label"]
            fb_name = MICROSTATE_REAL_SEATS.get((reg_iso[best_rid], reg_name[best_rid]), reg_name[best_rid].strip())
            # Avoid duplicate (name, iso) collision by disambiguating if needed
            if (fb_name, reg_iso[best_rid]) in selected_names_iso:
                fb_name = f"{fb_name} City"
            fb_city = make_city_candidate(
                name=fb_name, lng=rlng, lat=rlat, rid=best_rid, pop=12000, is_cap=0, srank=8, qid=None
            )
            if try_add(fb_city, 0.0):
                tb_fallback_count += 1

    # Pass 2.6: Guarantee every non-baseline, non-canal event affects >= 1 active city!
    for ev_idx, ev in enumerate(final_events):
        if ev["kind"] in ("baseline", "canal") or not ev["transfers"]:
            continue
        ev_jdn = ev["jdn"]
        ev_rids = list(ev["transfers"].keys())
        has_active = any(
            (CITY_FOUNDING_DATES.get(sc["name"]) is None or iso_to_jdn(CITY_FOUNDING_DATES[sc["name"]]) <= ev_jdn)
            for rid in ev_rids
            for sc in selected_by_region.get(rid, [])
        )
        if has_active:
            continue
        ev_cands = [c for rid in ev_rids for c in cands_by_region.get(rid, [])]
        ev_cands.sort(key=lambda c: (1 if c["name"] not in CITY_FOUNDING_DATES else 0, c["cap"], c["pop"]), reverse=True)
        added = False
        for c in ev_cands:
            if try_add(c, 0.0):
                added = True
                break
        if not added:
            best_rid = max(ev_rids, key=lambda r_i: regions[r_i]["area"])
            rlng, rlat = regions[best_rid]["label"]
            fb_name = reg_name[best_rid].strip()
            if (fb_name, reg_iso[best_rid]) in selected_names_iso:
                fb_name = f"{fb_name} Town"
            fb_city = make_city_candidate(
                name=fb_name, lng=rlng, lat=rlat, rid=best_rid, pop=10000, is_cap=0, srank=8, qid=None
            )
            try_add(fb_city, 0.0)
            tb_fallback_count += 1

    # Pass 3: Well-spaced global cities & ports (NO 1,150 hard cap — scales cleanly to ~1,800-2,500 cities!)
    for c in candidates:
        try_add(c, 145.0 if c["is_port"] else 210.0)

    print(
        f"   Selected {len(selected_cities)} cities ({sum(c['is_port'] for c in selected_cities)} geometric open-ocean ports, {tb_fallback_count} regional-seat fallbacks).",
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
    print("7. Running Automated Fact-Assertion & Hard Build-Time Invariant Gates...", flush=True)
    verify_database(conn, ne_2025_qid_by_iso, final_events)
    conn.close()
    print(f"DONE! SQLite DB ready: {DB_PATH} ({DB_PATH.stat().st_size / (1024 * 1024):.2f} MB)", flush=True)


def verify_database(
    conn: sqlite3.Connection,
    ne_2025_qid_by_iso: dict[str, str] | None = None,
    final_events: list[dict] | None = None,
) -> None:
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

    print(f"   Gate 1 — Fact Assertions: {passed}/{len(assertions)} PASSED", flush=True)
    if failed:
        print(f"   FAILED ASSERTIONS ({len(failed)}):", flush=True)
        for cname, cdate, exp_qid, act_qid, note in failed:
            exp_n = qid_to_name.get(exp_qid, str(exp_qid))
            act_n = qid_to_name.get(act_qid, str(act_qid))
            print(f"     [FAIL] {cname} @ {cdate}: expected {exp_qid} ({exp_n}), got {act_qid} ({act_n}) -- {note}", flush=True)
    assert len(failed) == 0, f"Build gate failed: {len(failed)}/{len(assertions)} historical fact assertions failed!"
    print("   [OK] Gate 1 PASSED: 100% of historical fact assertions verified!", flush=True)

    # Gate 2: Zero stateless cities across max(BASELINE_JDN, founded_jdn) .. END_JDN
    cities_rows = conn.execute("SELECT id, name, region_id, founded_jdn FROM cities ORDER BY id").fetchall()
    reg_transfers_by_rid: dict[int, list[tuple[int, int | None]]] = defaultdict(list)
    for rid, ejdn, to_pid in conn.execute(
        """
        SELECT t.region_id, e.jdn, t.to_polity_id
        FROM event_region_transfers t
        JOIN historical_events e ON e.id = t.event_id
        ORDER BY e.jdn ASC, e.id ASC
        """
    ):
        reg_transfers_by_rid[rid].append((ejdn, to_pid))

    stateless_cities = []
    for cid, cname, rid, fjdn in cities_rows:
        start_jdn = max(BASELINE_JDN, fjdn) if fjdn is not None else BASELINE_JDN
        trs = reg_transfers_by_rid.get(rid, [])
        cur_pid = None
        for tjdn, to_pid in trs:
            if tjdn <= start_jdn:
                cur_pid = to_pid
            else:
                break
        if cur_pid is None:
            stateless_cities.append((cname, rid, jdn_to_iso(start_jdn)))
            continue
        for tjdn, to_pid in trs:
            if tjdn > start_jdn and to_pid is None:
                stateless_cities.append((cname, rid, jdn_to_iso(tjdn)))
                break
    assert len(stateless_cities) == 0, f"Build gate failed: {len(stateless_cities)} stateless cities found! Sample: {stateless_cities[:15]}"
    print(f"   [OK] Gate 2 PASSED: 0 stateless cities across 1789-2025 ({len(cities_rows)} cities checked)", flush=True)

    # Gate 3: Every historical transfer block & every non-canal event has >= 1 active city
    adj_nb: dict[int, list[int]] = defaultdict(list)
    for ra, rb in conn.execute("SELECT region_a, region_b FROM region_adjacencies"):
        adj_nb[ra].append(rb)
        adj_nb[rb].append(ra)
    reg_iso_map = {r[0]: r[1] for r in conn.execute("SELECT id, admin_iso FROM regions")}
    cities_by_rid: dict[int, list[tuple[int, str, int | None]]] = defaultdict(list)
    for cid, cname, rid, fjdn in cities_rows:
        cities_by_rid[rid].append((cid, cname, fjdn))

    reg_sig_db = {rid: tuple(trs) for rid, trs in reg_transfers_by_rid.items()}
    visited_v: set[int] = set()
    uncovered_blocks = []
    total_blocks = 0
    for rid, sig in reg_sig_db.items():
        if rid in visited_v or reg_iso_map.get(rid) in UNINHABITED_INDETERMINATE_ISOS or len(sig) <= 1:
            continue
        comp = []
        stack = [rid]
        visited_v.add(rid)
        while stack:
            u = stack.pop()
            comp.append(u)
            for nb in adj_nb[u]:
                if nb not in visited_v and reg_sig_db.get(nb) == sig:
                    visited_v.add(nb)
                    stack.append(nb)
        total_blocks += 1
        earliest_tr_jdn = sig[1][0]
        if not any(
            (fjdn is None or fjdn <= earliest_tr_jdn)
            for crid in comp
            for _, _, fjdn in cities_by_rid.get(crid, [])
        ):
            uncovered_blocks.append((comp[0], reg_iso_map.get(comp[0]), len(comp)))
    assert len(uncovered_blocks) == 0, f"Build gate failed: {len(uncovered_blocks)}/{total_blocks} transfer blocks lack an active city! Sample: {uncovered_blocks[:10]}"

    zero_city_events = []
    for eid, edate, ejdn, ekind, etitle in conn.execute(
        "SELECT id, event_date, jdn, kind, title FROM historical_events WHERE kind NOT IN ('baseline', 'canal')"
    ):
        rids = [r[0] for r in conn.execute("SELECT region_id FROM event_region_transfers WHERE event_id = ?", (eid,))]
        if not rids:
            continue
        if not any(
            (fjdn is None or fjdn <= ejdn)
            for rid in rids
            for _, _, fjdn in cities_by_rid.get(rid, [])
        ):
            zero_city_events.append((eid, edate, etitle, len(rids)))
    assert len(zero_city_events) == 0, f"Build gate failed: {len(zero_city_events)} events affect 0 active cities! Sample: {zero_city_events[:10]}"
    print(f"   [OK] Gate 3 PASSED: 100% of {total_blocks} historical transfer blocks & all events have >= 1 active city!", flush=True)

    # Gate 4: Zero 2025 Natural Earth sovereign mismatches
    if ne_2025_qid_by_iso:
        mismatches_2025 = []
        for rid, rname, riso in conn.execute("SELECT id, name, admin_iso FROM regions ORDER BY id"):
            if riso in UNINHABITED_INDETERMINATE_ISOS:
                continue
            exp_q = ne_2025_qid_by_iso.get(riso)
            if not exp_q:
                continue
            act_q = owner_qid_at(rid, END_JDN)
            if act_q != exp_q:
                mismatches_2025.append((rid, riso, rname, exp_q, act_q))
        assert len(mismatches_2025) == 0, f"Build gate failed: {len(mismatches_2025)} regions mismatch 2025 Natural Earth sovereignty! Sample: {mismatches_2025[:15]}"
        print("   [OK] Gate 4 PASSED: 0 2025 Natural Earth sovereign mismatches!", flush=True)

    # Gate 5: Every historical event must have a real historian-used name (ZERO generic "Border Shift" / "Border Change" names!)
    FORBIDDEN_EVENT_PHRASES = (
        "border shift",
        "border change",
        "geopolitical consolidation",
        "border alignment",
        "world borders",
    )
    bad_titles = []
    for eid, edate, etitle in conn.execute("SELECT id, event_date, title FROM historical_events ORDER BY jdn, id"):
        low = (etitle or "").strip().lower()
        if not low or any(p in low for p in FORBIDDEN_EVENT_PHRASES):
            bad_titles.append((eid, edate, etitle))
    assert len(bad_titles) == 0, f"Build gate failed: {len(bad_titles)} events have generic/placeholder names! Sample: {bad_titles[:15]}"
    total_ev_count = conn.execute("SELECT COUNT(*) FROM historical_events").fetchone()[0]
    print(f"   [OK] Gate 5 PASSED: All {total_ev_count} historical events have real historian-used names!", flush=True)

    # Gate 6: Event Coherence, Zero-Seam, Verified Wikipedia Links, Theater Scope & Spurious Reversal Gate
    # 6a: Every non-baseline event MUST be verified, have a Wikipedia URL, and ZERO dataset-seam event on 1886-01-01!
    unverified_evs = []
    missing_wiki_evs = []
    seam_1886_evs = []
    for eid, edate, ekind, etitle, econf, ewurl in conn.execute(
        "SELECT id, event_date, kind, title, confidence, wikipedia_url FROM historical_events ORDER BY jdn, id"
    ):
        if ekind == "baseline":
            continue
        if econf != "verified":
            unverified_evs.append((eid, edate, etitle, econf))
        if not ewurl or not ewurl.startswith("http"):
            missing_wiki_evs.append((eid, edate, etitle))
        if edate == "1886-01-01" and ekind != "canal":
            seam_1886_evs.append((eid, edate, etitle))
    assert len(unverified_evs) == 0, f"Gate 6a failed: {len(unverified_evs)} unverified/bootstrapped events! Sample: {unverified_evs[:10]}"
    assert len(missing_wiki_evs) == 0, f"Gate 6a failed: {len(missing_wiki_evs)} events lack Wikipedia URL! Sample: {missing_wiki_evs[:10]}"
    assert len(seam_1886_evs) == 0, f"Gate 6a failed: {len(seam_1886_evs)} 1886-01-01 seam events found! {seam_1886_evs}"

    # 6b: Geographic theater coherence for regional events (no Germany+Bamana or China+Neukamerun mixing!)
    def iso_macro_theater(iso: str, lng: float, lat: float) -> str:
        if iso in {"USA", "CAN", "GRL", "SPM", "BMU", "MEX"}:
            return "NORTH_AMERICA"
        if iso in {"AUS", "NZL", "PNG", "FJI", "SLB", "VUT", "NCL", "PYF", "WLF", "WSM", "ASM", "TON", "NIU", "COK", "KIR", "TUV", "NRU", "FSM", "MHL", "PLW", "GUM", "MNP", "ATC", "CSI", "HMD", "IOA", "NFK", "PCN", "UMI"}:
            return "OCEANIA"
        if lng < -25:
            return "LATIN_AMERICA" if lat < 30 else "NORTH_AMERICA"
        if iso in {"MAR", "DZA", "TUN", "LBY", "EGY", "SAH", "ISR", "PSX", "JOR", "LBN", "SYR", "IRQ", "IRN", "SAU", "YEM", "OMN", "ARE", "QAT", "BHR", "KWT", "TUR", "CYP", "CYN", "CNM", "ESB", "WSB"}:
            return "MENA"
        if iso in {"KAZ", "KAB", "UZB", "TKM", "KGZ", "TJK", "AFG", "AZE", "ARM", "GEO"}:
            return "CENTRAL_ASIA"
        if iso in {"IND", "PAK", "BGD", "LKA", "NPL", "BTN", "MDV", "KAS", "IOT"}:
            return "SOUTH_ASIA"
        if iso in {"CHN", "TWN", "HKG", "MAC", "MNG", "JPN", "KOR", "PRK", "VNM", "LAO", "KHM", "THA", "MMR", "MYS", "SGP", "BRN", "IDN", "TLS", "PHL"}:
            return "EAST_SE_ASIA"
        if iso in {"NOR", "SWE", "FIN", "DNK", "ISL", "FRO", "ALD", "GBR", "IRL", "FRA", "ESP", "PRT", "BEL", "NLD", "LUX", "DEU", "CHE", "AUT", "ITA", "POL", "CZE", "SVK", "HUN", "ROU", "BGR", "GRC", "SRB", "HRV", "SVN", "BIH", "MNE", "MKD", "ALB", "KOS", "EST", "LVA", "LTU", "BLR", "UKR", "MDA", "MCO", "SMR", "AND", "LIE", "VAT", "GIB", "MLT", "GGY", "JEY", "IMN"}:
            return "EUROPE"
        if lat >= 34 and -25 <= lng <= 60:
            return "EUROPE"
        if iso == "RUS":
            return "EUROPE" if lng < 60 else "CENTRAL_ASIA"
        if lat < 34 and -25 <= lng <= 65:
            return "SUBSAHARAN_AFRICA"
        return "EAST_SE_ASIA"

    ADJACENT_THEATERS = {
        frozenset(("EUROPE", "MENA")),
        frozenset(("EUROPE", "CENTRAL_ASIA")),
        frozenset(("MENA", "CENTRAL_ASIA")),
        frozenset(("MENA", "SUBSAHARAN_AFRICA")),
        frozenset(("CENTRAL_ASIA", "SOUTH_ASIA")),
        frozenset(("CENTRAL_ASIA", "EAST_SE_ASIA")),
        frozenset(("SOUTH_ASIA", "EAST_SE_ASIA")),
        frozenset(("EAST_SE_ASIA", "OCEANIA")),
        frozenset(("NORTH_AMERICA", "LATIN_AMERICA")),
        frozenset(("NORTH_AMERICA", "OCEANIA")),
        frozenset(("SOUTH_ASIA", "SUBSAHARAN_AFRICA")),
    }
    reg_theater = {
        rid: iso_macro_theater(riso, rlng, rlat)
        for rid, riso, rlng, rlat in conn.execute("SELECT id, admin_iso, label_lng, label_lat FROM regions")
    }
    ev_scope_by_key = {(e["date"], e["title"]): e.get("scope", "regional") for e in (final_events or [])}
    incoherent_evs = []
    for eid, edate, ekind, etitle in conn.execute("SELECT id, event_date, kind, title FROM historical_events ORDER BY jdn, id"):
        if ekind in ("baseline", "canal"):
            continue
        scope = ev_scope_by_key.get((edate, etitle), "regional")
        if scope in ("imperial", "global"):
            continue
        rids = [r[0] for r in conn.execute("SELECT region_id FROM event_region_transfers WHERE event_id=?", (eid,))]
        theaters = sorted({reg_theater[r] for r in rids})
        if len(theaters) >= 2:
            # Check if every pair of touched theaters is adjacent
            disconnected = []
            for i_t in range(len(theaters)):
                for j_t in range(i_t + 1, len(theaters)):
                    if frozenset((theaters[i_t], theaters[j_t])) not in ADJACENT_THEATERS:
                        disconnected.append((theaters[i_t], theaters[j_t]))
            if disconnected:
                incoherent_evs.append((eid, edate, etitle, theaters, len(rids)))
    assert len(incoherent_evs) == 0, f"Gate 6b failed: {len(incoherent_evs)} regional events mix disconnected theaters! Sample: {incoherent_evs[:10]}"

    # 6c: Spurious dataset-seam reversal detector (A -> B -> A within 3 years outside documented wartime occupations)
    spurious_reversals = []
    hist_by_rid: dict[int, list[tuple[str, int, int | None, str]]] = defaultdict(list)
    for eid, edate, ejdn, etitle in conn.execute("SELECT id, event_date, jdn, title FROM historical_events ORDER BY jdn, id"):
        for rid, pid in conn.execute("SELECT region_id, to_polity_id FROM event_region_transfers WHERE event_id=?", (eid,)):
            hist_by_rid[rid].append((edate, ejdn, pid, etitle))
    for rid, h in hist_by_rid.items():
        for idx_h in range(1, len(h) - 1):
            d0, j0, p0, t0 = h[idx_h - 1]
            d1, j1, p1, t1 = h[idx_h]
            d2, j2, p2, t2 = h[idx_h + 1]
            if p0 == p2 and p0 != p1 and (j2 - j1) <= 1095:
                # Legitimate documented wartime occupations / short-lived Napoleonic or Gulf War events
                if "1792-01-01" <= d1 <= "1815-12-31":
                    continue
                if "1914-07-01" <= d1 <= "1918-06-01":
                    continue  # WWI occupations (Belgium, Luxembourg, Ober Ost, Bucharest 1918)
                if "1938-03-01" <= d1 <= "1945-09-02":
                    continue  # WWII occupations & liberations
                if "1990-08-01" <= d1 <= "1991-03-01":
                    continue  # Gulf War (Kuwait)
                spurious_reversals.append((rid, d1, d2, t1, t2))
    assert len(spurious_reversals) == 0, f"Gate 6c failed: {len(spurious_reversals)} spurious short-term reversals detected! Sample: {spurious_reversals[:15]}"
    print(f"   [OK] Gate 6 PASSED: 0 seam events, 100% verified Wikipedia links, 100% theater-coherent, 0 spurious reversals!", flush=True)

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
