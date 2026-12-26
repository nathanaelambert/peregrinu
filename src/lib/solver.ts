import {
  daysToTimePoints,
  daysToYears,
  formatAtlasDate,
  getCityDisplayName,
  haversineKm,
  isoToJdn,
  landPointsPerKm,
} from "./geography";
import { MaritimeRouter } from "./seaRouter";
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

/**
 * Computes a smooth interior overland path between cities inside `polityId` at `jdn`
 * using shortest-path search over the static atomic region adjacency graph + Chaikin
 * smoothing strictly constrained to the authorized enclave regions!
 */
function computeSmoothRegionLandPath(
  world: WorldModel,
  waypoints: WorldCity[],
  jdn: number,
  polityId: number,
  mode: GameMode
): { coords: [number, number][]; totalKm: number; totalPts: number } {
  if (waypoints.length === 0) return { coords: [], totalKm: 0, totalPts: 0 };
  if (waypoints.length === 1) {
    return { coords: [[waypoints[0].lat, waypoints[0].lng]], totalKm: 0, totalPts: 0 };
  }

  const owners = world.getOwnersAtJdn(jdn);
  const canalCuts = world.getActiveCanalCutKeys(jdn);
  const rawPts: [number, number][] = [[waypoints[0].lat, waypoints[0].lng]];

  for (let wIdx = 0; wIdx < waypoints.length - 1; wIdx++) {
    const uCity = waypoints[wIdx];
    const vCity = waypoints[wIdx + 1];
    const rStart = uCity.regionId;
    const rGoal = vCity.regionId;

    if (rStart === rGoal) {
      rawPts.push([vCity.lat, vCity.lng]);
      continue;
    }

    // Dijkstra over region adjacency graph restricted to `polityId`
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
      // Emit intermediate region representative points (skipping goal, emit exact vCity instead)
      for (let k = 0; k < chain.length - 1; k++) {
        const reg = world.regions[chain[k]];
        if (reg) rawPts.push([reg.label[1], reg.label[0]]);
      }
    }
    rawPts.push([vCity.lat, vCity.lng]);
  }

  // Gentle Chaikin smoothing keeping every smoothed point strictly inside `polityId`
  let pts = rawPts;
  for (let pass = 0; pass < 2; pass++) {
    if (pts.length <= 2) break;
    const next: [number, number][] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [lat1, lng1] = pts[i];
      const [lat2, lng2] = pts[i + 1];
      const qLat = lat1 * 0.75 + lat2 * 0.25;
      const qLng = lng1 * 0.75 + lng2 * 0.25;
      const rLat = lat1 * 0.25 + lat2 * 0.75;
      const rLng = lng1 * 0.25 + lng2 * 0.75;
      const qRid = world.findRegionAt(qLng, qLat);
      if (qRid >= 0 && owners[qRid] === polityId) {
        next.push([qLat, qLng]);
      } else {
        next.push([lat1, lng1]);
      }
      const rRid = world.findRegionAt(rLng, rLat);
      if (rRid >= 0 && owners[rRid] === polityId) {
        next.push([rLat, rLng]);
      } else {
        next.push([lat2, lng2]);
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
        ? landPointsPerKm(mode, (lat1 + lat2) * 0.5, (lng1 + lng2) * 0.5, world.terrainGrid)
        : 1.0;
    totalKm += segKm;
    totalPts += segKm * mult;
  }

  return { coords: pts, totalKm, totalPts };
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
    retryDepth = 0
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
          if (retryDepth < 4) {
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
              retryDepth + 1
            );
          }
          return null;
        }
        const legKm = route.totalKm;
        const legPts = route.totalPoints;
        seaKm += legKm;
        exactTotalPts += legPts;

        const arrivalText = `${getCityDisplayName(vCity, step.jdn)}, ${pName}`;
        {
          const [hALat, hALng] = route.coords[0];
          const [hBLat, hBLng] = route.coords[route.coords.length - 1];
          const startTransferKm = haversineKm(uCity.lat, uCity.lng, hALat, hALng);
          const endTransferKm = haversineKm(hBLat, hBLng, vCity.lat, vCity.lng);

          if (startTransferKm > 2) {
            path.push({
              lat: Number(hALat.toFixed(4)),
              lng: Number(hALng.toFixed(4)),
              jdn: step.jdn,
              medium: "land",
              pawnState: "stagecoach",
              polityId: this.world.getCityOwnerAt(uCity.id, step.jdn),
            });
          }
          for (let c = 1; c < route.coords.length; c++) {
            const [lat, lng] = route.coords[c];
            const isLastWater = c === route.coords.length - 1;
            const finishesAtHarbor = isLastWater && endTransferKm <= 2;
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
          if (endTransferKm > 2) {
            path.push({
              lat: Number(vCity.lat.toFixed(4)),
              lng: Number(vCity.lng.toFixed(4)),
              jdn: step.jdn,
              medium: "land",
              pawnState: "stagecoach",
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

  public generateRounds(
    count: number,
    mode: GameMode,
    solveBestPathsImmediately = true
  ): RoundSpec[] {
    const cities = this.world.cities;
    const rounds: RoundSpec[] = [];

    // // Rich historical windows across 1790..1990 (Napoleonic/19th c., pre-WWI, Interwar/WWII, Cold War/Decolonization)
    // const eraWindows: [number, number][] = [
    //   [isoToJdn("1790-01-01"), isoToJdn("1875-01-01")],
    //   [isoToJdn("1900-01-01"), isoToJdn("1916-01-01")],
    //   [isoToJdn("1936-01-01"), isoToJdn("1958-01-01")],
    //   [isoToJdn("1946-01-01"), isoToJdn("1990-01-01")],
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

      for (let attempt = 0; attempt < 14; attempt++) {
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
        if (destId !== null) {
          if (!solveBestPathsImmediately) {
            usedCityIds.add(startCity.id);
            usedCityIds.add(destId);
            chosen = {
              roundNumber: r + 1,
              startCityId: startCity.id,
              destCityId: destId,
              startJdn,
              bestPath: EMPTY_BEST_PATH(),
            };
            break;
          }
          const best = this.solve(startCity.id, destId, startJdn, mode, 40);
          if (best) {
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
      }

      if (!chosen) {
        const fallbacks: [string, string, string][] = [
          ["Strasbourg", "Mumbai", "1913-06-01"],
          ["Paris", "Dakar", "1939-06-01"],
          ["Hong Kong", "Vladivostok", "1988-06-01"],
        ];
        const [sName, dName, fbDate] = fallbacks[r % fallbacks.length];
        const fbJdn = isoToJdn(fbDate);
        const c1 =
          cities.find((c) => c.name === sName && !usedCityIds.has(c.id)) ||
          cities[r * 7];
        const c2 =
          cities.find((c) => c.name === dName && !usedCityIds.has(c.id)) ||
          cities[r * 7 + 3];
        usedCityIds.add(c1.id);
        usedCityIds.add(c2.id);
        const pid1 = this.world.getCityOwnerAt(c1.id, fbJdn);
        const best = solveBestPathsImmediately
          ? this.solve(c1.id, c2.id, fbJdn, mode, 60) || {
              yearsElapsed: 6,
              daysElapsed: 2191,
              landKm: 800,
              seaKm: 6500,
              totalPoints: 7450,
              path: [
                {
                  lat: c1.lat,
                  lng: c1.lng,
                  jdn: fbJdn,
                  medium: "land",
                  polityId: pid1,
                  cityId: c1.id,
                },
                {
                  lat: c2.lat,
                  lng: c2.lng,
                  jdn: fbJdn + 2191,
                  medium: "sea",
                  polityId: this.world.getCityOwnerAt(c2.id, fbJdn + 2191),
                  cityId: c2.id,
                },
              ],
              summarySteps: [`${c1.name}, ${this.world.polities[pid1]?.name || ""}`],
              chronicle: [
                {
                  kind: "arrival",
                  text: `${c1.name}, ${this.world.polities[pid1]?.name || ""}`,
                  jdn: fbJdn,
                  lat: c1.lat,
                  lng: c1.lng,
                  medium: "land",
                  pawnState: "stagecoach",
                  polityId: pid1,
                  cityId: c1.id,
                },
              ],
            }
          : EMPTY_BEST_PATH();
        chosen = {
          roundNumber: r + 1,
          startCityId: c1.id,
          destCityId: c2.id,
          startJdn: fbJdn,
          bestPath: best,
        };
      }

      rounds.push(chosen);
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
