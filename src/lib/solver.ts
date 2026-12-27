import {
  daysToTimePoints,
  daysToYears,
  formatAtlasDate,
  getCityDisplayName,
  haversineKm,
  isoToJdn,
  landPointsPerKm,
} from "./geography";
import { MaritimeRouter, isWaterSegmentClear } from "./seaRouter";
import {
  ChronicleEntry,
  CompactPathPoint,
  GameMode,
  RoundSpec,
  WorldCity,
} from "./types";
import { WorldModel } from "./worldModel";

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

function wrapLng(lng: number): number {
  let x = lng;
  while (x > 180) x -= 360;
  while (x < -180) x += 360;
  return x;
}

/**
 * Checks whether the linear (antimeridian-wrapped) segment between (lat1,lng1) and (lat2,lng2)
 * stays strictly on connected land owned by `polityId` at every `stepKm` km sample,
 * without ever entering water, crossing a foreign border, or crossing an active canal cut.
 */
export function isLandSegmentValid(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  world: WorldModel,
  owners: Int16Array,
  polityId: number,
  canalCuts: Set<string>,
  stepKm = 5
): boolean {
  let dLng = lng2 - lng1;
  if (dLng > 180) dLng -= 360;
  if (dLng < -180) dLng += 360;
  const distKm = haversineKm(lat1, lng1, lat2, lng2);
  const steps = Math.max(4, Math.ceil(distKm / stepKm));
  let prevRid = -1;
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const lat = lat1 + (lat2 - lat1) * f;
    const lng = wrapLng(lng1 + dLng * f);
    const rid = world.findRegionAt(lng, lat);
    if (rid < 0 || owners[rid] !== polityId) {
      // Allow exact endpoints if city coordinate sits slightly on a shoreline pixel
      if (i === 0 || i === steps) continue;
      return false;
    }
    if (prevRid >= 0 && rid !== prevRid && canalCuts.size > 0) {
      const ck = prevRid < rid ? `${prevRid}:${rid}` : `${rid}:${prevRid}`;
      if (canalCuts.has(ck)) return false;
    }
    prevRid = rid;
  }
  return true;
}

function stringPullLandCoords(
  pts: [number, number][],
  world: WorldModel,
  owners: Int16Array,
  polityId: number,
  canalCuts: Set<string>
): [number, number][] {
  if (pts.length <= 2) return pts;
  const out: [number, number][] = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let furthest = i + 1;
    for (let j = pts.length - 1; j > i + 1; j--) {
      if (
        isLandSegmentValid(
          pts[i][0],
          pts[i][1],
          pts[j][0],
          pts[j][1],
          world,
          owners,
          polityId,
          canalCuts,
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
 * Strictly inside-country local A* grid router: navigates around concave foreign borders,
 * enclaves (e.g. Lesotho), bays, and open canals without ever leaving `polityId` land.
 * Returns `null` if no connected land path exists (e.g., separate islands of a MultiPolygon region).
 */
function routeLandStrictlyInsidePolity(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  world: WorldModel,
  owners: Int16Array,
  polityId: number,
  canalCuts: Set<string>
): [number, number][] | null {
  if (
    isLandSegmentValid(
      lat1,
      lng1,
      lat2,
      lng2,
      world,
      owners,
      polityId,
      canalCuts,
      5
    )
  ) {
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
    directKm > 550 ? [0.24, 0.1] : [0.14, 0.06, 0.03];

  for (const stepDeg of attemptResolutions) {
    const padLat = Math.min(6.0, Math.max(1.5, directDeg * 0.55));
    const padLng = Math.min(8.0, Math.max(2.0, directDeg * 0.65));
    const minLat = Math.max(-84, Math.min(lat1, lat2) - padLat);
    const maxLat = Math.min(84, Math.max(lat1, lat2) + padLat);
    const minDx = Math.min(0, dLngTotal) - padLng;
    const maxDx = Math.max(0, dLngTotal) + padLng;

    const rows = Math.max(4, Math.ceil((maxLat - minLat) / stepDeg) + 1);
    const cols = Math.max(4, Math.ceil((maxDx - minDx) / stepDeg) + 1);
    const totalCells = rows * cols;
    if (totalCells > 80000) continue;

    const cellLat = (r: number) => minLat + r * stepDeg;
    const cellLng = (c: number) => wrapLng(lng1 + minDx + c * stepDeg);
    const toRow = (lat: number) =>
      Math.max(0, Math.min(rows - 1, Math.round((lat - minLat) / stepDeg)));
    const toCol = (dx: number) =>
      Math.max(0, Math.min(cols - 1, Math.round((dx - minDx) / stepDeg)));

    // -2 = unknown, -1 = blocked (water or foreign), >=0 = authorized regionId
    const cellRid = new Int32Array(totalCells).fill(-2);
    const getCellAuthRid = (r: number, c: number): number => {
      const idx = r * cols + c;
      const st = cellRid[idx];
      if (st !== -2) return st;
      const rid = world.findRegionAt(cellLng(c), cellLat(r));
      const ok = rid >= 0 && owners[rid] === polityId ? rid : -1;
      cellRid[idx] = ok;
      return ok;
    };

    const findNearestAuthCell = (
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
            if (getCellAuthRid(nr, nc) < 0) continue;
            if (
              !isLandSegmentValid(
                exactLat,
                exactLng,
                cellLat(nr),
                cellLng(nc),
                world,
                owners,
                polityId,
                canalCuts,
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

    const startCell = findNearestAuthCell(lat1, lng1, toRow(lat1), toCol(0));
    const goalCell = findNearestAuthCell(
      lat2,
      lng2,
      toRow(lat2),
      toCol(dLngTotal)
    );
    if (startCell < 0 || goalCell < 0) continue;

    const gScore = new Float64Array(totalCells).fill(Infinity);
    const parent = new Int32Array(totalCells).fill(-1);
    const closed = new Uint8Array(totalCells);
    const open = new MinHeap();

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
    const maxExpansions = 2600;

    while (open.size > 0 && expanded < maxExpansions) {
      const cur = open.pop()!;
      const u = cur.stateId;
      if (closed[u]) continue;
      closed[u] = 1;
      expanded++;

      if (u === goalCell) {
        found = true;
        break;
      }

      const ur = (u / cols) | 0;
      const uc = u % cols;
      const uRid = getCellAuthRid(ur, uc);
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
        const vRid = getCellAuthRid(nr, nc);
        if (vRid < 0) continue;

        // Prevent diagonal corner-cutting across foreign borders or water
        if (dr !== 0 && dc !== 0) {
          if (
            getCellAuthRid(ur + dr, uc) < 0 ||
            getCellAuthRid(ur, uc + dc) < 0
          ) {
            continue;
          }
        }

        if (uRid !== vRid && canalCuts.size > 0) {
          const ck = uRid < vRid ? `${uRid}:${vRid}` : `${vRid}:${uRid}`;
          if (canalCuts.has(ck)) continue;
        }

        const vLat = cellLat(nr);
        const vLng = cellLng(nc);
        const midLat = (uLat + vLat) * 0.5;
        let stepDLng = vLng - uLng;
        if (stepDLng > 180) stepDLng -= 360;
        if (stepDLng < -180) stepDLng += 360;
        const midLng = wrapLng(uLng + stepDLng * 0.5);
        const midRid = world.findRegionAt(midLng, midLat);
        if (midRid < 0 || owners[midRid] !== polityId) continue;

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

    let allOk = true;
    for (let i = 0; i < full.length - 1; i++) {
      if (
        !isLandSegmentValid(
          full[i][0],
          full[i][1],
          full[i + 1][0],
          full[i + 1][1],
          world,
          owners,
          polityId,
          canalCuts,
          5
        )
      ) {
        allOk = false;
        break;
      }
    }
    if (!allOk) continue;

    return stringPullLandCoords(full, world, owners, polityId, canalCuts);
  }

  return null;
}

/**
 * Computes a strictly legal interior overland path between cities inside `polityId` at `jdn`.
 * Every segment is verified every 5 km to remain strictly on land owned by `polityId`
 * (never crossing water, foreign borders, or open canals). Returns `failedPair` if
 * two cities cannot be connected legally overland (e.g. separate islands of a MultiPolygon region).
 */
function computeSmoothRegionLandPath(
  world: WorldModel,
  waypoints: WorldCity[],
  jdn: number,
  polityId: number,
  mode: GameMode
):
  | { ok: true; coords: [number, number][]; totalKm: number; totalPts: number }
  | { ok: false; failedPair: [number, number] } {
  if (waypoints.length === 0) {
    return { ok: true, coords: [], totalKm: 0, totalPts: 0 };
  }
  if (waypoints.length === 1) {
    return {
      ok: true,
      coords: [[waypoints[0].lat, waypoints[0].lng]],
      totalKm: 0,
      totalPts: 0,
    };
  }

  const owners = world.getOwnersAtJdn(jdn);
  const canalCuts = world.getActiveCanalCutKeys(jdn);
  const verifiedPts: [number, number][] = [[waypoints[0].lat, waypoints[0].lng]];

  const appendCoords = (seg: [number, number][]) => {
    for (let i = 1; i < seg.length; i++) {
      const prev = verifiedPts[verifiedPts.length - 1];
      if (haversineKm(prev[0], prev[1], seg[i][0], seg[i][1]) > 0.4) {
        verifiedPts.push(seg[i]);
      }
    }
  };

  for (let wIdx = 0; wIdx < waypoints.length - 1; wIdx++) {
    const uCity = waypoints[wIdx];
    const vCity = waypoints[wIdx + 1];

    // Fast path: straight line already stays strictly inside polityId on land
    if (
      isLandSegmentValid(
        uCity.lat,
        uCity.lng,
        vCity.lat,
        vCity.lng,
        world,
        owners,
        polityId,
        canalCuts,
        5
      )
    ) {
      appendCoords([
        [uCity.lat, uCity.lng],
        [vCity.lat, vCity.lng],
      ]);
      continue;
    }

    // Build region-adjacency skeleton between uCity and vCity inside polityId
    const rStart = uCity.regionId;
    const rGoal = vCity.regionId;
    const skelPts: [number, number][] = [[uCity.lat, uCity.lng]];

    if (rStart !== rGoal) {
      const dist = new Map<number, number>();
      const prev = new Map<number, number>();
      const heap = new MinHeap();
      dist.set(rStart, 0);
      heap.push(rStart, 0);
      let found = false;

      while (heap.size > 0) {
        const item = heap.pop()!;
        const u = item.stateId;
        const d = item.cost;
        if (d > (dist.get(u) ?? Infinity)) continue;
        if (u === rGoal) {
          found = true;
          break;
        }
        const nbrs = world.adjacencies.get(u);
        if (!nbrs) continue;
        for (let i = 0; i < nbrs.length; i++) {
          const nb = nbrs[i];
          if (owners[nb.to] !== polityId) continue;
          const cutKey = u < nb.to ? `${u}:${nb.to}` : `${nb.to}:${u}`;
          if (canalCuts.has(cutKey)) continue;
          const rMeta = world.regions[nb.to];
          const mult = mode === "adventurer" ? rMeta.terrain : 1.0;
          const nd = d + nb.distKm * mult;
          if (nd < (dist.get(nb.to) ?? Infinity)) {
            dist.set(nb.to, nd);
            prev.set(nb.to, u);
            heap.push(nb.to, nd);
          }
        }
      }

      if (found) {
        const chain: number[] = [];
        let cur: number | undefined = rGoal;
        while (cur !== undefined && cur !== rStart) {
          chain.push(cur);
          cur = prev.get(cur);
        }
        chain.reverse();
        for (let k = 0; k < chain.length - 1; k++) {
          const reg = world.regions[chain[k]];
          if (reg) {
            const lRid = world.findRegionAt(reg.label[0], reg.label[1]);
            if (lRid >= 0 && owners[lRid] === polityId) {
              skelPts.push([reg.label[1], reg.label[0]]);
            }
          }
        }
      }
    }
    skelPts.push([vCity.lat, vCity.lng]);

    // Repair every segment along the skeleton strictly inside polityId land
    let legVerified: [number, number][] | null = [skelPts[0]];
    for (let s = 0; s < skelPts.length - 1; s++) {
      const a = legVerified[legVerified.length - 1];
      const b = skelPts[s + 1];
      const sub = routeLandStrictlyInsidePolity(
        a[0],
        a[1],
        b[0],
        b[1],
        world,
        owners,
        polityId,
        canalCuts
      );
      if (!sub) {
        legVerified = null;
        break;
      }
      for (let k = 1; k < sub.length; k++) {
        legVerified.push(sub[k]);
      }
    }

    // Fallback: try direct A* between uCity and vCity (in case an intermediate region centroid sat on an island)
    if (!legVerified) {
      legVerified = routeLandStrictlyInsidePolity(
        uCity.lat,
        uCity.lng,
        vCity.lat,
        vCity.lng,
        world,
        owners,
        polityId,
        canalCuts
      );
    }

    if (!legVerified || legVerified.length < 2) {
      return { ok: false, failedPair: [uCity.id, vCity.id] };
    }

    appendCoords(legVerified);
  }

  // Land-safe string-pulling & corner smoothing (every single sub-segment stays strictly inside polityId!)
  let pts = stringPullLandCoords(
    verifiedPts,
    world,
    owners,
    polityId,
    canalCuts
  );
  for (let pass = 0; pass < 2; pass++) {
    if (pts.length <= 2) break;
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
        isLandSegmentValid(
          prev[0],
          prev[1],
          qLat,
          qLng,
          world,
          owners,
          polityId,
          canalCuts,
          5
        ) &&
        isLandSegmentValid(
          qLat,
          qLng,
          rLat,
          rLng,
          world,
          owners,
          polityId,
          canalCuts,
          5
        ) &&
        isLandSegmentValid(
          rLat,
          rLng,
          after[0],
          after[1],
          world,
          owners,
          polityId,
          canalCuts,
          5
        );

      if (canRound) {
        next.push([qLat, qLng], [rLat, rLng]);
      } else {
        next.push(cur);
      }
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }

  let totalKm = 0;
  let totalPts = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [lat1, lng1] = pts[i];
    const [lat2, lng2] = pts[i + 1];
    const segKm = haversineKm(lat1, lng1, lat2, lng2);
    const mult =
      mode === "adventurer"
        ? landPointsPerKm(
            mode,
            (lat1 + lat2) * 0.5,
            (lng1 + lng2) * 0.5,
            world.terrainGrid
          )
        : 1.0;
    totalKm += segKm;
    totalPts += segKm * mult;
  }

  return { ok: true, coords: pts, totalKm, totalPts };
}

export function EMPTY_BEST_PATH(): RoundSpec["bestPath"] {
  return {
    yearsElapsed: 0,
    daysElapsed: 0,
    landKm: 0,
    seaKm: 0,
    totalPoints: 0,
    path: [],
    summarySteps: [],
    chronicle: [],
  };
}

export class SpaceTimeSolver {
  public readonly world: WorldModel;
  private seaRouter: MaritimeRouter;
  private allEventJdns: number[];
  private spatialLandCandidates: { to: number; distKm: number }[][];
  private enclaveCompCache = new Map<number, Int32Array>();
  /** Persistent cache of city pairs proven overland-disconnected (e.g. separate islands in same MultiPolygon region) */
  private knownImpossibleLandPairs = new Set<number>();

  constructor(world: WorldModel, seaRouter?: MaritimeRouter) {
    this.world = world;
    this.seaRouter = seaRouter || new MaritimeRouter(world);

    const jdnSet = new Set<number>([world.baselineJdn]);
    for (const ev of world.events) {
      jdnSet.add(ev.jdn);
    }
    this.allEventJdns = Array.from(jdnSet).sort((a, b) => a - b);

    const n = world.cities.length;
    this.spatialLandCandidates = Array.from({ length: n }, () => []);
    for (let i = 0; i < n; i++) {
      const ci = world.cities[i];
      const near: { to: number; distKm: number }[] = [];
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const cj = world.cities[j];
        if (Math.abs(ci.lat - cj.lat) > 20.5) continue;
        const dKm = haversineKm(ci.lat, ci.lng, cj.lat, cj.lng);
        if (dKm <= 2200) {
          near.push({ to: j, distKm: dKm });
        }
      }
      near.sort((a, b) => a.distKm - b.distKm);
      this.spatialLandCandidates[i] = near.slice(0, 16);
    }
  }

  /** Precomputes connected land enclave component ID per atomic region at `jdn` (~1ms, cached!) */
  private getRegionComponentsAt(jdn: number): Int32Array {
    const cached = this.enclaveCompCache.get(jdn);
    if (cached) return cached;

    const nReg = this.world.regions.length;
    const owners = this.world.getOwnersAtJdn(jdn);
    const cuts = this.world.getActiveCanalCutKeys(jdn);
    const comp = new Int32Array(nReg).fill(-1);
    let nextComp = 0;
    const queue = new Int32Array(nReg);

    for (let r = 0; r < nReg; r++) {
      const pid = owners[r];
      if (pid < 0 || comp[r] !== -1) continue;
      const cid = nextComp++;
      comp[r] = cid;
      let head = 0;
      let tail = 0;
      queue[tail++] = r;
      while (head < tail) {
        const u = queue[head++];
        const nbrs = this.world.adjacencies.get(u);
        if (!nbrs) continue;
        for (let i = 0; i < nbrs.length; i++) {
          const v = nbrs[i].to;
          if (comp[v] !== -1 || owners[v] !== pid) continue;
          const ck = u < v ? `${u}:${v}` : `${v}:${u}`;
          if (cuts.has(ck)) continue;
          comp[v] = cid;
          queue[tail++] = v;
        }
      }
    }

    if (this.enclaveCompCache.size > 400) {
      this.enclaveCompCache.clear();
    }
    this.enclaveCompCache.set(jdn, comp);
    return comp;
  }

  public solve(
    startCityId: number,
    destCityId: number,
    startJdn: number,
    mode: GameMode,
    maxYearsHorizon = 80,
    blockedSeaPairs?: Set<number>,
    retryDepth = 0,
    blockedLandPairs?: Set<number>
  ): RoundSpec["bestPath"] | null {
    const cities = this.world.cities;
    const nCities = cities.length;
    const maxJdn = Math.min(
      this.world.endJdn,
      startJdn + Math.round(maxYearsHorizon * 365.25)
    );

    const jdns: number[] = [startJdn];
    for (const j of this.allEventJdns) {
      if (j > startJdn && j <= maxJdn) jdns.push(j);
    }
    const nT = jdns.length;
    const totalStates = nT * nCities;

    const dist = new Float64Array(totalStates).fill(Infinity);
    const prevState = new Int32Array(totalStates).fill(-1);
    const prevAction = new Uint8Array(totalStates); // 1=wait, 2=land, 3=sea
    const prevKm = new Float32Array(totalStates);

    const portsByTimePolity: (Map<number, WorldCity[]> | null)[] = new Array(nT).fill(null);

    const getPortsForPolity = (tIdx: number, polityId: number): WorldCity[] => {
      let map = portsByTimePolity[tIdx];
      if (!map) {
        map = new Map();
        const owners = this.world.getOwnersAtJdn(jdns[tIdx]);
        for (let cid = 0; cid < nCities; cid++) {
          const c = cities[cid];
          if (!c.isPort) continue;
          const pid = owners[c.regionId];
          if (pid < 0) continue;
          let arr = map.get(pid);
          if (!arr) {
            arr = [];
            map.set(pid, arr);
          }
          arr.push(c);
        }
        portsByTimePolity[tIdx] = map;
      }
      return map.get(polityId) || [];
    };

    const heap = new MinHeap();
    dist[startCityId] = 0;
    heap.push(startCityId, 0);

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
      const curJdn = jdns[tIdx];
      const uCity = cities[uId];
      const owners = this.world.getOwnersAtJdn(curJdn);
      const uPid = owners[uCity.regionId];
      if (uPid < 0) continue;

      // 1. Settle to next event date
      if (tIdx + 1 < nT) {
        const nextJdn = jdns[tIdx + 1];
        const waitPts = daysToTimePoints(nextJdn - curJdn);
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

      // Dominance pruning: if we arrived at (tIdx, uId) purely by settling from tIdx-1,
      // and neither uPid nor any canal changed on jdns[tIdx], expanding land/sea moves here
      // is strictly dominated by moving at tIdx-1 and settling at the destination.
      if (tIdx > 0 && prevAction[s] === 1) {
        const prevJdn = jdns[tIdx - 1];
        const canalChanged =
          this.seaRouter.getCanalBitmask(curJdn) !==
          this.seaRouter.getCanalBitmask(prevJdn);
        if (!canalChanged) {
          const touched = this.world.getTouchedPolitiesAtJdn(curJdn);
          if (!touched || !touched.has(uPid)) {
            continue;
          }
        }
      }

      // 2. Overland inside same polity & same connected land enclave component
      const comps = this.getRegionComponentsAt(curJdn);
      const uComp = comps[uCity.regionId];
      const landCands = this.spatialLandCandidates[uId];
      for (let i = 0; i < landCands.length; i++) {
        const edge = landCands[i];
        const vCity = cities[edge.to];
        const lKey =
          uId < edge.to ? uId * 8192 + edge.to : edge.to * 8192 + uId;
        if (
          this.knownImpossibleLandPairs.has(lKey) ||
          (blockedLandPairs && blockedLandPairs.has(lKey))
        ) {
          continue;
        }
        if (owners[vCity.regionId] === uPid && comps[vCity.regionId] === uComp) {
          const landKm = edge.distKm * 1.15;
          const mult =
            mode === "adventurer"
              ? (uCity.terrain + vCity.terrain) * 0.5
              : 1.0;
          const pts = landKm * mult;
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

      // 3. Sea voyage between open-ocean ports of uPid
      if (uCity.isPort) {
        const polityPorts = getPortsForPolity(tIdx, uPid);
        for (let i = 0; i < polityPorts.length; i++) {
          const vPort = polityPorts[i];
          if (vPort.id === uId) continue;
          if (blockedSeaPairs) {
            const pairKey =
              uId < vPort.id ? uId * 8192 + vPort.id : vPort.id * 8192 + uId;
            if (blockedSeaPairs.has(pairKey)) continue;
          }
          const seaCost = this.seaRouter.computeCostOnly(uCity, vPort, mode, curJdn);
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

    // Reconstruct path
    const chain: {
      cityId: number;
      jdn: number;
      actionFromPrev: number;
      kmFromPrev: number;
    }[] = [];
    let cur = goalState;
    while (cur !== -1) {
      const cid = cur % nCities;
      const tIdx = (cur / nCities) | 0;
      chain.push({
        cityId: cid,
        jdn: jdns[tIdx],
        actionFromPrev: prevAction[cur],
        kmFromPrev: prevKm[cur],
      });
      cur = prevState[cur];
    }
    chain.reverse();

    const firstCity = cities[chain[0].cityId];
    const firstPid = this.world.getCityOwnerAt(firstCity.id, chain[0].jdn);
    const firstPolityName = this.world.polities[firstPid]?.name || "Territory";
    const firstLabel = `${getCityDisplayName(firstCity, chain[0].jdn)}, ${firstPolityName}`;

    const path: CompactPathPoint[] = [
      {
        lat: firstCity.lat,
        lng: firstCity.lng,
        jdn: chain[0].jdn,
        medium: "land",
        pawnState: "stagecoach",
        polityId: firstPid,
        cityId: firstCity.id,
        event: firstLabel,
      },
    ];
    const summarySteps: string[] = [firstLabel];
    const chronicle: ChronicleEntry[] = [
      {
        kind: "arrival",
        text: firstLabel,
        jdn: chain[0].jdn,
        lat: firstCity.lat,
        lng: firstCity.lng,
        medium: "land",
        pawnState: "stagecoach",
        polityId: firstPid,
        cityId: firstCity.id,
      },
    ];

    const daysElapsed = chain[chain.length - 1].jdn - chain[0].jdn;
    const yearsElapsed = daysToYears(daysElapsed);
    let landKm = 0;
    let seaKm = 0;
    let exactTotalPts = daysToTimePoints(daysElapsed);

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
        const pBefore = this.world.getCityOwnerAt(wCity.id, prev.jdn);
        const pAfter = this.world.getCityOwnerAt(wCity.id, finalWait.jdn);
        const pbName = this.world.polities[pBefore]?.name || "Territory";
        const paName = this.world.polities[pAfter]?.name || "Territory";
        const endDateLabel = formatAtlasDate(finalWait.jdn);
        const changed = pBefore !== pAfter && pbName !== paName;
        const mergedText = changed
          ? `${endDateLabel}: ${pbName} → ${paName}`
          : endDateLabel;

        path.push({
          lat: wCity.lat,
          lng: wCity.lng,
          jdn: finalWait.jdn,
          medium: "land",
          pawnState: "house",
          polityId: pAfter,
          cityId: wCity.id,
          event: mergedText,
        });
        summarySteps.push(mergedText);
        chronicle.push({
          kind: changed ? "country_switch" : "settlement_end",
          text: mergedText,
          jdn: finalWait.jdn,
          lat: wCity.lat,
          lng: wCity.lng,
          medium: "land",
          pawnState: "house",
          polityId: pAfter,
          cityId: wCity.id,
        });
        idx = waitEndIdx + 1;
      } else if (step.actionFromPrev === 2) {
        let landEndIdx = idx;
        while (
          landEndIdx + 1 < chain.length &&
          chain[landEndIdx + 1].actionFromPrev === 2 &&
          chain[landEndIdx + 1].jdn === step.jdn
        ) {
          landEndIdx++;
        }
        const wpCities: WorldCity[] = [cities[prev.cityId]];
        for (let k = idx; k <= landEndIdx; k++) {
          wpCities.push(cities[chain[k].cityId]);
        }
        const destLandCity = wpCities[wpCities.length - 1];
        const pid = this.world.getCityOwnerAt(destLandCity.id, step.jdn);
        const smoothLand = computeSmoothRegionLandPath(
          this.world,
          wpCities,
          step.jdn,
          pid,
          mode
        );
        if (!smoothLand.ok) {
          // Ban disconnected overland pair (e.g. separate islands in same MultiPolygon region) and re-solve!
          const [aId, bId] = smoothLand.failedPair;
          const lKey = aId < bId ? aId * 8192 + bId : bId * 8192 + aId;
          if (
            this.world.cities[aId]?.regionId === this.world.cities[bId]?.regionId
          ) {
            // Two cities in the SAME MultiPolygon region that cannot be connected on land are permanently separated by water!
            this.knownImpossibleLandPairs.add(lKey);
          }
          if (retryDepth < 8) {
            const nextBlockedLand = new Set<number>(blockedLandPairs);
            nextBlockedLand.add(lKey);
            return this.solve(
              startCityId,
              destCityId,
              startJdn,
              mode,
              maxYearsHorizon,
              blockedSeaPairs,
              retryDepth + 1,
              nextBlockedLand
            );
          }
          return null;
        }
        landKm += smoothLand.totalKm;
        exactTotalPts += smoothLand.totalPts;

        const pName = this.world.polities[pid]?.name || "Territory";
        const arrivalText = `${getCityDisplayName(destLandCity, step.jdn)}, ${pName}`;
        for (let c = 1; c < smoothLand.coords.length; c++) {
          const [lat, lng] = smoothLand.coords[c];
          const isLast = c === smoothLand.coords.length - 1;
          path.push({
            lat,
            lng,
            jdn: step.jdn,
            medium: "land",
            pawnState: "stagecoach",
            polityId: pid,
            cityId: isLast ? destLandCity.id : undefined,
            event: isLast ? arrivalText : undefined,
          });
        }
        summarySteps.push(arrivalText);
        chronicle.push({
          kind: "arrival",
          text: arrivalText,
          jdn: step.jdn,
          lat: destLandCity.lat,
          lng: destLandCity.lng,
          medium: "land",
          pawnState: "stagecoach",
          polityId: pid,
          cityId: destLandCity.id,
        });
        idx = landEndIdx + 1;
      } else if (step.actionFromPrev === 3) {
        const uCity = cities[prev.cityId];
        const vCity = cities[step.cityId];
        const pid = this.world.getCityOwnerAt(vCity.id, step.jdn);
        const pName = this.world.polities[pid]?.name || "Territory";
        const route = this.seaRouter.computeRoute(uCity, vCity, mode, step.jdn);
        if (!route || route.coords.length < 2) {
          // Never allow a cheating land-crossing fallback sea leg: ban this port pair and re-solve!
          if (retryDepth < 10) {
            const nextBlocked = new Set<number>(blockedSeaPairs);
            const pairKey =
              uCity.id < vCity.id
                ? uCity.id * 8192 + vCity.id
                : vCity.id * 8192 + uCity.id;
            nextBlocked.add(pairKey);
            return this.solve(
              startCityId,
              destCityId,
              startJdn,
              mode,
              maxYearsHorizon,
              nextBlocked,
              retryDepth + 1,
              blockedLandPairs
            );
          }
          return null;
        }
        const legKm = route.totalKm;
        const legPts = route.totalPoints;
        seaKm += legKm;
        exactTotalPts += legPts;

        // Mode switch to boat happens strictly AT port city uCity -> harbor water -> ... -> harbor water -> port city vCity!
        // Never emit a stagecoach point over water!
        const arrivalText = `${getCityDisplayName(vCity, step.jdn)}, ${pName}`;
        {
          const [hALat, hALng] = route.coords[0];
          const [hBLat, hBLng] = route.coords[route.coords.length - 1];
          const startTransferKm = haversineKm(uCity.lat, uCity.lng, hALat, hALng);
          const endTransferKm = haversineKm(hBLat, hBLng, vCity.lat, vCity.lng);

          if (startTransferKm > 0.5) {
            path.push({
              lat: Number(hALat.toFixed(4)),
              lng: Number(hALng.toFixed(4)),
              jdn: step.jdn,
              medium: "sea",
              pawnState: "boat",
              polityId: this.world.getCityOwnerAt(uCity.id, step.jdn),
              cityId: uCity.id,
            });
          }
          for (let c = 1; c < route.coords.length; c++) {
            const [lat, lng] = route.coords[c];
            const isLastWater = c === route.coords.length - 1;
            const finishesAtHarbor = isLastWater && endTransferKm <= 0.5;
            path.push({
              lat: Number(lat.toFixed(4)),
              lng: Number(lng.toFixed(4)),
              jdn: step.jdn,
              medium: "sea",
              pawnState: "boat",
              polityId: pid,
              cityId: finishesAtHarbor ? vCity.id : undefined,
              event: finishesAtHarbor ? arrivalText : undefined,
            });
          }
          if (endTransferKm > 0.5) {
            path.push({
              lat: Number(vCity.lat.toFixed(4)),
              lng: Number(vCity.lng.toFixed(4)),
              jdn: step.jdn,
              medium: "sea",
              pawnState: "boat",
              polityId: pid,
              cityId: vCity.id,
              event: arrivalText,
            });
          }
        }

        summarySteps.push(arrivalText);
        chronicle.push({
          kind: "arrival",
          text: arrivalText,
          jdn: step.jdn,
          lat: vCity.lat,
          lng: vCity.lng,
          medium: "sea",
          pawnState: "boat",
          polityId: pid,
          cityId: vCity.id,
        });
        idx++;
      } else {
        idx++;
      }
    }

    return {
      yearsElapsed: Number(yearsElapsed.toFixed(2)),
      daysElapsed,
      landKm: Math.round(landKm),
      seaKm: Math.round(seaKm),
      totalPoints: Math.round(exactTotalPts),
      path,
      summarySteps,
      chronicle,
    };
  }

  /**
   * Strict player-rules validator for a candidate Reference Route.
   * Ensures the route starts at `startCityId`, reaches `destCityId`, stays strictly
   * inside authorized borders on land, stays strictly on navigable water at sea,
   * never changes mode outside an owned port city, and never changes country/date while moving.
   */
  public validateReferencePath(
    startCityId: number,
    destCityId: number,
    startJdn: number,
    bestPath: RoundSpec["bestPath"] | null | undefined
  ): boolean {
    if (!bestPath || !Array.isArray(bestPath.path) || bestPath.path.length < 2) {
      return false;
    }
    const pts = bestPath.path;
    const startCity = this.world.cities[startCityId];
    const destCity = this.world.cities[destCityId];
    if (!startCity || !destCity) return false;

    const first = pts[0];
    const last = pts[pts.length - 1];
    if (first.jdn !== startJdn) return false;
    if (haversineKm(first.lat, first.lng, startCity.lat, startCity.lng) > 10) {
      return false;
    }
    if (
      last.cityId !== destCityId &&
      haversineKm(last.lat, last.lng, destCity.lat, destCity.lng) > 100
    ) {
      return false;
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const distKm = haversineKm(p0.lat, p0.lng, p1.lat, p1.lng);
      const isSettle = p1.jdn > p0.jdn && distKm < 1.0;
      if (isSettle) continue;

      // Country & date cannot change while moving
      if (p0.jdn !== p1.jdn || p0.polityId !== p1.polityId || p1.polityId <= 0) {
        return false;
      }

      // Mode switch (land <-> sea) MUST occur strictly at an owned port city
      if (i > 0 && pts[i].medium !== p1.medium) {
        const atOwnedPort =
          p0.cityId !== undefined &&
          Boolean(this.world.cities[p0.cityId]?.isPort) &&
          this.world.getCityOwnerAt(p0.cityId, p0.jdn) === p0.polityId;
        if (!atOwnedPort) return false;
      }

      if (p1.medium === "land") {
        const owners = this.world.getOwnersAtJdn(p1.jdn);
        const cuts = this.world.getActiveCanalCutKeys(p1.jdn);
        if (
          !isLandSegmentValid(
            p0.lat,
            p0.lng,
            p1.lat,
            p1.lng,
            this.world,
            owners,
            p1.polityId,
            cuts,
            5
          )
        ) {
          return false;
        }
      } else {
        const isHarborLaunch =
          p0.cityId !== undefined &&
          Boolean(this.world.cities[p0.cityId]?.isPort) &&
          distKm <= 30;
        const isHarborDock =
          p1.cityId !== undefined &&
          Boolean(this.world.cities[p1.cityId]?.isPort) &&
          distKm <= 30;
        if (
          !isHarborLaunch &&
          !isHarborDock &&
          !isWaterSegmentClear(
            p0.lat,
            p0.lng,
            p1.lat,
            p1.lng,
            this.world,
            p1.jdn,
            5
          )
        ) {
          return false;
        }
      }
    }

    return true;
  }

  public generateRounds(
    count: number,
    mode: GameMode,
    _solveBestPathsImmediately = true
  ): RoundSpec[] {
    void _solveBestPathsImmediately;
    const cities = this.world.cities;
    const rounds: RoundSpec[] = [];

    // // Rich historical windows across 1790..1990 (Napoleonic/19th c., pre-WWI, Interwar/WWII, Cold War/Decolonization)
    // const eraWindows: [number, number][] = [
    //   [isoToJdn("1790-01-01"), isoToJdn("1850-01-01")],
    //   [isoToJdn("1850-01-01"), isoToJdn("1900-01-01")],
    //   [isoToJdn("1900-01-01"), isoToJdn("1950-01-01")],
    //   [isoToJdn("1950-01-01"), isoToJdn("2000-01-01")],
    // ];
    // for debug
    const eraWindows: [number, number][] = [
      [isoToJdn("1789-01-01"), isoToJdn("1789-01-01")],
    ];
    // Shuffle era order per match so 3-round games sample across all four historical eras
    for (let i = eraWindows.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [eraWindows[i], eraWindows[j]] = [eraWindows[j], eraWindows[i]];
    }

    const usedCityIds = new Set<number>();

    for (let r = 0; r < count; r++) {
      const [minJdn, maxJdn] = eraWindows[r % eraWindows.length];
      let chosen: RoundSpec | null = null;

      // Never accept a generated level unless a full, strictly legal Reference Route exists!
      for (let attempt = 0; attempt < 28; attempt++) {
        const startJdn =
          minJdn + Math.floor(Math.random() * (maxJdn - minJdn + 1));
        const owners = this.world.getOwnersAtJdn(startJdn);
        const pool = cities.filter(
          (c) =>
            !usedCityIds.has(c.id) &&
            owners[c.regionId] >= 0 &&
            (c.foundedJdn === null || startJdn >= c.foundedJdn) &&
            this.world.getNextSettleEventForPolity(owners[c.regionId], startJdn) !== null
        );
        if (pool.length === 0) continue;
        const startCity = pool[Math.floor(Math.random() * pool.length)];

        const destId = this.pickReachableDestination(
          startCity.id,
          startJdn,
          mode,
          usedCityIds,
          35
        );
        if (destId === null) continue;

        // Bound retries during generation (start retryDepth=5 -> at most 3 retries) so
        // tricky island-split pairs are discarded quickly in favor of clean legal routes
        const best = this.solve(
          startCity.id,
          destId,
          startJdn,
          mode,
          45,
          undefined,
          5
        );
        if (
          best &&
          this.validateReferencePath(startCity.id, destId, startJdn, best)
        ) {
          usedCityIds.add(startCity.id);
          usedCityIds.add(destId);
          chosen = {
            roundNumber: r + 1,
            startCityId: startCity.id,
            destCityId: destId,
            startJdn,
            bestPath: best,
          };
          break;
        }
      }

      if (!chosen) {
        const fallbacks: [string, string, string][] = [
          ["Paris", "Dakar", "1939-06-01"],
          ["Strasbourg", "Mumbai", "1913-06-01"],
          ["Hong Kong", "Vladivostok", "1988-06-01"],
          ["Marseille", "Aden", "1880-06-01"],
          ["Lisbon", "Maputo", "1950-06-01"],
          ["London", "Kingston", "1945-06-01"],
        ];
        for (let fi = 0; fi < fallbacks.length; fi++) {
          const [sName, dName, fbDate] =
            fallbacks[(r + fi) % fallbacks.length];
          const fbJdn = isoToJdn(fbDate);
          const c1 = cities.find(
            (c) => c.name === sName && !usedCityIds.has(c.id)
          );
          const c2 = cities.find(
            (c) => c.name === dName && !usedCityIds.has(c.id)
          );
          if (!c1 || !c2) continue;
          const best =
            this.solve(c1.id, c2.id, fbJdn, mode, 80) ||
            this.solve(c1.id, c2.id, fbJdn, mode, 160);
          if (
            best &&
            this.validateReferencePath(c1.id, c2.id, fbJdn, best)
          ) {
            usedCityIds.add(c1.id);
            usedCityIds.add(c2.id);
            chosen = {
              roundNumber: r + 1,
              startCityId: c1.id,
              destCityId: c2.id,
              startJdn: fbJdn,
              bestPath: best,
            };
            break;
          }
        }
      }

      if (chosen) {
        rounds.push(chosen);
      }
    }

    return rounds;
  }

  private pickReachableDestination(
    startCityId: number,
    startJdn: number,
    mode: GameMode,
    usedCityIds: Set<number>,
    maxYearsHorizon: number
  ): number | null {
    const cities = this.world.cities;
    const nCities = cities.length;
    const maxJdn = Math.min(
      this.world.endJdn,
      startJdn + Math.round(maxYearsHorizon * 365.25)
    );

    const jdns: number[] = [startJdn];
    for (const j of this.allEventJdns) {
      if (j > startJdn && j <= maxJdn) jdns.push(j);
    }
    const nT = jdns.length;
    const totalStates = nT * nCities;

    const dist = new Float64Array(totalStates).fill(Infinity);
    const arrivedByWait = new Uint8Array(totalStates);
    const bestArrivalJdnByCity = new Int32Array(nCities).fill(-1);
    const bestCostByCity = new Float64Array(nCities).fill(Infinity);
    const portsByTimePolity: (Map<number, WorldCity[]> | null)[] = new Array(nT).fill(null);

    const getPortsForPolity = (tIdx: number, polityId: number): WorldCity[] => {
      let map = portsByTimePolity[tIdx];
      if (!map) {
        map = new Map();
        const owners = this.world.getOwnersAtJdn(jdns[tIdx]);
        for (let cid = 0; cid < nCities; cid++) {
          const c = cities[cid];
          if (!c.isPort) continue;
          const pid = owners[c.regionId];
          if (pid < 0) continue;
          let arr = map.get(pid);
          if (!arr) {
            arr = [];
            map.set(pid, arr);
          }
          arr.push(c);
        }
        portsByTimePolity[tIdx] = map;
      }
      return map.get(polityId) || [];
    };

    const heap = new MinHeap();
    dist[startCityId] = 0;
    heap.push(startCityId, 0);

    while (heap.size > 0) {
      const item = heap.pop()!;
      const s = item.stateId;
      const d = item.cost;
      if (d > dist[s]) continue;
      if (d > 38000) break;

      const uId = s % nCities;
      const tIdx = (s / nCities) | 0;
      const curJdn = jdns[tIdx];

      if (d < bestCostByCity[uId]) {
        bestCostByCity[uId] = d;
        bestArrivalJdnByCity[uId] = curJdn;
      }

      const uCity = cities[uId];
      const owners = this.world.getOwnersAtJdn(curJdn);
      const uPid = owners[uCity.regionId];
      if (uPid < 0) continue;

      if (tIdx + 1 < nT) {
        const nextJdn = jdns[tIdx + 1];
        const nd = d + daysToTimePoints(nextJdn - curJdn);
        const ns = (tIdx + 1) * nCities + uId;
        if (nd < dist[ns]) {
          dist[ns] = nd;
          arrivedByWait[ns] = 1;
          heap.push(ns, nd);
        }
      }

      if (tIdx > 0 && arrivedByWait[s] === 1) {
        const prevJdn = jdns[tIdx - 1];
        const canalChanged =
          this.seaRouter.getCanalBitmask(curJdn) !==
          this.seaRouter.getCanalBitmask(prevJdn);
        if (!canalChanged) {
          const touched = this.world.getTouchedPolitiesAtJdn(curJdn);
          if (!touched || !touched.has(uPid)) {
            continue;
          }
        }
      }

      const comps = this.getRegionComponentsAt(curJdn);
      const uComp = comps[uCity.regionId];
      const landCands = this.spatialLandCandidates[uId];
      for (let i = 0; i < landCands.length; i++) {
        const edge = landCands[i];
        const lKey =
          uId < edge.to ? uId * 8192 + edge.to : edge.to * 8192 + uId;
        if (this.knownImpossibleLandPairs.has(lKey)) continue;
        const vCity = cities[edge.to];
        if (owners[vCity.regionId] === uPid && comps[vCity.regionId] === uComp) {
          const pts = edge.distKm * 1.15;
          const ns = tIdx * nCities + edge.to;
          const nd = d + pts;
          if (nd < dist[ns]) {
            dist[ns] = nd;
            arrivedByWait[ns] = 0;
            heap.push(ns, nd);
          }
        }
      }

      if (uCity.isPort) {
        const polityPorts = getPortsForPolity(tIdx, uPid);
        for (let i = 0; i < polityPorts.length; i++) {
          const vPort = polityPorts[i];
          if (vPort.id === uId) continue;
          const seaCost = this.seaRouter.computeCostOnly(uCity, vPort, mode, curJdn);
          if (!seaCost) continue;
          const ns = tIdx * nCities + vPort.id;
          const nd = d + seaCost.totalPoints;
          if (nd < dist[ns]) {
            dist[ns] = nd;
            arrivedByWait[ns] = 0;
            heap.push(ns, nd);
          }
        }
      }
    }

    const startCity = cities[startCityId];
    const startPid = this.world.getCityOwnerAt(startCityId, startJdn);
    const validTargets: number[] = [];

    for (let cid = 0; cid < nCities; cid++) {
      if (cid === startCityId || usedCityIds.has(cid)) continue;
      const arrJdn = bestArrivalJdnByCity[cid];
      if (arrJdn <= startJdn) continue;
      const yrs = daysToYears(arrJdn - startJdn);
      if (yrs < 0.25 || yrs > 28) continue;

      const destCity = cities[cid];
      if (destCity.foundedJdn !== null && arrJdn < destCity.foundedJdn) continue;
      if (this.world.getCityOwnerAt(cid, startJdn) === startPid) continue;

      const gcKm = haversineKm(startCity.lat, startCity.lng, destCity.lat, destCity.lng);
      if (gcKm >= 1600) {
        validTargets.push(cid);
      }
    }

    if (validTargets.length === 0) return null;
    return validTargets[Math.floor(Math.random() * validTargets.length)];
  }
}
