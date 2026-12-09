/**
 * Time-accurate historical country names for polities whose name changed across
 * eras (1886–2019) while keeping the same continuous kingdomId & map color.
 *
 * Tick convention: START_YEAR = 1886, 4 seasons per year:
 *   tick = (year - 1886) * 4 + season   (0=Winter, 1=Spring, 2=Summer, 3=Fall)
 */

export interface CountryEraSpan {
  startTick: number;
  name: string;
}

const tk = (year: number, season: 0 | 1 | 2 | 3 = 0): number =>
  (year - 1886) * 4 + season;

export const COUNTRY_ERA_NAMES: Record<string, CountryEraSpan[]> = {
  // 365: Russian Empire -> USSR -> Russia (same map color!)
  "365": [
    { startTick: 0, name: "Russian Empire" },
    { startTick: tk(1918, 0), name: "USSR" },
    { startTick: tk(1991, 0), name: "Russia" },
  ],
  // 255: German Empire -> Germany (Weimar) -> German Reich
  "255": [
    { startTick: 0, name: "German Empire" },
    { startTick: tk(1919, 0), name: "Germany" },
    { startTick: tk(1933, 0), name: "German Reich" },
  ],
  // 260: West Germany -> Germany (reunification Fall 1990)
  "260": [
    { startTick: 0, name: "West Germany" },
    { startTick: tk(1990, 3), name: "Germany" },
  ],
  // 345: Serbia -> Yugoslavia -> Serbia
  "345": [
    { startTick: 0, name: "Serbia" },
    { startTick: tk(1919, 0), name: "Yugoslavia" },
    { startTick: tk(2003, 0), name: "Serbia" },
  ],
  // 630: Persia -> Iran (March 1935)
  "630": [
    { startTick: 0, name: "Persia" },
    { startTick: tk(1935, 1), name: "Iran" },
  ],
  // 640: Ottoman Empire -> Turkey (Oct 1923)
  "640": [
    { startTick: 0, name: "Ottoman Empire" },
    { startTick: tk(1923, 3), name: "Turkey" },
  ],
  // 740: Japanese Empire -> Japan (Sept 1945)
  "740": [
    { startTick: 0, name: "Japanese Empire" },
    { startTick: tk(1945, 3), name: "Japan" },
  ],
  // 800: Siam -> Thailand (June 1939)
  "800": [
    { startTick: 0, name: "Siam" },
    { startTick: tk(1939, 2), name: "Thailand" },
  ],
};

/**
 * Returns the historically accurate country name for `kingdomId` at `tick`.
 * Never returns composite "/" names like "Russian Empire / USSR / Russia".
 */
export function getKingdomDisplayName(
  kingdomId: string,
  tick: number,
  fallbackName?: string
): string {
  const eras = COUNTRY_ERA_NAMES[kingdomId];
  if (eras && eras.length > 0) {
    let chosen = eras[0].name;
    for (let i = 1; i < eras.length; i++) {
      if (tick >= eras[i].startTick) {
        chosen = eras[i].name;
      } else {
        break;
      }
    }
    return chosen;
  }
  return fallbackName || kingdomId;
}

/**
 * Splits a continuous sovereignty span [s, e] for `kingdomId` into sub-spans
 * whenever the country undergoes a historical regime/name transition (e.g. USSR -> Russia).
 */
export function splitSovereigntySpanByEra(
  kingdomId: string,
  s: number,
  e: number
): { k: string; s: number; e: number; name: string }[] {
  const eras = COUNTRY_ERA_NAMES[kingdomId];
  if (!eras || eras.length <= 1) {
    return [{ k: kingdomId, s, e, name: getKingdomDisplayName(kingdomId, s) }];
  }
  const out: { k: string; s: number; e: number; name: string }[] = [];
  let curS = s;
  for (let i = 0; i < eras.length; i++) {
    const nextStart = i + 1 < eras.length ? eras[i + 1].startTick : Infinity;
    if (nextStart <= curS) continue;
    const segEnd = Math.min(e, nextStart - 1);
    if (curS <= segEnd) {
      out.push({ k: kingdomId, s: curS, e: segEnd, name: eras[i].name });
      curS = segEnd + 1;
    }
    if (curS > e) break;
  }
  return out;
}
