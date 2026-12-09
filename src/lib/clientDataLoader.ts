import { pointInRing } from "./geography";
import { MaritimeRouter, TerrainNavData } from "./seaRouter";
import { WorldMetaData } from "./solver";
import {
  PhysicalLandDataset,
  PhysicalLandPolygon,
  TerritorySlice,
} from "./types";

export interface LoadedClientWorld {
  meta: WorldMetaData;
  nav: TerrainNavData;
  seaRouter: MaritimeRouter;
  slices: TerritorySlice[];
  lands: PhysicalLandPolygon[];
  foamPolys: number[][][][];
  rippleLines: number[][][];
}

let cachedPromise: Promise<LoadedClientWorld | null> | null = null;

export function loadClientWorld(forceReload = false): Promise<LoadedClientWorld> {
  if (!forceReload && cachedPromise) {
    return cachedPromise as Promise<LoadedClientWorld>;
  }

  const opts: RequestInit = { cache: "no-store" };
  cachedPromise = (async () => {
    const [bordersRes, landRes, metaRes, navRes] = await Promise.all([
      fetch("/data/borders.json", opts),
      fetch("/data/land-physical.json", opts),
      fetch("/data/world-meta.json", opts),
      fetch("/data/terrain-nav.json", opts),
    ]);

    if (!bordersRes.ok || !landRes.ok || !metaRes.ok || !navRes.ok) {
      throw new Error("Failed to load historical world datasets");
    }

    const [bordersJson, landJson, meta, nav] = await Promise.all([
      bordersRes.json() as Promise<{ slices: TerritorySlice[] }>,
      landRes.json() as Promise<PhysicalLandDataset>,
      metaRes.json() as Promise<WorldMetaData>,
      navRes.json() as Promise<TerrainNavData>,
    ]);

    const seaRouter = new MaritimeRouter(nav, landJson.lands || []);
    return {
      meta,
      nav,
      seaRouter,
      slices: bordersJson.slices,
      lands: landJson.lands,
      foamPolys: landJson.foamPolys || [],
      rippleLines: landJson.rippleLines || [],
    };
  })();

  return cachedPromise as Promise<LoadedClientWorld>;
}

export interface EnclaveSelection {
  /** Key `${sliceId}:${polyIdx}` of polygons belonging to the player's current contiguous land enclave */
  allowedSlicePolys: Set<string>;
  centerLat: number;
  centerLng: number;
  cameraDist: number;
}

function bboxesTouchOrOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number],
  pad = 0.12
): boolean {
  return !(
    a[2] + pad < b[0] ||
    b[2] + pad < a[0] ||
    a[3] + pad < b[1] ||
    b[3] + pad < a[1]
  );
}

function ringsTouchOnLand(
  ringA: number[][],
  ringB: number[][],
  threshDeg = 0.09
): boolean {
  const stepA = Math.max(1, Math.floor(ringA.length / 80));
  const stepB = Math.max(1, Math.floor(ringB.length / 80));
  const t2 = threshDeg * threshDeg;
  for (let i = 0; i < ringA.length; i += stepA) {
    const ax = ringA[i][0];
    const ay = ringA[i][1];
    for (let j = 0; j < ringB.length; j += stepB) {
      const dx = ax - ringB[j][0];
      const dy = ay - ringB[j][1];
      if (dx * dx + dy * dy <= t2) return true;
    }
  }
  return false;
}

export function computeCameraDistForBbox(
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number
): { centerLat: number; centerLng: number; cameraDist: number } {
  const spanLat = Math.max(1.5, maxLat - minLat);
  let spanLng = maxLng - minLng;
  if (spanLng > 220) spanLng = 95; // Antimeridian-spanning empire (e.g. Russia / British Empire)
  const centerLat = Math.max(-72, Math.min(72, (minLat + maxLat) * 0.5));
  const cosLat = Math.max(0.35, Math.cos((centerLat * Math.PI) / 180));
  const effSpan = Math.max(spanLat * 1.25, spanLng * cosLat);
  // Map angular span in degrees to camera sphere distance (1.065 very close .. 2.75 global empire)
  const dist = Math.max(1.08, Math.min(2.75, 1.04 + effSpan * 0.022));
  return {
    centerLat,
    centerLng: (minLng + maxLng) * 0.5,
    cameraDist: dist,
  };
}

/**
 * Compute camera framing for an ENTIRE country (including overseas territories) at `tick`
 */
export function computeKingdomCameraFrame(
  slices: TerritorySlice[],
  tick: number,
  kingdomId: string
): { centerLat: number; centerLng: number; cameraDist: number } | null {
  const active = slices.filter(
    (s) =>
      s.kingdomId === kingdomId && tick >= s.startTick && tick <= s.endTick
  );
  if (active.length === 0) return null;

  let minLng = 180;
  let minLat = 90;
  let maxLng = -180;
  let maxLat = -90;
  let largestArea = -1;
  let primaryCenter: [number, number] = [0, 20];

  for (const s of active) {
    minLng = Math.min(minLng, s.bbox[0]);
    minLat = Math.min(minLat, s.bbox[1]);
    maxLng = Math.max(maxLng, s.bbox[2]);
    maxLat = Math.max(maxLat, s.bbox[3]);
    if (s.areaDeg2 > largestArea) {
      largestArea = s.areaDeg2;
      primaryCenter = s.labelPt;
    }
  }

  // If empire spans across continents (> 85 deg), center on its primary landmass while zooming out wide enough to see overseas possessions!
  const rawSpanLng = maxLng - minLng;
  const rawSpanLat = maxLat - minLat;
  if (rawSpanLng > 85 || rawSpanLat > 65) {
    return {
      centerLat: primaryCenter[1],
      centerLng: primaryCenter[0],
      cameraDist: 2.55,
    };
  }
  return computeCameraDistForBbox(minLng, minLat, maxLng, maxLat);
}

/**
 * Compute ONLY the contiguous land enclave of `kingdomId` containing `(playerLat, playerLng)` at `tick`
 * (Excludes overseas islands/colonies reachable only by sea!)
 */
export function computeCurrentEnclave(
  slices: TerritorySlice[],
  tick: number,
  kingdomId: string,
  playerLat: number,
  playerLng: number
): EnclaveSelection {
  const polyNodes: {
    key: string;
    sliceId: number;
    polyIdx: number;
    ring: number[][];
    bbox: [number, number, number, number];
  }[] = [];

  for (const s of slices) {
    if (s.kingdomId !== kingdomId || tick < s.startTick || tick > s.endTick) {
      continue;
    }
    for (let pIdx = 0; pIdx < s.rings.length; pIdx++) {
      const outer = s.rings[pIdx][0];
      if (!outer || outer.length < 3) continue;
      let pBbox: [number, number, number, number];
      if (s.polyMeta && s.polyMeta[pIdx]) {
        pBbox = s.polyMeta[pIdx].bbox;
      } else {
        let x0 = 180,
          y0 = 90,
          x1 = -180,
          y1 = -90;
        for (const pt of outer) {
          if (pt[0] < x0) x0 = pt[0];
          if (pt[0] > x1) x1 = pt[0];
          if (pt[1] < y0) y0 = pt[1];
          if (pt[1] > y1) y1 = pt[1];
        }
        pBbox = [x0, y0, x1, y1];
      }
      polyNodes.push({
        key: `${s.id}:${pIdx}`,
        sliceId: s.id,
        polyIdx: pIdx,
        ring: outer,
        bbox: pBbox,
      });
    }
  }

  if (polyNodes.length === 0) {
    return {
      allowedSlicePolys: new Set(),
      centerLat: playerLat,
      centerLng: playerLng,
      cameraDist: 1.35,
    };
  }

  // Find seed polygon containing (playerLng, playerLat) or closest vertex
  let seedIdx = -1;
  for (let i = 0; i < polyNodes.length; i++) {
    const b = polyNodes[i].bbox;
    if (
      playerLng >= b[0] - 0.05 &&
      playerLng <= b[2] + 0.05 &&
      playerLat >= b[1] - 0.05 &&
      playerLat <= b[3] + 0.05
    ) {
      if (pointInRing(playerLng, playerLat, polyNodes[i].ring)) {
        seedIdx = i;
        break;
      }
    }
  }
  if (seedIdx === -1) {
    let bestD2 = Infinity;
    for (let i = 0; i < polyNodes.length; i++) {
      const ring = polyNodes[i].ring;
      const step = Math.max(1, Math.floor(ring.length / 60));
      for (let k = 0; k < ring.length; k += step) {
        const d2 =
          (ring[k][0] - playerLng) ** 2 + (ring[k][1] - playerLat) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          seedIdx = i;
        }
      }
    }
  }
  if (seedIdx === -1) seedIdx = 0;

  // BFS across touching land polygons of the same kingdom (e.g. contiguous colonies in Africa)
  const visited = new Set<number>([seedIdx]);
  const queue = [seedIdx];
  while (queue.length > 0) {
    const u = queue.pop()!;
    for (let v = 0; v < polyNodes.length; v++) {
      if (visited.has(v)) continue;
      if (!bboxesTouchOrOverlap(polyNodes[u].bbox, polyNodes[v].bbox, 0.1)) {
        continue;
      }
      if (ringsTouchOnLand(polyNodes[u].ring, polyNodes[v].ring, 0.09)) {
        visited.add(v);
        queue.push(v);
      }
    }
  }

  const allowed = new Set<string>();
  let minLng = 180;
  let minLat = 90;
  let maxLng = -180;
  let maxLat = -90;

  for (const idx of visited) {
    const pn = polyNodes[idx];
    allowed.add(pn.key);
    minLng = Math.min(minLng, pn.bbox[0]);
    minLat = Math.min(minLat, pn.bbox[1]);
    maxLng = Math.max(maxLng, pn.bbox[2]);
    maxLat = Math.max(maxLat, pn.bbox[3]);
  }

  const frame = computeCameraDistForBbox(minLng, minLat, maxLng, maxLat);
  return {
    allowedSlicePolys: allowed,
    ...frame,
  };
}
