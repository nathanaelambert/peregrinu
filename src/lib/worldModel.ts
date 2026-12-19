import {
  formatAtlasDate,
  getCityDisplayName,
  haversineKm,
  pointInRegion,
} from "./geography";
import {
  AtomicRegion,
  CanalRecord,
  HistoricalEventV2,
  RawMetaBundle,
  RawTimelineBundle,
  RawTopologyBundle,
  SeaNavDataset,
  SharedArc,
  WorldCity,
  WorldPolity,
} from "./types";

const GRID_COLS = 72; // 5-degree longitude buckets
const GRID_ROWS = 36; // 5-degree latitude buckets
const CHECKPOINT_STRIDE = 12;

/**
 * Shifts a country hex color into a lighter antique-atlas pastel range (HSL L in [0.66, 0.78])
 * while preserving its exact hue & relative saturation so crisp black map titles have high
 * contrast without needing a white text outline.
 */
export function liftCountryColorToLightAtlas(hex: string): string {
  const clean = (hex || "#b88456").replace("#", "");
  const num = parseInt(clean, 16);
  if (!Number.isFinite(num)) return "#d8c3a5";

  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  const l = (max + min) * 0.5;
  let s = 0;

  if (d > 1e-6) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }

  // Lift lightness cleanly into [0.66, 0.78] while keeping distinct pastel saturation
  const lNorm = Math.max(0, Math.min(1, (l - 0.3) / 0.35));
  const lOut = 0.66 + lNorm * 0.12;
  const sOut = d > 1e-6 ? Math.max(0.34, Math.min(0.64, s * 0.92 + 0.08)) : 0.18;

  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = lOut < 0.5 ? lOut * (1 + sOut) : lOut + sOut - lOut * sOut;
  const p = 2 * lOut - q;
  const ro = Math.round(hue2rgb(p, q, h + 1 / 3) * 255);
  const go = Math.round(hue2rgb(p, q, h) * 255);
  const bo = Math.round(hue2rgb(p, q, h - 1 / 3) * 255);

  return (
    "#" +
    ((1 << 24) | (ro << 16) | (go << 8) | bo).toString(16).slice(1)
  );
}

function decodeDeltaCoords(
  flat: number[],
  scale: number,
  originLng: number,
  originLat: number
): [number, number][] {
  const out: [number, number][] = [];
  if (flat.length < 2) return out;
  let qx = flat[0];
  let qy = flat[1];
  out.push([originLng + qx * scale, originLat + qy * scale]);
  for (let i = 2; i + 1 < flat.length; i += 2) {
    qx += flat[i];
    qy += flat[i + 1];
    out.push([originLng + qx * scale, originLat + qy * scale]);
  }
  return out;
}

export interface SettleEventCandidate {
  event: HistoricalEventV2;
  jdn: number;
  date: string;
  dateLabel: string;
  title: string;
}

/**
 * Unified WorldModel shared by client WebGL globe, gameplay physics, and server SpaceTimeSolver.
 * Decodes quantized TopoJSON regions + shared arcs + exact-date event timeline with O(1)
 * spatial grid lookup and checkpointed O(1) temporal ownership lookup.
 */
export class WorldModel {
  public readonly baselineDate: string;
  public readonly baselineJdn: number;
  public readonly endDate: string;
  public readonly endJdn: number;

  public readonly regions: AtomicRegion[];
  public readonly arcs: SharedArc[];
  public readonly adjacencies: Map<number, { to: number; distKm: number }[]>;
  public readonly polities: Record<number, WorldPolity>;
  public readonly cities: WorldCity[];
  public readonly citiesByRegion: Map<number, WorldCity[]>;
  public readonly terrainGrid: number[];
  public readonly seaNav: SeaNavDataset;
  public readonly canals: CanalRecord[];
  public readonly events: HistoricalEventV2[];
  public readonly eventsById: Map<number, HistoricalEventV2>;

  private readonly baselineOwners: Int16Array;
  private readonly checkpoints: { eventIdx: number; jdn: number; owners: Int16Array }[];
  private readonly spatialBuckets: number[][];
  private readonly eventTouchedPolities: Set<number>[];
  private readonly touchedPolitiesByJdn: Map<number, Set<number>>;
  private readonly ownerCache = new Map<number, Int16Array>();

  constructor(
    topo: RawTopologyBundle,
    timeline: RawTimelineBundle,
    meta: RawMetaBundle
  ) {
    this.baselineDate = timeline.baselineDate;
    this.baselineJdn = timeline.baselineJdn;
    this.endDate = timeline.endDate;
    this.endJdn = timeline.endJdn;

    const scale = topo.scale;
    const [origLng, origLat] = topo.origin;

    // 1. Decode atomic regions
    this.regions = topo.regions.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      iso: r.iso,
      qid: r.qid,
      bbox: r.bbox,
      label: r.label,
      area: r.area,
      terrain: r.terrain,
      coastal: r.coastal,
      basin: r.basin,
      polys: r.polys.map((poly) =>
        poly.map((ring) => decodeDeltaCoords(ring, scale, origLng, origLat))
      ),
    }));

    // 2. Decode shared topological arcs
    this.arcs = new Array(topo.arcs.length);
    for (let i = 0; i < topo.arcs.length; i++) {
      this.arcs[i] = {
        id: i,
        left: topo.arcMeta[i * 3],
        right: topo.arcMeta[i * 3 + 1],
        isOpenOcean: topo.arcMeta[i * 3 + 2] === 1,
        coords: decodeDeltaCoords(topo.arcs[i], scale, origLng, origLat),
      };
    }

    // 3. Static land adjacency graph
    this.adjacencies = new Map();
    for (let i = 0; i + 2 < topo.adjacencies.length; i += 3) {
      const a = topo.adjacencies[i];
      const b = topo.adjacencies[i + 1];
      const d = topo.adjacencies[i + 2];
      let la = this.adjacencies.get(a);
      if (!la) {
        la = [];
        this.adjacencies.set(a, la);
      }
      la.push({ to: b, distKm: d });
      let lb = this.adjacencies.get(b);
      if (!lb) {
        lb = [];
        this.adjacencies.set(b, lb);
      }
      lb.push({ to: a, distKm: d });
    }

    // 4. Polities, cities, seaNav, canals, events
    this.polities = {};
    for (const p of Object.values(meta.polities)) {
      this.polities[p.id] = {
        ...p,
        color: liftCountryColorToLightAtlas(p.color),
      };
    }
    this.cities = meta.cities;
    this.citiesByRegion = new Map();
    for (const c of this.cities) {
      let arr = this.citiesByRegion.get(c.regionId);
      if (!arr) {
        arr = [];
        this.citiesByRegion.set(c.regionId, arr);
      }
      arr.push(c);
    }
    this.terrainGrid = meta.terrainGrid;
    this.seaNav = meta.seaNav;
    this.canals = timeline.canals;
    this.events = timeline.events;
    this.eventsById = new Map();
    for (const ev of this.events) {
      this.eventsById.set(ev.id, ev);
    }

    // 5. Build 5x5 deg spatial bucket index over regions (O(1) point-in-region!)
    this.spatialBuckets = Array.from({ length: GRID_COLS * GRID_ROWS }, () => []);
    for (const r of this.regions) {
      const [x0, y0, x1, y1] = r.bbox;
      const c0 = Math.max(0, Math.min(GRID_COLS - 1, Math.floor((x0 + 180) / 5)));
      const c1 = Math.max(0, Math.min(GRID_COLS - 1, Math.floor((x1 + 180) / 5)));
      const r0 = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor((y0 + 90) / 5)));
      const r1 = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor((y1 + 90) / 5)));
      for (let gr = r0; gr <= r1; gr++) {
        for (let gc = c0; gc <= c1; gc++) {
          this.spatialBuckets[gr * GRID_COLS + gc].push(r.id);
        }
      }
    }

    // 6. Build checkpointed timeline snapshots & per-event touched-polity index
    this.baselineOwners = new Int16Array(timeline.regionCount);
    for (let i = 0; i < timeline.regionCount; i++) {
      this.baselineOwners[i] = timeline.baselineOwners[i] ?? -1;
    }

    this.checkpoints = [];
    this.eventTouchedPolities = new Array(this.events.length);
    this.touchedPolitiesByJdn = new Map();
    const cur = new Int16Array(this.baselineOwners);
    for (let i = 0; i < this.events.length; i++) {
      const ev = this.events[i];
      const touched = new Set<number>();
      let jdnTouched = this.touchedPolitiesByJdn.get(ev.jdn);
      if (!jdnTouched) {
        jdnTouched = new Set<number>();
        this.touchedPolitiesByJdn.set(ev.jdn, jdnTouched);
      }
      const tr = ev.transfers;
      for (let t = 0; t + 1 < tr.length; t += 2) {
        const rid = tr[t];
        const newPid = tr[t + 1];
        const oldPid = cur[rid];
        if (oldPid >= 0) {
          touched.add(oldPid);
          jdnTouched.add(oldPid);
        }
        if (newPid >= 0) {
          touched.add(newPid);
          jdnTouched.add(newPid);
        }
        cur[rid] = newPid;
      }
      this.eventTouchedPolities[i] = touched;
      if ((i + 1) % CHECKPOINT_STRIDE === 0 || i === this.events.length - 1) {
        this.checkpoints.push({
          eventIdx: i,
          jdn: ev.jdn,
          owners: new Int16Array(cur),
        });
      }
    }
  }

  public getTouchedPolitiesAtJdn(jdn: number): Set<number> | undefined {
    return this.touchedPolitiesByJdn.get(jdn);
  }

  /** Fast O(1) spatial grid point-in-region lookup; returns regionId or -1 if water */
  public findRegionAt(lng: number, lat: number): number {
    if (lat < -85 || lat > 85) return -1;
    const gc = Math.max(
      0,
      Math.min(GRID_COLS - 1, Math.floor((lng + 180) / 5))
    );
    const gr = Math.max(
      0,
      Math.min(GRID_ROWS - 1, Math.floor((lat + 90) / 5))
    );
    const bucket = this.spatialBuckets[gr * GRID_COLS + gc];
    for (let i = 0; i < bucket.length; i++) {
      const r = this.regions[bucket[i]];
      if (pointInRegion(lng, lat, r)) return r.id;
    }
    return -1;
  }

  public isPointOnLand(lng: number, lat: number): boolean {
    return this.findRegionAt(lng, lat) !== -1;
  }

  /** O(1) checkpointed region ownership table at exact Julian Day Number `jdn` */
  public getOwnersAtJdn(jdn: number): Int16Array {
    const cached = this.ownerCache.get(jdn);
    if (cached) return cached;

    let startIdx = 0;
    let state: Int16Array;

    // Find latest checkpoint with checkpoint.jdn <= jdn
    let bestCp = -1;
    let lo = 0;
    let hi = this.checkpoints.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.checkpoints[mid].jdn <= jdn) {
        bestCp = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (bestCp >= 0) {
      state = new Int16Array(this.checkpoints[bestCp].owners);
      startIdx = this.checkpoints[bestCp].eventIdx + 1;
    } else {
      state = new Int16Array(this.baselineOwners);
      startIdx = 0;
    }

    for (let i = startIdx; i < this.events.length; i++) {
      const ev = this.events[i];
      if (ev.jdn > jdn) break;
      const tr = ev.transfers;
      for (let t = 0; t + 1 < tr.length; t += 2) {
        state[tr[t]] = tr[t + 1];
      }
    }

    if (this.ownerCache.size > 180) {
      this.ownerCache.clear();
    }
    this.ownerCache.set(jdn, state);
    return state;
  }

  public getRegionOwnerAt(regionId: number, jdn: number): number {
    if (regionId < 0 || regionId >= this.regions.length) return -1;
    return this.getOwnersAtJdn(jdn)[regionId];
  }

  public getCityOwnerAt(cityId: number, jdn: number): number {
    const c = this.cities[cityId];
    if (!c) return -1;
    return this.getOwnersAtJdn(jdn)[c.regionId];
  }

  public getPolityAtPoint(lng: number, lat: number, jdn: number): number {
    const rid = this.findRegionAt(lng, lat);
    if (rid < 0) return -1;
    return this.getOwnersAtJdn(jdn)[rid];
  }

  public isCanalOpenAt(canalId: number, jdn: number): boolean {
    for (let i = 0; i < this.canals.length; i++) {
      if (this.canals[i].id === canalId) {
        return jdn >= this.canals[i].openJdn;
      }
    }
    return true;
  }

  /**
   * Checks whether (lng, lat) lies inside an open maritime canal's navigable waterway corridor at `jdn`.
   * Computes exact point-to-segment distance along each open canal's `waypoints` polyline so a vessel
   * can smoothly sail from ocean mouth to ocean mouth through Suez, Panama, or Kiel once open.
   */
  public isPointInOpenCanal(
    lng: number,
    lat: number,
    jdn: number
  ): CanalRecord | null {
    for (let i = 0; i < this.canals.length; i++) {
      const canal = this.canals[i];
      if (jdn < canal.openJdn) continue;
      const wps = canal.waypoints;
      const halfWidthKm = Math.max(9, Math.min(13, (canal.widthKm || 26) * 0.42));
      if (!wps || wps.length < 2) {
        if (haversineKm(lat, lng, canal.lat, canal.lng) <= halfWidthKm) {
          return canal;
        }
        continue;
      }
      // Fast bbox reject (~2 deg margin)
      if (Math.abs(lat - canal.lat) > 2.5 || Math.abs(lng - canal.lng) > 2.5) {
        continue;
      }
      const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
      for (let s = 0; s < wps.length - 1; s++) {
        const [ax, ay] = wps[s];
        const [bx, by] = wps[s + 1];
        const vx = (bx - ax) * cosLat;
        const vy = by - ay;
        const wx = (lng - ax) * cosLat;
        const wy = lat - ay;
        const lenSq = vx * vx + vy * vy;
        const t =
          lenSq > 1e-9 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq)) : 0;
        const projLng = ax + (bx - ax) * t;
        const projLat = ay + (by - ay) * t;
        if (haversineKm(lat, lng, projLat, projLng) <= halfWidthKm) {
          return canal;
        }
      }
    }
    return null;
  }

  /** Active severed land-cut edge set `"minId:maxId"` for open canals at `jdn` */
  public getActiveCanalCutKeys(jdn: number): Set<string> {
    const cuts = new Set<string>();
    for (const c of this.canals) {
      if (jdn >= c.openJdn) {
        for (const [a, b] of c.landCuts) {
          cuts.add(a < b ? `${a}:${b}` : `${b}:${a}`);
        }
      }
    }
    return cuts;
  }

  /** Instant BFS over static region adjacency graph for contiguous land enclave of `polityId` */
  public getEnclaveRegionSet(
    startRegionId: number,
    polityId: number,
    jdn: number
  ): Set<number> {
    const result = new Set<number>();
    if (startRegionId < 0 || polityId < 0) return result;
    const owners = this.getOwnersAtJdn(jdn);
    if (owners[startRegionId] !== polityId) return result;

    const canalCuts = this.getActiveCanalCutKeys(jdn);
    const queue: number[] = [startRegionId];
    result.add(startRegionId);
    let head = 0;
    while (head < queue.length) {
      const u = queue[head++];
      const nbrs = this.adjacencies.get(u);
      if (!nbrs) continue;
      for (let i = 0; i < nbrs.length; i++) {
        const v = nbrs[i].to;
        if (result.has(v)) continue;
        if (owners[v] !== polityId) continue;
        const cutKey = u < v ? `${u}:${v}` : `${v}:${u}`;
        if (canalCuts.has(cutKey)) continue;
        result.add(v);
        queue.push(v);
      }
    }
    return result;
  }

  public getPolityRegionIdsAt(polityId: number, jdn: number): number[] {
    if (polityId < 0) return [];
    const owners = this.getOwnersAtJdn(jdn);
    const out: number[] = [];
    for (let rid = 0; rid < owners.length; rid++) {
      if (owners[rid] === polityId) out.push(rid);
    }
    return out;
  }

  public polityHasOpenOceanPortAt(polityId: number, jdn: number): boolean {
    if (polityId < 0) return false;
    const owners = this.getOwnersAtJdn(jdn);
    for (let i = 0; i < this.cities.length; i++) {
      const c = this.cities[i];
      if (c.isPort && owners[c.regionId] === polityId) return true;
    }
    return false;
  }

  /**
   * Finds the NEXT qualifying historical event strictly after `currentJdn` for `polityId`:
   *   - Any event transferring >= 1 region from or to `polityId` (border, occupation, regime change, dissolution)
   *   - OR a major maritime canal opening (Suez/Panama/Kiel) when `polityId` holds open-ocean ports!
   */
  public getNextSettleEventForPolity(
    polityId: number,
    currentJdn: number
  ): SettleEventCandidate | null {
    if (polityId < 0) return null;
    const hasPorts = this.polityHasOpenOceanPortAt(polityId, currentJdn);

    // Binary search first event with ev.jdn > currentJdn
    let lo = 0;
    let hi = this.events.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.events[mid].jdn <= currentJdn) lo = mid + 1;
      else hi = mid;
    }

    for (let i = lo; i < this.events.length; i++) {
      const ev = this.events[i];
      const touchesPolity = this.eventTouchedPolities[i].has(polityId);
      const isRelevantCanal = ev.canalId !== undefined && hasPorts;
      if (touchesPolity || isRelevantCanal) {
        return {
          event: ev,
          jdn: ev.jdn,
          date: ev.date,
          dateLabel: formatAtlasDate(ev.jdn),
          title: ev.title,
        };
      }
    }
    return null;
  }

  /** Full sovereignty history spans for a city across 1789..present */
  public getCitySovereigntyHistory(cityId: number): {
    polityId: number;
    startJdn: number;
    endJdn: number;
    eventId?: number;
  }[] {
    const city = this.cities[cityId];
    if (!city) return [];
    const rid = city.regionId;
    const spans: {
      polityId: number;
      startJdn: number;
      endJdn: number;
      eventId?: number;
    }[] = [];

    let curPid = this.baselineOwners[rid];
    let curStart = this.baselineJdn;
    let curEvId: number | undefined = undefined;

    for (let i = 0; i < this.events.length; i++) {
      const ev = this.events[i];
      const tr = ev.transfers;
      for (let t = 0; t + 1 < tr.length; t += 2) {
        if (tr[t] === rid) {
          const nextPid = tr[t + 1];
          if (nextPid !== curPid) {
            if (curPid >= 0) {
              spans.push({
                polityId: curPid,
                startJdn: curStart,
                endJdn: Math.max(curStart, ev.jdn - 1),
                eventId: curEvId,
              });
            }
            curPid = nextPid;
            curStart = ev.jdn;
            curEvId = ev.id;
          }
          break;
        }
      }
    }
    if (curPid >= 0) {
      spans.push({
        polityId: curPid,
        startJdn: curStart,
        endJdn: this.endJdn,
        eventId: curEvId,
      });
    }
    return spans;
  }

  public getPolityEvents(polityId: number): HistoricalEventV2[] {
    const p = this.polities[polityId];
    if (!p) return [];
    return p.eventIds
      .map((eid) => this.eventsById.get(eid))
      .filter((e): e is HistoricalEventV2 => Boolean(e))
      .sort((a, b) => a.jdn - b.jdn);
  }

  /** Computes exact cities gained and lost by `polityId` in `eventId` using pre-event ownership state */
  public getPolityEventCityChanges(
    polityId: number,
    eventId: number
  ): { gained: WorldCity[]; lost: WorldCity[] } {
    const evIdx = this.events.findIndex((e) => e.id === eventId);
    if (evIdx < 0 || polityId <= 0) return { gained: [], lost: [] };
    const ev = this.events[evIdx];

    // Reconstruct exact region ownership immediately BEFORE `evIdx`
    let bestCp = -1;
    for (let c = this.checkpoints.length - 1; c >= 0; c--) {
      if (this.checkpoints[c].eventIdx < evIdx) {
        bestCp = c;
        break;
      }
    }
    const before =
      bestCp >= 0
        ? new Int16Array(this.checkpoints[bestCp].owners)
        : new Int16Array(this.baselineOwners);
    const startIdx = bestCp >= 0 ? this.checkpoints[bestCp].eventIdx + 1 : 0;
    for (let i = startIdx; i < evIdx; i++) {
      const tr = this.events[i].transfers;
      for (let t = 0; t + 1 < tr.length; t += 2) {
        before[tr[t]] = tr[t + 1];
      }
    }

    const gained: WorldCity[] = [];
    const lost: WorldCity[] = [];
    const tr = ev.transfers;
    for (let t = 0; t + 1 < tr.length; t += 2) {
      const rid = tr[t];
      const newPid = tr[t + 1];
      const oldPid = before[rid];
      if (oldPid === newPid) continue;
      const rCities = this.citiesByRegion.get(rid);
      if (!rCities || rCities.length === 0) continue;
      for (let k = 0; k < rCities.length; k++) {
        const city = rCities[k];
        if (city.foundedJdn !== null && ev.jdn < city.foundedJdn) continue;
        if (newPid === polityId) gained.push(city);
        else if (oldPid === polityId) lost.push(city);
      }
    }

    const sortCities = (a: WorldCity, b: WorldCity) =>
      a.rank - b.rank ||
      getCityDisplayName(a, ev.jdn).localeCompare(getCityDisplayName(b, ev.jdn));
    gained.sort(sortCities);
    lost.sort(sortCities);
    return { gained, lost };
  }

  /** Full chronological list of border-shift events that transferred `cityId`'s region between countries */
  public getCityBorderEvents(cityId: number): {
    event: HistoricalEventV2;
    oldPolityId: number;
    newPolityId: number;
  }[] {
    const city = this.cities[cityId];
    if (!city) return [];
    const rid = city.regionId;
    const out: {
      event: HistoricalEventV2;
      oldPolityId: number;
      newPolityId: number;
    }[] = [];

    let curPid = this.baselineOwners[rid];
    for (let i = 0; i < this.events.length; i++) {
      const ev = this.events[i];
      const tr = ev.transfers;
      for (let t = 0; t + 1 < tr.length; t += 2) {
        if (tr[t] === rid) {
          const nextPid = tr[t + 1];
          if (nextPid !== curPid) {
            if (city.foundedJdn === null || ev.jdn >= city.foundedJdn) {
              out.push({
                event: ev,
                oldPolityId: curPid,
                newPolityId: nextPid,
              });
            }
            curPid = nextPid;
          }
          break;
        }
      }
    }
    return out;
  }

  public getPolityCitiesAt(polityId: number, jdn: number): WorldCity[] {
    if (polityId < 0) return [];
    const owners = this.getOwnersAtJdn(jdn);
    return this.cities
      .filter(
        (c) =>
          owners[c.regionId] === polityId &&
          (c.foundedJdn === null || jdn >= c.foundedJdn)
      )
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          getCityDisplayName(a, jdn).localeCompare(getCityDisplayName(b, jdn))
      );
  }

  public computeRegionSetCameraFrame(regionIds: Iterable<number>): {
    centerLat: number;
    centerLng: number;
    cameraDist: number;
  } | null {
    let minLng = 180;
    let minLat = 90;
    let maxLng = -180;
    let maxLat = -90;
    let largestArea = -1;
    let primaryLabel: [number, number] = [0, 20];
    let count = 0;

    for (const rid of regionIds) {
      const r = this.regions[rid];
      if (!r) continue;
      count++;
      minLng = Math.min(minLng, r.bbox[0]);
      minLat = Math.min(minLat, r.bbox[1]);
      maxLng = Math.max(maxLng, r.bbox[2]);
      maxLat = Math.max(maxLat, r.bbox[3]);
      if (r.area > largestArea) {
        largestArea = r.area;
        primaryLabel = r.label;
      }
    }
    if (count === 0) return null;

    const rawSpanLng = maxLng - minLng;
    const rawSpanLat = maxLat - minLat;
    if (rawSpanLng > 85 || rawSpanLat > 65) {
      return {
        centerLat: primaryLabel[1],
        centerLng: primaryLabel[0],
        cameraDist: 2.55,
      };
    }

    const spanLat = Math.max(1.5, rawSpanLat);
    const spanLng = rawSpanLng > 220 ? 95 : rawSpanLng;
    const centerLat = Math.max(-72, Math.min(72, (minLat + maxLat) * 0.5));
    const cosLat = Math.max(0.35, Math.cos((centerLat * Math.PI) / 180));
    const effSpan = Math.max(spanLat * 1.25, spanLng * cosLat);
    const dist = Math.max(1.08, Math.min(2.75, 1.04 + effSpan * 0.022));
    return {
      centerLat,
      centerLng: (minLng + maxLng) * 0.5,
      cameraDist: dist,
    };
  }

  public computePolityCameraFrame(
    polityId: number,
    jdn: number
  ): { centerLat: number; centerLng: number; cameraDist: number } | null {
    return this.computeRegionSetCameraFrame(
      this.getPolityRegionIdsAt(polityId, jdn)
    );
  }

  /** Nearest land point inside `allowedRegions` (or any region owned by `polityId`) */
  public findNearestAuthorizedPoint(
    lng: number,
    lat: number,
    polityId: number,
    jdn: number,
    allowedRegions?: Set<number> | null
  ): { lat: number; lng: number; regionId: number } | null {
    const rid = this.findRegionAt(lng, lat);
    const owners = this.getOwnersAtJdn(jdn);
    if (
      rid >= 0 &&
      owners[rid] === polityId &&
      (!allowedRegions || allowedRegions.has(rid))
    ) {
      return { lat, lng, regionId: rid };
    }

    // Ring search up to 35 km around (lat, lng)
    for (const radiusDeg of [0.04, 0.09, 0.18, 0.32]) {
      for (let k = 0; k < 16; k++) {
        const ang = (k * Math.PI * 2) / 16;
        const tLat = lat + Math.sin(ang) * radiusDeg;
        const tLng = lng + Math.cos(ang) * radiusDeg;
        const trid = this.findRegionAt(tLng, tLat);
        if (
          trid >= 0 &&
          owners[trid] === polityId &&
          (!allowedRegions || allowedRegions.has(trid))
        ) {
          return { lat: tLat, lng: tLng, regionId: trid };
        }
      }
    }

    // Fallback: closest region label point belonging to allowed set
    let best: { lat: number; lng: number; regionId: number } | null = null;
    let bestKm = Infinity;
    const candidates = allowedRegions
      ? Array.from(allowedRegions)
      : this.getPolityRegionIdsAt(polityId, jdn);
    for (const crid of candidates) {
      const r = this.regions[crid];
      if (!r) continue;
      const d = haversineKm(lat, lng, r.label[1], r.label[0]);
      if (d < bestKm) {
        bestKm = d;
        best = { lat: r.label[1], lng: r.label[0], regionId: crid };
      }
    }
    return best;
  }
}
