"use client";

import React, { useMemo } from "react";
import { Anchor, ExternalLink, Landmark, MapPin, X } from "lucide-react";
import { getCountryColor } from "@/lib/countryColors";
import {
  getKingdomDisplayName,
  splitSovereigntySpanByEra,
} from "@/lib/countryEras";
import { cityStateAtTick, tickToDateInfo } from "@/lib/geography";
import { WorldMetaData } from "@/lib/solver";
import { HistoricalCity } from "@/lib/types";

interface CityInfoPopupProps {
  city: HistoricalCity;
  meta: WorldMetaData;
  displayedTick: number;
  onSelectCountry: (kingdomId: string) => void;
  onInspectTick: (tick: number) => void;
  onClose: () => void;
}

export default function CityInfoPopup({
  city,
  meta,
  displayedTick,
  onSelectCountry,
  onInspectTick,
  onClose,
}: CityInfoPopupProps) {
  const curState = cityStateAtTick(city, displayedTick);
  const curKingdom = meta.kingdoms[curState.k];

  const sovereigntyEras = useMemo(() => {
    const merged: { s: number; e: number; k: string }[] = [];
    for (const r of city.runs) {
      if (merged.length > 0 && merged[merged.length - 1].k === r.k) {
        merged[merged.length - 1].e = r.e;
      } else {
        merged.push({ s: r.s, e: r.e, k: r.k });
      }
    }
    const split: { s: number; e: number; k: string }[] = [];
    for (const m of merged) {
      for (const seg of splitSovereigntySpanByEra(m.k, m.s, m.e)) {
        split.push({ s: seg.s, e: seg.e, k: seg.k });
      }
    }
    return split;
  }, [city]);

  const latLabel = `${Math.abs(city.lat).toFixed(2)}° ${city.lat >= 0 ? "N" : "S"}`;
  const lngLabel = `${Math.abs(city.lng).toFixed(2)}° ${city.lng >= 0 ? "E" : "W"}`;

  return (
    <div
      id="city-info-popup"
      className="pointer-events-auto fixed top-20 right-5 z-30 w-80 sm:w-92 atlas-paper p-4 max-h-[calc(100vh-12rem)] flex flex-col"
    >
      {/* Header */}
      <div
        id="city-info-header"
        className="flex items-start justify-between gap-2 border-b border-[#856b49]/60 pb-2.5 mb-3"
      >
        <div>
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-[#7a644b] font-bold">
            {city.isPort ? (
              <Anchor className="w-3.5 h-3.5 text-[#1f4b66]" />
            ) : (
              <MapPin className="w-3.5 h-3.5 text-[#8b261d]" />
            )}
            <span>{city.isPort ? "Portuar City" : "Inland City"}</span>
            <span>·</span>
            <span className="font-mono">{latLabel}, {lngLabel}</span>
          </div>
          <h3 className="font-serif-atlas text-2xl font-bold text-[#23170e] leading-tight mt-0.5">
            {city.name}
          </h3>
        </div>
        <button
          id="city-info-close-button"
          onClick={onClose}
          className="atlas-btn p-1 cursor-pointer"
          aria-label="Close city popup"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Current Country / Realm (clickable to select country!) */}
      <div
        id="city-info-current-realm"
        className="bg-[#e6d7b4]/70 border border-[#856b49]/70 px-3 py-2 mb-3"
      >
        <div className="text-[10px] uppercase tracking-widest text-[#574430] font-bold">
          Belongs to Land ({tickToDateInfo(displayedTick).label})
        </div>
        <div className="flex items-center justify-between gap-2 mt-1">
          <button
            id="city-info-realm-name-button"
            type="button"
            onClick={() => onSelectCountry(curState.k)}
            className="flex items-center gap-2 text-left hover:underline cursor-pointer"
          >
            <span
              className="w-3 h-3 border border-[#23170e] shrink-0"
              style={{ backgroundColor: getCountryColor(curState.k, curKingdom?.color || "#8c7a5b") }}
            />
            <span className="font-serif-atlas text-lg font-bold text-[#23170e]">
              {getKingdomDisplayName(curState.k, displayedTick, curKingdom?.name)}
            </span>
          </button>
          <button
            id="city-info-realm-inspect-button"
            type="button"
            onClick={() => onSelectCountry(curState.k)}
            className="atlas-btn px-2 py-0.5 text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Landmark className="w-3 h-3" />
            <span>Realm</span>
          </button>
        </div>
      </div>

      {/* Sovereignty History + Matching Wikipedia Events */}
      <div
        id="city-info-sovereignty-history"
        className="flex-1 overflow-y-auto pr-1"
      >
        <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#574430] font-bold mb-1.5">
          <span>Sovereignty History</span>
          <span className="text-[10px] font-normal italic lowercase text-[#7a644b]">
            {sovereigntyEras.length > 1
              ? `${sovereigntyEras.length - 1} transitions on timeline`
              : "unchanged"}
          </span>
        </div>

        <div id="city-info-sovereignty-list" className="space-y-1.5">
          {sovereigntyEras.map((era, idx) => {
            const kMeta = meta.kingdoms[era.k];
            const isCurrent =
              displayedTick >= era.s && displayedTick <= era.e;
            // Find matching Wikipedia war/treaty event near era.s if idx > 0
            const matchingEv =
              idx > 0
                ? meta.events.find(
                    (ev) =>
                      Math.abs(ev.tick - era.s) <= 1 &&
                      (ev.countries.includes(era.k) ||
                        ev.countries.includes(sovereigntyEras[idx - 1].k))
                  )
                : null;

            return (
              <div
                key={idx}
                id={`city-info-era-${idx}`}
                data-component="city-info-era"
                className={`px-2.5 py-1.5 border text-xs transition ${
                  isCurrent
                    ? "bg-[#dfd0ab] border-2 border-[#59432a]"
                    : "bg-[#faf5e8]/85 border-[#856b49]/50"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    id={`city-info-era-realm-button-${idx}`}
                    type="button"
                    onClick={() => onInspectTick(era.s)}
                    className="flex items-center gap-2 min-w-0 text-left hover:underline cursor-pointer"
                  >
                    <span
                      className="w-2.5 h-2.5 border border-[#23170e] shrink-0"
                      style={{ backgroundColor: getCountryColor(era.k, kMeta?.color || "#8c7a5b") }}
                    />
                    <span className="font-bold text-[#23170e] truncate">
                      {getKingdomDisplayName(era.k, era.s, kMeta?.name)}
                    </span>
                  </button>
                  <button
                    id={`city-info-era-dates-button-${idx}`}
                    type="button"
                    onClick={() => onInspectTick(era.s)}
                    className="font-mono text-[10px] text-[#574430] hover:text-[#8b261d] shrink-0 cursor-pointer"
                  >
                    {tickToDateInfo(era.s).shortLabel} –{" "}
                    {tickToDateInfo(era.e).shortLabel}
                  </button>
                </div>

                {matchingEv && (
                  <div
                    id={`city-info-era-event-${idx}`}
                    className="flex items-center justify-between gap-1 mt-1 pt-1 border-t border-[#856b49]/30 text-[11px] text-[#574430]"
                  >
                    <span className="italic truncate">{matchingEv.title}</span>
                    {matchingEv.wikipediaUrl && (
                      <a
                        href={matchingEv.wikipediaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 text-[#1f4b66] font-semibold hover:underline shrink-0"
                      >
                        <span>Wiki</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
