import { AtomicRegion, GameMode, WorldCity } from "./types";

const MONTH_ABBR = [
  "",
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** Proleptic Gregorian YYYY-MM-DD -> Julian Day Number (supports 0001 AD .. 9999+ AD) */
export function ymdToJdn(year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return (
    day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045
  );
}

export function isoToJdn(isoDate: string): number {
  const parts = isoDate.split("-");
  const y = Number(parts[0] || 1789);
  const m = Number(parts[1] || 1);
  const d = Number(parts[2] || 1);
  return ymdToJdn(y, m, d);
}

export function jdnToYmd(jdn: number): {
  year: number;
  month: number;
  day: number;
} {
  const j = Math.round(jdn);
  const a = j + 32044;
  const b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor((146097 * b) / 4);
  const d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor((1461 * d) / 4);
  const m = Math.floor((5 * e + 2) / 153);
  const day = e - Math.floor((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * Math.floor(m / 10);
  const year = 100 * b + d - 4800 + Math.floor(m / 10);
  return { year, month, day };
}

export function jdnToIso(jdn: number): string {
  const { year, month, day } = jdnToYmd(jdn);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Human atlas date format: "14 Jun 1940" */
export function formatAtlasDate(jdn: number): string {
  const { year, month, day } = jdnToYmd(jdn);
  return `${day} ${MONTH_ABBR[month] || "Jan"} ${year}`;
}

/** Short atlas date format: "Jun 1940" */
export function formatShortAtlasDate(jdn: number): string {
  const { year, month } = jdnToYmd(jdn);
  return `${MONTH_ABBR[month] || "Jan"} ${year}`;
}

export function daysToYears(days: number): number {
  return Math.max(0, days) / 365.25;
}

export function daysToTimePoints(days: number): number {
  return (Math.max(0, days) / 365.25) * 1000.0;
}

/** Returns historically accurate city name at `jdn` (e.g. Constantinople -> Istanbul) */
export function getCityDisplayName(city: WorldCity, jdn: number): string {
  if (city.nameHistory && city.nameHistory.length > 0) {
    for (let i = 0; i < city.nameHistory.length; i++) {
      const [sJdn, eJdn, hName] = city.nameHistory[i];
      if (jdn >= sJdn && (eJdn === null || jdn <= eJdn)) {
        return hName;
      }
    }
  }
  return city.name;
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371.0;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const p1 = lat1 * toRad;
  const p2 = lat2 * toRad;
  const a =
    Math.sin(dLat * 0.5) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dLng * 0.5) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function normalizeLng(lng: number): number {
  let x = (((lng + 180) % 360) + 360) % 360 - 180;
  if (x === -180) x = 180;
  return x;
}

/** Move along sphere from (lat, lng) with bearingRad (0 = North, PI/2 = East) by distKm */
export function stepLatLng(
  lat: number,
  lng: number,
  bearingRad: number,
  distKm: number
): { lat: number; lng: number } {
  const R = 6371.0;
  const angDist = distKm / R;
  const toRad = Math.PI / 180;
  const toDeg = 180 / Math.PI;
  const phi1 = lat * toRad;
  const lam1 = lng * toRad;

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const sinAd = Math.sin(angDist);
  const cosAd = Math.cos(angDist);

  const sinPhi2 = sinPhi1 * cosAd + cosPhi1 * sinAd * Math.cos(bearingRad);
  const phi2 = Math.asin(Math.max(-0.999998, Math.min(0.999998, sinPhi2)));
  const y = Math.sin(bearingRad) * sinAd * cosPhi1;
  const x = cosAd - sinPhi1 * Math.sin(phi2);
  const lam2 = lam1 + Math.atan2(y, x);

  return {
    lat: Math.max(-89.9, Math.min(89.9, phi2 * toDeg)),
    lng: normalizeLng(lam2 * toDeg),
  };
}

/** Initial compass bearing in radians (0 = North, PI/2 = East) from (lat1,lng1) to (lat2,lng2) */
export function initialBearingRad(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = Math.PI / 180;
  const phi1 = lat1 * toRad;
  const phi2 = lat2 * toRad;
  const dLam = (lng2 - lng1) * toRad;
  const y = Math.sin(dLam) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
  return Math.atan2(y, x);
}

export function latLngToVec3(
  lat: number,
  lng: number,
  radius = 1.0
): [number, number, number] {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180);
  const x = -(radius * Math.sin(phi) * Math.cos(theta));
  const z = radius * Math.sin(phi) * Math.sin(theta);
  const y = radius * Math.cos(phi);
  return [x, y, z];
}

export function vec3ToLatLng(
  x: number,
  y: number,
  z: number
): { lat: number; lng: number } {
  const r = Math.sqrt(x * x + y * y + z * z) || 1;
  const phi = Math.acos(Math.max(-1, Math.min(1, y / r)));
  const lat = 90 - (phi * 180) / Math.PI;
  const theta = Math.atan2(z, -x);
  let lng = (theta * 180) / Math.PI - 180;
  if (lng < -180) lng += 360;
  if (lng > 180) lng -= 360;
  return { lat, lng };
}

export function pointInRing(
  lng: number,
  lat: number,
  ring: number[][]
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (Math.abs(xi - xj) > 180) continue;
    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInRegion(
  lng: number,
  lat: number,
  region: AtomicRegion
): boolean {
  const [minLng, minLat, maxLng, maxLat] = region.bbox;
  if (lat < minLat || lat > maxLat || lng < minLng || lng > maxLng) {
    return false;
  }
  for (let p = 0; p < region.polys.length; p++) {
    const poly = region.polys[p];
    if (poly.length === 0) continue;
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
  return false;
}

export function lookupTerrainMultiplier(
  lat: number,
  lng: number,
  terrainGrid: number[]
): number {
  if (!terrainGrid || terrainGrid.length < 16200) return 1.0;
  const r = Math.max(0, Math.min(89, Math.floor((lat + 90) / 2)));
  const c = Math.max(0, Math.min(179, Math.floor((lng + 180) / 2)));
  return (terrainGrid[r * 180 + c] || 10) / 10.0;
}

export interface OceanCurrentVector {
  east: number;
  north: number;
  strength: number;
  name: string;
}

interface CurrentBelt {
  name: string;
  latMin: number;
  latMax: number;
  lngMin: number;
  lngMax: number;
  east: number;
  north: number;
}

const OCEAN_CURRENT_BELTS: CurrentBelt[] = [
  { name: "Gulf Stream", latMin: 24, latMax: 44, lngMin: -81, lngMax: -40, east: 0.9, north: 0.55 },
  { name: "North Atlantic Drift", latMin: 40, latMax: 62, lngMin: -42, lngMax: 6, east: 0.95, north: 0.35 },
  { name: "Canary Current", latMin: 12, latMax: 38, lngMin: -25, lngMax: -7, east: -0.35, north: -0.85 },
  { name: "North Equatorial Current (Atlantic)", latMin: 7, latMax: 22, lngMin: -72, lngMax: -18, east: -0.95, north: -0.1 },
  { name: "South Equatorial Current (Atlantic)", latMin: -18, latMax: 2, lngMin: -42, lngMax: 8, east: -0.9, north: 0.1 },
  { name: "Brazil Current", latMin: -42, latMax: -12, lngMin: -58, lngMax: -32, east: -0.25, north: -0.85 },
  { name: "Benguela Current", latMin: -36, latMax: -8, lngMin: 2, lngMax: 18, east: -0.25, north: 0.85 },
  { name: "Kuroshio Current", latMin: 20, latMax: 42, lngMin: 122, lngMax: 155, east: 0.85, north: 0.6 },
  { name: "North Pacific Current", latMin: 36, latMax: 52, lngMin: 150, lngMax: 180, east: 0.95, north: 0.05 },
  { name: "North Pacific Current", latMin: 36, latMax: 52, lngMin: -180, lngMax: -125, east: 0.95, north: -0.05 },
  { name: "California Current", latMin: 18, latMax: 42, lngMin: -130, lngMax: -108, east: 0.25, north: -0.85 },
  { name: "North Equatorial Current (Pacific)", latMin: 6, latMax: 21, lngMin: -180, lngMax: -85, east: -0.95, north: 0.0 },
  { name: "North Equatorial Current (Pacific)", latMin: 6, latMax: 21, lngMin: 125, lngMax: 180, east: -0.95, north: 0.0 },
  { name: "East Australian Current", latMin: -38, latMax: -16, lngMin: 148, lngMax: 162, east: -0.1, north: -0.85 },
  { name: "Humboldt Current", latMin: -44, latMax: -4, lngMin: -84, lngMax: -69, east: -0.2, north: 0.9 },
  { name: "Agulhas Current", latMin: -38, latMax: -14, lngMin: 24, lngMax: 45, east: -0.45, north: -0.8 },
  { name: "Indian South Equatorial", latMin: -20, latMax: -5, lngMin: 48, lngMax: 112, east: -0.9, north: 0.0 },
  { name: "West Australian Current", latMin: -36, latMax: -16, lngMin: 102, lngMax: 116, east: -0.15, north: 0.8 },
  { name: "Antarctic Circumpolar Current", latMin: -66, latMax: -42, lngMin: -180, lngMax: 180, east: 1.0, north: 0.0 },
];

export function oceanCurrentAt(lat: number, lng: number): OceanCurrentVector {
  let east = 0;
  let north = 0;
  let hits = 0;
  let name = "";

  for (const b of OCEAN_CURRENT_BELTS) {
    if (lat >= b.latMin && lat <= b.latMax && lng >= b.lngMin && lng <= b.lngMax) {
      east += b.east;
      north += b.north;
      hits++;
      if (!name) name = b.name;
    }
  }

  if (hits === 0) {
    if (Math.abs(lat) < 23) {
      east = -0.35;
      name = "Trade Winds Drift";
    } else if (Math.abs(lat) > 35 && Math.abs(lat) < 62) {
      east = 0.35;
      name = "Westerlies Drift";
    } else {
      return { east: 0, north: 0, strength: 0, name: "Calm Waters" };
    }
  } else {
    east /= hits;
    north /= hits;
  }

  const strength = Math.min(1.0, Math.hypot(east, north));
  return { east, north, strength, name };
}

export function landPointsPerKm(
  mode: GameMode,
  lat: number,
  lng: number,
  terrainGrid: number[]
): number {
  if (mode !== "adventurer") return 1.0;
  return lookupTerrainMultiplier(lat, lng, terrainGrid);
}

export function seaPointsPerKm(
  mode: GameMode,
  lat: number,
  lng: number,
  travelBearingRad: number
): { ptsPerKm: number; currentName: string; alignment: number } {
  const cur = oceanCurrentAt(lat, lng);
  if (mode !== "adventurer") {
    return { ptsPerKm: 0.1, currentName: cur.name, alignment: 0 };
  }
  if (cur.strength < 0.05) {
    return { ptsPerKm: 0.25, currentName: "Calm Waters", alignment: 0 };
  }
  const travelEast = Math.sin(travelBearingRad);
  const travelNorth = Math.cos(travelBearingRad);
  const dot =
    (travelEast * cur.east + travelNorth * cur.north) / (cur.strength || 1);
  const clampedDot = Math.max(-1, Math.min(1, dot));
  const raw = 0.28 - 0.2 * clampedDot * cur.strength;
  return {
    ptsPerKm: Math.max(0.08, Math.min(0.48, raw)),
    currentName: cur.name,
    alignment: clampedDot,
  };
}
