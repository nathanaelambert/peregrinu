import {
  haversineKm,
  initialBearingRad,
  seaPointsPerKm,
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

function isWaterSegmentClear(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  world: WorldModel
): boolean {
  let dLng = lng2 - lng1;
  if (dLng > 180) dLng -= 360;
  if (dLng < -180) dLng += 360;
  const distKm = haversineKm(lat1, lng1, lat2, lng2);
  const steps = Math.max(4, Math.min(28, Math.ceil(distKm / 28)));
  for (let i = 1; i < steps; i++) {
    const f = i / steps;
    const lat = lat1 + (lat2 - lat1) * f;
    let lng = lng1 + dLng * f;
    if (lng > 180) lng -= 360;
    if (lng < -180) lng += 360;
    if (world.isPointOnLand(lng, lat)) return false;
  }
  return true;
}

function smoothSeaCoords(
  raw: [number, number][],
  world: WorldModel
): [number, number][] {
  if (raw.length <= 2) return raw;
  let pts = raw.slice();

  for (let pass = 0; pass < 2; pass++) {
    const next: [number, number][] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [lat1, lng1] = pts[i];
      const [lat2, lng2] = pts[i + 1];
      let dLng = lng2 - lng1;
      if (dLng > 180) dLng -= 360;
      if (dLng < -180) dLng += 360;

      const wrapLng = (x: number) => (x > 180 ? x - 360 : x < -180 ? x + 360 : x);
      const qLat = lat1 + (lat2 - lat1) * 0.25;
      const qLng = wrapLng(lng1 + dLng * 0.25);
      const rLat = lat1 + (lat2 - lat1) * 0.75;
      const rLng = wrapLng(lng1 + dLng * 0.75);

      const prev = next[next.length - 1];
      const qClear =
        !world.isPointOnLand(qLng, qLat) &&
        isWaterSegmentClear(prev[0], prev[1], qLat, qLng, world);
      if (qClear) {
        next.push([qLat, qLng]);
      } else {
        if (prev[0] !== lat1 || prev[1] !== lng1) next.push([lat1, lng1]);
      }

      const prev2 = next[next.length - 1];
      const rClear =
        !world.isPointOnLand(rLng, rLat) &&
        isWaterSegmentClear(prev2[0], prev2[1], rLat, rLng, world);
      if (rClear) {
        next.push([rLat, rLng]);
      } else {
        next.push([lat2, lng2]);
      }
    }
    const lastOrig = pts[pts.length - 1];
    const lastNext = next[next.length - 1];
    if (lastNext[0] !== lastOrig[0] || lastNext[1] !== lastOrig[1]) {
      next.push(lastOrig);
    }
    pts = next;
  }
  return pts;
}

interface PortTree {
  distKm: Float64Array;
  distPts: Float64Array;
  routingDist: Float64Array;
  parent: Int32Array;
}

export class MaritimeRouter {
  private nav: SeaNavDataset;
  private world: WorldModel;
  private adjByMode: Map<GameMode, AdjEdge[][]> = new Map();
  private portTreeCache: Map<number, PortTree> = new Map();
  private harborWaterCache: ([number, number] | undefined)[];
  private directWaterClearCache: Map<number, boolean> = new Map();
  private portLinksByCityId: ([number, number][] | undefined)[];
  private portHarborsByCityId: ([number, number] | undefined)[];
  private toLinkPtsCache: Map<number, [number, number, number][]> = new Map();

  constructor(world: WorldModel) {
    this.world = world;
    this.nav = world.seaNav;
    const nCities = world.cities.length;
    this.harborWaterCache = new Array(nCities);
    this.portLinksByCityId = new Array(nCities);
    this.portHarborsByCityId = new Array(nCities);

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

  private getClearancePenalty(snA: number, snB: number): number {
    const cl = this.nav.seaNodeClearance;
    if (!cl || cl.length === 0) return 1.0;
    const minCl = Math.min(cl[snA] ?? 200, cl[snB] ?? 200);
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

    const n = this.nav.seaNodes.length;
    const adj: AdjEdge[][] = Array.from({ length: n }, () => []);
    for (const [u, v, dKm, canalId] of this.nav.seaEdges) {
      const [lng1, lat1] = this.nav.seaNodes[u];
      const [lng2, lat2] = this.nav.seaNodes[v];
      const midLat = (lat1 + lat2) * 0.5;
      const midLng = Math.abs(lng1 - lng2) > 180 ? lng1 : (lng1 + lng2) * 0.5;
      const fwdBearing = initialBearingRad(lat1, lng1, lat2, lng2);
      const revBearing = initialBearingRad(lat2, lng2, lat1, lng1);
      const fwdPts = dKm * seaPointsPerKm(mode, midLat, midLng, fwdBearing).ptsPerKm;
      const revPts = dKm * seaPointsPerKm(mode, midLat, midLng, revBearing).ptsPerKm;
      const clearMult = this.getClearancePenalty(u, v);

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

  /** Precomputed arrival [seaNodeIdx, distKm, legPts] for `toPort` in `mode` */
  private getToLinksWithPts(
    toPort: WorldCity,
    mode: GameMode
  ): [number, number, number][] | undefined {
    const rawLinks = this.portLinksByCityId[toPort.id];
    if (!rawLinks || rawLinks.length === 0) return undefined;
    const key = toPort.id * 4 + this.getModeIndex(mode);
    const cached = this.toLinkPtsCache.get(key);
    if (cached) return cached;

    const out: [number, number, number][] = new Array(rawLinks.length);
    for (let i = 0; i < rawLinks.length; i++) {
      const [snIdx, dKm] = rawLinks[i];
      const [slng, slat] = this.nav.seaNodes[snIdx];
      const brg = initialBearingRad(slat, slng, toPort.lat, toPort.lng);
      const legPts =
        dKm *
        seaPointsPerKm(mode, (slat + toPort.lat) * 0.5, toPort.lng, brg)
          .ptsPerKm;
      out[i] = [snIdx, dKm, legPts];
    }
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

    const n = this.nav.seaNodes.length;
    const adj = this.getAdjacency(mode);
    const routingDist = new Float64Array(n).fill(Infinity);
    const distPts = new Float64Array(n).fill(Infinity);
    const distKm = new Float64Array(n).fill(Infinity);
    const parent = new Int32Array(n).fill(-1);
    const heap = new SeaMinHeap();

    const links = this.portLinksByCityId[fromPort.id] || [];
    for (const [snIdx, dKm] of links) {
      const [slng, slat] = this.nav.seaNodes[snIdx];
      const brg = initialBearingRad(fromPort.lat, fromPort.lng, slat, slng);
      const pts =
        dKm *
        seaPointsPerKm(mode, (fromPort.lat + slat) * 0.5, fromPort.lng, brg)
          .ptsPerKm;
      const cl = this.nav.seaNodeClearance?.[snIdx] ?? 150;
      const rCost = pts * (1.0 + 0.2 * Math.exp(-cl / 100.0));
      if (rCost < routingDist[snIdx]) {
        routingDist[snIdx] = rCost;
        distPts[snIdx] = pts;
        distKm[snIdx] = dKm;
        parent[snIdx] = -2;
        heap.push(snIdx, rCost);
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
        if (edge.canalId !== null && (canalMask & (1 << (edge.canalId - 1))) === 0) {
          // Fallback to exact JDN check in case canalId indexing differs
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

    const res: PortTree = { distKm, distPts, routingDist, parent };
    if (this.portTreeCache.size > 2400) {
      this.portTreeCache.clear();
    }
    this.portTreeCache.set(key, res);
    return res;
  }

  public getHarborWaterPoint(port: WorldCity): [number, number] {
    const cached = this.harborWaterCache[port.id];
    if (cached) return cached;

    let pt: [number, number];
    const h = this.portHarborsByCityId[port.id];
    if (h && h.length === 2 && !this.world.isPointOnLand(h[1], h[0])) {
      pt = [h[0], h[1]];
    } else {
      const links = this.portLinksByCityId[port.id];
      if (links && links.length > 0) {
        const [snLng, snLat] = this.nav.seaNodes[links[0][0]];
        pt = [snLat, snLng];
      } else if (h && h.length === 2) {
        pt = [h[0], h[1]];
      } else {
        pt = [port.lat, port.lng];
      }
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
    if (!toLinks) return null;

    const tree = this.getPortShortestTree(fromPort, mode, jdn);
    let bestRouting = Infinity;
    let bestPts = Infinity;
    let bestKm = Infinity;

    for (let i = 0; i < toLinks.length; i++) {
      const [snIdx, dKm, legPts] = toLinks[i];
      const baseR = tree.routingDist[snIdx];
      if (!Number.isFinite(baseR)) continue;
      const totR = baseR + legPts;
      if (totR < bestRouting) {
        bestRouting = totR;
        bestPts = tree.distPts[snIdx] + legPts;
        bestKm = tree.distKm[snIdx] + dKm;
      }
    }

    const directKm = haversineKm(fromPort.lat, fromPort.lng, toPort.lat, toPort.lng);
    if (directKm < 180) {
      const hA = this.getHarborWaterPoint(fromPort);
      const hB = this.getHarborWaterPoint(toPort);
      const a = fromPort.id < toPort.id ? fromPort.id : toPort.id;
      const b = fromPort.id < toPort.id ? toPort.id : fromPort.id;
      const key = a * 8192 + b;
      let clear = this.directWaterClearCache.get(key);
      if (clear === undefined) {
        clear = isWaterSegmentClear(hA[0], hA[1], hB[0], hB[1], this.world);
        this.directWaterClearCache.set(key, clear);
      }
      if (clear) {
        const brg = initialBearingRad(hA[0], hA[1], hB[0], hB[1]);
        const directPts =
          directKm * 1.12 * seaPointsPerKm(mode, hA[0], hA[1], brg).ptsPerKm;
        if (directPts * 1.15 < bestRouting) {
          return { totalKm: directKm * 1.12, totalPoints: directPts };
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
      return { totalKm: 0, totalPoints: 0, coords: [[fromPort.lat, fromPort.lng]] };
    }
    const toLinks = this.getToLinksWithPts(toPort, mode);
    if (!toLinks) return null;

    const tree = this.getPortShortestTree(fromPort, mode, jdn);
    let bestRouting = Infinity;
    let bestEndSn = -1;

    for (let i = 0; i < toLinks.length; i++) {
      const [snIdx, , legPts] = toLinks[i];
      const baseR = tree.routingDist[snIdx];
      if (!Number.isFinite(baseR)) continue;
      const totR = baseR + legPts;
      if (totR < bestRouting) {
        bestRouting = totR;
        bestEndSn = snIdx;
      }
    }

    const directKm = haversineKm(fromPort.lat, fromPort.lng, toPort.lat, toPort.lng);
    const hA = this.getHarborWaterPoint(fromPort);
    const hB = this.getHarborWaterPoint(toPort);

    if (directKm < 180 && isWaterSegmentClear(hA[0], hA[1], hB[0], hB[1], this.world)) {
      const brg = initialBearingRad(hA[0], hA[1], hB[0], hB[1]);
      const directPts =
        directKm * 1.12 * seaPointsPerKm(mode, hA[0], hA[1], brg).ptsPerKm;
      if (directPts * 1.15 < bestRouting) {
        return {
          totalKm: directKm * 1.12,
          totalPoints: directPts,
          coords: smoothSeaCoords([hA, hB], this.world),
        };
      }
    }

    if (bestEndSn === -1) return null;

    const nodeChain: number[] = [];
    let cur = bestEndSn;
    let safety = 0;
    while (cur >= 0 && safety++ < 600) {
      nodeChain.push(cur);
      cur = tree.parent[cur];
    }
    nodeChain.reverse();

    const rawCoords: [number, number][] = [hA];
    for (const sn of nodeChain) {
      const [lng, lat] = this.nav.seaNodes[sn];
      rawCoords.push([lat, lng]);
    }
    if (
      haversineKm(
        rawCoords[rawCoords.length - 1][0],
        rawCoords[rawCoords.length - 1][1],
        hB[0],
        hB[1]
      ) > 1
    ) {
      rawCoords.push(hB);
    }

    const smoothed = smoothSeaCoords(rawCoords, this.world);
    let exactKm = 0;
    let exactPts = 0;
    for (let i = 0; i < smoothed.length - 1; i++) {
      const [lat1, lng1] = smoothed[i];
      const [lat2, lng2] = smoothed[i + 1];
      const segKm = haversineKm(lat1, lng1, lat2, lng2);
      const brg = initialBearingRad(lat1, lng1, lat2, lng2);
      exactKm += segKm;
      exactPts +=
        segKm * seaPointsPerKm(mode, (lat1 + lat2) * 0.5, lng1, brg).ptsPerKm;
    }

    return { totalKm: exactKm, totalPoints: exactPts, coords: smoothed };
  }
}
