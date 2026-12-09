#!/usr/bin/env python3
"""
Peregrinu High-Precision Historical Data Pipeline (v3 — Smooth Coastlines, Foam & Aligned Borders)
  1. Smooth, organic, non-spiky physical coastlines (morphological opening/closing + Chaikin corner-smoothing)
     with explicit smooth Suez Canal & Panama Canal (1914+) channels.
  2. Smooth generated coastal foam band polygons + concentric water-lining ripple arcs (`shapely.buffer` with round joins).
  3. 100% Coast-Aligned Country Polygons: expands coastal countries into CShapes' coastal under-shoots before
     clipping strictly to `smooth_land_mp`, eliminating coastal gaps & double lines.
  4. Separates `internalBorders` (inland borders between countries ONLY) from the single smooth coastline curve!
"""

import json
import lzma
import math
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

from shapely.geometry import LineString, MultiLineString, MultiPolygon, Point, Polygon, box, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "public" / "data"
OUT.mkdir(parents=True, exist_ok=True)

START_YEAR = 1886
END_YEAR = 2019
TOTAL_TICKS = (END_YEAR - START_YEAR + 1) * 4  # 536 seasons


def ym_to_tick(year: int, season: int) -> int:
    return max(0, min(TOTAL_TICKS - 1, (year - START_YEAR) * 4 + season))


def parse_ymd(s: str) -> date:
    y, m, d = map(int, s.split("-"))
    return date(y, m, d)


def season_date_window(tick: int) -> tuple[date, date]:
    year = START_YEAR + (tick // 4)
    season = tick % 4
    if season == 0:
        d0 = date(1886, 1, 1) if tick == 0 else date(year - 1, 12, 1)
        d1 = date(year, 3, 1) - timedelta(days=1)
    elif season == 1:
        d0 = date(year, 3, 1)
        d1 = date(year, 5, 31)
    elif season == 2:
        d0 = date(year, 6, 1)
        d1 = date(year, 8, 31)
    else:
        d0 = date(year, 9, 1)
        d1 = date(2019, 12, 31) if tick == TOTAL_TICKS - 1 else date(year, 11, 30)
    return d0, d1


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def to_multipolygon(geom) -> MultiPolygon:
    if geom is None or geom.is_empty:
        return MultiPolygon()
    if not geom.is_valid:
        geom = geom.buffer(0)
    if isinstance(geom, Polygon):
        return MultiPolygon([geom])
    if isinstance(geom, MultiPolygon):
        return geom
    polys = [g for g in getattr(geom, "geoms", []) if isinstance(g, Polygon) and not g.is_empty]
    return MultiPolygon(polys)


def chaikin_smooth_ring(coords: list[tuple[float, float]], iterations: int = 2) -> list[tuple[float, float]]:
    """Smooths sharp polygon corners into organic curves using Chaikin's algorithm."""
    pts = coords[:-1] if len(coords) > 1 and coords[0] == coords[-1] else list(coords)
    if len(pts) < 5:
        return coords
    for _ in range(iterations):
        new_pts = []
        n = len(pts)
        for i in range(n):
            p0 = pts[i]
            p1 = pts[(i + 1) % n]
            # Do not smooth across antimeridian jumps or polar box edges
            if abs(p0[0] - p1[0]) > 90 or abs(p0[0]) > 179.8 or abs(p1[0]) > 179.8:
                new_pts.append(p0)
                continue
            q = (0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1])
            r = (0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1])
            new_pts.append(q)
            new_pts.append(r)
        pts = new_pts
    pts.append(pts[0])
    return pts


def smooth_polygon_coast(poly: Polygon) -> Polygon:
    """Morphologically removes sharp fractal V-spikes and rounds coastline curves."""
    # Morphological closing then opening with round joins heals spiky narrow sub-pixel fjords
    p = poly.buffer(0.024, join_style=1, quad_segs=6).buffer(-0.024, join_style=1, quad_segs=6)
    p = p.simplify(0.014, preserve_topology=True)
    if p.is_empty:
        return poly
    mp = to_multipolygon(p)
    smoothed_parts = []
    for sp in mp.geoms:
        if sp.area < 8e-4:
            continue
        ext = chaikin_smooth_ring(list(sp.exterior.coords), iterations=2)
        holes = []
        for ir in sp.interiors:
            if Polygon(ir).area >= 4e-3:
                holes.append(chaikin_smooth_ring(list(ir.coords), iterations=1))
        cand = Polygon(ext, holes)
        if not cand.is_valid:
            cand = cand.buffer(0)
        smoothed_parts.extend(to_multipolygon(cand).geoms)
    if not smoothed_parts:
        return Polygon()
    merged = unary_union(smoothed_parts)
    if isinstance(merged, Polygon):
        return merged
    return max(to_multipolygon(merged).geoms, key=lambda g: g.area)


def extract_lines(geom, min_len_deg=0.03, tol=0.008) -> list[list[list[float]]]:
    if geom is None or geom.is_empty:
        return []
    lines_out = []
    stack = [geom]
    while stack:
        g = stack.pop()
        if isinstance(g, LineString):
            if g.length >= min_len_deg:
                gs = g.simplify(tol, preserve_topology=False)
                pts = [[round(x, 4), round(y, 4)] for x, y in gs.coords]
                if len(pts) >= 2:
                    lines_out.append(pts)
        elif hasattr(g, "geoms"):
            stack.extend(g.geoms)
    return lines_out


def poly_to_rings(mp: MultiPolygon, tol=0.006) -> tuple[list, list[float], list[float], float]:
    rings_out = []
    min_x, min_y, max_x, max_y = 180.0, 90.0, -180.0, -90.0
    largest_poly = None
    largest_area = -1.0
    total_area = 0.0

    for p in mp.geoms:
        if p.area < 2e-4:
            continue
        ps = p.simplify(tol, preserve_topology=True) if tol > 0 else p
        if ps.is_empty:
            ps = p
        for sp in to_multipolygon(ps).geoms:
            ext = [[round(x, 4), round(y, 4)] for x, y in sp.exterior.coords]
            if len(ext) < 4:
                continue
            poly_rings = [ext]
            for interior in sp.interiors:
                if Polygon(interior).area >= 1e-3:
                    ir = [[round(x, 4), round(y, 4)] for x, y in interior.coords]
                    if len(ir) >= 4:
                        poly_rings.append(ir)
            rings_out.append(poly_rings)
            bx0, by0, bx1, by1 = sp.bounds
            min_x, min_y = min(min_x, bx0), min(min_y, by0)
            max_x, max_y = max(max_x, bx1), max(max_y, by1)
            total_area += sp.area
            if sp.area > largest_area:
                largest_area = sp.area
                largest_poly = sp

    if largest_poly is not None:
        rp = largest_poly.representative_point()
        label_pt = [round(rp.x, 3), round(rp.y, 3)]
    else:
        label_pt = [0.0, 0.0]

    return (
        rings_out,
        [round(min_x, 4), round(min_y, 4), round(max_x, 4), round(max_y, 4)],
        label_pt,
        round(total_area, 4),
    )


def decode_topojson_geom(geom_obj: dict, arcs: list[list[list[float]]]) -> MultiPolygon:
    def decode_arc(idx: int):
        return arcs[idx] if idx >= 0 else list(reversed(arcs[~idx]))

    def decode_ring(arc_indices: list[int]):
        pts = []
        for a_idx in arc_indices:
            seg = decode_arc(a_idx)
            pts.extend(seg[1:] if pts else seg)
        return pts

    gtype = geom_obj["type"]
    polys = []
    if gtype == "Polygon":
        rings = [decode_ring(r) for r in geom_obj["arcs"]]
        if len(rings[0]) >= 4:
            p = Polygon(rings[0], [r for r in rings[1:] if len(r) >= 4])
            polys.append(p.buffer(0) if not p.is_valid else p)
    elif gtype == "MultiPolygon":
        for poly_arcs in geom_obj["arcs"]:
            rings = [decode_ring(r) for r in poly_arcs]
            if len(rings[0]) >= 4:
                p = Polygon(rings[0], [r for r in rings[1:] if len(r) >= 4])
                polys.append(p.buffer(0) if not p.is_valid else p)
    if not polys:
        return MultiPolygon()
    return to_multipolygon(unary_union(polys))


CURATED_KINGDOMS = {
    "2": ("United States", "#5482b8"),
    "20": ("Canada", "#cf6862"),
    "70": ("Mexico", "#5ea365"),
    "95": ("Panama", "#8fb359"),
    "100": ("Colombia", "#dba83d"),
    "140": ("Brazil", "#5da354"),
    "160": ("Argentina", "#5898bd"),
    "200": ("British Empire", "#d16270"),
    "205": ("Ireland", "#52a368"),
    "210": ("Netherlands", "#de7d3e"),
    "211": ("Belgium", "#d9b03b"),
    "212": ("Luxembourg", "#58b094"),
    "220": ("France", "#547ec2"),
    "220_VICHY": ("Vichy France", "#9e6ba8"),
    "225": ("Switzerland", "#cf574e"),
    "230": ("Spain", "#de9f3c"),
    "235": ("Portugal", "#459e88"),
    "255": ("German Reich / Germany", "#8c62a6"),
    "260": ("West Germany", "#946ab0"),
    "265": ("East Germany", "#bf5266"),
    "290": ("Poland", "#cf638a"),
    "300": ("Austria-Hungary", "#cf8342"),
    "305": ("Austria", "#d99252"),
    "310": ("Hungary", "#73a64e"),
    "315": ("Czechoslovakia", "#499eb3"),
    "325": ("Italy", "#59a663"),
    "339": ("Albania", "#c75852"),
    "345": ("Yugoslavia / Serbia", "#8668b3"),
    "350": ("Greece", "#4b93bf"),
    "355": ("Bulgaria", "#7da854"),
    "360": ("Romania", "#d99b43"),
    "365": ("Russian Empire / USSR / Russia", "#629c59"),
    "369": ("Ukraine", "#dbb042"),
    "380": ("Sweden", "#4f86bd"),
    "385": ("Norway", "#cc665c"),
    "390": ("Denmark", "#c45472"),
    "530": ("Ethiopia", "#aba044"),
    "600": ("Morocco", "#cc6d49"),
    "615": ("Algeria", "#4da18d"),
    "640": ("Ottoman Empire / Turkey", "#d16b47"),
    "645": ("Iraq", "#ba8449"),
    "630": ("Persia / Iran", "#9968ad"),
    "651": ("Egypt", "#d4a146"),
    "666": ("Israel", "#4c8ec2"),
    "690": ("Kuwait", "#6ea874"),
    "710": ("China", "#dba13b"),
    "731": ("North Korea", "#bf5454"),
    "732": ("South Korea", "#528ec2"),
    "740": ("Japanese Empire / Japan", "#cc5a66"),
    "750": ("India", "#d98043"),
    "770": ("Pakistan", "#4f9c68"),
    "800": ("Siam / Thailand", "#9b6eb0"),
    "816": ("Vietnam", "#cc5e58"),
    "850": ("Indonesia", "#cf6d66"),
    "900": ("Australia", "#d49c4a"),
}

WIDE_ATLAS_PALETTE = [
    "#d16270", "#547ec2", "#5da354", "#de9f3c", "#8c62a6",
    "#de7d3e", "#459e88", "#cf638a", "#73a64e", "#4b93bf",
    "#d9b03b", "#c75852", "#58b094", "#9968ad", "#cf8342",
    "#629c59", "#8668b3", "#aba044", "#c45472", "#499eb3",
    "#d16b47", "#52a368", "#ba8449", "#5482b8",
]


def hex_to_rgb(h: str) -> tuple[int, int, int]:
    s = h.lstrip("#")
    return int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16)


def color_dist_sq(h1: str, h2: str) -> float:
    r1, g1, b1 = hex_to_rgb(h1)
    r2, g2, b2 = hex_to_rgb(h2)
    # Perceptually weighted RGB distance
    dr, dg, db = r1 - r2, g1 - g2, b1 - b2
    return 2.2 * dr * dr + 4.0 * dg * dg + 1.8 * db * db


def hsl_to_hex(h: float, s: float, l: float) -> str:
    c = (1 - abs(2 * l - 1)) * s
    x = c * (1 - abs((h / 60.0) % 2 - 1))
    m = l - c / 2
    if h < 60:
        r, g, b = c, x, 0.0
    elif h < 120:
        r, g, b = x, c, 0.0
    elif h < 180:
        r, g, b = 0.0, c, x
    elif h < 240:
        r, g, b = 0.0, x, c
    elif h < 300:
        r, g, b = x, 0.0, c
    else:
        r, g, b = c, 0.0, x
    return f"#{int(round((r + m) * 255)):02x}{int(round((g + m) * 255)):02x}{int(round((b + m) * 255)):02x}"


def main():
    wiki_cache = json.loads((RAW / "wiki_cache.json").read_text())
    wiki_events_map = wiki_cache.get("events", {})
    wiki_countries_map = wiki_cache.get("countries", {})
    wiki_events_spec = wiki_cache.get("events_spec", [])

    print("1. Building Smooth, Clean Coastlines + Generated Coastal Foam & Ripple Curves...")
    # Smooth round-cap Suez & Panama canal channels
    suez_line = LineString([
        (32.305, 31.32), (32.325, 30.85), (32.345, 30.42), (32.380, 30.22), (32.555, 29.88)
    ])
    suez_cut = suez_line.buffer(0.032, cap_style=1, join_style=1, quad_segs=8)

    panama_line = LineString([
        (-79.935, 9.40), (-79.840, 9.22), (-79.720, 9.11), (-79.595, 9.01), (-79.515, 8.86)
    ])
    panama_cut = panama_line.buffer(0.032, cap_style=1, join_style=1, quad_segs=8)
    panama_open_tick = ym_to_tick(1914, 2)

    # Use ne_50m_land as clean base + add important 10m islands (Hong Kong, Singapore, Malta, Bahrain, Zanzibar, Caribbean)
    # and apply Chaikin corner-smoothing so coastlines are silky-smooth curves with zero fractal V-spikes!
    with open(RAW / "ne_50m_land.geojson") as f:
        ne50_fc = json.load(f)

    smoothed_polys = []
    for ft in ne50_fc["features"]:
        if not ft.get("geometry"):
            continue
        for p in to_multipolygon(shape(ft["geometry"])).geoms:
            if p.bounds[3] < -63.0 or p.area < 1.5e-3:
                continue
            sp = smooth_polygon_coast(p)
            if not sp.is_empty:
                smoothed_polys.extend(to_multipolygon(sp).geoms)

    smooth_base_mp = to_multipolygon(unary_union(smoothed_polys))
    panama_plug_mp = to_multipolygon(smooth_base_mp.intersection(panama_cut))
    permanent_land_mp = to_multipolygon(smooth_base_mp.difference(unary_union([suez_cut, panama_cut])))

    # Generate Smooth Coastal Foam Ribbon (0 .. 0.034 deg off coast) & Two Concentric Smooth Ripple Curves!
    print("   Generating smooth non-overlapping coastal foam bands & ripple lines...")
    foam_outer = permanent_land_mp.buffer(0.034, join_style=1, quad_segs=6)
    foam_band_mp = to_multipolygon(foam_outer.difference(permanent_land_mp))
    foam_rings_out, _, _, _ = poly_to_rings(foam_band_mp, tol=0.008)

    ripple_1 = permanent_land_mp.buffer(0.056, join_style=1, quad_segs=6).boundary
    ripple_2 = permanent_land_mp.buffer(0.092, join_style=1, quad_segs=6).boundary
    # Break ripple_2 into natural intermittent wave segments by intersecting with a diagonal wave mask or extracting clean curves
    ripple_lines_out = extract_lines(ripple_1, min_len_deg=0.25, tol=0.012)

    # For outer ripple_2, sample intermittent organic wave arcs (every ~45% of arc length) like classic coastal water-lining!
    for line in extract_lines(ripple_2, min_len_deg=0.6, tol=0.014):
        n = len(line)
        i = 0
        while i + 4 < n:
            seg_len = min(10, n - i)
            ripple_lines_out.append(line[i : i + seg_len])
            i += seg_len + 6

    land_features_out = []
    exact_perm_polys = []
    for p in permanent_land_mp.geoms:
        if p.area < 8e-4:
            continue
        rings, bbox, _, _ = poly_to_rings(MultiPolygon([p]), tol=0.004)
        if rings:
            land_features_out.append({
                "id": len(land_features_out),
                "startTick": 0,
                "endTick": TOTAL_TICKS - 1,
                "rings": rings,
                "bbox": bbox,
            })
            for pr in rings:
                ep = Polygon(pr[0], pr[1:] if len(pr) > 1 else [])
                if not ep.is_valid:
                    ep = ep.buffer(0)
                if not ep.is_empty:
                    exact_perm_polys.extend(to_multipolygon(ep).geoms)

    exact_panama_polys = []
    if not panama_plug_mp.is_empty:
        rings, bbox, _, _ = poly_to_rings(panama_plug_mp, tol=0.002)
        if rings:
            land_features_out.append({
                "id": len(land_features_out),
                "startTick": 0,
                "endTick": panama_open_tick - 1,
                "rings": rings,
                "bbox": bbox,
            })
            for pr in rings:
                ep = Polygon(pr[0], pr[1:] if len(pr) > 1 else [])
                if not ep.is_valid:
                    ep = ep.buffer(0)
                if not ep.is_empty:
                    exact_panama_polys.extend(to_multipolygon(ep).geoms)

    # Use the EXACT serialized & rounded land-physical.json geometry as the clipping mask
    # so every country coastline shares bit-for-bit identical vertices with land-physical.json!
    permanent_land_mp = to_multipolygon(unary_union(exact_perm_polys))
    panama_plug_mp = to_multipolygon(unary_union(exact_panama_polys)) if exact_panama_polys else MultiPolygon()

    land_out_path = OUT / "land-physical.json"
    with open(land_out_path, "w") as f:
        json.dump(
            {
                "lands": land_features_out,
                "foamPolys": foam_rings_out,
                "rippleLines": ripple_lines_out,
            },
            f,
            separators=(",", ":"),
        )
    print(
        f"   Wrote {land_out_path.name}: {land_out_path.stat().st_size / 1024:.1f} KB "
        f"({len(land_features_out)} smooth land polys, {len(foam_rings_out)} foam bands, {len(ripple_lines_out)} ripple arcs)."
    )

    print("2. Loading CShapes 2.0 & Discretizing 536 Seasons...")
    tj_path = RAW / "cshapes" / "inst" / "extdata" / "cshapes_2_gw.topojson.xz"
    with lzma.open(tj_path) as f:
        tj = json.load(f)
    raw_arcs = tj["arcs"]
    raw_geoms = tj["objects"]["cshapes_2_gw"]["geometries"]

    ind_names = {}
    for g in raw_geoms:
        p = g["properties"]
        if p["status"] == "independent":
            ind_names[str(p["gwcode"])] = p["country_name"]

    raw_slices = []
    kingdoms: dict[str, dict] = {}

    def ensure_kingdom(kid: str, fallback_name: str):
        if kid in kingdoms:
            return
        if kid in CURATED_KINGDOMS:
            kname, color = CURATED_KINGDOMS[kid]
        else:
            kname = ind_names.get(kid, fallback_name).split(" (")[0]
            seed = sum(ord(ch) * (i + 17) for i, ch in enumerate(kid))
            hue = (seed * 137.508) % 360.0
            color = hsl_to_hex(hue, 0.32, 0.56)
        w_info = wiki_countries_map.get(kid) or {
            "extract": f"{kname} is a historical sovereign territory represented across 1886–2019.",
            "url": f"https://en.wikipedia.org/wiki/{kname.replace(' ', '_')}",
        }
        kingdoms[kid] = {
            "id": kid,
            "name": kname,
            "color": color,
            "overview": w_info["extract"],
            "wikipediaUrl": w_info["url"],
            "lifespans": [],
            "eventIds": [],
        }

    for idx, g in enumerate(raw_geoms):
        p = g["properties"]
        owner_raw = str(p["owner"])
        gwcode = str(p["gwcode"])
        kid = f"INT_{gwcode}" if owner_raw in ("0", "1") else owner_raw
        ensure_kingdom(kid, p["country_name"])
        poly = to_multipolygon(decode_topojson_geom(g, raw_arcs).difference(suez_cut))
        raw_slices.append({
            "id": idx,
            "gwcode": int(p["gwcode"]),
            "kingdomId": kid,
            "territoryName": p["country_name"],
            "status": p["status"],
            "capname": p["capname"],
            "caplat": float(p["caplat"]),
            "caplong": float(p["caplong"]),
            "d_start": parse_ymd(p["start"]),
            "d_end": parse_ymd(p["end"]),
            "poly": poly,
        })

    ensure_kingdom("220_VICHY", "Vichy France")
    ensure_kingdom("666", "Israel")

    rep_dates: list[date] = []
    for t in range(TOTAL_TICKS):
        w0, w1 = season_date_window(t)
        cuts = {w0, w1 + timedelta(days=1)}
        for s in raw_slices:
            if w0 <= s["d_start"] <= w1:
                cuts.add(s["d_start"])
            if w0 <= s["d_end"] < w1:
                cuts.add(s["d_end"] + timedelta(days=1))
        sorted_cuts = sorted(cuts)
        if len(sorted_cuts) <= 2:
            rep_dates.append(w0 + (w1 - w0) // 2)
        else:
            prev_date = rep_dates[-1] if t > 0 else w0
            _, next_w1 = season_date_window(min(TOTAL_TICKS - 1, t + 1))
            prev_active = {s["id"] for s in raw_slices if s["d_start"] <= prev_date <= s["d_end"]}
            next_active = {s["id"] for s in raw_slices if s["d_start"] <= next_w1 <= s["d_end"]}
            best_score = -1e9
            best_mid = w0 + (w1 - w0) // 2
            for i in range(len(sorted_cuts) - 1):
                ia = sorted_cuts[i]
                ib = sorted_cuts[i + 1] - timedelta(days=1)
                probe = ia + (ib - ia) // 2
                cur_active = {s["id"] for s in raw_slices if s["d_start"] <= probe <= s["d_end"]}
                transient_gain = len(cur_active - prev_active - next_active) * 1000
                diff_prev = len(cur_active ^ prev_active) * 10
                diff_next = len(cur_active ^ next_active) * 10
                score = transient_gain + min(diff_prev, diff_next) * 5 + diff_prev
                if score > best_score:
                    best_score = score
                    best_mid = probe
            rep_dates.append(best_mid)

    active_ticks_per_slice: dict[int, list[int]] = defaultdict(list)
    for t, rd in enumerate(rep_dates):
        for s in raw_slices:
            if s["d_start"] <= rd <= s["d_end"]:
                active_ticks_per_slice[s["id"]].append(t)

    base_slices = []
    for s in raw_slices:
        tlist = active_ticks_per_slice.get(s["id"], [])
        if not tlist or s["poly"].is_empty:
            continue
        poly = s["poly"]
        if tlist[0] >= panama_open_tick:
            poly = to_multipolygon(poly.difference(panama_cut))
        base_slices.append({
            "kingdomId": s["kingdomId"],
            "territoryName": s["territoryName"],
            "startTick": tlist[0],
            "endTick": tlist[-1],
            "poly": poly,
            "capname": s["capname"],
            "caplat": s["caplat"],
            "caplong": s["caplong"],
        })

    print("3. Applying Effective De Facto Wartime Occupations & Invasions...")
    zone_occupee_poly = Polygon([
        (-5.5, 43.2), (0.2, 43.2), (0.8, 45.8), (3.5, 46.5), (5.8, 46.8),
        (8.5, 47.5), (8.5, 51.5), (-5.5, 51.5), (-5.5, 43.2)
    ])
    metro_france_box = box(-5.5, 41.2, 9.8, 51.5)
    benelux_box = box(2.3, 49.4, 7.4, 53.7)
    denmark_norway_box = box(4.0, 54.4, 31.5, 71.5)
    austria_czech_box = box(9.4, 46.3, 22.8, 51.2)
    poland_west_box = box(14.0, 49.0, 23.6, 55.0)
    poland_east_box = box(23.6, 48.0, 28.5, 56.0)
    baltics_box = box(20.5, 53.8, 28.3, 59.8)
    barbarossa_1941_box = box(20.0, 44.0, 37.2, 60.2)
    barbarossa_1943_box = box(20.0, 46.0, 30.8, 59.5)
    balkans_axis_box = box(13.5, 34.8, 29.5, 46.9)
    albania_box = box(19.0, 39.6, 21.2, 42.7)
    ethiopia_box = box(33.0, 3.3, 48.0, 15.2)
    manchuria_box = box(118.5, 39.8, 135.2, 53.6)
    east_china_occ_box = Polygon([
        (113.0, 21.5), (123.0, 21.5), (123.5, 40.5), (112.5, 40.5), (114.2, 30.0), (113.0, 21.5)
    ])
    hk_box = box(113.82, 22.15, 114.45, 22.56)
    macau_box = box(113.50, 22.10, 113.62, 22.23)
    se_asia_japan_box = box(92.0, -11.5, 141.0, 22.0)
    smyrna_box = box(26.2, 37.8, 28.2, 39.5)
    sinai_box = Polygon([
        (32.33, 31.30), (34.25, 31.30), (34.92, 29.50), (34.25, 27.70), (32.55, 29.88), (32.33, 31.30)
    ])
    kuwait_box = box(46.5, 28.5, 48.6, 30.2)
    crimea_box = box(32.4, 44.3, 36.7, 46.15)
    wwi_belgium_box = box(2.5, 49.4, 6.4, 51.55)
    wwi_poland_baltics_box = box(17.5, 50.5, 26.8, 57.8)

    EFFECTIVE_OCCUPATIONS = [
        ({"710"}, hk_box, 0, ym_to_tick(1997, 1), "200", "British Hong Kong"),
        ({"710"}, macau_box, 0, ym_to_tick(1999, 2), "235", "Portuguese Macau"),
        ({"211"}, wwi_belgium_box, ym_to_tick(1914, 3), ym_to_tick(1918, 2), "255", "German-occupied Belgium (WWI)"),
        ({"365"}, wwi_poland_baltics_box, ym_to_tick(1915, 2), ym_to_tick(1918, 2), "255", "Ober Ost (WWI)"),
        ({"640"}, smyrna_box, ym_to_tick(1919, 2), ym_to_tick(1922, 2), "350", "Greek Zone of Smyrna"),
        ({"710"}, manchuria_box, ym_to_tick(1931, 3), ym_to_tick(1945, 1), "740", "Manchukuo (Japanese Occupation)"),
        ({"710"}, east_china_occ_box, ym_to_tick(1937, 3), ym_to_tick(1945, 1), "740", "Japanese-occupied Eastern China"),
        ({"530"}, ethiopia_box, ym_to_tick(1936, 2), ym_to_tick(1941, 0), "325", "Italian East Africa"),
        ({"339"}, albania_box, ym_to_tick(1939, 1), ym_to_tick(1943, 2), "325", "Italian Protectorate of Albania"),
        ({"339", "325"}, albania_box, ym_to_tick(1943, 3), ym_to_tick(1944, 2), "255", "German-occupied Albania"),
        ({"305"}, austria_czech_box, ym_to_tick(1938, 1), ym_to_tick(1945, 0), "255", "Ostmark (Annexed Austria)"),
        ({"315"}, austria_czech_box, ym_to_tick(1939, 1), ym_to_tick(1945, 0), "255", "Protectorate of Bohemia & Moravia"),
        ({"290"}, poland_west_box, ym_to_tick(1939, 3), ym_to_tick(1941, 1), "255", "German-occupied Poland"),
        ({"290"}, poland_east_box, ym_to_tick(1939, 3), ym_to_tick(1941, 1), "365", "Soviet-occupied Eastern Poland"),
        ({"366", "367", "368"}, baltics_box, ym_to_tick(1940, 2), ym_to_tick(1941, 1), "365", "Soviet-occupied Baltic States"),
        ({"390", "385"}, denmark_norway_box, ym_to_tick(1940, 1), ym_to_tick(1945, 0), "255", "German-occupied Denmark & Norway"),
        ({"210", "211", "212"}, benelux_box, ym_to_tick(1940, 2), ym_to_tick(1944, 2), "255", "German-occupied Low Countries"),
        ({"220"}, zone_occupee_poly, ym_to_tick(1940, 2), ym_to_tick(1944, 1), "255", "German-occupied France"),
        ({"220"}, metro_france_box, ym_to_tick(1940, 2), ym_to_tick(1942, 2), "220_VICHY", "Vichy France"),
        ({"220", "220_VICHY"}, metro_france_box, ym_to_tick(1942, 3), ym_to_tick(1944, 1), "255", "German-occupied France (Case Anton)"),
        ({"345", "350"}, balkans_axis_box, ym_to_tick(1941, 1), ym_to_tick(1944, 2), "255", "Axis-occupied Balkans & Greece"),
        ({"290", "365", "366", "367", "368"}, barbarossa_1941_box, ym_to_tick(1941, 2), ym_to_tick(1943, 2), "255", "Reichskommissariat Ostland & Ukraine"),
        ({"290", "365", "366", "367", "368"}, barbarossa_1943_box, ym_to_tick(1943, 3), ym_to_tick(1944, 1), "255", "German Eastern Front Occupation"),
        ({"200", "710"}, hk_box, ym_to_tick(1941, 3), ym_to_tick(1945, 1), "740", "Japanese-occupied Hong Kong"),
        ({"2", "200", "210", "220", "840", "850"}, se_asia_japan_box, ym_to_tick(1942, 0), ym_to_tick(1945, 1), "740", "Japanese-occupied Southeast Asia"),
        ({"651"}, sinai_box, ym_to_tick(1967, 2), ym_to_tick(1982, 0), "666", "Israeli-occupied Sinai Peninsula"),
        ({"690"}, kuwait_box, ym_to_tick(1990, 2), ym_to_tick(1990, 3), "645", "Iraqi-occupied Kuwait"),
        ({"369"}, crimea_box, ym_to_tick(2014, 1), TOTAL_TICKS - 1, "365", "Russian-controlled Crimea"),
    ]

    working_slices = base_slices
    for target_kids, occ_geom, os_tick, oe_tick, occ_kid, occ_label in EFFECTIVE_OCCUPATIONS:
        next_slices = []
        carved_by_iv: dict[tuple[int, int], list[MultiPolygon]] = defaultdict(list)
        for sl in working_slices:
            if sl["kingdomId"] not in target_kids:
                next_slices.append(sl)
                continue
            s0, s1 = sl["startTick"], sl["endTick"]
            ov0, ov1 = max(s0, os_tick), min(s1, oe_tick)
            if ov0 > ov1 or not sl["poly"].intersects(occ_geom):
                next_slices.append(sl)
                continue
            inter = to_multipolygon(sl["poly"].intersection(occ_geom))
            if inter.is_empty or inter.area < 1e-4:
                next_slices.append(sl)
                continue
            rem = to_multipolygon(sl["poly"].difference(occ_geom))
            if s0 < ov0:
                next_slices.append({**sl, "endTick": ov0 - 1})
            if s1 > ov1:
                next_slices.append({**sl, "startTick": ov1 + 1})
            if not rem.is_empty and rem.area >= 1e-4:
                next_slices.append({**sl, "startTick": ov0, "endTick": ov1, "poly": rem})
            carved_by_iv[(ov0, ov1)].append(inter)
        for (iv0, iv1), mps in carved_by_iv.items():
            merged_occ = to_multipolygon(unary_union(mps))
            if not merged_occ.is_empty:
                next_slices.append({
                    "kingdomId": occ_kid,
                    "territoryName": occ_label,
                    "startTick": iv0,
                    "endTick": iv1,
                    "poly": merged_occ,
                    "capname": "",
                    "caplat": 0.0,
                    "caplong": 0.0,
                })
        working_slices = next_slices

    final_slices = []
    for sl in working_slices:
        if sl["startTick"] < panama_open_tick <= sl["endTick"] and sl["poly"].intersects(panama_cut):
            post_poly = to_multipolygon(sl["poly"].difference(panama_cut))
            final_slices.append({**sl, "endTick": panama_open_tick - 1})
            if not post_poly.is_empty:
                final_slices.append({**sl, "startTick": panama_open_tick, "poly": post_poly})
        else:
            final_slices.append(sl)

    print("4. Aligning Country Coasts 100% to Smooth Coastlines & Extracting Internal-Only Land Borders...")
    # Tile EXACT serialized physical land & coastal boundary into fast 8x8 deg spatial tiles!
    land_tiles = []
    coast_band_tiles = []
    for tx in range(-180, 180, 8):
        for ty in range(-66, 84, 8):
            tbox = box(tx, ty, tx + 8, ty + 8)
            if not permanent_land_mp.intersects(tbox):
                continue
            lp = permanent_land_mp.intersection(tbox)
            if lp.is_empty:
                continue
            land_tiles.append(lp)
            b_line = permanent_land_mp.boundary.intersection(tbox.buffer(0.05))
            if not b_line.is_empty:
                coast_band_tiles.append(b_line.buffer(0.016, quad_segs=2))

    tile_tree = STRtree(land_tiles)
    coast_band_tree = STRtree(coast_band_tiles) if coast_band_tiles else None

    def clip_to_land(geom, include_panama: bool) -> MultiPolygon:
        if geom.is_empty:
            return MultiPolygon()
        t_idxs = tile_tree.query(geom)
        pieces = []
        for ti in t_idxs:
            inter = geom.intersection(land_tiles[int(ti)])
            if not inter.is_empty:
                pieces.append(inter)
        if include_panama and not panama_plug_mp.is_empty and geom.intersects(panama_plug_mp):
            inter_p = geom.intersection(panama_plug_mp)
            if not inter_p.is_empty:
                pieces.append(inter_p)
        if not pieces:
            return MultiPolygon()
        return to_multipolygon(unary_union(pieces))

    # Step 4a: Pre-simplify raw country inland boundaries BEFORE clipping to exact smooth coastlines,
    # then run progressive neighbor-respecting expansion passes so coastal headlands, border wedges,
    # and tiny CShapes interior seam holes are filled cleanly with zero overlap and zero 12km guard gaps!
    expanded_polys: list[MultiPolygon] = []
    for sl in final_slices:
        mp = sl["poly"]
        if mp.is_empty:
            expanded_polys.append(MultiPolygon())
            continue
        simp = to_multipolygon(mp.simplify(0.004, preserve_topology=True))
        if simp.is_empty:
            simp = mp
        expanded_polys.append(clip_to_land(simp, sl["endTick"] < panama_open_tick))

    # Progressive conformal expansion: small steps first so neighboring countries meet at the
    # exact midline on coastal headlands & wedges without leaving gaps or overlapping neighbors!
    # Using boundary.buffer(step_r) on individual sub-polygons avoids diffing huge continental interiors.
    for step_r in (0.025, 0.08, 0.20, 0.38):
        exp_tree = STRtree(expanded_polys)
        for s_idx, sl in enumerate(final_slices):
            cur_mp = expanded_polys[s_idx]
            if cur_mp.is_empty:
                continue
            inc_pan = sl["endTick"] < panama_open_tick
            new_claims = []
            for sub_p in cur_mp.geoms:
                if sub_p.area < 1e-5:
                    continue
                ring_zone = sub_p.simplify(0.012, preserve_topology=False).boundary.buffer(
                    step_r, join_style=1, quad_segs=3
                )
                land_zone = clip_to_land(ring_zone, inc_pan)
                if land_zone.is_empty:
                    continue
                uncovered = land_zone.difference(sub_p)
                if uncovered.is_empty or uncovered.area < 1e-5:
                    continue

                # Subtract exact (unbuffered!) concurrent neighbor sub-polygons overlapping `uncovered`
                ux0, uy0, ux1, uy1 = uncovered.bounds
                n_idxs = exp_tree.query(uncovered)
                nbr_geoms = []
                for ni in n_idxs:
                    ni = int(ni)
                    if ni == s_idx:
                        continue
                    other = final_slices[ni]
                    if max(sl["startTick"], other["startTick"]) <= min(sl["endTick"], other["endTick"]):
                        op = expanded_polys[ni]
                        for osp in op.geoms:
                            ox0, oy0, ox1, oy1 = osp.bounds
                            if ox1 < ux0 or ox0 > ux1 or oy1 < uy0 or oy0 > uy1:
                                continue
                            if osp.intersects(uncovered):
                                nbr_geoms.append(osp)
                if nbr_geoms:
                    uncovered = uncovered.difference(unary_union(nbr_geoms))
                if not uncovered.is_empty and uncovered.area >= 1e-5:
                    new_claims.append(uncovered)

            if new_claims:
                expanded_polys[s_idx] = to_multipolygon(unary_union([cur_mp, *new_claims]))
        print(f"   Completed conformal coast-expansion pass r={step_r} deg", flush=True)

    # Final pass: fill any tiny spurious interior CShapes holes (< 0.25 deg^2) that lie on physical land
    # and do NOT belong to any concurrent enclave country!
    final_exp_tree = STRtree(expanded_polys)
    serialized_slices = []
    kept_slices = []

    for s_idx, sl in enumerate(final_slices):
        clipped_mp = expanded_polys[s_idx]
        if clipped_mp.is_empty:
            continue

        inc_pan = sl["endTick"] < panama_open_tick
        filled_geoms = []
        changed = False
        for p in clipped_mp.geoms:
            if not p.interiors:
                filled_geoms.append(p)
                continue
            kept_holes = []
            for ir in p.interiors:
                hp = Polygon(ir)
                if hp.area >= 0.25:
                    kept_holes.append(ir)
                    continue
                # Keep hole if it represents real water (not covered by physical land)
                hp_land = clip_to_land(hp, inc_pan)
                if hp_land.area < hp.area * 0.85:
                    kept_holes.append(ir)
                    continue
                # Keep hole if a concurrent other country sits inside it (e.g. San Marino, Lesotho)
                has_enclave = False
                for ni in final_exp_tree.query(hp):
                    ni = int(ni)
                    if ni == s_idx:
                        continue
                    other = final_slices[ni]
                    if max(sl["startTick"], other["startTick"]) <= min(sl["endTick"], other["endTick"]):
                        if expanded_polys[ni].intersects(hp):
                            has_enclave = True
                            break
                if has_enclave:
                    kept_holes.append(ir)
                else:
                    changed = True
            filled_geoms.append(Polygon(p.exterior, kept_holes))

        if changed:
            clipped_mp = clip_to_land(unary_union(filled_geoms), inc_pan)
            if clipped_mp.is_empty:
                continue

        sl["poly"] = clipped_mp
        # tol=0.0 preserves 100% exact vertex identity with land-physical.json coastlines!
        rings, bbox, label_pt, area_deg2 = poly_to_rings(clipped_mp, tol=0.0)
        if not rings:
            continue

        sl["new_id"] = len(kept_slices)
        kept_slices.append(sl)

        poly_meta = []
        for poly_rings in rings:
            ext = poly_rings[0]
            sp_poly = Polygon(ext, poly_rings[1:] if len(poly_rings) > 1 else [])
            if not sp_poly.is_valid:
                sp_poly = sp_poly.buffer(0)
            xs = [pt[0] for pt in ext]
            ys = [pt[1] for pt in ext]
            pbbox = [min(xs), min(ys), max(xs), max(ys)]
            rp = sp_poly.representative_point()
            # Subtract local coast band tiles AND any concurrent SAME-kingdom sub-slices
            # so colonial sub-territories (e.g. French Morocco/Algeria/Tunisia) never draw
            # internal lines inside a unified country!
            b_geom = sp_poly.boundary
            if coast_band_tree is not None:
                cb_idxs = coast_band_tree.query(sp_poly)
                for cbi in cb_idxs:
                    b_geom = b_geom.difference(coast_band_tiles[int(cbi)])
                    if b_geom.is_empty:
                        break
            if not b_geom.is_empty:
                same_k_geoms = []
                for ni in final_exp_tree.query(sp_poly.buffer(0.06)):
                    ni = int(ni)
                    if ni == s_idx:
                        continue
                    other = final_slices[ni]
                    if other["kingdomId"] != sl["kingdomId"]:
                        continue
                    if max(sl["startTick"], other["startTick"]) <= min(sl["endTick"], other["endTick"]):
                        for osp in expanded_polys[ni].geoms:
                            if osp.intersects(sp_poly.buffer(0.06)):
                                same_k_geoms.append(osp.buffer(0.05, quad_segs=2))
                if same_k_geoms:
                    b_geom = b_geom.difference(unary_union(same_k_geoms))
            internal_lines = extract_lines(b_geom, min_len_deg=0.025, tol=0.006)
            poly_meta.append({
                "bbox": pbbox,
                "labelPt": [round(rp.x, 3), round(rp.y, 3)],
                "areaDeg2": round(sp_poly.area, 4),
                "internalBorders": internal_lines,
            })

        serialized_slices.append({
            "id": sl["new_id"],
            "kingdomId": sl["kingdomId"],
            "territoryName": sl["territoryName"],
            "startTick": sl["startTick"],
            "endTick": sl["endTick"],
            "rings": rings,
            "bbox": bbox,
            "labelPt": label_pt,
            "areaDeg2": area_deg2,
            "polyMeta": poly_meta,
        })

    borders_path = OUT / "borders.json"
    with open(borders_path, "w") as f:
        json.dump({"slices": serialized_slices}, f, separators=(",", ":"))
    print(f"   Wrote {borders_path.name}: {borders_path.stat().st_size / 1024:.1f} KB ({len(serialized_slices)} aligned slices).")

    print("5. Computing Connected Land Enclave Components per Epoch...")
    epoch_starts = [0]
    prev_set = frozenset(s["new_id"] for s in kept_slices if s["startTick"] <= 0 <= s["endTick"])
    for t in range(1, TOTAL_TICKS):
        cur_set = frozenset(s["new_id"] for s in kept_slices if s["startTick"] <= t <= s["endTick"])
        if cur_set != prev_set:
            epoch_starts.append(t)
            prev_set = cur_set
    epoch_ends = [epoch_starts[i + 1] - 1 for i in range(len(epoch_starts) - 1)] + [TOTAL_TICKS - 1]

    subpolys = []
    for s in kept_slices:
        for p in s["poly"].geoms:
            if p.area < 5e-5:
                continue
            subpolys.append((len(subpolys), s["new_id"], s["kingdomId"], s["startTick"], s["endTick"], p))

    sub_geoms = [sp[5] for sp in subpolys]
    sub_tree = STRtree(sub_geoms)

    same_kingdom_adj: dict[int, list[int]] = defaultdict(list)
    diff_kingdom_neighbors: dict[str, set[str]] = defaultdict(set)
    for i, (_, _, kid_i, s_i, e_i, poly_i) in enumerate(subpolys):
        for j in sub_tree.query(poly_i.buffer(0.06)):
            j = int(j)
            if j <= i:
                continue
            _, _, kid_j, s_j, e_j, poly_j = subpolys[j]
            if max(s_i, s_j) <= min(e_i, e_j):
                dist_ij = poly_i.distance(poly_j)
                if kid_i == kid_j and dist_ij <= 0.025:
                    same_kingdom_adj[i].append(j)
                    same_kingdom_adj[j].append(i)
                elif kid_i != kid_j and dist_ij <= 0.06:
                    diff_kingdom_neighbors[kid_i].add(kid_j)
                    diff_kingdom_neighbors[kid_j].add(kid_i)

    # Greedy neighbor-contrasting graph coloring for all non-curated kingdoms!
    unassigned_kids = sorted(
        [k for k in kingdoms.keys() if k not in CURATED_KINGDOMS],
        key=lambda k: -len(diff_kingdom_neighbors.get(k, ())),
    )
    for idx_k, kid in enumerate(unassigned_kids):
        nbr_colors = [
            kingdoms[nk]["color"]
            for nk in diff_kingdom_neighbors.get(kid, ())
            if nk in kingdoms and (nk in CURATED_KINGDOMS or nk in unassigned_kids[:idx_k])
        ]
        if not nbr_colors:
            seed = sum(ord(ch) * (i + 19) for i, ch in enumerate(kid))
            kingdoms[kid]["color"] = WIDE_ATLAS_PALETTE[seed % len(WIDE_ATLAS_PALETTE)]
        else:
            # Pick palette color maximizing minimum perceptual distance to all neighboring kingdoms
            best_c = WIDE_ATLAS_PALETTE[0]
            best_score = -1.0
            seed = sum(ord(ch) * (i + 19) for i, ch in enumerate(kid))
            for c_idx, cand_c in enumerate(WIDE_ATLAS_PALETTE):
                min_d = min(color_dist_sq(cand_c, nc) for nc in nbr_colors)
                tie_break = ((c_idx + seed) % len(WIDE_ATLAS_PALETTE)) * 12.0
                if min_d + tie_break > best_score:
                    best_score = min_d + tie_break
                    best_c = cand_c
            kingdoms[kid]["color"] = best_c

    epoch_sub_comp: list[dict[int, int]] = []
    for e_idx, t_rep in enumerate(epoch_starts):
        active_subs = {sp[0] for sp in subpolys if sp[3] <= t_rep <= sp[4]}
        visited = set()
        comp_map = {}
        for sub_id in sorted(active_subs):
            if sub_id in visited:
                continue
            members = []
            stk = [sub_id]
            visited.add(sub_id)
            while stk:
                u = stk.pop()
                members.append(u)
                for v in same_kingdom_adj.get(u, ()):
                    if v in active_subs and v not in visited:
                        visited.add(v)
                        stk.append(v)
            stable_cid = min(members) + 1
            for m in members:
                comp_map[m] = stable_cid
        epoch_sub_comp.append(comp_map)

    print("6. Computing Country Lifespans & Linking Wikipedia Border Events...")
    active_slice_set_by_kt: dict[tuple[str, int], set[int]] = defaultdict(set)
    for s in kept_slices:
        kid = s["kingdomId"]
        for t in range(s["startTick"], s["endTick"] + 1):
            active_slice_set_by_kt[(kid, t)].add(s["new_id"])

    for kid in list(kingdoms.keys()):
        ticks_present = [t for t in range(TOTAL_TICKS) if (kid, t) in active_slice_set_by_kt]
        if not ticks_present:
            del kingdoms[kid]
            continue
        spans = []
        for t in ticks_present:
            if spans and spans[-1][1] == t - 1:
                spans[-1][1] = t
            else:
                spans.append([t, t])
        kingdoms[kid]["lifespans"] = spans

    events_out = []
    tick_kid_covered: set[tuple[int, str]] = set()

    for spec in wiki_events_spec:
        t = ym_to_tick(spec["year"], spec["season"])
        wkey = spec["wikiKey"]
        winfo = wiki_events_map.get(wkey) or {
            "title": wkey,
            "extract": f"Historical event: {wkey}.",
            "url": f"https://en.wikipedia.org/wiki/{wkey.replace(' ', '_')}",
        }
        c_list = [c for c in spec["countries"] if c in kingdoms]
        ev_id = len(events_out)
        events_out.append({
            "id": ev_id,
            "tick": t,
            "year": spec["year"],
            "season": spec["season"],
            "title": winfo["title"],
            "summary": winfo["extract"],
            "wikipediaUrl": winfo["url"],
            "countries": c_list,
            "kind": "war" if any(w in wkey.lower() for w in ["war", "invasion", "occupation", "battle", "operation", "fall", "campaign", "annexation"]) else "treaty",
        })
        for ck in c_list:
            kingdoms[ck]["eventIds"].append(ev_id)
            tick_kid_covered.add((t, ck))

    for kid, kmeta in kingdoms.items():
        for sp_start, sp_end in kmeta["lifespans"]:
            if sp_start > 0 and (sp_start, kid) not in tick_kid_covered:
                yr, sn = START_YEAR + sp_start // 4, sp_start % 4
                ev_id = len(events_out)
                events_out.append({
                    "id": ev_id,
                    "tick": sp_start,
                    "year": yr,
                    "season": sn,
                    "title": f"{kmeta['name']} Established / Sovereignty Restored",
                    "summary": kmeta["overview"],
                    "wikipediaUrl": kmeta["wikipediaUrl"],
                    "countries": [kid],
                    "kind": "created",
                })
                kmeta["eventIds"].append(ev_id)
                tick_kid_covered.add((sp_start, kid))
            if sp_end < TOTAL_TICKS - 1 and (sp_end + 1, kid) not in tick_kid_covered:
                dt = sp_end + 1
                yr, sn = START_YEAR + dt // 4, dt % 4
                ev_id = len(events_out)
                events_out.append({
                    "id": ev_id,
                    "tick": dt,
                    "year": yr,
                    "season": sn,
                    "title": f"{kmeta['name']} Dissolved / Occupied",
                    "summary": kmeta["overview"],
                    "wikipediaUrl": kmeta["wikipediaUrl"],
                    "countries": [kid],
                    "kind": "disappeared",
                })
                kmeta["eventIds"].append(ev_id)
                tick_kid_covered.add((dt, kid))

        prev_s = active_slice_set_by_kt.get((kid, 0), set())
        for t in range(1, TOTAL_TICKS):
            cur_s = active_slice_set_by_kt.get((kid, t), set())
            if cur_s != prev_s:
                if (t, kid) not in tick_kid_covered and cur_s and prev_s:
                    diff_ids = cur_s ^ prev_s
                    sample_sl = next((s for s in kept_slices if s["new_id"] in diff_ids), None)
                    tname = sample_sl["territoryName"] if sample_sl else kmeta["name"]
                    gained = bool(cur_s - prev_s)
                    yr, sn = START_YEAR + t // 4, t % 4
                    ev_id = len(events_out)
                    events_out.append({
                        "id": ev_id,
                        "tick": t,
                        "year": yr,
                        "season": sn,
                        "title": f"{kmeta['name']} Border Redrawn ({tname})",
                        "summary": f"Territorial borders of {kmeta['name']} {'expanded' if gained else 'shifted'} involving {tname}.",
                        "wikipediaUrl": kmeta["wikipediaUrl"],
                        "countries": [kid],
                        "kind": "border_change",
                    })
                    kmeta["eventIds"].append(ev_id)
                    tick_kid_covered.add((t, kid))
                prev_s = cur_s
        kmeta["eventIds"] = sorted(set(kmeta["eventIds"]), key=lambda eid: events_out[eid]["tick"])

    print("7. Classifying Coastlines, Ports, Terrain, and Mapping Cities...")
    coast_lines = [p.exterior for p in permanent_land_mp.geoms] + [suez_line, panama_line]
    coast_tree = STRtree(coast_lines)

    with open(RAW / "ne_10m_ports.geojson") as f:
        ports_fc = json.load(f)
    port_pts = [shape(ft["geometry"]) for ft in ports_fc["features"] if ft.get("geometry")]
    port_tree = STRtree(port_pts)

    with open(RAW / "ne_50m_geography_regions_polys.geojson") as f:
        geo_fc = json.load(f)
    terrain_polys, terrain_weights = [], []
    for ft in geo_fc["features"]:
        if not ft.get("geometry"):
            continue
        fcla = ft["properties"].get("FEATURECLA", "")
        mult = {"Range/mtn": 2.6, "Gorge": 2.4, "Desert": 2.0, "Tundra": 1.9, "Plateau": 1.65, "Foothills": 1.45, "Wetlands": 1.55}.get(fcla, 1.0)
        if mult > 1.0:
            g = shape(ft["geometry"])
            terrain_polys.append(g.buffer(0) if not g.is_valid else g)
            terrain_weights.append(mult)
    terrain_tree = STRtree(terrain_polys)

    with open(RAW / "ne_50m_geography_regions_elevation_points.geojson") as f:
        elev_fc = json.load(f)
    high_peaks = [
        (shape(ft["geometry"]).x, shape(ft["geometry"]).y, float(ft["properties"].get("elevation") or 0))
        for ft in elev_fc["features"]
        if ft.get("geometry") and (ft["properties"].get("elevation") or 0) >= 2500
    ]

    terrain_grid = []
    for r in range(90):
        lat = -89.0 + r * 2.0
        for c in range(180):
            lng = -179.0 + c * 2.0
            pt = Point(lng, lat)
            val = 1.0
            for idx in terrain_tree.query(pt):
                if terrain_polys[int(idx)].contains(pt):
                    val = max(val, terrain_weights[int(idx)])
            for px, py, el in high_peaks:
                if abs(px - lng) <= 4.0 and abs(py - lat) <= 4.0:
                    dkm = haversine_km(lng, lat, px, py)
                    if dkm < 320:
                        val = max(val, min(3.5, 1.4 + el / 2400.0) * (1.0 - (dkm / 320.0) * 0.45))
            terrain_grid.append(int(round(min(3.5, max(1.0, val)) * 10)))

    def lookup_terrain(lng: float, lat: float) -> float:
        r = max(0, min(89, int((lat + 90.0) // 2.0)))
        c = max(0, min(179, int((lng + 180.0) // 2.0)))
        return terrain_grid[r * 180 + c] / 10.0

    candidates = []
    seen_coord = set()
    PINNED_CITIES = [
        ("Port Said", 32.3019, 31.2653, 600000, 0, 3),
        ("Suez", 32.5498, 29.9668, 550000, 0, 3),
        ("Colón", -79.9001, 9.3545, 250000, 0, 4),
        ("Panama City", -79.5199, 8.9824, 880000, 1, 2),
        ("Hong Kong", 114.1694, 22.3193, 7000000, 1, 1),
        ("Macau", 113.5439, 22.1987, 650000, 0, 3),
        ("Gibraltar", -5.3536, 36.1408, 34000, 0, 3),
        ("Paris", 2.3522, 48.8566, 9800000, 1, 1),
        ("Vichy", 3.4265, 46.1271, 65000, 0, 5),
    ]
    for nm, lng, lat, pop, cap, srank in PINNED_CITIES:
        seen_coord.add((round(lng, 1), round(lat, 1)))
        candidates.append({"name": nm, "lng": lng, "lat": lat, "pop": pop, "cap": cap, "scalerank": srank})

    with open(RAW / "ne_10m_populated_places_simple.geojson") as f:
        places_fc = json.load(f)
    for ft in places_fc["features"]:
        if not ft.get("geometry"):
            continue
        p = ft["properties"]
        lng, lat = ft["geometry"]["coordinates"]
        if lat < -58 or lat > 78:
            continue
        key = (round(lng, 1), round(lat, 1))
        if key in seen_coord:
            continue
        seen_coord.add(key)
        candidates.append({
            "name": p.get("name") or p.get("nameascii") or "Unknown",
            "lng": round(float(lng), 4),
            "lat": round(float(lat), 4),
            "pop": int(p.get("pop_max") or 0),
            "cap": int(p.get("adm0cap") or 0),
            "scalerank": int(p.get("scalerank") or 10),
        })

    valid_candidates = []
    for cand in candidates:
        pt = Point(cand["lng"], cand["lat"])
        hit_subs = [int(i) for i in sub_tree.query(pt) if sub_geoms[int(i)].contains(pt)]
        if not hit_subs:
            near_idxs = [int(i) for i in sub_tree.query(pt.buffer(0.12))]
            if near_idxs:
                dists = [(sub_geoms[i].distance(pt), i) for i in near_idxs]
                min_d = min(d for d, _ in dists)
                if min_d <= 0.12:
                    hit_subs = [i for d, i in dists if d <= min_d + 0.03]
        if not hit_subs:
            continue

        epoch_kc = []
        covered = 0
        for e_idx, t_rep in enumerate(epoch_starts):
            chosen_sub = None
            for sub_id in hit_subs:
                if subpolys[sub_id][3] <= t_rep <= subpolys[sub_id][4]:
                    if sub_geoms[sub_id].contains(pt):
                        chosen_sub = sub_id
                        break
                    if chosen_sub is None:
                        chosen_sub = sub_id
            if chosen_sub is not None:
                epoch_kc.append((subpolys[chosen_sub][2], epoch_sub_comp[e_idx][chosen_sub]))
                covered += 1
            else:
                epoch_kc.append(None)

        if covered < len(epoch_starts) * 0.85:
            continue

        for i in range(len(epoch_kc)):
            if epoch_kc[i] is None:
                for delta in range(1, len(epoch_kc)):
                    if i - delta >= 0 and epoch_kc[i - delta] is not None:
                        epoch_kc[i] = epoch_kc[i - delta]
                        break
                    if i + delta < len(epoch_kc) and epoch_kc[i + delta] is not None:
                        epoch_kc[i] = epoch_kc[i + delta]
                        break

        near_coast = any(coast_lines[int(i)].distance(pt) <= 0.22 for i in coast_tree.query(pt.buffer(0.24)))
        near_port = any(port_pts[int(i)].distance(pt) <= 0.18 for i in port_tree.query(pt.buffer(0.20)))
        in_great_lakes = (-93 <= cand["lng"] <= -75.5 and 41.0 <= cand["lat"] <= 49.5) and not near_coast
        in_caspian = (46.0 <= cand["lng"] <= 55.0 and 36.3 <= cand["lat"] <= 47.5) and not near_coast
        is_port = bool((near_coast or near_port) and not in_great_lakes and not in_caspian)
        if cand["name"] in ("Paris", "Vichy", "Madrid", "Berlin", "Vienna", "Moscow", "Beijing"):
            is_port = False

        runs = []
        for e_idx, (kid, comp_id) in enumerate(epoch_kc):
            ts, te = epoch_starts[e_idx], epoch_ends[e_idx]
            if runs and runs[-1]["k"] == kid and runs[-1]["p"] == comp_id and runs[-1]["e"] == ts - 1:
                runs[-1]["e"] = te
            else:
                runs.append({"s": ts, "e": te, "k": kid, "p": comp_id})

        k_runs = []
        for r in runs:
            if k_runs and k_runs[-1][2] == r["k"]:
                k_runs[-1] = (k_runs[-1][0], r["e"], r["k"])
            else:
                k_runs.append((r["s"], r["e"], r["k"]))

        cand["isPort"] = is_port
        cand["basin"] = 0 if is_port else -1
        cand["terrain"] = lookup_terrain(cand["lng"], cand["lat"])
        cand["runs"] = runs
        cand["changes_kingdom"] = len(k_runs) > 1
        cand["region_sig"] = (tuple(k_runs), runs[0]["p"], runs[-1]["p"])
        valid_candidates.append(cand)

    selected = []
    selected_set = set()

    def rank_key(idx: int):
        c = valid_candidates[idx]
        return (1 if c["isPort"] else 0, c["cap"], -c["scalerank"], c["pop"])

    by_region: dict[tuple, list[int]] = defaultdict(list)
    for idx, c in enumerate(valid_candidates):
        by_region[c["region_sig"]].append(idx)

    for _, idxs in by_region.items():
        idxs_sorted = sorted(idxs, key=rank_key, reverse=True)
        best_idx = idxs_sorted[0]
        if best_idx not in selected_set:
            selected_set.add(best_idx)
            selected.append(best_idx)
        if valid_candidates[best_idx]["changes_kingdom"] and len(idxs_sorted) > 1:
            bc = valid_candidates[best_idx]
            for extra_idx in idxs_sorted[1:]:
                ec = valid_candidates[extra_idx]
                if haversine_km(bc["lng"], bc["lat"], ec["lng"], ec["lat"]) > 380:
                    selected_set.add(extra_idx)
                    selected.append(extra_idx)
                    break

    must_have = {
        "Port Said", "Suez", "Colón", "Panama City", "Hong Kong", "Macau", "Gibraltar", "Paris", "Vichy",
        "London", "Calais", "Marseille", "Bordeaux", "Berlin", "Hamburg", "Rome", "Venice", "Trieste", "Rijeka",
        "Madrid", "Lisbon", "Vienna", "Prague", "Warsaw", "Gdansk", "Danzig", "Lviv", "Vilnius", "Riga",
        "Moscow", "St. Petersburg", "Kyiv", "Odessa", "Sevastopol", "Istanbul", "Izmir", "Athens",
        "Belgrade", "Sarajevo", "Bucharest", "Cairo", "Alexandria", "Jerusalem", "Baghdad", "Kuwait City",
        "Aden", "Sanaa", "Muscat", "Tehran", "Karachi", "Mumbai", "Goa", "Colombo", "Kolkata", "Yangon",
        "Singapore", "Jakarta", "Manila", "Shanghai", "Beijing", "Harbin", "Vladivostok", "Seoul", "Tokyo",
        "Algiers", "Oran", "Tunis", "Casablanca", "Dakar", "Lagos", "Addis Ababa", "Mombasa", "Cape Town",
        "New York", "New Orleans", "San Francisco", "Havana", "San Juan", "Lima", "Buenos Aires", "Rio de Janeiro",
        "Sydney", "Melbourne", "Auckland", "Strasbourg",
    }
    for idx, c in enumerate(valid_candidates):
        if idx not in selected_set and c["name"] in must_have:
            if all(haversine_km(c["lng"], c["lat"], valid_candidates[s]["lng"], valid_candidates[s]["lat"]) > 28 for s in selected):
                selected_set.add(idx)
                selected.append(idx)

    for pass_ports_only, min_gap_km in [(True, 340.0), (False, 410.0)]:
        pool = [i for i, c in enumerate(valid_candidates) if i not in selected_set and (not pass_ports_only or c["isPort"])]
        min_dists = {}
        for i in pool:
            ci = valid_candidates[i]
            md = min(haversine_km(ci["lng"], ci["lat"], valid_candidates[s]["lng"], valid_candidates[s]["lat"]) for s in selected)
            if md >= min_gap_km:
                min_dists[i] = md
        while min_dists:
            best_i = max(min_dists.keys(), key=lambda i: min_dists[i] + (35.0 if valid_candidates[i]["isPort"] else 0.0))
            if min_dists[best_i] < min_gap_km:
                break
            del min_dists[best_i]
            selected_set.add(best_i)
            selected.append(best_i)
            cb = valid_candidates[best_i]
            for i, old_d in list(min_dists.items()):
                ci = valid_candidates[i]
                if abs(ci["lat"] - cb["lat"]) < 8.0:
                    nd = haversine_km(ci["lng"], ci["lat"], cb["lng"], cb["lat"])
                    if nd < min_gap_km:
                        del min_dists[i]
                    elif nd < old_d:
                        min_dists[i] = nd

    cities_out = []
    for new_cid, orig_idx in enumerate(selected):
        c = valid_candidates[orig_idx]
        rank = 1 if c["cap"] else max(2, min(10, c["scalerank"]))
        cities_out.append({
            "id": new_cid,
            "name": c["name"],
            "lat": round(c["lat"], 4),
            "lng": round(c["lng"], 4),
            "isPort": c["isPort"],
            "basin": c["basin"],
            "rank": rank,
            "terrain": c["terrain"],
            "runs": c["runs"],
        })

    print(f"   Selected {len(cities_out)} cities ({sum(1 for c in cities_out if c['isPort'])} portuar).")

    print("8. Building Global Maritime Sea-Lane Graph (Strict Non-Land-Crossing + Coastline Clearance)...")
    # Use EXACT physical land tiles (NEVER eroded!) so sea edges can NEVER cut across Italy, Istria, Peloponnese, Crimea, etc.!
    exact_land_polys = list(permanent_land_mp.geoms)
    exact_land_tree = STRtree(exact_land_polys)
    coast_lines_for_dist = [p.boundary for p in exact_land_polys]
    coast_dist_tree = STRtree(coast_lines_for_dist)

    def point_in_sea(lon: float, lat: float) -> bool:
        pt = Point(lon, lat)
        return not any(exact_land_polys[int(i)].contains(pt) for i in exact_land_tree.query(pt))

    def sea_clearance_km(lon: float, lat: float) -> float:
        pt = Point(lon, lat)
        near = coast_dist_tree.query(pt.buffer(8.0))
        if len(near) == 0:
            return 850.0
        min_deg = min(coast_lines_for_dist[int(i)].distance(pt) for i in near)
        return round(min_deg * 111.0, 1)

    strait_waypoints = [
        # Adriatic spine (Venice / Trieste / Rijeka -> Otranto)
        (13.30, 45.22), (14.15, 44.85), (14.05, 44.20), (15.10, 43.30),
        (16.70, 41.95), (18.10, 40.75), (18.95, 39.85), (18.20, 38.50),
        # Around Italy, Sicily, Sardinia, Corsica, Ligurian & Western Med
        (16.90, 37.80), (15.63, 38.22), (15.20, 36.40), (13.20, 36.60),
        (11.60, 37.45), (13.40, 38.75), (11.80, 40.20), (10.25, 41.80),
        (9.75, 43.10), (8.65, 43.85), (6.90, 42.65), (5.25, 42.95),
        (4.20, 41.20), (1.80, 38.60), (-1.80, 36.30), (-4.20, 36.10),
        # Gibraltar, Iberia, Biscay, English Channel, Irish & North Sea
        (-5.60, 35.96), (-7.20, 35.85), (-9.80, 36.85), (-9.95, 39.50),
        (-9.80, 43.45), (-5.60, 46.00), (-5.50, 48.55), (-3.20, 49.65),
        (-1.20, 50.15), (1.58, 51.05), (2.60, 51.90), (3.80, 53.50),
        (-5.80, 52.20), (-5.50, 54.80), (-7.50, 56.50), (-3.00, 59.20),
        # Danish Straits & Baltic Sea
        (6.80, 55.50), (8.20, 57.65), (10.90, 57.55), (11.45, 56.35),
        (10.95, 55.35), (12.68, 55.60), (12.20, 54.55), (14.60, 54.95),
        (16.80, 55.75), (19.05, 55.10), (19.90, 57.80), (21.80, 59.40),
        (24.80, 59.75), (27.80, 60.00), (23.60, 57.45),
        # Aegean, Marmara & Black Sea
        (20.40, 37.20), (22.85, 36.05), (24.50, 37.15), (25.45, 38.85),
        (26.00, 39.95), (26.66, 40.40), (27.80, 40.75), (29.03, 41.15),
        (29.60, 41.80), (30.80, 44.80), (31.50, 45.85), (33.10, 44.30),
        (35.80, 43.80), (38.80, 42.80),
        # Eastern Med, Suez Canal, Red Sea & Persian Gulf
        (20.00, 34.80), (25.50, 33.80), (29.80, 32.10), (31.90, 31.95),
        (32.308, 31.35), (32.326, 30.85), (32.346, 30.42), (32.382, 30.22),
        (32.558, 29.86), (32.95, 29.10), (33.80, 27.75), (35.30, 25.40),
        (37.60, 21.80), (39.80, 18.40), (41.80, 15.20), (43.35, 12.62),
        (45.20, 12.15), (49.50, 13.20), (54.50, 15.60), (59.80, 22.60),
        (56.42, 26.42), (54.20, 25.90), (51.50, 26.80), (49.50, 28.60),
        # Indian Ocean, Malacca, Singapore, East & SE Asia
        (65.00, 20.00), (71.50, 18.50), (74.50, 11.50), (77.50, 7.20),
        (80.50, 5.60), (84.00, 13.50), (88.50, 19.50), (94.50, 15.00),
        (96.50, 6.40), (99.80, 3.80), (101.60, 2.45), (103.95, 1.18),
        (105.20, 1.80), (106.50, -3.20), (105.70, -6.05), (110.50, -5.60),
        (115.80, -5.50), (119.00, -2.00), (108.50, 12.50), (114.20, 21.60),
        (114.50, 16.50), (119.50, 24.40), (122.80, 29.80), (123.50, 34.50),
        (120.80, 38.20), (125.50, 37.00), (129.10, 34.40), (134.50, 38.50),
        (140.40, 41.55), (141.90, 45.55), (140.50, 34.50), (135.00, 32.50),
        # Oceania & Africa
        (132.00, -9.80), (142.20, -10.55), (148.50, -18.00), (154.00, -27.50),
        (151.80, -34.20), (146.50, -39.50), (174.50, -35.50), (174.80, -41.50),
        (18.30, -34.60), (26.00, -34.80), (33.50, -26.50), (40.80, -16.50),
        (40.50, -4.50), (-18.00, 14.50), (-12.50, 6.50), (-4.00, 4.20),
        (3.50, 5.80), (8.50, 3.20), (11.50, -6.50), (13.50, -22.50),
        # Panama Canal, Caribbean & Americas
        (-79.96, 9.52), (-79.932, 9.39), (-79.840, 9.22), (-79.720, 9.11),
        (-79.595, 9.01), (-79.515, 8.85), (-79.50, 8.20), (-79.80, 6.50),
        (-76.50, 11.50), (-74.00, 15.50), (-83.50, 15.50), (-85.60, 21.80),
        (-82.50, 23.60), (-79.80, 24.40), (-73.80, 20.10), (-67.50, 18.20),
        (-61.00, 14.50), (-90.00, 25.50), (-89.20, 28.60), (-73.50, 40.20),
        (-69.50, 42.20), (-60.00, 47.20), (-64.50, 49.20), (-68.50, 48.80),
        (-122.80, 37.60), (-125.20, 48.45), (-118.80, 33.40), (-106.50, 20.00),
        (-82.00, -2.00), (-78.00, -12.20), (-72.50, -33.00), (-74.50, -52.80),
        (-71.00, -53.95), (-68.60, -52.60), (-66.50, -55.80), (-55.50, -35.20),
        (-42.50, -23.30), (-34.20, -8.00), (-47.50, -0.50),
        (-168.50, 65.80), (34.00, 71.20), (20.00, 71.50), (5.00, 63.50), (-20.00, 63.00),
    ]

    sea_nodes = []
    for lng, lat in strait_waypoints:
        if point_in_sea(lng, lat):
            sea_nodes.append([round(lng, 3), round(lat, 3)])

    # Dense 4-deg grid in coastal seas (< 650 km from coast) + 9-deg grid in open oceans
    for lat in range(-62, 74, 4):
        step_lng = max(4, int(round(4.0 / max(0.35, math.cos(math.radians(lat))))))
        for lng in range(-180, 180, step_lng):
            if not point_in_sea(lng, lat):
                continue
            ckm = sea_clearance_km(lng, lat)
            min_sep = 230.0 if ckm < 550.0 else 680.0
            if all(haversine_km(lng, lat, sn[0], sn[1]) > min_sep for sn in sea_nodes):
                sea_nodes.append([float(lng), float(lat)])

    sea_clearances = [sea_clearance_km(sn[0], sn[1]) for sn in sea_nodes]

    def sea_segment_clear(lon1: float, lat1: float, lon2: float, lat2: float) -> bool:
        if abs(lon2 - lon1) > 180.0:
            dlon = (lon2 - lon1 + 540.0) % 360.0 - 180.0
            if abs(dlon) > 35.0:
                return False
            mid_lat = (lat1 + lat2) * 0.5
            seg1 = LineString([(lon1, lat1), (180.0 if lon1 > 0 else -180.0, mid_lat)])
            seg2 = LineString([(-180.0 if lon1 > 0 else 180.0, mid_lat), (lon2, lat2)])
            return (
                not any(exact_land_polys[int(i)].intersects(seg1) for i in exact_land_tree.query(seg1))
                and not any(exact_land_polys[int(i)].intersects(seg2) for i in exact_land_tree.query(seg2))
            )
        seg = LineString([(lon1, lat1), (lon2, lat2)])
        return not any(exact_land_polys[int(i)].intersects(seg) for i in exact_land_tree.query(seg))

    sea_edges = []
    n_sea = len(sea_nodes)
    for i in range(n_sea):
        lon1, lat1 = sea_nodes[i]
        for j in range(i + 1, n_sea):
            lon2, lat2 = sea_nodes[j]
            if abs(lat1 - lat2) > 16.0:
                continue
            dkm = haversine_km(lon1, lat1, lon2, lat2)
            max_reach = 1550.0 if (sea_clearances[i] > 280 and sea_clearances[j] > 280) else 850.0
            if dkm <= max_reach and sea_segment_clear(lon1, lat1, lon2, lat2):
                sea_edges.append([i, j, int(round(dkm))])

    sea_adj = defaultdict(list)
    for u, v, d in sea_edges:
        sea_adj[u].append(v)
        sea_adj[v].append(u)

    best_sea_comp = set()
    seen_sn = set()
    for i in range(n_sea):
        if i in seen_sn:
            continue
        comp = set()
        stk = [i]
        seen_sn.add(i)
        while stk:
            u = stk.pop()
            comp.add(u)
            for v in sea_adj[u]:
                if v not in seen_sn:
                    seen_sn.add(v)
                    stk.append(v)
        if len(comp) > len(best_sea_comp):
            best_sea_comp = comp

    sorted_comp = sorted(best_sea_comp)
    old_to_new_sn = {i: idx for idx, i in enumerate(sorted_comp)}
    filtered_sea_nodes = [sea_nodes[i] for i in sorted_comp]
    filtered_sea_clearances = [sea_clearances[i] for i in sorted_comp]
    filtered_sea_edges = [
        [old_to_new_sn[u], old_to_new_sn[v], d]
        for u, v, d in sea_edges
        if u in old_to_new_sn and v in old_to_new_sn
    ]

    # Connect each port via its true offshore harbor water point so NO port link ever crosses a peninsula!
    port_links: dict[str, list[list[int]]] = {}
    port_harbors: dict[str, list[float]] = {}
    for c in cities_out:
        if not c["isPort"]:
            continue
        clon, clat = c["lng"], c["lat"]
        # Find closest water point right off the port's pier (within 0..0.45 deg)
        harbor_pts = []
        if point_in_sea(clon, clat):
            harbor_pts.append((clon, clat))
        else:
            c_pt = Point(clon, clat)
            near_c = coast_dist_tree.query(c_pt.buffer(1.0))
            if len(near_c) > 0:
                best_cb = min((coast_lines_for_dist[int(i)] for i in near_c), key=lambda g: g.distance(c_pt))
                proj_pt = best_cb.interpolate(best_cb.project(c_pt))
                dx = proj_pt.x - clon
                dy = proj_pt.y - clat
                norm = math.hypot(dx, dy) or 1.0
                for push in (0.03, 0.08, 0.16, 0.28):
                    hx = round(proj_pt.x + (dx / norm) * push, 4)
                    hy = round(proj_pt.y + (dy / norm) * push, 4)
                    if point_in_sea(hx, hy):
                        harbor_pts.append((hx, hy))
            for r_deg in (0.06, 0.15, 0.30, 0.50, 0.72, 0.90):
                for a_idx in range(20):
                    ang = a_idx * math.pi / 10.0
                    hx = round(clon + math.cos(ang) * r_deg / max(0.3, math.cos(math.radians(clat))), 4)
                    hy = round(clat + math.sin(ang) * r_deg, 4)
                    if point_in_sea(hx, hy):
                        harbor_pts.append((hx, hy))
                        if len(harbor_pts) >= 8:
                            break
                if len(harbor_pts) >= 8:
                    break

        dists = sorted(
            (haversine_km(clon, clat, slon, slat), s_idx, slon, slat)
            for s_idx, (slon, slat) in enumerate(filtered_sea_nodes)
            if haversine_km(clon, clat, slon, slat) <= 1400.0
        )
        links = []
        chosen_harbor = None
        for dkm, s_idx, slon, slat in dists:
            for hx, hy in harbor_pts:
                if haversine_km(clon, clat, hx, hy) <= 98.0 and sea_segment_clear(hx, hy, slon, slat):
                    links.append([s_idx, max(12, int(round(dkm)))])
                    if chosen_harbor is None:
                        chosen_harbor = [round(hy, 4), round(hx, 4)]
                    break
            if len(links) >= 4:
                break

        if links:
            port_links[str(c["id"])] = links
            if chosen_harbor:
                port_harbors[str(c["id"])] = chosen_harbor
        else:
            c["isPort"] = False
            c["basin"] = -1

    with open(OUT / "world-meta.json", "w") as f:
        json.dump(
            {
                "startYear": START_YEAR,
                "endYear": END_YEAR,
                "totalTicks": TOTAL_TICKS,
                "kingdoms": kingdoms,
                "cities": cities_out,
                "events": events_out,
            },
            f,
            ensure_ascii=False,
            separators=(",", ":"),
        )
    with open(OUT / "terrain-nav.json", "w") as f:
        json.dump(
            {
                "terrainGrid": terrain_grid,
                "seaNodes": filtered_sea_nodes,
                "seaNodeClearance": filtered_sea_clearances,
                "seaEdges": filtered_sea_edges,
                "portLinks": port_links,
                "portHarbors": port_harbors,
            },
            f,
            separators=(",", ":"),
        )
    print(f"   Sea graph: {len(filtered_sea_nodes)} nodes, {len(filtered_sea_edges)} strict water edges, {len(port_links)} ports.")
    print("Done!")


if __name__ == "__main__":
    main()
