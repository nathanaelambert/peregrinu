import {
  haversineKm,
  initialBearingRad,
  seaPointsPerKm,
  stepLatLng,
} from "./geography";
import { GameMode, SeaNavDataset, WorldCity } from "./types";
import { WorldModel } from "./worldModel";

export interface MaritimeRouteResult {
  totalKm: number;
  totalPoints: number;
  coords: [number, number][]; // [lat, lng]
}

interface AdjEdge {
  to: number;
  distKm: number;
  rawPts: number;
  routingCost: number;
  canalId: number | null;
}

interface PortAccessLink {
  seaNodeIdx: number;
  estDistKm: number;
  isDirectClear: boolean;
  resolvedCoords?: [number, number][];
  resolvedKm?: number;
}

/**
 * Supplemental coastal/strait/enclosed-sea waypoints `[lng, lat]` so ports in
 * gulfs, archipelagos, and narrow seas (Baltic, Danish Straits, Black Sea, Aegean,
 * Adriatic, Irish Sea, Persian Gulf, Indonesian seas, Caribbean, Cook Strait, etc.)
 * route strictly through navigable water without ever cutting across peninsulas.
 */
const EXTRA_MARITIME_WAYPOINTS: [number, number][] = [
  // Baltic Sea, Gulf of Finland, Gulf of Bothnia, Danish Straits, Kattegat & Skagerrak
  [21.0, 62.5],
  [20.2, 60.0],
  [24.5, 59.8],
  [27.2, 60.0],
  [22.5, 58.6],
  [23.5, 57.5],
  [19.5, 59.0],
  [19.5, 57.4],
  [18.2, 56.0],
  [16.0, 55.2],
  [13.8, 54.9],
  [12.75, 55.36], // South Oresund
  [12.7, 55.72], // Mid Oresund (Copenhagen)
  [12.6, 56.08], // North Oresund
  [12.0, 56.2], // East Kattegat
  [10.85, 54.64], // Fehmarn Belt
  [10.95, 55.0], // South Great Belt
  [11.05, 55.36], // Mid Great Belt
  [10.95, 55.72], // North Great Belt
  [11.1, 56.2], // South Kattegat
  [11.3, 57.4], // North Kattegat
  [10.7, 57.95], // Skagen / Skagerrak
  [10.5, 59.1], // Outer Oslofjord
  [10.62, 59.65], // Inner Oslofjord
  [8.8, 57.7], // West Skagerrak
  [5.2, 58.2], // Norwegian Trench
  [4.0, 60.8], // West Norway
  [10.0, 64.5], // Mid Norway
  [15.0, 68.8], // North Norway

  // English Channel, Irish Sea, North Sea, Bay of Biscay
  [-0.5, 50.3],
  [-3.8, 49.7],
  [-5.2, 51.4], // St George's Channel
  [-5.1, 53.3], // Irish Sea (Dublin)
  [-5.3, 54.8], // North Channel
  [-7.0, 56.5], // West Scotland
  [1.8, 52.4], // Southern North Sea
  [1.5, 55.5], // Central North Sea
  [-2.5, 46.2], // Bay of Biscay

  // Mediterranean, Adriatic, Aegean, Black Sea & Dardanelles
  [13.4, 44.8], // North Adriatic (Venice/Trieste)
  [14.8, 43.4], // Mid Adriatic
  [17.4, 41.5], // South Adriatic
  [18.8, 40.0], // Strait of Otranto
  [11.0, 42.4], // North Tyrrhenian
  [13.3, 40.5], // Tyrrhenian (Naples)
  [15.65, 38.2], // Strait of Messina
  [12.2, 37.1], // Strait of Sicily
  [18.0, 36.8], // Ionian Sea
  [21.4, 36.3], // West Peloponnese
  [23.3, 36.4], // South Cape Malea / Kythira Channel
  [23.65, 37.6], // Saronic Gulf (Athens)
  [24.05, 37.25], // Outer Saronic Gulf
  [24.9, 38.6], // Central Aegean
  [25.6, 39.8], // North Aegean
  [26.2, 40.06], // Dardanelles SW
  [26.38, 40.15], // Dardanelles Mid
  [26.62, 40.3], // Dardanelles NE
  [26.74, 40.44], // West Marmara
  [28.0, 40.7], // Sea of Marmara
  [28.96, 40.98], // South Bosphorus
  [30.5, 42.6], // West Black Sea
  [31.5, 45.4], // North Black Sea (Odessa)
  [34.5, 43.8], // Central Black Sea
  [38.5, 43.0], // East Black Sea
  [33.5, 35.8], // Levant North
  [34.2, 33.8], // Levant South

  // Red Sea, Gulf of Suez, Persian Gulf, Arabian Sea & Bay of Bengal
  [32.62, 29.6], // Gulf of Suez North
  [32.78, 29.25], // Gulf of Suez Upper Mid
  [33.05, 28.85], // Gulf of Suez Lower Mid
  [33.3, 28.4], // Gulf of Suez South
  [33.75, 27.85], // Strait of Gubal
  [34.2, 27.6], // North Red Sea
  [38.0, 21.5], // Central Red Sea
  [41.5, 15.5], // South Red Sea
  [43.35, 12.6], // Bab el-Mandeb
  [48.5, 29.3], // Kuwait / North Persian Gulf
  [50.6, 27.6], // Mid-West Persian Gulf
  [52.5, 26.2], // Mid-East Persian Gulf
  [55.6, 26.2], // Strait of Hormuz West
  [56.7, 26.2], // Strait of Hormuz East
  [59.0, 24.4], // Gulf of Oman (Muscat)
  [71.0, 19.0], // Arabian Sea
  [85.0, 17.0], // Bay of Bengal
  [93.0, 14.0], // Andaman Sea North
  [97.0, 10.0], // Andaman Sea South

  // Southeast Asia, Indonesia (Sulawesi / Java / Malacca / Sulu / Philippines)
  [100.3, 4.2], // Strait of Malacca North
  [102.3, 2.0], // Strait of Malacca Mid
  [103.85, 1.15], // Singapore Strait
  [105.5, 1.2], // South China Sea South
  [107.0, -3.5], // Karimata Strait
  [109.0, -5.8], // West Java Sea
  [113.5, -6.2], // Central Java Sea
  [117.5, -5.8], // East Java Sea / South Makassar Strait
  [118.4, -3.5], // Makassar Strait South
  [118.8, -0.5], // Makassar Strait North
  [121.0, 2.5], // Celebes Sea West
  [124.2, 2.2], // Celebes Sea East (Manado)
  [126.2, 1.2], // Molucca Sea North
  [125.6, -1.8], // Molucca Sea South
  [124.2, -5.0], // Banda Sea West (East Sulawesi)
  [121.6, -6.4], // Flores Sea East
  [119.0, -6.6], // Flores Sea West (South Makassar)
  [128.0, -4.5], // Banda Sea East
  [114.2, 5.8], // South China Sea (Borneo)
  [119.5, 14.5], // West Luzon (Manila approach)
  [119.8, 12.2], // Mindoro Strait
  [121.0, 8.2], // Sulu Sea
  [126.5, 9.0], // Philippine Sea
  [114.5, 21.5], // South China Sea (Hong Kong)
  [119.8, 24.3], // Taiwan Strait
  [123.5, 31.0], // East China Sea (Shanghai)
  [122.0, 36.5], // Yellow Sea
  [129.4, 34.6], // Korea Strait
  [135.5, 39.5], // Sea of Japan
  [140.5, 41.5], // Tsugaru Strait

  // Americas & Oceania
  [-61.5, 47.5], // Gulf of St. Lawrence
  [-67.5, 49.0], // St. Lawrence Estuary
  [-70.0, 41.0], // Cape Cod / NY approach
  [-75.5, 36.0], // US Mid-Atlantic
  [-79.5, 25.5], // Florida Straits
  [-86.0, 24.5], // Gulf of Mexico East
  [-93.0, 24.0], // Gulf of Mexico West
  [-74.0, 18.8], // Windward Passage
  [-73.0, 18.6], // Gulf of Gonave
  [-76.0, 15.0], // Central Caribbean
  [-65.0, 15.0], // East Caribbean
  [-54.5, 6.5], // Guianas coast
  [-70.0, -53.8], // Strait of Magellan
  [-78.0, -33.0], // Chile coast
  [-110.0, 23.0], // Baja California
  [-123.2, 37.8], // Golden Gate approach
  [174.6, -41.5], // Cook Strait
  [172.0, -40.0], // Tasman Sea / Cook approach
  [146.5, -39.5], // Bass Strait
  [152.0, -33.8], // Sydney approach

  // West/East Africa
  [8.4, 3.8], // Bight of Biafra
  [3.0, 4.5], // Gulf of Guinea
  [-17.8, 14.5], // Cape Verde
  [18.2, -34.5], // Cape of Good Hope
  [41.5, -16.0], // Mozambique Channel
];

class SeaMinHeap {
  private keys: number[] = [];
  private vals: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(nodeId: number, cost: number) {
    const idx = this.keys.length;
    this.keys.push(nodeId);
    this.vals.push(cost);
    let i = idx;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.vals[i] >= this.vals[p]) break;
      const tk = this.keys[i];
      const tv = this.vals[i];
      this.keys[i] = this.keys[p];
      this.vals[i] = this.vals[p];
      this.keys[p] = tk;
      this.vals[p] = tv;
      i = p;
    }
  }

  pop(): { nodeId: number; cost: number } | undefined {
    const n = this.keys.length;
    if (n === 0) return undefined;
    const topKey = this.keys[0];
    const topVal = this.vals[0];
    const lastKey = this.keys.pop()!;
    const lastVal = this.vals.pop()!;
    if (n > 1) {
      this.keys[0] = lastKey;
      this.vals[0] = lastVal;
      let i = 0;
      const len = n - 1;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < len && this.vals[l] < this.vals[smallest]) smallest = l;
        if (r < len && this.vals[r] < this.vals[smallest]) smallest = r;
        if (smallest === i) break;
        const tk = this.keys[i];
        const tv = this.vals[i];
        this.keys[i] = this.keys[smallest];
        this.vals[i] = this.vals[smallest];
        this.keys[smallest] = tk;
        this.vals[smallest] = tv;
        i = smallest;
      }
    }
    return { nodeId: topKey, cost: topVal };
  }
}

function wrapLng(lng: number): number {
  let x = lng;
  while (x > 180) x -= 360;
  while (x < -180) x += 360;
  return x;
}

function isWaterPoint(
  lat: number,
  lng: number,
  world: WorldModel,
  jdn?: number
): boolean {
  if (!world.isPointOnLand(lng, lat)) return true;
  if (jdn !== undefined && Number.isFinite(jdn)) {
    return world.isPointInOpenCanal(lng, lat, jdn) !== null;
  }
  return false;
}

/**
 * Checks whether the linear (antimeridian-wrapped) segment between (lat1,lng1) and (lat2,lng2)
 * stays strictly on navigable water (or open canals at `jdn`) sampled every `stepKm` km.
 */
export function isWaterSegmentClear(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  world: WorldModel,
  jdn?: number,
  stepKm = 5
): boolean {
  let dLng = lng2 - lng1;
  if (dLng > 180) dLng -= 360;
  if (dLng < -180) dLng += 360;
  const distKm = haversineKm(lat1, lng1, lat2, lng2);
  if (distKm <= 0.5) return true;
  const steps = Math.max(4, Math.ceil(distKm / stepKm));
  for (let i = 1; i < steps; i++) {
    const f = i / steps;
    const lat = lat1 + (lat2 - lat1) * f;
    const lng = wrapLng(lng1 + dLng * f);
    if (!isWaterPoint(lat, lng, world, jdn)) return false;
  }
  return true;
}

function stringPullWaterCoords(
  pts: [number, number][],
  world: WorldModel,
  jdn?: number
): [number, number][] {
  if (pts.length <= 2) return pts;
  const out: [number, number][] = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let furthest = i + 1;
    for (let j = pts.length - 1; j > i + 1; j--) {
      if (
        isWaterSegmentClear(
          pts[i][0],
          pts[i][1],
          pts[j][0],
          pts[j][1],
          world,
          jdn,
          5
        )
      ) {
        furthest = j;
        break;
      }
    }
    out.push(pts[furthest]);
    i = furthest;
  }
  return out;
}

/**
 * Strictly water-only local A* router used to route cleanly around capes, islands,
 * gulfs, and straits when a direct segment would touch land.
 */
function routeWaterAroundLand(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  world: WorldModel,
  jdn?: number
): [number, number][] | null {
  if (isWaterSegmentClear(lat1, lng1, lat2, lng2, world, jdn, 5)) {
    return [
      [lat1, lng1],
      [lat2, lng2],
    ];
  }

  let dLngTotal = lng2 - lng1;
  if (dLngTotal > 180) dLngTotal -= 360;
  if (dLngTotal < -180) dLngTotal += 360;
  const directKm = haversineKm(lat1, lng1, lat2, lng2);
  const directDeg = Math.hypot(lat2 - lat1, dLngTotal);

  const attemptResolutions =
    directKm > 450 ? [0.22, 0.1, 0.05] : [0.12, 0.05, 0.025];

  for (const stepDeg of attemptResolutions) {
    const padLat = Math.min(6.5, Math.max(1.5, directDeg * 0.55));
    const padLng = Math.min(8.5, Math.max(2.0, directDeg * 0.65));
    const minLat = Math.max(-84, Math.min(lat1, lat2) - padLat);
    const maxLat = Math.min(84, Math.max(lat1, lat2) + padLat);
    const minDx = Math.min(0, dLngTotal) - padLng;
    const maxDx = Math.max(0, dLngTotal) + padLng;

    const rows = Math.max(4, Math.ceil((maxLat - minLat) / stepDeg) + 1);
    const cols = Math.max(4, Math.ceil((maxDx - minDx) / stepDeg) + 1);
    const totalCells = rows * cols;
    if (totalCells > 85000) continue;

    const cellLat = (r: number) => minLat + r * stepDeg;
    const cellLng = (c: number) => wrapLng(lng1 + minDx + c * stepDeg);
    const toRow = (lat: number) =>
      Math.max(0, Math.min(rows - 1, Math.round((lat - minLat) / stepDeg)));
    const toCol = (dx: number) =>
      Math.max(0, Math.min(cols - 1, Math.round((dx - minDx) / stepDeg)));

    const cellState = new Uint8Array(totalCells);
    const isCellWater = (r: number, c: number): boolean => {
      const idx = r * cols + c;
      const st = cellState[idx];
      if (st !== 0) return st === 1;
      const ok = isWaterPoint(cellLat(r), cellLng(c), world, jdn);
      cellState[idx] = ok ? 1 : 2;
      return ok;
    };

    const findNearestClearWaterCell = (
      exactLat: number,
      exactLng: number,
      baseR: number,
      baseC: number
    ): number => {
      for (let rad = 0; rad <= 5; rad++) {
        let bestIdx = -1;
        let bestD2 = Infinity;
        for (let dr = -rad; dr <= rad; dr++) {
          for (let dc = -rad; dc <= rad; dc++) {
            if (rad > 0 && Math.max(Math.abs(dr), Math.abs(dc)) !== rad) {
              continue;
            }
            const nr = baseR + dr;
            const nc = baseC + dc;
            if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
            if (!isCellWater(nr, nc)) continue;
            if (
              !isWaterSegmentClear(
                exactLat,
                exactLng,
                cellLat(nr),
                cellLng(nc),
                world,
                jdn,
                4
              )
            ) {
              continue;
            }
            const d2 = dr * dr + dc * dc;
            if (d2 < bestD2) {
              bestD2 = d2;
              bestIdx = nr * cols + nc;
            }
          }
        }
        if (bestIdx >= 0) return bestIdx;
      }
      return -1;
    };

    const startCell = findNearestClearWaterCell(
      lat1,
      lng1,
      toRow(lat1),
      toCol(0)
    );
    const goalCell = findNearestClearWaterCell(
      lat2,
      lng2,
      toRow(lat2),
      toCol(dLngTotal)
    );
    if (startCell < 0 || goalCell < 0) continue;

    const gScore = new Float64Array(totalCells).fill(Infinity);
    const parent = new Int32Array(totalCells).fill(-1);
    const closed = new Uint8Array(totalCells);
    const open = new SeaMinHeap();

    const goalR = (goalCell / cols) | 0;
    const goalC = goalCell % cols;
    const goalLat = cellLat(goalR);
    const goalLng = cellLng(goalC);

    gScore[startCell] = 0;
    open.push(
      startCell,
      haversineKm(
        cellLat((startCell / cols) | 0),
        cellLng(startCell % cols),
        goalLat,
        goalLng
      )
    );

    const dirs: [number, number][] = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ];

    let found = false;
    let expanded = 0;
    const maxExpansions = 6500;

    while (open.size > 0 && expanded < maxExpansions) {
      const cur = open.pop()!;
      const u = cur.nodeId;
      if (closed[u]) continue;
      closed[u] = 1;
      expanded++;

      if (u === goalCell) {
        found = true;
        break;
      }

      const ur = (u / cols) | 0;
      const uc = u % cols;
      const uLat = cellLat(ur);
      const uLng = cellLng(uc);
      const baseG = gScore[u];

      for (let d = 0; d < 8; d++) {
        const dr = dirs[d][0];
        const dc = dirs[d][1];
        const nr = ur + dr;
        const nc = uc + dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        const v = nr * cols + nc;
        if (closed[v]) continue;
        if (!isCellWater(nr, nc)) continue;

        if (dr !== 0 && dc !== 0) {
          if (!isCellWater(ur + dr, uc) || !isCellWater(ur, uc + dc)) {
            continue;
          }
        }

        const vLat = cellLat(nr);
        const vLng = cellLng(nc);
        const midLat = (uLat + vLat) * 0.5;
        let stepDLng = vLng - uLng;
        if (stepDLng > 180) stepDLng -= 360;
        if (stepDLng < -180) stepDLng += 360;
        const midLng = wrapLng(uLng + stepDLng * 0.5);
        if (!isWaterPoint(midLat, midLng, world, jdn)) continue;

        const segKm = haversineKm(uLat, uLng, vLat, vLng);
        const candG = baseG + segKm;
        if (candG < gScore[v]) {
          gScore[v] = candG;
          parent[v] = u;
          const h = haversineKm(vLat, vLng, goalLat, goalLng);
          open.push(v, candG + h * 1.06);
        }
      }
    }

    if (!found) continue;

    const raw: [number, number][] = [];
    let cur = goalCell;
    while (cur >= 0) {
      raw.push([cellLat((cur / cols) | 0), cellLng(cur % cols)]);
      cur = parent[cur];
    }
    raw.reverse();

    const full: [number, number][] = [[lat1, lng1]];
    for (let i = 0; i < raw.length; i++) {
      const p = raw[i];
      const prev = full[full.length - 1];
      if (haversineKm(prev[0], prev[1], p[0], p[1]) > 0.8) {
        full.push(p);
      }
    }
    const last = full[full.length - 1];
    if (haversineKm(last[0], last[1], lat2, lng2) > 0.4) {
      full.push([lat2, lng2]);
    } else {
      full[full.length - 1] = [lat2, lng2];
    }

    let allSegmentsOk = true;
    for (let i = 0; i < full.length - 1; i++) {
      if (
        !isWaterSegmentClear(
          full[i][0],
          full[i][1],
          full[i + 1][0],
          full[i + 1][1],
          world,
          jdn,
          5
        )
      ) {
        allSegmentsOk = false;
        break;
      }
    }
    if (!allSegmentsOk) continue;

    return stringPullWaterCoords(full, world, jdn);
  }

  return null;
}

/**
 * Water-safe corner smoothing: only rounds a corner when ALL THREE sub-segments stay clear of land!
 */
function smoothSeaCoords(
  raw: [number, number][],
  world: WorldModel,
  jdn?: number
): [number, number][] {
  if (raw.length <= 2) return raw;
  let pts = raw.slice();

  for (let pass = 0; pass < 2; pass++) {
    const next: [number, number][] = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = next[next.length - 1];
      const cur = pts[i];
      const after = pts[i + 1];

      let dLng1 = cur[1] - prev[1];
      if (dLng1 > 180) dLng1 -= 360;
      if (dLng1 < -180) dLng1 += 360;
      let dLng2 = after[1] - cur[1];
      if (dLng2 > 180) dLng2 -= 360;
      if (dLng2 < -180) dLng2 += 360;

      const qLat = prev[0] + (cur[0] - prev[0]) * 0.78;
      const qLng = wrapLng(prev[1] + dLng1 * 0.78);
      const rLat = cur[0] + (after[0] - cur[0]) * 0.22;
      const rLng = wrapLng(cur[1] + dLng2 * 0.22);

      const canRound =
        isWaterPoint(qLat, qLng, world, jdn) &&
        isWaterPoint(rLat, rLng, world, jdn) &&
        isWaterSegmentClear(prev[0], prev[1], qLat, qLng, world, jdn, 5) &&
        isWaterSegmentClear(qLat, qLng, rLat, rLng, world, jdn, 5) &&
        isWaterSegmentClear(rLat, rLng, after[0], after[1], world, jdn, 5);

      if (canRound) {
        next.push([qLat, qLng], [rLat, rLng]);
      } else {
        next.push(cur);
      }
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }

  return pts;
}

interface PortTree {
  distKm: Float64Array;
  distPts: Float64Array;
  routingDist: Float64Array;
  parent: Int32Array;
  startLinks: PortAccessLink[];
}

export class MaritimeRouter {
  private nav: SeaNavDataset;
  private world: WorldModel;
  private allNodes: [number, number][] = [];
  private adjByMode: Map<GameMode, AdjEdge[][]> = new Map();
  private portTreeCache: Map<number, PortTree> = new Map();
  private harborWaterCache: ([number, number] | undefined)[];
  private directWaterClearCache: Map<number, boolean> = new Map();
  private portLinksByCityId: ([number, number][] | undefined)[];
  private portHarborsByCityId: ([number, number] | undefined)[];
  private portAccessLinksCache: (PortAccessLink[] | undefined)[];
  private toLinkPtsCache: Map<
    number,
    { link: PortAccessLink; distKm: number; legPts: number }[]
  > = new Map();
  private validWaterNodeMask: Uint8Array = new Uint8Array(0);
  private navigableNodeMask: Uint8Array = new Uint8Array(0);
  private cleanSeaEdges: [number, number, number, number | null][] | null = null;

  constructor(world: WorldModel) {
    this.world = world;
    this.nav = world.seaNav;
    const nCities = world.cities.length;
    this.harborWaterCache = new Array(nCities);
    this.portLinksByCityId = new Array(nCities);
    this.portHarborsByCityId = new Array(nCities);
    this.portAccessLinksCache = new Array(nCities);

    for (const [k, links] of Object.entries(this.nav.portLinks)) {
      const cid = Number(k);
      if (cid >= 0 && cid < nCities) this.portLinksByCityId[cid] = links;
    }
    if (this.nav.portHarbors) {
      for (const [k, pt] of Object.entries(this.nav.portHarbors)) {
        const cid = Number(k);
        if (cid >= 0 && cid < nCities) this.portHarborsByCityId[cid] = pt;
      }
    }
  }

  /**
   * Lazily builds the strictly water-valid augmented ocean graph once:
   * - Preserves all canal corridor nodes/edges (including canal mouths!)
   * - Filters out non-canal ocean edges that cross land
   * - Merges `EXTRA_MARITIME_WAYPOINTS` connected via water-verified edges
   */
  private ensureCleanOceanGraph(): [number, number, number, number | null][] {
    if (this.cleanSeaEdges) return this.cleanSeaEdges;

    const baseN = this.nav.seaNodes.length;
    const nodes: [number, number][] = this.nav.seaNodes.slice();

    // Track nodes participating in canal corridors so canal mouth edges stay connected!
    const nodeCanalId = new Int16Array(baseN).fill(0);
    for (let i = 0; i < this.nav.seaEdges.length; i++) {
      const [u, v, , canalId] = this.nav.seaEdges[i];
      if (canalId !== null) {
        nodeCanalId[u] = canalId;
        nodeCanalId[v] = canalId;
      }
    }

    // Append supplemental waypoints sitting strictly on water
    const extraIndices: number[] = [];
    for (let i = 0; i < EXTRA_MARITIME_WAYPOINTS.length; i++) {
      const [lng, lat] = EXTRA_MARITIME_WAYPOINTS[i];
      if (!this.world.isPointOnLand(lng, lat)) {
        extraIndices.push(nodes.length);
        nodes.push([lng, lat]);
      }
    }

    const totalN = nodes.length;
    this.allNodes = nodes;
    this.validWaterNodeMask = new Uint8Array(totalN);
    this.navigableNodeMask = new Uint8Array(totalN);

    for (let i = 0; i < totalN; i++) {
      const [lng, lat] = nodes[i];
      this.validWaterNodeMask[i] = this.world.isPointOnLand(lng, lat) ? 0 : 1;
    }

    const clean: [number, number, number, number | null][] = [];
    const degAdj: number[][] = Array.from({ length: totalN }, () => []);
    const edgeSeen = new Set<number>();

    const addEdge = (
      u: number,
      v: number,
      dKm: number,
      canalId: number | null
    ) => {
      const a = u < v ? u : v;
      const b = u < v ? v : u;
      const ek = a * 4096 + b;
      if (edgeSeen.has(ek)) return;
      edgeSeen.add(ek);
      clean.push([u, v, dKm, canalId]);
      degAdj[u].push(v);
      degAdj[v].push(u);
    };

    const clearances = this.nav.seaNodeClearance;
    const maxOpenJdn = this.world.endJdn;

    // 1. Keep valid base sea edges (canal edges + water-clear ocean edges)
    for (let i = 0; i < this.nav.seaEdges.length; i++) {
      const [u, v, dKm, canalId] = this.nav.seaEdges[i];
      if (canalId !== null) {
        addEdge(u, v, dKm, canalId);
        continue;
      }
      const touchesCanal =
        (u < baseN && nodeCanalId[u] > 0) || (v < baseN && nodeCanalId[v] > 0);
      if (!touchesCanal) {
        if (!this.validWaterNodeMask[u] || !this.validWaterNodeMask[v]) {
          continue;
        }
        const minCl =
          clearances && clearances.length > 0
            ? Math.min(clearances[u] ?? 0, clearances[v] ?? 0)
            : 0;
        if (minCl < 260) {
          const [lng1, lat1] = nodes[u];
          const [lng2, lat2] = nodes[v];
          if (
            !isWaterSegmentClear(
              lat1,
              lng1,
              lat2,
              lng2,
              this.world,
              undefined,
              8
            )
          ) {
            continue;
          }
        }
      } else {
        // Canal mouth connector edge: verify clear when that canal is open
        const [lng1, lat1] = nodes[u];
        const [lng2, lat2] = nodes[v];
        if (
          !isWaterSegmentClear(lat1, lng1, lat2, lng2, this.world, maxOpenJdn, 6)
        ) {
          continue;
        }
      }
      addEdge(u, v, dKm, null);
    }

    // 2. Wire supplemental waypoints to nearby valid water nodes with strict water clearance
    for (let ei = 0; ei < extraIndices.length; ei++) {
      const u = extraIndices[ei];
      const [uLng, uLat] = nodes[u];
      const nearby: { v: number; dKm: number }[] = [];
      for (let v = 0; v < totalN; v++) {
        if (v === u || !this.validWaterNodeMask[v]) continue;
        const [vLng, vLat] = nodes[v];
        if (Math.abs(vLat - uLat) > 7.5) continue;
        const dKm = haversineKm(uLat, uLng, vLat, vLng);
        if (dKm <= 680) {
          nearby.push({ v, dKm });
        }
      }
      nearby.sort((a, b) => a.dKm - b.dKm);
      let connected = 0;
      for (let k = 0; k < Math.min(18, nearby.length); k++) {
        const { v, dKm } = nearby[k];
        const [vLng, vLat] = nodes[v];
        if (
          isWaterSegmentClear(uLat, uLng, vLat, vLng, this.world, undefined, 6)
        ) {
          addEdge(u, v, dKm, null);
          connected++;
          if (connected >= 8 && v < baseN) break;
        }
      }
    }

    for (let i = 0; i < totalN; i++) {
      if (this.validWaterNodeMask[i] && degAdj[i].length > 0) {
        this.navigableNodeMask[i] = 1;
      }
    }

    this.cleanSeaEdges = clean;
    return clean;
  }

  private getClearancePenalty(snA: number, snB: number): number {
    const cl = this.nav.seaNodeClearance;
    if (!cl || cl.length === 0) return 1.0;
    const minCl = Math.min(cl[snA] ?? 180, cl[snB] ?? 180);
    return 1.0 + 0.34 * Math.exp(-minCl / 115.0);
  }

  public getCanalBitmask(jdn: number): number {
    let mask = 0;
    for (let i = 0; i < this.world.canals.length; i++) {
      if (jdn >= this.world.canals[i].openJdn) {
        mask |= 1 << i;
      }
    }
    return mask;
  }

  private getModeIndex(mode: GameMode): number {
    return mode === "adventurer" ? 2 : mode === "quick" ? 1 : 0;
  }

  private getAdjacency(mode: GameMode): AdjEdge[][] {
    const cached = this.adjByMode.get(mode);
    if (cached) return cached;

    const cleanEdges = this.ensureCleanOceanGraph();
    const n = this.allNodes.length;
    const adj: AdjEdge[][] = Array.from({ length: n }, () => []);
    for (const [u, v, dKm, canalId] of cleanEdges) {
      const [lng1, lat1] = this.allNodes[u];
      const [lng2, lat2] = this.allNodes[v];
      const midLat = (lat1 + lat2) * 0.5;
      const midLng = Math.abs(lng1 - lng2) > 180 ? lng1 : (lng1 + lng2) * 0.5;
      const fwdBearing = initialBearingRad(lat1, lng1, lat2, lng2);
      const revBearing = initialBearingRad(lat2, lng2, lat1, lng1);
      const fwdPts =
        dKm * seaPointsPerKm(mode, midLat, midLng, fwdBearing).ptsPerKm;
      const revPts =
        dKm * seaPointsPerKm(mode, midLat, midLng, revBearing).ptsPerKm;
      const clearMult = canalId !== null ? 1.0 : this.getClearancePenalty(u, v);

      adj[u].push({
        to: v,
        distKm: dKm,
        rawPts: fwdPts,
        routingCost: fwdPts * clearMult,
        canalId,
      });
      adj[v].push({
        to: u,
        distKm: dKm,
        rawPts: revPts,
        routingCost: revPts * clearMult,
        canalId,
      });
    }
    this.adjByMode.set(mode, adj);
    return adj;
  }

  /**
   * Fast port-to-ocean link discovery (NO expensive A* during Dijkstra cost queries!):
   * - Prefers direct water-clear links to nearby ocean/coastal nodes
   * - If a port sits inside a deep fjord/bay with no straight LOS, attaches a penalized
   *   fallback link to the nearest ocean node; `computeRoute` then computes the exact
   *   100% water-only A* coastal exit lazily only for the chosen route!
   */
  private getPortAccessLinks(port: WorldCity): PortAccessLink[] {
    const cached = this.portAccessLinksCache[port.id];
    if (cached) return cached;

    this.ensureCleanOceanGraph();
    const h = this.getHarborWaterPoint(port);
    const results: PortAccessLink[] = [];
    const seenNodes = new Set<number>();

    const nearNodes: { snIdx: number; dKm: number }[] = [];
    for (let i = 0; i < this.allNodes.length; i++) {
      if (!this.navigableNodeMask[i]) continue;
      const [snLng, snLat] = this.allNodes[i];
      if (Math.abs(snLat - h[0]) > 10) continue;
      const dKm = haversineKm(h[0], h[1], snLat, snLng);
      if (dKm <= 950) {
        nearNodes.push({ snIdx: i, dKm });
      }
    }
    nearNodes.sort((a, b) => a.dKm - b.dKm);

    for (let i = 0; i < Math.min(18, nearNodes.length); i++) {
      const { snIdx, dKm } = nearNodes[i];
      const [snLng, snLat] = this.allNodes[snIdx];
      if (
        isWaterSegmentClear(h[0], h[1], snLat, snLng, this.world, undefined, 6)
      ) {
        seenNodes.add(snIdx);
        results.push({
          seaNodeIdx: snIdx,
          estDistKm: dKm,
          isDirectClear: true,
          resolvedCoords: [h, [snLat, snLng]],
          resolvedKm: dKm,
        });
        if (results.length >= 4) break;
      }
    }

    // If no direct straight LOS exists (e.g. narrow fjord/bay), attach nearest navigable
    // ocean node(s) within 350 km with a detour penalty (never bridge across continents!)
    if (results.length === 0) {
      const fallbackPool = nearNodes.filter((x) => x.dKm <= 350);
      for (let i = 0; i < Math.min(2, fallbackPool.length); i++) {
        const { snIdx, dKm } = fallbackPool[i];
        results.push({
          seaNodeIdx: snIdx,
          estDistKm: dKm * 1.45,
          isDirectClear: false,
        });
      }
    }

    results.sort((a, b) => a.estDistKm - b.estDistKm);
    this.portAccessLinksCache[port.id] = results;
    return results;
  }

  private resolvePortLinkCoords(
    port: WorldCity,
    link: PortAccessLink,
    jdn: number
  ): [number, number][] | null {
    if (link.resolvedCoords && link.resolvedCoords.length >= 2) {
      return link.resolvedCoords;
    }
    const h = this.getHarborWaterPoint(port);
    const [snLng, snLat] = this.allNodes[link.seaNodeIdx];
    const detour = routeWaterAroundLand(h[0], h[1], snLat, snLng, this.world, jdn);
    if (detour && detour.length >= 2) {
      let km = 0;
      for (let i = 0; i < detour.length - 1; i++) {
        km += haversineKm(
          detour[i][0],
          detour[i][1],
          detour[i + 1][0],
          detour[i + 1][1]
        );
      }
      link.resolvedCoords = detour;
      link.resolvedKm = km;
      return detour;
    }
    return null;
  }

  private computeCoordsPts(
    coords: [number, number][],
    mode: GameMode,
    reverse = false
  ): { totalKm: number; totalPts: number } {
    let totalKm = 0;
    let totalPts = 0;
    if (!reverse) {
      for (let i = 0; i < coords.length - 1; i++) {
        const [lat1, lng1] = coords[i];
        const [lat2, lng2] = coords[i + 1];
        const segKm = haversineKm(lat1, lng1, lat2, lng2);
        const brg = initialBearingRad(lat1, lng1, lat2, lng2);
        totalKm += segKm;
        totalPts +=
          segKm * seaPointsPerKm(mode, (lat1 + lat2) * 0.5, lng1, brg).ptsPerKm;
      }
    } else {
      for (let i = coords.length - 1; i > 0; i--) {
        const [lat1, lng1] = coords[i];
        const [lat2, lng2] = coords[i - 1];
        const segKm = haversineKm(lat1, lng1, lat2, lng2);
        const brg = initialBearingRad(lat1, lng1, lat2, lng2);
        totalKm += segKm;
        totalPts +=
          segKm * seaPointsPerKm(mode, (lat1 + lat2) * 0.5, lng1, brg).ptsPerKm;
      }
    }
    return { totalKm, totalPts };
  }

  private getToLinksWithPts(
    toPort: WorldCity,
    mode: GameMode
  ): { link: PortAccessLink; distKm: number; legPts: number }[] | undefined {
    const key = toPort.id * 4 + this.getModeIndex(mode);
    const cached = this.toLinkPtsCache.get(key);
    if (cached) return cached;

    const links = this.getPortAccessLinks(toPort);
    if (links.length === 0) return undefined;

    const h = this.getHarborWaterPoint(toPort);
    const out = links.map((link) => {
      const [snLng, snLat] = this.allNodes[link.seaNodeIdx];
      const dKm = link.resolvedKm ?? link.estDistKm;
      const brg = initialBearingRad(snLat, snLng, h[0], h[1]);
      const legPts =
        dKm * seaPointsPerKm(mode, (snLat + h[0]) * 0.5, h[1], brg).ptsPerKm;
      return { link, distKm: dKm, legPts };
    });
    this.toLinkPtsCache.set(key, out);
    return out;
  }

  private getPortShortestTree(
    fromPort: WorldCity,
    mode: GameMode,
    jdn: number
  ): PortTree {
    const canalMask = this.getCanalBitmask(jdn);
    const key = fromPort.id * 64 + this.getModeIndex(mode) * 16 + canalMask;
    const existing = this.portTreeCache.get(key);
    if (existing) return existing;

    const adj = this.getAdjacency(mode);
    const n = this.allNodes.length;
    const routingDist = new Float64Array(n).fill(Infinity);
    const distPts = new Float64Array(n).fill(Infinity);
    const distKm = new Float64Array(n).fill(Infinity);
    const parent = new Int32Array(n).fill(-1);
    const heap = new SeaMinHeap();

    const h = this.getHarborWaterPoint(fromPort);
    const startLinks = this.getPortAccessLinks(fromPort);
    for (let i = 0; i < startLinks.length; i++) {
      const lk = startLinks[i];
      const [snLng, snLat] = this.allNodes[lk.seaNodeIdx];
      const dKm = lk.resolvedKm ?? lk.estDistKm;
      const brg = initialBearingRad(h[0], h[1], snLat, snLng);
      const pts =
        dKm * seaPointsPerKm(mode, (h[0] + snLat) * 0.5, h[1], brg).ptsPerKm;
      const cl = this.nav.seaNodeClearance?.[lk.seaNodeIdx] ?? 150;
      const rCost = pts * (1.0 + 0.2 * Math.exp(-cl / 100.0));
      if (rCost < routingDist[lk.seaNodeIdx]) {
        routingDist[lk.seaNodeIdx] = rCost;
        distPts[lk.seaNodeIdx] = pts;
        distKm[lk.seaNodeIdx] = dKm;
        parent[lk.seaNodeIdx] = -2 - i;
        heap.push(lk.seaNodeIdx, rCost);
      }
    }

    while (heap.size > 0) {
      const popped = heap.pop()!;
      const u = popped.nodeId;
      const baseR = popped.cost;
      if (baseR > routingDist[u]) continue;

      const basePts = distPts[u];
      const baseKm = distKm[u];
      const edges = adj[u];
      for (let e = 0; e < edges.length; e++) {
        const edge = edges[e];
        if (
          edge.canalId !== null &&
          (canalMask & (1 << (edge.canalId - 1))) === 0
        ) {
          if (!this.world.isCanalOpenAt(edge.canalId, jdn)) continue;
        }
        const candR = baseR + edge.routingCost;
        if (candR < routingDist[edge.to]) {
          routingDist[edge.to] = candR;
          distPts[edge.to] = basePts + edge.rawPts;
          distKm[edge.to] = baseKm + edge.distKm;
          parent[edge.to] = u;
          heap.push(edge.to, candR);
        }
      }
    }

    const res: PortTree = { distKm, distPts, routingDist, parent, startLinks };
    if (this.portTreeCache.size > 2400) {
      this.portTreeCache.clear();
    }
    this.portTreeCache.set(key, res);
    return res;
  }

  /**
   * Returns a genuine coastal water point immediately off `port`'s shoreline.
   */
  public getHarborWaterPoint(port: WorldCity): [number, number] {
    const cached = this.harborWaterCache[port.id];
    if (cached) return cached;

    let pt: [number, number] | null = null;
    const h = this.portHarborsByCityId[port.id];
    if (
      h &&
      h.length === 2 &&
      !this.world.isPointOnLand(h[1], h[0]) &&
      haversineKm(port.lat, port.lng, h[0], h[1]) <= 15
    ) {
      pt = [h[0], h[1]];
    } else if (!this.world.isPointOnLand(port.lng, port.lat)) {
      pt = [port.lat, port.lng];
    } else {
      for (const rKm of [1, 2, 4, 6, 10, 15, 22, 32, 45, 65]) {
        for (let a = 0; a < 36; a++) {
          const brg = (a * Math.PI * 2) / 36;
          const cand = stepLatLng(port.lat, port.lng, brg, rKm);
          if (!this.world.isPointOnLand(cand.lng, cand.lat)) {
            pt = [cand.lat, cand.lng];
            break;
          }
        }
        if (pt) break;
      }
    }

    if (!pt) {
      pt = h && h.length === 2 ? [h[0], h[1]] : [port.lat, port.lng];
    }
    this.harborWaterCache[port.id] = pt;
    return pt;
  }

  public computeCostOnly(
    fromPort: WorldCity,
    toPort: WorldCity,
    mode: GameMode,
    jdn: number
  ): { totalKm: number; totalPoints: number } | null {
    if (fromPort.id === toPort.id) return { totalKm: 0, totalPoints: 0 };
    if (!fromPort.isPort || !toPort.isPort) return null;

    const toLinks = this.getToLinksWithPts(toPort, mode);
    let bestRouting = Infinity;
    let bestPts = Infinity;
    let bestKm = Infinity;

    if (toLinks) {
      const tree = this.getPortShortestTree(fromPort, mode, jdn);
      for (let i = 0; i < toLinks.length; i++) {
        const item = toLinks[i];
        const baseR = tree.routingDist[item.link.seaNodeIdx];
        if (!Number.isFinite(baseR)) continue;
        const totR = baseR + item.legPts;
        if (totR < bestRouting) {
          bestRouting = totR;
          bestPts = tree.distPts[item.link.seaNodeIdx] + item.legPts;
          bestKm = tree.distKm[item.link.seaNodeIdx] + item.distKm;
        }
      }
    }

    const directKm = haversineKm(
      fromPort.lat,
      fromPort.lng,
      toPort.lat,
      toPort.lng
    );
    if (directKm < 280) {
      const hA = this.getHarborWaterPoint(fromPort);
      const hB = this.getHarborWaterPoint(toPort);
      const a = fromPort.id < toPort.id ? fromPort.id : toPort.id;
      const b = fromPort.id < toPort.id ? toPort.id : fromPort.id;
      const key = a * 8192 + b;
      let clear = this.directWaterClearCache.get(key);
      if (clear === undefined) {
        clear = isWaterSegmentClear(
          hA[0],
          hA[1],
          hB[0],
          hB[1],
          this.world,
          undefined,
          5
        );
        this.directWaterClearCache.set(key, clear);
      }
      if (clear) {
        const brg = initialBearingRad(hA[0], hA[1], hB[0], hB[1]);
        const directPts =
          directKm * 1.05 * seaPointsPerKm(mode, hA[0], hA[1], brg).ptsPerKm;
        if (directPts * 1.1 < bestRouting) {
          return { totalKm: directKm * 1.05, totalPoints: directPts };
        }
      }
    }

    if (!Number.isFinite(bestPts)) return null;
    return { totalKm: bestKm, totalPoints: bestPts };
  }

  public computeRoute(
    fromPort: WorldCity,
    toPort: WorldCity,
    mode: GameMode,
    jdn: number
  ): MaritimeRouteResult | null {
    if (fromPort.id === toPort.id) {
      return {
        totalKm: 0,
        totalPoints: 0,
        coords: [[fromPort.lat, fromPort.lng]],
      };
    }

    const hA = this.getHarborWaterPoint(fromPort);
    const hB = this.getHarborWaterPoint(toPort);
    const directKm = haversineKm(
      fromPort.lat,
      fromPort.lng,
      toPort.lat,
      toPort.lng
    );

    const toLinks = this.getToLinksWithPts(toPort, mode);
    let bestRouting = Infinity;
    let bestEndLink: PortAccessLink | null = null;
    let tree: PortTree | null = null;

    if (toLinks) {
      tree = this.getPortShortestTree(fromPort, mode, jdn);
      for (let i = 0; i < toLinks.length; i++) {
        const item = toLinks[i];
        const baseR = tree.routingDist[item.link.seaNodeIdx];
        if (!Number.isFinite(baseR)) continue;
        const totR = baseR + item.legPts;
        if (totR < bestRouting) {
          bestRouting = totR;
          bestEndLink = item.link;
        }
      }
    }

    if (
      directKm < 280 &&
      isWaterSegmentClear(hA[0], hA[1], hB[0], hB[1], this.world, jdn, 5)
    ) {
      const brg = initialBearingRad(hA[0], hA[1], hB[0], hB[1]);
      const directPts =
        directKm * 1.05 * seaPointsPerKm(mode, hA[0], hA[1], brg).ptsPerKm;
      if (directPts * 1.1 < bestRouting) {
        const coords: [number, number][] = [hA, hB];
        const { totalKm, totalPts } = this.computeCoordsPts(coords, mode, false);
        return { totalKm, totalPoints: totalPts, coords };
      }
    }

    let rawCoords: [number, number][] = [];

    if (bestEndLink && tree) {
      const nodeChain: number[] = [];
      let cur = bestEndLink.seaNodeIdx;
      let startLinkIdx = -1;
      let safety = 0;
      while (cur >= 0 && safety++ < 600) {
        nodeChain.push(cur);
        const p = tree.parent[cur];
        if (p <= -2) {
          startLinkIdx = -2 - p;
          break;
        }
        cur = p;
      }
      nodeChain.reverse();

      const pushCoord = (lat: number, lng: number) => {
        if (rawCoords.length === 0) {
          rawCoords.push([lat, lng]);
          return;
        }
        const prev = rawCoords[rawCoords.length - 1];
        if (haversineKm(prev[0], prev[1], lat, lng) > 0.4) {
          rawCoords.push([lat, lng]);
        }
      };

      const startLink =
        startLinkIdx >= 0 ? tree.startLinks[startLinkIdx] : undefined;
      const startCoords = startLink
        ? this.resolvePortLinkCoords(fromPort, startLink, jdn)
        : null;
      if (startCoords && startCoords.length >= 2) {
        for (let i = 0; i < startCoords.length; i++) {
          pushCoord(startCoords[i][0], startCoords[i][1]);
        }
      } else {
        pushCoord(hA[0], hA[1]);
      }

      for (let i = 0; i < nodeChain.length; i++) {
        const [lng, lat] = this.allNodes[nodeChain[i]];
        pushCoord(lat, lng);
      }

      const endCoords = this.resolvePortLinkCoords(toPort, bestEndLink, jdn);
      if (endCoords && endCoords.length >= 2) {
        for (let i = endCoords.length - 1; i >= 0; i--) {
          pushCoord(endCoords[i][0], endCoords[i][1]);
        }
      } else {
        pushCoord(hB[0], hB[1]);
      }
    } else if (directKm < 1200) {
      const local = routeWaterAroundLand(
        hA[0],
        hA[1],
        hB[0],
        hB[1],
        this.world,
        jdn
      );
      if (!local || local.length < 2) return null;
      rawCoords = local;
    } else {
      return null;
    }

    // Strict per-segment water verification & A* repair pass BEFORE smoothing:
    // NEVER allow any sea segment to cross land!
    const repairedRaw: [number, number][] = [rawCoords[0]];
    for (let i = 0; i < rawCoords.length - 1; i++) {
      const a = repairedRaw[repairedRaw.length - 1];
      const b = rawCoords[i + 1];
      if (isWaterSegmentClear(a[0], a[1], b[0], b[1], this.world, jdn, 5)) {
        repairedRaw.push(b);
      } else {
        const detour = routeWaterAroundLand(
          a[0],
          a[1],
          b[0],
          b[1],
          this.world,
          jdn
        );
        if (detour && detour.length >= 2) {
          for (let k = 1; k < detour.length; k++) {
            repairedRaw.push(detour[k]);
          }
        } else {
          // Reject any route that cannot stay strictly on water
          return null;
        }
      }
    }

    const pulled = stringPullWaterCoords(repairedRaw, this.world, jdn);
    const smoothed = smoothSeaCoords(pulled, this.world, jdn);

    const { totalKm, totalPts } = this.computeCoordsPts(smoothed, mode, false);
    return { totalKm, totalPoints: totalPts, coords: smoothed };
  }
}
