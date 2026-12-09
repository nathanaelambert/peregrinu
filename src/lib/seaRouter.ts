import {
  haversineKm,
  initialBearingRad,
  pointInRing,
  seaPointsPerKm,
} from "./geography";
import { GameMode, HistoricalCity, PhysicalLandPolygon } from "./types";

export interface TerrainNavData {
  terrainGrid: number[];
  seaNodes: [number, number][]; // [lng, lat]
  seaNodeClearance?: number[]; // distance in km to nearest coastline
  seaEdges: [number, number, number][]; // [u, v, distKm]
  portLinks: Record<string, [number, number][]>; // cityId -> [[seaNodeIdx, distKm], ...]
  portHarbors?: Record<string, [number, number]>; // cityId -> [lat, lng] offshore water point
}

export interface MaritimeRouteResult {
  totalKm: number;
  totalPoints: number;
  /** Smooth, clearance-biased sequence of [lat, lng] coordinates strictly on water */
  coords: [number, number][];
}

interface AdjEdge {
  to: number;
  distKm: number;
  rawPts: number;
  routingCost: number;
}

function isPointInAnyLand(
  lng: number,
  lat: number,
  tick: number,
  lands: PhysicalLandPolygon[]
): boolean {
  for (let i = 0; i < lands.length; i++) {
    const lp = lands[i];
    if (tick < lp.startTick || tick > lp.endTick) continue;
    const b = lp.bbox;
    if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) continue;
    for (let p = 0; p < lp.rings.length; p++) {
      const poly = lp.rings[p];
      if (!poly.length) continue;
      if (pointInRing(lng, lat, poly[0])) {
        let inHole = false;
        for (let h = 1; h < poly.length; h++) {
          if (pointInRing(lng, lat, poly[h])) {
            inHole = true;
            break;
          }
        }
        if (!inHole) return true;
      }
    }
  }
  return false;
}

function isWaterSegmentClear(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  tick: number,
  lands: PhysicalLandPolygon[]
): boolean {
  if (!lands || lands.length === 0) return true;
  let dLng = lng2 - lng1;
  if (dLng > 180) dLng -= 360;
  if (dLng < -180) dLng += 360;
  const dLat = lat2 - lat1;
  const deg = Math.hypot(dLng, dLat);
  const steps = Math.max(4, Math.ceil(deg / 0.14));
  for (let s = 1; s < steps; s++) {
    const f = s / steps;
    const lat = lat1 + dLat * f;
    let lng = lng1 + dLng * f;
    if (lng > 180) lng -= 360;
    if (lng < -180) lng += 360;
    if (isPointInAnyLand(lng, lat, tick, lands)) {
      return false;
    }
  }
  return true;
}

/**
 * Smooths a sequence of [lat, lng] sea waypoints using Chaikin corner-cutting,
 * accepting each corner-cut ONLY if the shortcut remains strictly in water!
 */
function smoothSeaCoords(
  raw: [number, number][],
  tick: number,
  lands: PhysicalLandPolygon[]
): [number, number][] {
  if (raw.length <= 2) return raw;
  let pts = raw;

  for (let iter = 0; iter < 3; iter++) {
    const next: [number, number][] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [lat0, lng0] = pts[i];
      const [lat1, lng1] = pts[i + 1];
      let dLng = lng1 - lng0;
      if (dLng > 180) dLng -= 360;
      if (dLng < -180) dLng += 360;
      const dLat = lat1 - lat0;

      let qLng = lng0 + 0.25 * dLng;
      if (qLng > 180) qLng -= 360;
      if (qLng < -180) qLng += 360;
      const qLat = lat0 + 0.25 * dLat;

      let rLng = lng0 + 0.75 * dLng;
      if (rLng > 180) rLng -= 360;
      if (rLng < -180) rLng += 360;
      const rLat = lat0 + 0.75 * dLat;

      if (i === 0) {
        next.push([rLat, rLng]);
      } else if (i === pts.length - 2) {
        next.push([qLat, qLng]);
      } else {
        next.push([qLat, qLng], [rLat, rLng]);
      }
    }
    next.push(pts[pts.length - 1]);

    // Validate every smoothed segment strictly against physical land; never allow corner-cutting across land
    if (lands && lands.length > 0) {
      const safe: [number, number][] = [next[0]];
      for (let k = 1; k < next.length; k++) {
        const prev = safe[safe.length - 1];
        const cur = next[k];
        if (
          !isPointInAnyLand(cur[1], cur[0], tick, lands) &&
          isWaterSegmentClear(prev[0], prev[1], cur[0], cur[1], tick, lands)
        ) {
          safe.push(cur);
        } else {
          // Keep original un-cut corner from `pts` nearest this index
          const origIdx = Math.min(pts.length - 1, Math.floor((k + 1) / 2));
          const origPt = pts[origIdx];
          if (
            safe[safe.length - 1][0] !== origPt[0] ||
            safe[safe.length - 1][1] !== origPt[1]
          ) {
            safe.push(origPt);
          }
        }
      }
      const lastOrig = pts[pts.length - 1];
      const lastSafe = safe[safe.length - 1];
      if (lastSafe[0] !== lastOrig[0] || lastSafe[1] !== lastOrig[1]) {
        safe.push(lastOrig);
      }
      pts = safe;
    } else {
      pts = next;
    }
  }
  return pts;
}

export class MaritimeRouter {
  private nav: TerrainNavData;
  private lands: PhysicalLandPolygon[];
  private adjByMode: Map<GameMode, AdjEdge[][]> = new Map();
  private portTreeCache: Map<
    string,
    {
      distKm: Float64Array;
      distPts: Float64Array;
      routingDist: Float64Array;
      parent: Int32Array;
    }
  > = new Map();
  private harborWaterCache: Map<string, [number, number]> = new Map();
  private directWaterClearCache: Map<string, boolean> = new Map();

  constructor(nav: TerrainNavData, lands: PhysicalLandPolygon[] = []) {
    this.nav = nav;
    this.lands = lands;
  }

  private getClearancePenalty(snA: number, snB: number): number {
    const cl = this.nav.seaNodeClearance;
    if (!cl || cl.length === 0) return 1.0;
    const minCl = Math.min(cl[snA] ?? 200, cl[snB] ?? 200);
    // Prefer open-water lanes well away from coastlines while keeping narrow straits/canals navigable!
    return 1.0 + 0.34 * Math.exp(-minCl / 115.0);
  }

  private getAdjacency(mode: GameMode): AdjEdge[][] {
    const cached = this.adjByMode.get(mode);
    if (cached) return cached;

    const n = this.nav.seaNodes.length;
    const adj: AdjEdge[][] = Array.from({ length: n }, () => []);
    for (const [u, v, dKm] of this.nav.seaEdges) {
      const [lng1, lat1] = this.nav.seaNodes[u];
      const [lng2, lat2] = this.nav.seaNodes[v];
      const midLat = (lat1 + lat2) * 0.5;
      const midLng =
        Math.abs(lng1 - lng2) > 180 ? lng1 : (lng1 + lng2) * 0.5;
      const fwdBearing = initialBearingRad(lat1, lng1, lat2, lng2);
      const revBearing = initialBearingRad(lat2, lng2, lat1, lng1);
      const fwdPts =
        dKm * seaPointsPerKm(mode, midLat, midLng, fwdBearing).ptsPerKm;
      const revPts =
        dKm * seaPointsPerKm(mode, midLat, midLng, revBearing).ptsPerKm;
      const clearMult = this.getClearancePenalty(u, v);

      adj[u].push({
        to: v,
        distKm: dKm,
        rawPts: fwdPts,
        routingCost: fwdPts * clearMult,
      });
      adj[v].push({
        to: u,
        distKm: dKm,
        rawPts: revPts,
        routingCost: revPts * clearMult,
      });
    }
    this.adjByMode.set(mode, adj);
    return adj;
  }

  private getPortShortestTree(fromPort: HistoricalCity, mode: GameMode) {
    const key = `${fromPort.id}:${mode}`;
    const existing = this.portTreeCache.get(key);
    if (existing) return existing;

    const n = this.nav.seaNodes.length;
    const adj = this.getAdjacency(mode);
    const routingDist = new Float64Array(n).fill(Infinity);
    const distPts = new Float64Array(n).fill(Infinity);
    const distKm = new Float64Array(n).fill(Infinity);
    const parent = new Int32Array(n).fill(-1);
    const visited = new Uint8Array(n);

    const links = this.nav.portLinks[String(fromPort.id)] || [];
    for (const [snIdx, dKm] of links) {
      const [slng, slat] = this.nav.seaNodes[snIdx];
      const brg = initialBearingRad(fromPort.lat, fromPort.lng, slat, slng);
      const pts =
        dKm *
        seaPointsPerKm(
          mode,
          (fromPort.lat + slat) * 0.5,
          fromPort.lng,
          brg
        ).ptsPerKm;
      const cl = this.nav.seaNodeClearance?.[snIdx] ?? 150;
      const rCost = pts * (1.0 + 0.2 * Math.exp(-cl / 100.0));
      if (rCost < routingDist[snIdx]) {
        routingDist[snIdx] = rCost;
        distPts[snIdx] = pts;
        distKm[snIdx] = dKm;
        parent[snIdx] = -2;
      }
    }

    for (let iter = 0; iter < n; iter++) {
      let u = -1;
      let best = Infinity;
      for (let i = 0; i < n; i++) {
        if (!visited[i] && routingDist[i] < best) {
          best = routingDist[i];
          u = i;
        }
      }
      if (u === -1) break;
      visited[u] = 1;
      const baseR = routingDist[u];
      const basePts = distPts[u];
      const baseKm = distKm[u];
      const edges = adj[u];
      for (let e = 0; e < edges.length; e++) {
        const edge = edges[e];
        const candR = baseR + edge.routingCost;
        if (candR < routingDist[edge.to]) {
          routingDist[edge.to] = candR;
          distPts[edge.to] = basePts + edge.rawPts;
          distKm[edge.to] = baseKm + edge.distKm;
          parent[edge.to] = u;
        }
      }
    }

    const res = { distKm, distPts, routingDist, parent };
    if (this.portTreeCache.size > 1200) {
      this.portTreeCache.clear();
    }
    this.portTreeCache.set(key, res);
    return res;
  }

  public getHarborWaterPoint(
    port: HistoricalCity,
    tick = 120
  ): [number, number] {
    const eraKey = `${port.id}:${tick < 114 ? 0 : 1}`;
    const cached = this.harborWaterCache.get(eraKey);
    if (cached) return cached;

    let pt: [number, number];
    const h = this.nav.portHarbors?.[String(port.id)];
    if (
      h &&
      h.length === 2 &&
      (this.lands.length === 0 || !isPointInAnyLand(h[1], h[0], tick, this.lands))
    ) {
      pt = [h[0], h[1]];
    } else {
      const links = this.nav.portLinks[String(port.id)];
      if (links && links.length > 0) {
        const [snLng, snLat] = this.nav.seaNodes[links[0][0]];
        pt = [snLat, snLng];
      } else if (h && h.length === 2) {
        pt = [h[0], h[1]];
      } else {
        pt = [port.lat, port.lng];
      }
    }
    this.harborWaterCache.set(eraKey, pt);
    return pt;
  }

  public computeCostOnly(
    fromPort: HistoricalCity,
    toPort: HistoricalCity,
    mode: GameMode,
    tick = 120
  ): { totalKm: number; totalPoints: number } | null {
    if (fromPort.id === toPort.id) return { totalKm: 0, totalPoints: 0 };
    if (!fromPort.isPort || !toPort.isPort) return null;

    const toLinks = this.nav.portLinks[String(toPort.id)] || [];
    if (toLinks.length === 0) return null;

    // Pre-1914 Panama Canal check: if tick < 114, disallow Panama Canal hops when computing full route
    const tree = this.getPortShortestTree(fromPort, mode);
    let bestRouting = Infinity;
    let bestPts = Infinity;
    let bestKm = Infinity;

    for (const [snIdx, dKm] of toLinks) {
      if (!Number.isFinite(tree.routingDist[snIdx])) continue;
      const [slng, slat] = this.nav.seaNodes[snIdx];
      const brg = initialBearingRad(slat, slng, toPort.lat, toPort.lng);
      const legPts =
        dKm *
        seaPointsPerKm(mode, (slat + toPort.lat) * 0.5, toPort.lng, brg)
          .ptsPerKm;
      const totR = tree.routingDist[snIdx] + legPts;
      if (totR < bestRouting) {
        bestRouting = totR;
        bestPts = tree.distPts[snIdx] + legPts;
        bestKm = tree.distKm[snIdx] + dKm;
      }
    }

    // Only allow a very short direct coastal hop (< 180 km) if verified 100% water-clear between harbor points!
    const directKm = haversineKm(
      fromPort.lat,
      fromPort.lng,
      toPort.lat,
      toPort.lng
    );
    if (directKm < 180 && this.lands.length > 0) {
      const hA = this.getHarborWaterPoint(fromPort, tick);
      const hB = this.getHarborWaterPoint(toPort, tick);
      const a = fromPort.id < toPort.id ? fromPort.id : toPort.id;
      const b = fromPort.id < toPort.id ? toPort.id : fromPort.id;
      const clearKey = `${a}:${b}:${tick < 114 ? 0 : 1}`;
      let waterClear = this.directWaterClearCache.get(clearKey);
      if (waterClear === undefined) {
        waterClear = isWaterSegmentClear(hA[0], hA[1], hB[0], hB[1], tick, this.lands);
        this.directWaterClearCache.set(clearKey, waterClear);
      }
      if (waterClear) {
        const brg = initialBearingRad(hA[0], hA[1], hB[0], hB[1]);
        const directPts =
          directKm *
          1.12 *
          seaPointsPerKm(mode, hA[0], hA[1], brg).ptsPerKm;
        if (directPts * 1.15 < bestRouting) {
          return { totalKm: directKm * 1.12, totalPoints: directPts };
        }
      }
    }

    if (!Number.isFinite(bestPts)) return null;
    return { totalKm: bestKm, totalPoints: bestPts };
  }

  public computeRoute(
    fromPort: HistoricalCity,
    toPort: HistoricalCity,
    mode: GameMode,
    tick = 120
  ): MaritimeRouteResult | null {
    if (fromPort.id === toPort.id) {
      return {
        totalKm: 0,
        totalPoints: 0,
        coords: [[fromPort.lat, fromPort.lng]],
      };
    }
    const toLinks = this.nav.portLinks[String(toPort.id)] || [];
    if (toLinks.length === 0) return null;

    const tree = this.getPortShortestTree(fromPort, mode);
    let bestRouting = Infinity;
    let bestEndSn = -1;

    for (const [snIdx, dKm] of toLinks) {
      if (!Number.isFinite(tree.routingDist[snIdx])) continue;
      const [slng, slat] = this.nav.seaNodes[snIdx];
      const brg = initialBearingRad(slat, slng, toPort.lat, toPort.lng);
      const legPts =
        dKm *
        seaPointsPerKm(mode, (slat + toPort.lat) * 0.5, toPort.lng, brg)
          .ptsPerKm;
      const totR = tree.routingDist[snIdx] + legPts;
      if (totR < bestRouting) {
        bestRouting = totR;
        bestEndSn = snIdx;
      }
    }

    const directKm = haversineKm(
      fromPort.lat,
      fromPort.lng,
      toPort.lat,
      toPort.lng
    );
    const hA = this.getHarborWaterPoint(fromPort, tick);
    const hB = this.getHarborWaterPoint(toPort, tick);

    if (
      directKm < 180 &&
      this.lands.length > 0 &&
      isWaterSegmentClear(hA[0], hA[1], hB[0], hB[1], tick, this.lands)
    ) {
      const brg = initialBearingRad(hA[0], hA[1], hB[0], hB[1]);
      const directPts =
        directKm * 1.12 * seaPointsPerKm(mode, hA[0], hA[1], brg).ptsPerKm;
      if (directPts * 1.15 < bestRouting) {
        const rawShort: [number, number][] = [hA, hB];
        return {
          totalKm: directKm * 1.12,
          totalPoints: directPts,
          coords: smoothSeaCoords(rawShort, tick, this.lands),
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

    // Keep sea route coordinates strictly on water (hA -> seaNodes -> hB);
    // overland city <-> harbor transfers are emitted as land legs by the caller!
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

    const smoothed = smoothSeaCoords(rawCoords, tick, this.lands);

    // Compute exact honest sea distance & points along the smoothed curve!
    let exactKm = 0;
    let exactPts = 0;
    for (let i = 0; i < smoothed.length - 1; i++) {
      const [lat1, lng1] = smoothed[i];
      const [lat2, lng2] = smoothed[i + 1];
      const segKm = haversineKm(lat1, lng1, lat2, lng2);
      const brg = initialBearingRad(lat1, lng1, lat2, lng2);
      exactKm += segKm;
      exactPts +=
        segKm *
        seaPointsPerKm(mode, (lat1 + lat2) * 0.5, lng1, brg).ptsPerKm;
    }

    return {
      totalKm: exactKm,
      totalPoints: exactPts,
      coords: smoothed,
    };
  }
}
