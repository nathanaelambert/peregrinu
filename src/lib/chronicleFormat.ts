import { formatAtlasDate, getCityDisplayName } from "./geography";
import { ChronicleEntry } from "./types";
import { WorldModel } from "./worldModel";

/**
 * Formats a JDN as exact human atlas date: "14 Jun 1940".
 */
export function formatSettlementEndDate(jdn: number): string {
  return formatAtlasDate(jdn);
}

/**
 * Normalizes chronicle entries into strictly the 3 concise 1-day event formats:
 *  - arrival:        "City, Country"                        (e.g. "Paris, France")
 *  - settlement_end: "14 Jun 1940"                          (same country after settle)
 *  - country_switch: "14 Jun 1940: France → German Reich"   (merged settle + country switch)
 */
export function normalizeChronicleEntries(
  entries: ChronicleEntry[],
  world?: WorldModel | null
): ChronicleEntry[] {
  const out: ChronicleEntry[] = [];

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e) continue;

    const pName = world?.polities[e.polityId]?.name || "";
    const cityObj =
      e.cityId !== undefined && world?.cities[e.cityId]
        ? world.cities[e.cityId]
        : null;
    const cityName = cityObj ? getCityDisplayName(cityObj, e.jdn) : "";

    if (e.kind === "settlement_end") {
      const next = entries[i + 1];
      if (
        next &&
        next.kind === "country_switch" &&
        next.jdn === e.jdn &&
        !next.text.includes(":")
      ) {
        out.push({
          ...next,
          kind: "country_switch",
          text: `${formatSettlementEndDate(e.jdn)}: ${next.text}`,
        });
        i++;
        continue;
      }
      out.push({
        ...e,
        text: formatSettlementEndDate(e.jdn),
      });
      continue;
    }

    if (e.kind === "country_switch") {
      out.push(e);
      continue;
    }

    if (e.kind === "arrival") {
      out.push({
        ...e,
        text: cityName && pName ? `${cityName}, ${pName}` : e.text,
      });
      continue;
    }

    // Fallback normalization
    if (e.pawnState === "house") {
      const dTxt = formatSettlementEndDate(e.jdn);
      if (e.text.includes("→")) {
        out.push({ ...e, kind: "country_switch" });
      } else {
        out.push({ ...e, kind: "settlement_end", text: dTxt });
      }
    } else {
      out.push({
        ...e,
        kind: "arrival",
        text: cityName && pName ? `${cityName}, ${pName}` : e.text,
      });
    }
  }

  return out;
}
