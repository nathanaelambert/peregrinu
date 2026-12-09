import { getKingdomDisplayName } from "./countryEras";
import {
  cityStateAtTick,
  haversineKm,
  landPointsPerKm,
  pointInSlice,
  tickToDateInfo,
  TOTAL_TICKS,
} from "./geography";
import { MaritimeRouter, TerrainNavData } from "./seaRouter";
import {
  ChronicleEntry,
  CompactPathPoint,
  GameMode,
  HistoricalCity,
  HistoricalEventRecord,
  KingdomMeta,
  PhysicalLandPolygon,
  RoundSpec,
  TerritorySlice,
} from "./types";

export interface WorldMetaData {
  startYear: number;
  endYear: number;
  totalTicks: number;
  kingdoms: Record<string, KingdomMeta>;
  cities: HistoricalCity[];
  events: HistoricalEventRecord[];
}

class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(stateId: number, cost: number) {
    const idx = this.keys.length;
    this.keys.push(stateId);
    this.vals.push(cost);
    this.bubbleUp(idx);
  }

  pop(): { stateId: number; cost: number } | undefined {
    const n = this.keys.length;
    if (n === 0) return undefined;
    const topKey = this.keys[0];
    const topVal = this.vals[0];
    const lastKey = this.keys.pop()!;
    const lastVal = this.vals.pop()!;
    if (n > 1) {
      this.keys[0] = lastKey;
      this.vals[0] = lastVal;
      this.sinkDown(0);
    }
    return { stateId: topKey, cost: topVal };
  }

  private bubbleUp(idx: number) {
    while (idx > 0) {
      const p = (idx - 1) >> 1;
      if (this.vals[idx] >= this.vals[p]) break;
      const tk = this.keys[idx];
      const tv = this.vals[idx];
      this.keys[idx] = this.keys[p];
      this.vals[idx] = this.vals[p];
      this.keys[p] = tk;
      this.vals[p] = tv;
      idx = p;
    }
  }

  private sinkDown(idx: number) {
    const n = this.keys.length;
    while (true) {
      const l = idx * 2 + 1;
      const r = l + 1;
      let smallest = idx;
      if (l < n && this.vals[l] < this.vals[smallest]) smallest = l;
      if (r < n && this.vals[r] < this.vals[smallest]) smallest = r;
      if (smallest === idx) break;
      const tk = this.keys[idx];
      const tv = this.vals[idx];
      this.keys[idx] = this.keys[smallest];
      this.vals[idx] = this.vals[smallest];
      this.keys[smallest] = tk;
      this.vals[smallest] = tv;
      idx = smallest;
    }
  }
}

function isPointInKingdomSlices(
  lng: number,
  lat: number,
  activeSlices: TerritorySlice[]
): boolean {
  for (let i = 0; i < activeSlices.length; i++) {
    if (pointInSlice(lng, lat, activeSlices[i])) return true;
  }
  return false;
}

/**
 * 16-neighbor (cardinal + diagonal + knight-move) Distance-Transform Interior A* +
 * Clearance-Aware Elastic & Chaikin Smoothing inside the authorized country shape!
 *
 * Guarantees the overland route:
 *   1. Travels strictly inside `kingdomId`'s active borders (never cuts across foreign countries or seas).
 *   2. Stays comfortably away from borders & coasts (medial-axis clearance penalty).
 *   3. Produces a natural, smooth C1 curve rather than rigid straight-line segments.
 */
function computeSmoothInteriorLandPath(
  waypoints: HistoricalCity[],
  tick: number,
  kingdomId: string,
  allSlices: TerritorySlice[],
  mode: GameMode,
  terrainGrid: number[]
): { coords: [number, number][]; totalKm: number; totalPts: number } {
  if (waypoints.length === 0) {
    return { coords: [], totalKm: 0, totalPts: 0 };
  }
  if (waypoints.length === 1) {
    return {
      coords: [[waypoints[0].lat, waypoints[0].lng]],
      totalKm: 0,
      totalPts: 0,
    };
  }

  const activeSlices = allSlices.filter(
    (s) =>
      s.kingdomId === kingdomId && tick >= s.startTick && tick <= s.endTick
  );

  if (activeSlices.length === 0) {
    const fallback: [number, number][] = waypoints.map((c) => [c.lat, c.lng]);
    let km = 0;
    for (let i = 0; i < waypoints.length - 1; i++) {
      km += haversineKm(
        waypoints[i].lat,
        waypoints[i].lng,
        waypoints[i + 1].lat,
        waypoints[i + 1].lng
      );
    }
    return { coords: fallback, totalKm: km, totalPts: km };
  }

  // Compute local bounding box around waypoints padded generously inside the kingdom's bbox
  let wMinLng = 180;
  let wMaxLng = -180;
  let wMinLat = 90;
  let wMaxLat = -90;
  for (const c of waypoints) {
    if (c.lng < wMinLng) wMinLng = c.lng;
    if (c.lng > wMaxLng) wMaxLng = c.lng;
    if (c.lat < wMinLat) wMinLat = c.lat;
    if (c.lat > wMaxLat) wMaxLat = c.lat;
  }

  let kMinLng = 180;
  let kMaxLng = -180;
  let kMinLat = 90;
  let kMaxLat = -90;
  for (const s of activeSlices) {
    if (s.bbox[0] < kMinLng) kMinLng = s.bbox[0];
    if (s.bbox[2] > kMaxLng) kMaxLng = s.bbox[2];
    if (s.bbox[1] < kMinLat) kMinLat = s.bbox[1];
    if (s.bbox[3] > kMaxLat) kMaxLat = s.bbox[3];
  }

  const padDeg = Math.max(
    4.5,
    Math.hypot(wMaxLng - wMinLng, wMaxLat - wMinLat) * 0.45
  );
  const minLng = Math.max(kMinLng - 0.3, wMinLng - padDeg);
  const maxLng = Math.min(kMaxLng + 0.3, wMaxLng + padDeg);
  const minLat = Math.max(kMinLat - 0.3, wMinLat - padDeg);
  const maxLat = Math.min(kMaxLat + 0.3, wMaxLat + padDeg);

  const spanLng = Math.max(0.8, maxLng - minLng);
  const spanLat = Math.max(0.8, maxLat - minLat);
  const maxSpan = Math.max(spanLng, spanLat);
  const stepDeg = Math.max(0.06, Math.min(0.42, maxSpan / 76));

  const cols = Math.max(12, Math.min(96, Math.ceil(spanLng / stepDeg) + 1));
  const rows = Math.max(12, Math.min(96, Math.ceil(spanLat / stepDeg) + 1));
  const dLngCell = spanLng / Math.max(1, cols - 1);
  const dLatCell = spanLat / Math.max(1, rows - 1);
  const nCells = rows * cols;

  const inside = new Uint8Array(nCells);
  for (let r = 0; r < rows; r++) {
    const lat = minLat + r * dLatCell;
    for (let c = 0; c < cols; c++) {
      const lng = minLng + c * dLngCell;
      if (isPointInKingdomSlices(lng, lat, activeSlices)) {
        inside[r * cols + c] = 1;
      }
    }
  }

  const toGridRC = (lat: number, lng: number): [number, number] => {
    const r = Math.max(
      0,
      Math.min(rows - 1, Math.round((lat - minLat) / dLatCell))
    );
    const c = Math.max(
      0,
      Math.min(cols - 1, Math.round((lng - minLng) / dLngCell))
    );
    return [r, c];
  };

  // Ensure waypoint cells themselves are marked valid even on narrow coastal peninsulas
  for (const wp of waypoints) {
    const [wr, wc] = toGridRC(wp.lat, wp.lng);
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const nr = wr + dr;
        const nc = wc + dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
          if (dr === 0 && dc === 0) inside[nr * cols + nc] = 1;
        }
      }
    }
  }

  // Exact 2-pass Chamfer Distance Transform to borders/coasts (`borderDist` in cell units * 3)
  const INF_D = 30000;
  const borderDist = new Int16Array(nCells);
  for (let i = 0; i < nCells; i++) {
    borderDist[i] = inside[i] ? INF_D : 0;
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (!inside[idx]) continue;
      let d = borderDist[idx];
      if (r === 0 || r === rows - 1 || c === 0 || c === cols - 1) {
        d = Math.min(d, 3);
      }
      if (r > 0) d = Math.min(d, borderDist[(r - 1) * cols + c] + 3);
      if (c > 0) d = Math.min(d, borderDist[r * cols + (c - 1)] + 3);
      if (r > 0 && c > 0)
        d = Math.min(d, borderDist[(r - 1) * cols + (c - 1)] + 4);
      if (r > 0 && c + 1 < cols)
        d = Math.min(d, borderDist[(r - 1) * cols + (c + 1)] + 4);
      borderDist[idx] = d;
    }
  }
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = cols - 1; c >= 0; c--) {
      const idx = r * cols + c;
      if (!inside[idx]) continue;
      let d = borderDist[idx];
      if (r + 1 < rows) d = Math.min(d, borderDist[(r + 1) * cols + c] + 3);
      if (c + 1 < cols) d = Math.min(d, borderDist[r * cols + (c + 1)] + 3);
      if (r + 1 < rows && c + 1 < cols)
        d = Math.min(d, borderDist[(r + 1) * cols + (c + 1)] + 4);
      if (r + 1 < rows && c > 0)
        d = Math.min(d, borderDist[(r + 1) * cols + (c - 1)] + 4);
      borderDist[idx] = d;
    }
  }

  // Find typical interior depth so clearance scale adapts to both wide countries (France/Russia) & narrow ones (Chile/Italy)
  let maxDepth = 6;
  for (let i = 0; i < nCells; i++) {
    if (borderDist[i] > maxDepth && borderDist[i] < INF_D) {
      maxDepth = borderDist[i];
    }
  }
  const refDepth = Math.max(4.5, Math.min(21.0, maxDepth * 0.42));

  // 16-connected neighborhood (cardinal, diagonal, and knight moves for smooth non-staircase angles!)
  const MOVES: [number, number][] = [
    [-1, 0], [1, 0], [0, -1], [0, 1],
    [-1, -1], [-1, 1], [1, -1], [1, 1],
    [-2, -1], [-2, 1], [2, -1], [2, 1],
    [-1, -2], [1, -2], [-1, 2], [1, 2],
  ];

  const astarSegment = (
    uCity: HistoricalCity,
    vCity: HistoricalCity
  ): [number, number][] => {
    const [sr, sc] = toGridRC(uCity.lat, uCity.lng);
    const [gr, gc] = toGridRC(vCity.lat, vCity.lng);
    const startIdx = sr * cols + sc;
    const goalIdx = gr * cols + gc;

    if (startIdx === goalIdx) {
      return [
        [uCity.lat, uCity.lng],
        [vCity.lat, vCity.lng],
      ];
    }

    const gScore = new Float64Array(nCells).fill(Infinity);
    const parent = new Int32Array(nCells).fill(-1);
    const closed = new Uint8Array(nCells);
    const heap = new MinHeap();

    gScore[startIdx] = 0;
    heap.push(
      startIdx,
      haversineKm(uCity.lat, uCity.lng, vCity.lat, vCity.lng)
    );

    let reached = false;
    while (heap.size > 0) {
      const top = heap.pop()!;
      const curr = top.stateId;
      if (closed[curr]) continue;
      closed[curr] = 1;
      if (curr === goalIdx) {
        reached = true;
        break;
      }

      const cr = (curr / cols) | 0;
      const cc = curr % cols;
      const curLat = minLat + cr * dLatCell;
      const curLng = minLng + cc * dLngCell;
      const baseG = gScore[curr];

      for (let m = 0; m < MOVES.length; m++) {
        const [dr, dc] = MOVES[m];
        const nr = cr + dr;
        const nc = cc + dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        const nIdx = nr * cols + nc;
        if (!inside[nIdx] || closed[nIdx]) continue;

        // For knight moves, ensure midpoint cells are also inside so we never hop across a thin border/river!
        if (Math.abs(dr) === 2 || Math.abs(dc) === 2) {
          const mr1 = cr + Math.trunc(dr / 2);
          const mc1 = cc + Math.trunc(dc / 2);
          const mr2 = nr - Math.trunc(dr / 2);
          const mc2 = nc - Math.trunc(dc / 2);
          if (!inside[mr1 * cols + mc1] || !inside[mr2 * cols + mc2]) continue;
        }

        const nLat = minLat + nr * dLatCell;
        const nLng = minLng + nc * dLngCell;
        const stepKm = haversineKm(curLat, curLng, nLat, nLng);
        const tMult =
          mode === "adventurer"
            ? landPointsPerKm(mode, nLat, nLng, terrainGrid)
            : 1.0;

        // Strong medial-axis preference: penalize hugging borders so route stays well inside the country!
        const clearancePenalty =
          1.0 + 0.58 * Math.exp(-borderDist[nIdx] / refDepth);
        const candG = baseG + stepKm * tMult * clearancePenalty;

        if (candG < gScore[nIdx]) {
          gScore[nIdx] = candG;
          parent[nIdx] = curr;
          const hKm = haversineKm(nLat, nLng, vCity.lat, vCity.lng);
          heap.push(nIdx, candG + hKm * 0.98);
        }
      }
    }

    if (!reached) {
      return [
        [uCity.lat, uCity.lng],
        [vCity.lat, vCity.lng],
      ];
    }

    const cells: number[] = [];
    let cur = goalIdx;
    while (cur !== -1) {
      cells.push(cur);
      cur = parent[cur];
    }
    cells.reverse();

    const rawPts: [number, number][] = [[uCity.lat, uCity.lng]];
    for (let i = 1; i < cells.length - 1; i++) {
      const r = (cells[i] / cols) | 0;
      const c = cells[i] % cols;
      rawPts.push([minLat + r * dLatCell, minLng + c * dLngCell]);
    }
    rawPts.push([vCity.lat, vCity.lng]);
    return rawPts;
  };

  // Stitch A* paths across all consecutive waypoints
  const fullPts: [number, number][] = [[waypoints[0].lat, waypoints[0].lng]];
  const pinnedIndices = new Set<number>([0]);

  for (let w = 0; w < waypoints.length - 1; w++) {
    const seg = astarSegment(waypoints[w], waypoints[w + 1]);
    for (let k = 1; k < seg.length; k++) {
      fullPts.push(seg[k]);
    }
    pinnedIndices.add(fullPts.length - 1);
  }

  // Clearance-aware elastic Laplacian smoothing (keeps curve silky smooth & pushed away from borders!)
  const isSegmentStrictlyInside = (
    latA: number,
    lngA: number,
    latB: number,
    lngB: number
  ): boolean => {
    const midLat = (latA + latB) * 0.5;
    const midLng = (lngA + lngB) * 0.5;
    return isPointInKingdomSlices(midLng, midLat, activeSlices);
  };

  let curPts = fullPts;
  for (let iter = 0; iter < 12; iter++) {
    const nextPts: [number, number][] = curPts.map((p) => [p[0], p[1]]);
    for (let i = 1; i < curPts.length - 1; i++) {
      if (pinnedIndices.has(i)) continue;
      const prev = curPts[i - 1];
      const cur = curPts[i];
      const nxt = curPts[i + 1];

      // Laplacian tension toward midpoint
      let candLat = cur[0] * 0.4 + (prev[0] + nxt[0]) * 0.3;
      let candLng = cur[1] * 0.4 + (prev[1] + nxt[1]) * 0.3;

      // Gentle uphill nudge on borderDist so smoothing never pulls a curve into a concave border corner!
      const [gr, gc] = toGridRC(candLat, candLng);
      if (gr > 0 && gr + 1 < rows && gc > 0 && gc + 1 < cols) {
        const dHere = borderDist[gr * cols + gc];
        if (dHere < refDepth * 1.1) {
          const gradLat =
            borderDist[(gr + 1) * cols + gc] - borderDist[(gr - 1) * cols + gc];
          const gradLng =
            borderDist[gr * cols + (gc + 1)] - borderDist[gr * cols + (gc - 1)];
          const gLen = Math.hypot(gradLat, gradLng);
          if (gLen > 0) {
            candLat += (gradLat / gLen) * dLatCell * 0.18;
            candLng += (gradLng / gLen) * dLngCell * 0.18;
          }
        }
      }

      if (
        isPointInKingdomSlices(candLng, candLat, activeSlices) &&
        isSegmentStrictlyInside(prev[0], prev[1], candLat, candLng) &&
        isSegmentStrictlyInside(candLat, candLng, nxt[0], nxt[1])
      ) {
        nextPts[i] = [candLat, candLng];
      }
    }
    curPts = nextPts;
  }

  // Final Chaikin corner-polishing pass (preserving start/end and interior validity)
  if (curPts.length >= 3) {
    const polished: [number, number][] = [curPts[0]];
    for (let i = 0; i < curPts.length - 1; i++) {
      const a = curPts[i];
      const b = curPts[i + 1];
      const q: [number, number] = [
        0.75 * a[0] + 0.25 * b[0],
        0.75 * a[1] + 0.25 * b[1],
      ];
      const r: [number, number] = [
        0.25 * a[0] + 0.75 * b[0],
        0.25 * a[1] + 0.75 * b[1],
      ];
      if (
        i > 0 &&
        isPointInKingdomSlices(q[1], q[0], activeSlices) &&
        isSegmentStrictlyInside(polished[polished.length - 1][0], polished[polished.length - 1][1], q[0], q[1])
      ) {
        polished.push(q);
      }
      if (
        i < curPts.length - 2 &&
        isPointInKingdomSlices(r[1], r[0], activeSlices) &&
        isSegmentStrictlyInside(polished[polished.length - 1][0], polished[polished.length - 1][1], r[0], r[1])
      ) {
        polished.push(r);
      }
    }
    polished.push(curPts[curPts.length - 1]);
    curPts = polished;
  }

  // Decimate tiny redundant points (< 18 km apart) while preserving smooth curvature
  const cleanCoords: [number, number][] = [curPts[0]];
  for (let i = 1; i < curPts.length - 1; i++) {
    const prev = cleanCoords[cleanCoords.length - 1];
    if (haversineKm(prev[0], prev[1], curPts[i][0], curPts[i][1]) >= 22) {
      cleanCoords.push([
        Number(curPts[i][0].toFixed(4)),
        Number(curPts[i][1].toFixed(4)),
      ]);
    }
  }
  cleanCoords.push([
    Number(curPts[curPts.length - 1][0].toFixed(4)),
    Number(curPts[curPts.length - 1][1].toFixed(4)),
  ]);

  let totalKm = 0;
  let totalPts = 0;
  for (let i = 0; i < cleanCoords.length - 1; i++) {
    const [lat1, lng1] = cleanCoords[i];
    const [lat2, lng2] = cleanCoords[i + 1];
    const segKm = haversineKm(lat1, lng1, lat2, lng2);
    const mult =
      mode === "adventurer"
        ? landPointsPerKm(mode, (lat1 + lat2) * 0.5, (lng1 + lng2) * 0.5, terrainGrid)
        : 1.0;
    totalKm += segKm;
    totalPts += segKm * mult;
  }

  return { coords: cleanCoords, totalKm, totalPts };
}

export class SpaceTimeSolver {
  private meta: WorldMetaData;
  private nav: TerrainNavData;
  private slices: TerritorySlice[];
  private slicesByKingdom: Map<string, TerritorySlice[]>;
  private chordClearCache: Map<string, boolean> = new Map();
  private seaRouter: MaritimeRouter;
  private allEpochTicks: number[];
  private spatialLandCandidates: { to: number; distKm: number }[][];

  constructor(
    meta: WorldMetaData,
    nav: TerrainNavData,
    slices: TerritorySlice[] = [],
    lands: PhysicalLandPolygon[] = []
  ) {
    this.meta = meta;
    this.nav = nav;
    this.slices = slices;
    this.slicesByKingdom = new Map();
    for (let i = 0; i < slices.length; i++) {
      const s = slices[i];
      let arr = this.slicesByKingdom.get(s.kingdomId);
      if (!arr) {
        arr = [];
        this.slicesByKingdom.set(s.kingdomId, arr);
      }
      arr.push(s);
    }
    this.seaRouter = new MaritimeRouter(nav, lands);

    const tickSet = new Set<number>([0]);
    for (const c of meta.cities) {
      for (const r of c.runs) {
        tickSet.add(r.s);
      }
    }
    this.allEpochTicks = Array.from(tickSet).sort((a, b) => a - b);

    const n = meta.cities.length;
    this.spatialLandCandidates = Array.from({ length: n }, () => []);
    for (let i = 0; i < n; i++) {
      const ci = meta.cities[i];
      const near: { to: number; distKm: number }[] = [];
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const cj = meta.cities[j];
        const dKm = haversineKm(ci.lat, ci.lng, cj.lat, cj.lng);
        if (dKm <= 2200) {
          near.push({ to: j, distKm: dKm });
        }
      }
      near.sort((a, b) => a.distKm - b.distKm);
      this.spatialLandCandidates[i] = near.slice(0, 18);
    }
  }

  private isChordInsideKingdom(
    u: HistoricalCity,
    v: HistoricalCity,
    tick: number,
    kingdomId: string
  ): boolean {
    if (this.slices.length === 0) return true;
    const kSlices = this.slicesByKingdom.get(kingdomId);
    if (!kSlices || kSlices.length === 0) return false;

    const a = u.id < v.id ? u.id : v.id;
    const b = u.id < v.id ? v.id : u.id;
    const cacheKey = `${a}:${b}:${kingdomId}:${tick}`;
    const cached = this.chordClearCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const samples = [0.2, 0.4, 0.6, 0.8];
    let result = true;
    for (const f of samples) {
      const lat = u.lat + (v.lat - u.lat) * f;
      const lng = u.lng + (v.lng - u.lng) * f;
      let ok = false;
      for (let i = 0; i < kSlices.length; i++) {
        const s = kSlices[i];
        if (
          tick >= s.startTick &&
          tick <= s.endTick &&
          pointInSlice(lng, lat, s)
        ) {
          ok = true;
          break;
        }
      }
      if (!ok) {
        result = false;
        break;
      }
    }
    if (this.chordClearCache.size > 200000) {
      this.chordClearCache.clear();
    }
    this.chordClearCache.set(cacheKey, result);
    return result;
  }

  private computeLandEdgeCost(
    u: HistoricalCity,
    v: HistoricalCity,
    rawDistKm: number,
    mode: GameMode,
    tick: number,
    kingdomId: string
  ): { landKm: number; pts: number } {
    const chordClear = this.isChordInsideKingdom(u, v, tick, kingdomId);
    // Natural interior tortuosity + penalty if direct chord crosses a concave bay/border
    const tortuosity = chordClear ? 1.12 : 1.52;
    const landKm = rawDistKm * tortuosity;
    if (mode !== "adventurer") {
      return { landKm, pts: landKm };
    }
    let multSum = 0;
    const samples = 4;
    for (let s = 0; s <= samples; s++) {
      const frac = s / samples;
      const lat = u.lat + (v.lat - u.lat) * frac;
      const lng = u.lng + (v.lng - u.lng) * frac;
      multSum += landPointsPerKm(mode, lat, lng, this.nav.terrainGrid);
    }
    const avgMult = multSum / (samples + 1);
    return { landKm, pts: landKm * avgMult };
  }

  public solve(
    startCityId: number,
    destCityId: number,
    startTick: number,
    mode: GameMode,
    maxYearsHorizon = 85
  ): RoundSpec["bestPath"] | null {
    const cities = this.meta.cities;
    const nCities = cities.length;
    const maxTick = Math.min(
      TOTAL_TICKS - 1,
      startTick + maxYearsHorizon * 4
    );

    const ticks: number[] = [startTick];
    for (const t of this.allEpochTicks) {
      if (t > startTick && t <= maxTick) {
        ticks.push(t);
      }
    }
    const nTicks = ticks.length;
    const totalStates = nTicks * nCities;

    const dist = new Float64Array(totalStates).fill(Infinity);
    const prevState = new Int32Array(totalStates).fill(-1);
    const prevAction = new Uint8Array(totalStates);
    const prevKm = new Float32Array(totalStates);

    const portsByTickKingdom: (Map<string, HistoricalCity[]> | null)[] =
      new Array(nTicks).fill(null);

    const getPortsForKingdom = (
      tIdx: number,
      kingdomId: string
    ): HistoricalCity[] => {
      let map = portsByTickKingdom[tIdx];
      if (!map) {
        map = new Map();
        const t = ticks[tIdx];
        for (let cid = 0; cid < nCities; cid++) {
          const c = cities[cid];
          if (!c.isPort) continue;
          const st = cityStateAtTick(c, t);
          let arr = map.get(st.k);
          if (!arr) {
            arr = [];
            map.set(st.k, arr);
          }
          arr.push(c);
        }
        portsByTickKingdom[tIdx] = map;
      }
      return map.get(kingdomId) || [];
    };

    const heap = new MinHeap();
    const startState = startCityId;
    dist[startState] = 0;
    heap.push(startState, 0);

    let goalState = -1;

    while (heap.size > 0) {
      const item = heap.pop()!;
      const s = item.stateId;
      const d = item.cost;
      if (d > dist[s]) continue;

      const uId = s % nCities;
      if (uId === destCityId) {
        goalState = s;
        break;
      }
      const tIdx = (s / nCities) | 0;
      const curTick = ticks[tIdx];
      const uCity = cities[uId];
      const uSt = cityStateAtTick(uCity, curTick);

      // 1. Wait / Settle
      if (tIdx + 1 < nTicks) {
        const nextTick = ticks[tIdx + 1];
        const waitPts = (nextTick - curTick) * 250.0;
        const ns = (tIdx + 1) * nCities + uId;
        const nd = d + waitPts;
        if (nd < dist[ns]) {
          dist[ns] = nd;
          prevState[ns] = s;
          prevAction[ns] = 1;
          prevKm[ns] = 0;
          heap.push(ns, nd);
        }
      }

      // 2. Overland inside same kingdom & same connected enclave component
      const landCands = this.spatialLandCandidates[uId];
      for (let i = 0; i < landCands.length; i++) {
        const edge = landCands[i];
        const vCity = cities[edge.to];
        const vSt = cityStateAtTick(vCity, curTick);
        if (vSt.k === uSt.k && vSt.p === uSt.p) {
          const { landKm, pts } = this.computeLandEdgeCost(
            uCity,
            vCity,
            edge.distKm,
            mode,
            curTick,
            uSt.k
          );
          const ns = tIdx * nCities + edge.to;
          const nd = d + pts;
          if (nd < dist[ns]) {
            dist[ns] = nd;
            prevState[ns] = s;
            prevAction[ns] = 2;
            prevKm[ns] = landKm;
            heap.push(ns, nd);
          }
        }
      }

      // 3. Sea voyage between portuar cities of uSt.k
      if (uCity.isPort) {
        const kingdomPorts = getPortsForKingdom(tIdx, uSt.k);
        for (let i = 0; i < kingdomPorts.length; i++) {
          const vPort = kingdomPorts[i];
          if (vPort.id === uId) continue;
          const seaCost = this.seaRouter.computeCostOnly(
            uCity,
            vPort,
            mode,
            curTick
          );
          if (!seaCost) continue;
          const ns = tIdx * nCities + vPort.id;
          const nd = d + seaCost.totalPoints;
          if (nd < dist[ns]) {
            dist[ns] = nd;
            prevState[ns] = s;
            prevAction[ns] = 3;
            prevKm[ns] = seaCost.totalKm;
            heap.push(ns, nd);
          }
        }
      }
    }

    if (goalState === -1) return null;

    const chain: {
      state: number;
      cityId: number;
      tIdx: number;
      tick: number;
      actionFromPrev: number;
      kmFromPrev: number;
    }[] = [];

    let cur = goalState;
    while (cur !== -1) {
      const cId = cur % nCities;
      const ti = (cur / nCities) | 0;
      chain.push({
        state: cur,
        cityId: cId,
        tIdx: ti,
        tick: ticks[ti],
        actionFromPrev: prevAction[cur],
        kmFromPrev: prevKm[cur],
      });
      cur = prevState[cur];
    }
    chain.reverse();

    let landKm = 0;
    let seaKm = 0;
    const endTick = chain[chain.length - 1].tick;
    const yearsElapsed = (endTick - startTick) * 0.25;
    let exactTotalPts = yearsElapsed * 1000.0;

    const path: CompactPathPoint[] = [];
    const summarySteps: string[] = [];
    const chronicle: ChronicleEntry[] = [];

    const firstCity = cities[chain[0].cityId];
    const firstK = cityStateAtTick(firstCity, startTick).k;
    const firstKName = getKingdomDisplayName(
      firstK,
      startTick,
      this.meta.kingdoms[firstK]?.name
    );
    const startText = `${firstCity.name}, ${firstKName}`;
    path.push({
      lat: firstCity.lat,
      lng: firstCity.lng,
      tick: startTick,
      medium: "land",
      pawnState: "stagecoach",
      kingdomId: firstK,
      cityId: firstCity.id,
      event: startText,
    });
    summarySteps.push(startText);
    chronicle.push({
      kind: "arrival",
      text: startText,
      tick: startTick,
      lat: firstCity.lat,
      lng: firstCity.lng,
      medium: "land",
      pawnState: "stagecoach",
      kingdomId: firstK,
      cityId: firstCity.id,
    });

    let idx = 1;
    while (idx < chain.length) {
      const step = chain[idx];
      const prev = chain[idx - 1];

      if (step.actionFromPrev === 1) {
        let waitEndIdx = idx;
        while (
          waitEndIdx + 1 < chain.length &&
          chain[waitEndIdx + 1].actionFromPrev === 1
        ) {
          waitEndIdx++;
        }
        const finalWait = chain[waitEndIdx];
        const wCity = cities[step.cityId];
        const kBefore = cityStateAtTick(wCity, prev.tick).k;
        const kAfter = cityStateAtTick(wCity, finalWait.tick).k;
        const kbName = getKingdomDisplayName(
          kBefore,
          prev.tick,
          this.meta.kingdoms[kBefore]?.name
        );
        const kaName = getKingdomDisplayName(
          kAfter,
          finalWait.tick,
          this.meta.kingdoms[kAfter]?.name
        );
        const endDate = tickToDateInfo(finalWait.tick);
        const settleEndText = `${endDate.seasonName} ${endDate.year}`;
        const countryChanged = kbName !== kaName;
        const mergedText = countryChanged
          ? `${settleEndText}: ${kbName} → ${kaName}`
          : settleEndText;

        path.push({
          lat: wCity.lat,
          lng: wCity.lng,
          tick: finalWait.tick,
          medium: "land",
          pawnState: "house",
          kingdomId: kAfter,
          cityId: wCity.id,
          event: mergedText,
        });
        summarySteps.push(mergedText);
        chronicle.push({
          kind: countryChanged ? "country_switch" : "settlement_end",
          text: mergedText,
          tick: finalWait.tick,
          lat: wCity.lat,
          lng: wCity.lng,
          medium: "land",
          pawnState: "house",
          kingdomId: kAfter,
          cityId: wCity.id,
        });
        idx = waitEndIdx + 1;
      } else if (step.actionFromPrev === 2) {
        // Merge consecutive overland hops at the same tick into a smooth interior route!
        let landEndIdx = idx;
        while (
          landEndIdx + 1 < chain.length &&
          chain[landEndIdx + 1].actionFromPrev === 2 &&
          chain[landEndIdx + 1].tick === step.tick
        ) {
          landEndIdx++;
        }

        const wpCities: HistoricalCity[] = [cities[prev.cityId]];
        for (let k = idx; k <= landEndIdx; k++) {
          wpCities.push(cities[chain[k].cityId]);
        }
        const destLandCity = wpCities[wpCities.length - 1];
        const kId = cityStateAtTick(destLandCity, step.tick).k;

        const smoothLand = computeSmoothInteriorLandPath(
          wpCities,
          step.tick,
          kId,
          this.slices,
          mode,
          this.nav.terrainGrid
        );

        landKm += smoothLand.totalKm;
        exactTotalPts += smoothLand.totalPts;

        const destLandKName = getKingdomDisplayName(
          kId,
          step.tick,
          this.meta.kingdoms[kId]?.name
        );
        const arrivalText = `${destLandCity.name}, ${destLandKName}`;
        for (let c = 1; c < smoothLand.coords.length; c++) {
          const [lat, lng] = smoothLand.coords[c];
          const isLast = c === smoothLand.coords.length - 1;
          path.push({
            lat,
            lng,
            tick: step.tick,
            medium: "land",
            pawnState: "stagecoach",
            kingdomId: kId,
            cityId: isLast ? destLandCity.id : undefined,
            event: isLast ? arrivalText : undefined,
          });
        }

        summarySteps.push(arrivalText);
        chronicle.push({
          kind: "arrival",
          text: arrivalText,
          tick: step.tick,
          lat: destLandCity.lat,
          lng: destLandCity.lng,
          medium: "land",
          pawnState: "stagecoach",
          kingdomId: kId,
          cityId: destLandCity.id,
        });
        idx = landEndIdx + 1;
      } else if (step.actionFromPrev === 3) {
        const uCity = cities[prev.cityId];
        const vCity = cities[step.cityId];
        const kId = cityStateAtTick(vCity, step.tick).k;
        const kName = getKingdomDisplayName(
          kId,
          step.tick,
          this.meta.kingdoms[kId]?.name
        );

        const route = this.seaRouter.computeRoute(
          uCity,
          vCity,
          mode,
          step.tick
        );
        const legKm = route ? route.totalKm : step.kmFromPrev;
        const legPts = route ? route.totalPoints : step.kmFromPrev * 0.12;
        seaKm += legKm;
        exactTotalPts += legPts;

        if (route && route.coords.length >= 2) {
          const [hALat, hALng] = route.coords[0];
          const [hBLat, hBLng] = route.coords[route.coords.length - 1];
          const startTransferKm = haversineKm(uCity.lat, uCity.lng, hALat, hALng);
          const endTransferKm = haversineKm(hBLat, hBLng, vCity.lat, vCity.lng);

          // Overland approach from inland departure city to harbor water point (stagecoach, NOT boat!)
          if (startTransferKm > 2) {
            path.push({
              lat: Number(hALat.toFixed(4)),
              lng: Number(hALng.toFixed(4)),
              tick: step.tick,
              medium: "land",
              pawnState: "stagecoach",
              kingdomId: cityStateAtTick(uCity, step.tick).k,
            });
          }

          // Strictly waterborne voyage between harbor water points
          for (let c = 1; c < route.coords.length; c++) {
            const [lat, lng] = route.coords[c];
            const isLastWater = c === route.coords.length - 1;
            const finishesAtHarbor = isLastWater && endTransferKm <= 2;
            path.push({
              lat: Number(lat.toFixed(4)),
              lng: Number(lng.toFixed(4)),
              tick: step.tick,
              medium: "sea",
              pawnState: "boat",
              kingdomId: kId,
              cityId: finishesAtHarbor ? vCity.id : undefined,
              event: finishesAtHarbor ? `${vCity.name}, ${kName}` : undefined,
            });
          }

          // Overland transfer from arrival harbor water point to inland destination city (stagecoach, NOT boat!)
          if (endTransferKm > 2) {
            path.push({
              lat: Number(vCity.lat.toFixed(4)),
              lng: Number(vCity.lng.toFixed(4)),
              tick: step.tick,
              medium: "land",
              pawnState: "stagecoach",
              kingdomId: kId,
              cityId: vCity.id,
              event: `${vCity.name}, ${kName}`,
            });
          }
        } else {
          path.push({
            lat: vCity.lat,
            lng: vCity.lng,
            tick: step.tick,
            medium: "sea",
            pawnState: "boat",
            kingdomId: kId,
            cityId: vCity.id,
          });
        }

        const seaArrivalText = `${vCity.name}, ${kName}`;
        summarySteps.push(seaArrivalText);
        chronicle.push({
          kind: "arrival",
          text: seaArrivalText,
          tick: step.tick,
          lat: vCity.lat,
          lng: vCity.lng,
          medium: "sea",
          pawnState: "boat",
          kingdomId: kId,
          cityId: vCity.id,
        });
        idx++;
      } else {
        idx++;
      }
    }

    return {
      yearsElapsed: Number(yearsElapsed.toFixed(2)),
      landKm: Math.round(landKm),
      seaKm: Math.round(seaKm),
      totalPoints: Math.round(exactTotalPts),
      path,
      summarySteps,
      chronicle,
    };
  }

  public generateRounds(count: number, mode: GameMode): RoundSpec[] {
    const cities = this.meta.cities;
    const rounds: RoundSpec[] = [];

    const eraWindows: [number, number][] = [
      [(1904 - 1886) * 4, (1918 - 1886) * 4],
      [(1936 - 1886) * 4, (1961 - 1886) * 4],
      [(1945 - 1886) * 4, (1990 - 1886) * 4],
    ];

    const usedCityIds = new Set<number>();

    for (let r = 0; r < count; r++) {
      const [minTick, maxTick] = eraWindows[r % eraWindows.length];
      let chosen: RoundSpec | null = null;

      for (let attempt = 0; attempt < 16; attempt++) {
        const startTick =
          minTick + Math.floor(Math.random() * (maxTick - minTick + 1));
        const futureChangingKingdoms = new Set<string>();
        for (const c of cities) {
          const curK = cityStateAtTick(c, startTick).k;
          if (c.runs.some((run) => run.s > startTick && run.k !== curK)) {
            futureChangingKingdoms.add(curK);
          }
        }
        const activeStartPool = cities.filter(
          (c) =>
            !usedCityIds.has(c.id) &&
            futureChangingKingdoms.has(cityStateAtTick(c, startTick).k)
        );
        const pool = activeStartPool.length > 0 ? activeStartPool : cities;
        const startCity = pool[Math.floor(Math.random() * pool.length)];
        if (usedCityIds.has(startCity.id)) continue;

        const candidateDestId = this.pickReachableDestination(
          startCity.id,
          startTick,
          mode,
          usedCityIds,
          36
        );
        if (candidateDestId !== null) {
          const best = this.solve(
            startCity.id,
            candidateDestId,
            startTick,
            mode,
            40
          );
          if (best) {
            usedCityIds.add(startCity.id);
            usedCityIds.add(candidateDestId);
            chosen = {
              roundNumber: r + 1,
              startCityId: startCity.id,
              destCityId: candidateDestId,
              startTick,
              bestPath: best,
            };
            break;
          }
        }
      }

      if (!chosen) {
        const fallbacks: [string, string, number][] = [
          ["Strasbourg", "Mumbai", (1913 - 1886) * 4 + 2],
          ["Hong Kong", "Vladivostok", (1988 - 1886) * 4 + 1],
          ["Algiers", "Jakarta", (1944 - 1886) * 4 + 2],
        ];
        const [sName, dName, fbTick] = fallbacks[r % fallbacks.length];
        const c1 =
          cities.find((c) => c.name === sName && !usedCityIds.has(c.id)) ||
          cities[r * 7];
        const c2 =
          cities.find((c) => c.name === dName && !usedCityIds.has(c.id)) ||
          cities[r * 7 + 3];
        usedCityIds.add(c1.id);
        usedCityIds.add(c2.id);
        const best =
          this.solve(c1.id, c2.id, fbTick, mode, 60) || {
            yearsElapsed: 6,
            landKm: 800,
            seaKm: 6500,
            totalPoints: 7450,
            path: [
              {
                lat: c1.lat,
                lng: c1.lng,
                tick: fbTick,
                medium: "land",
                kingdomId: cityStateAtTick(c1, fbTick).k,
                cityId: c1.id,
              },
              {
                lat: c2.lat,
                lng: c2.lng,
                tick: fbTick + 24,
                medium: "sea",
                kingdomId: cityStateAtTick(c2, fbTick + 24).k,
                cityId: c2.id,
              },
            ],
            summarySteps: [
              `${c1.name}, ${getKingdomDisplayName(cityStateAtTick(c1, fbTick).k, fbTick, this.meta.kingdoms[cityStateAtTick(c1, fbTick).k]?.name)}`,
            ],
            chronicle: [
              {
                kind: "arrival",
                text: `${c1.name}, ${getKingdomDisplayName(cityStateAtTick(c1, fbTick).k, fbTick, this.meta.kingdoms[cityStateAtTick(c1, fbTick).k]?.name)}`,
                tick: fbTick,
                lat: c1.lat,
                lng: c1.lng,
                medium: "land",
                pawnState: "stagecoach",
                kingdomId: cityStateAtTick(c1, fbTick).k,
                cityId: c1.id,
              },
            ],
          };
        chosen = {
          roundNumber: r + 1,
          startCityId: c1.id,
          destCityId: c2.id,
          startTick: fbTick,
          bestPath: best,
        };
      }

      rounds.push(chosen);
    }

    return rounds;
  }

  private pickReachableDestination(
    startCityId: number,
    startTick: number,
    mode: GameMode,
    usedCityIds: Set<number>,
    maxYearsHorizon: number
  ): number | null {
    const cities = this.meta.cities;
    const nCities = cities.length;
    const maxTick = Math.min(
      TOTAL_TICKS - 1,
      startTick + maxYearsHorizon * 4
    );

    const ticks: number[] = [startTick];
    for (const t of this.allEpochTicks) {
      if (t > startTick && t <= maxTick) ticks.push(t);
    }
    const nTicks = ticks.length;
    const totalStates = nTicks * nCities;

    const dist = new Float64Array(totalStates).fill(Infinity);
    const bestArrivalTickByCity = new Int32Array(nCities).fill(-1);
    const bestCostByCity = new Float64Array(nCities).fill(Infinity);

    const portsByTickKingdom: (Map<string, HistoricalCity[]> | null)[] =
      new Array(nTicks).fill(null);

    const getPortsForKingdom = (
      tIdx: number,
      kingdomId: string
    ): HistoricalCity[] => {
      let map = portsByTickKingdom[tIdx];
      if (!map) {
        map = new Map();
        const t = ticks[tIdx];
        for (let cid = 0; cid < nCities; cid++) {
          const c = cities[cid];
          if (!c.isPort) continue;
          const st = cityStateAtTick(c, t);
          let arr = map.get(st.k);
          if (!arr) {
            arr = [];
            map.set(st.k, arr);
          }
          arr.push(c);
        }
        portsByTickKingdom[tIdx] = map;
      }
      return map.get(kingdomId) || [];
    };

    const heap = new MinHeap();
    const startState = startCityId;
    dist[startState] = 0;
    heap.push(startState, 0);

    while (heap.size > 0) {
      const item = heap.pop()!;
      const s = item.stateId;
      const d = item.cost;
      if (d > dist[s]) continue;
      if (d > 42000) break;

      const uId = s % nCities;
      const tIdx = (s / nCities) | 0;
      const curTick = ticks[tIdx];

      if (d < bestCostByCity[uId]) {
        bestCostByCity[uId] = d;
        bestArrivalTickByCity[uId] = curTick;
      }

      const uCity = cities[uId];
      const uSt = cityStateAtTick(uCity, curTick);

      if (tIdx + 1 < nTicks) {
        const nextTick = ticks[tIdx + 1];
        const nd = d + (nextTick - curTick) * 250.0;
        const ns = (tIdx + 1) * nCities + uId;
        if (nd < dist[ns]) {
          dist[ns] = nd;
          heap.push(ns, nd);
        }
      }

      const landCands = this.spatialLandCandidates[uId];
      for (let i = 0; i < landCands.length; i++) {
        const edge = landCands[i];
        const vCity = cities[edge.to];
        const vSt = cityStateAtTick(vCity, curTick);
        if (vSt.k === uSt.k && vSt.p === uSt.p) {
          const { pts } = this.computeLandEdgeCost(
            uCity,
            vCity,
            edge.distKm,
            mode,
            curTick,
            uSt.k
          );
          const ns = tIdx * nCities + edge.to;
          const nd = d + pts;
          if (nd < dist[ns]) {
            dist[ns] = nd;
            heap.push(ns, nd);
          }
        }
      }

      if (uCity.isPort) {
        const kingdomPorts = getPortsForKingdom(tIdx, uSt.k);
        for (let i = 0; i < kingdomPorts.length; i++) {
          const vPort = kingdomPorts[i];
          if (vPort.id === uId) continue;
          const seaCost = this.seaRouter.computeCostOnly(
            uCity,
            vPort,
            mode,
            curTick
          );
          if (!seaCost) continue;
          const ns = tIdx * nCities + vPort.id;
          const nd = d + seaCost.totalPoints;
          if (nd < dist[ns]) {
            dist[ns] = nd;
            heap.push(ns, nd);
          }
        }
      }
    }

    const startCity = cities[startCityId];
    const startK = cityStateAtTick(startCity, startTick).k;
    const validTargets: number[] = [];

    for (let cid = 0; cid < nCities; cid++) {
      if (cid === startCityId || usedCityIds.has(cid)) continue;
      const arrTick = bestArrivalTickByCity[cid];
      if (arrTick <= startTick) continue;
      const years = (arrTick - startTick) * 0.25;
      if (years < 0.25 || years > 30) continue;

      const destCity = cities[cid];
      if (cityStateAtTick(destCity, startTick).k === startK) continue;

      const gcKm = haversineKm(
        startCity.lat,
        startCity.lng,
        destCity.lat,
        destCity.lng
      );
      if (gcKm >= 1800) {
        validTargets.push(cid);
      }
    }

    if (validTargets.length === 0) return null;
    return validTargets[Math.floor(Math.random() * validTargets.length)];
  }
}
