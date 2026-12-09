import { getKingdomDisplayName } from "./countryEras";
import { tickToDateInfo } from "./geography";
import { WorldMetaData } from "./solver";
import { ChronicleEntry } from "./types";

/**
 * Formats a tick as "Season Year" (e.g. "Summer 1947").
 */
export function formatSettlementEndDate(tick: number): string {
  const d = tickToDateInfo(tick);
  return `${d.seasonName} ${d.year}`;
}

/**
 * Normalizes any chronicle array (including legacy saved rooms) into strictly
 * the 3 concise event types, merging coinciding settlement_end + country_switch
 * into a single event:
 *  - arrival:        "City, Country"                        (e.g. "Paris, France")
 *  - settlement_end: "Season Year"                          (e.g. "Summer 1947")
 *  - country_switch: "Season Year: Old Country → New Country" (e.g. "Winter 1930: France → Germany")
 */
export function normalizeChronicleEntries(
  entries: ChronicleEntry[],
  meta?: WorldMetaData | null
): ChronicleEntry[] {
  const out: ChronicleEntry[] = [];

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e) continue;

    const txt = (e.text || "").trim();
    const kName = getKingdomDisplayName(
      e.kingdomId,
      e.tick,
      meta?.kingdoms[e.kingdomId]?.name
    );
    const cityName =
      e.cityId !== undefined && meta?.cities[e.cityId]
        ? meta.cities[e.cityId].name
        : "";

    // If a settlement_end is immediately followed by a country_switch at the same tick, merge into one event!
    if (e.kind === "settlement_end") {
      const next = entries[i + 1];
      if (
        next &&
        next.kind === "country_switch" &&
        next.tick === e.tick &&
        !next.text.includes(":")
      ) {
        out.push({
          ...next,
          kind: "country_switch",
          text: `${e.text}: ${next.text}`,
        });
        i++;
        continue;
      }
      out.push(e);
      continue;
    }

    if (e.kind === "country_switch") {
      // Ensure merged format if a standalone switch lacks date prefix when pawnState === "house"
      out.push(e);
      continue;
    }

    if (e.kind === "arrival") {
      out.push({
        ...e,
        text: cityName && kName ? `${cityName}, ${kName}` : e.text,
      });
      continue;
    }

    // Detect legacy settlement entry (with optional "Old -> New" or "Old → New" switch)
    if (
      e.pawnState === "house" ||
      txt.toLowerCase().includes("settled in")
    ) {
      const dateText = formatSettlementEndDate(e.tick);
      const switchMatch = txt.match(/:\s*([^:]+?)\s*(?:→|->)\s*(.+)$/);
      if (switchMatch) {
        const oldC = switchMatch[1].trim();
        const newC = switchMatch[2].trim();
        if (oldC && newC && oldC !== newC) {
          out.push({
            ...e,
            kind: "country_switch",
            text: `${dateText}: ${oldC} → ${newC}`,
          });
          continue;
        }
      }
      out.push({
        ...e,
        kind: "settlement_end",
        text: dateText,
      });
      continue;
    }

    // Legacy trip arrival
    if (cityName && kName) {
      out.push({
        ...e,
        kind: "arrival",
        text: `${cityName}, ${kName}`,
      });
    } else if (cityName) {
      out.push({
        ...e,
        kind: "arrival",
        text: cityName,
      });
    } else {
      const cleaned = txt
        .replace(/^\d{4}\s*[·-]\s*\w+:\s*/i, "")
        .replace(
          /^(?:Depart|Arrived in|Made landfall at|Travel \d+ km overland to|Sail \d+ km from .+? to)\s+/i,
          ""
        )
        .replace(/\s*\(via [^)]+\)\s*$/i, "")
        .replace(/\s*\(([^)]+)\)\s*$/, ", $1")
        .trim();
      out.push({
        ...e,
        kind: "arrival",
        text: cleaned || txt,
      });
    }
  }

  return out;
}
