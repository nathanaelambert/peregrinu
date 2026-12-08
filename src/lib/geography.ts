import {
  CityTimelineRun,
  GameMode,
  HistoricalCity,
  SeasonIndex,
  TerritorySlice,
} from "./types";

export const START_YEAR = 1886;
export const END_YEAR = 2019;
export const TOTAL_TICKS = (END_YEAR - START_YEAR + 1) * 4; // 536
export const SEASON_NAMES = ["Winter", "Spring", "Summer", "Fall"] as const;

export function tickToDateInfo(tick: number): {
  year: number;
  season: SeasonIndex;
  seasonName: (typeof SEASON_NAMES)[number];
  label: string;
  shortLabel: string;
} {
  const clamped = Math.max(0, Math.min(TOTAL_TICKS - 1, tick));
  const year = START_YEAR + Math.floor(clamped / 4);
  const season = (clamped % 4) as SeasonIndex;
  const seasonName = SEASON_NAMES[season];
  return {
    year,
    season,
    seasonName,
    label: `${year} · ${seasonName}`,
    shortLabel: `${year} ${seasonName.slice(0, 2)}`,
  };
}

export function cityStateAtTick(
  city: HistoricalCity,
  tick: number
): CityTimelineRun {
  const runs = city.runs;
  let lo = 0;
  let hi = runs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = runs[mid];
    if (tick < r.s) {
      hi = mid - 1;
    } else if (tick > r.e) {
      lo = mid + 1;
    } else {
      return r;
    }
  }
  return tick < runs[0].s ? runs[0] : runs[runs.length - 1];
}

export function nextCityKingdomChangeTick(
  city: HistoricalCity,
  currentTick: number
): { tick: number; newKingdomId: string } | null {
  const cur = cityStateAtTick(city, currentTick);
  for (const r of city.runs) {
    if (r.s > currentTick && r.k !== cur.k) {
      return { tick: r.s, newKingdomId: r.k };
    }
  }
  return null;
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
  let x = ((lng + 180) % 360 + 360) % 360 - 180;
  if (x === -180) x = 180;
  return x;
}

/**
 * Move along sphere from (lat, lng) with bearingRad (0 = North, PI/2 = East) by distKm
 */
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

  const sinPhi2 =
    sinPhi1 * cosAd + cosPhi1 * sinAd * Math.cos(bearingRad);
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
    if (Math.abs(xi - xj) > 180) continue; // skip antimeridian jump edge
    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointInSlice(
  lng: number,
  lat: number,
  slice: TerritorySlice
): boolean {
  const [minLng, minLat, maxLng, maxLat] = slice.bbox;
  if (lat < minLat || lat > maxLat || lng < minLng || lng > maxLng) {
    return false;
  }
  for (const poly of slice.rings) {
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

export function findContainingSlice(
  lng: number,
  lat: number,
  activeSlices: TerritorySlice[]
): TerritorySlice | null {
  for (let i = 0; i < activeSlices.length; i++) {
    if (pointInSlice(lng, lat, activeSlices[i])) {
      return activeSlices[i];
    }
  }
  return null;
}

export function isPointInKingdom(
  lng: number,
  lat: number,
  kingdomId: string,
  activeSlices: TerritorySlice[]
): boolean {
  for (let i = 0; i < activeSlices.length; i++) {
    const s = activeSlices[i];
    if (s.kingdomId === kingdomId && pointInSlice(lng, lat, s)) {
      return true;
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
  /** Eastward component (-1..1+) */
  east: number;
  /** Northward component (-1..1+) */
  north: number;
  /** Magnitude 0..1 */
  strength: number;
  name: string;
}

/**
 * Deterministic model of Earth's major surface ocean currents
 * (Subtropical gyres, equatorial currents, Gulf Stream, Kuroshio, Agulhas, Humboldt, ACC)
 */
export function getOceanCurrent(
  lat: number,
  lng: number
): OceanCurrentVector {
  // Antarctic Circumpolar Current (West Wind Drift): strong eastward 42S..65S
  if (lat <= -42 && lat >= -66) {
    return {
      east: 0.95,
      north: 0.05,
      strength: 0.95,
      name: "Antarctic Circumpolar Current",
    };
  }

  // North Atlantic Basin (-95 .. 0, 5 .. 66)
  if (lng >= -95 && lng <= 2 && lat >= 5 && lat <= 66) {
    if (lat < 22) {
      return {
        east: -0.82,
        north: 0.15,
        strength: 0.84,
        name: "North Atlantic Equatorial Current",
      };
    }
    if (lat >= 22 && lat <= 42 && lng <= -45) {
      return {
        east: 0.72,
        north: 0.68,
        strength: 0.98,
        name: "Gulf Stream",
      };
    }
    if (lat > 40 && lng > -50) {
      return {
        east: 0.82,
        north: 0.42,
        strength: 0.88,
        name: "North Atlantic Drift",
      };
    }
    if (lat >= 18 && lat <= 40 && lng >= -30) {
      return {
        east: -0.25,
        north: -0.78,
        strength: 0.82,
        name: "Canary Current",
      };
    }
  }

  // South Atlantic Basin (-65 .. 20, -42 .. 5)
  if (lng >= -65 && lng <= 20 && lat > -42 && lat < 5) {
    if (lat > -14) {
      return {
        east: -0.8,
        north: -0.1,
        strength: 0.81,
        name: "South Equatorial Current",
      };
    }
    if (lng < -25) {
      return {
        east: -0.35,
        north: -0.78,
        strength: 0.85,
        name: "Brazil Current",
      };
    }
    if (lng > -5) {
      return {
        east: -0.25,
        north: 0.82,
        strength: 0.86,
        name: "Benguela Current",
      };
    }
  }

  // Indian Ocean (20 .. 115, -42 .. 25)
  if (lng > 20 && lng <= 115 && lat > -42 && lat <= 25) {
    if (lng <= 46 && lat <= -16) {
      return {
        east: -0.62,
        north: -0.72,
        strength: 0.95,
        name: "Agulhas Current",
      };
    }
    if (lat < -5 && lat >= -22) {
      return {
        east: -0.82,
        north: 0.05,
        strength: 0.82,
        name: "Indian South Equatorial Current",
      };
    }
    if (lat >= -5) {
      return {
        east: 0.72,
        north: 0.22,
        strength: 0.75,
        name: "Monsoon Drift",
      };
    }
  }

  // North Pacific (115 .. 180 or -180 .. -105, 5 .. 62)
  if ((lng > 115 || lng < -105) && lat >= 5 && lat <= 62) {
    if (lat < 20) {
      return {
        east: -0.85,
        north: 0.1,
        strength: 0.86,
        name: "North Pacific Equatorial Current",
      };
    }
    if (lng > 118 && lng <= 155 && lat >= 20 && lat <= 38) {
      return {
        east: 0.68,
        north: 0.72,
        strength: 0.98,
        name: "Kuroshio Current",
      };
    }
    if (lat >= 36 && lat <= 52) {
      return {
        east: 0.88,
        north: 0.08,
        strength: 0.88,
        name: "North Pacific Current",
      };
    }
    if (lng < -110 && lat >= 20 && lat < 42) {
      return {
        east: 0.22,
        north: -0.8,
        strength: 0.83,
        name: "California Current",
      };
    }
  }

  // South Pacific (142 .. 180 or -180 .. -68, -42 .. 5)
  if ((lng > 142 || lng < -68) && lat > -42 && lat < 5) {
    if (lat > -16) {
      return {
        east: -0.84,
        north: -0.05,
        strength: 0.84,
        name: "South Pacific Equatorial Current",
      };
    }
    if (lng > 145 && lng <= 168) {
      return {
        east: 0.15,
        north: -0.85,
        strength: 0.86,
        name: "East Australian Current",
      };
    }
    if (lng >= -92 && lng < -68) {
      return {
        east: -0.2,
        north: 0.88,
        strength: 0.9,
        name: "Humboldt (Peru) Current",
      };
    }
  }

  // Mediterranean / Enclosed / Mild drift
  return {
    east: 0.2,
    north: 0.0,
    strength: 0.2,
    name: "Coastal / Calm Waters",
  };
}

/**
 * Compute points per km on land for a given mode & position
 */
export function landPointsPerKm(
  mode: GameMode,
  lat: number,
  lng: number,
  terrainGrid: number[]
): number {
  if (mode !== "adventurer") {
    return 1.0; // 1000 km = 1000 pts
  }
  return lookupTerrainMultiplier(lat, lng, terrainGrid); // 1.0 .. 3.5 pts/km
}

/**
 * Compute points per km at sea for a given mode, position, and headingRad (0=N, PI/2=E)
 */
export function seaPointsPerKm(
  mode: GameMode,
  lat: number,
  lng: number,
  bearingRad: number
): { ptsPerKm: number; alignment: number; currentName: string } {
  if (mode !== "adventurer") {
    return { ptsPerKm: 0.1, alignment: 0, currentName: "" }; // 10000 km = 1000 pts
  }
  const cur = getOceanCurrent(lat, lng);
  const headEast = Math.sin(bearingRad);
  const headNorth = Math.cos(bearingRad);
  const dot = headEast * cur.east + headNorth * cur.north; // -1 .. +1
  // In Adventurer mode, sea movement is expensive (0.28 pt/km) unless following dominant currents (~0.09 pt/km);
  // fighting directly against strong currents costs up to ~0.46 pt/km.
  let ptsPerKm = 0.28 - dot * 0.19;
  ptsPerKm = Math.max(0.085, Math.min(0.48, ptsPerKm));
  return { ptsPerKm, alignment: dot, currentName: cur.name };
}
