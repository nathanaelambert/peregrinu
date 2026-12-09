"use client";

import React, { useMemo } from "react";
import { ExternalLink, History, RotateCcw } from "lucide-react";
import { tickToDateInfo, TOTAL_TICKS } from "@/lib/geography";
import { WorldMetaData } from "@/lib/solver";
import {
  HistoricalCity,
  HistoricalEventRecord,
  KingdomMeta,
} from "@/lib/types";

interface TimelineBarProps {
  meta: WorldMetaData;
  displayedTick: number;
  journeyTick: number;
  isScoutingTimeline: boolean;
  isPlaying: boolean;
  selectedCity: HistoricalCity | null;
  selectedCountry: KingdomMeta | null;
  onScrubTimeline: (tick: number) => void;
  onReturnToTravelerTick: () => void;
}

export default function TimelineBar({
  meta,
  displayedTick,
  journeyTick,
  isScoutingTimeline,
  isPlaying,
  selectedCity,
  selectedCountry,
  onScrubTimeline,
  onReturnToTravelerTick,
}: TimelineBarProps) {
  const dateInfo = tickToDateInfo(displayedTick);
  const travelerDateInfo = tickToDateInfo(journeyTick);

  // Selected City sovereignty transitions
  const cityTransitionMarkers = useMemo(() => {
    if (!selectedCity) return [];
    const list: {
      tick: number;
      label: string;
      wikiUrl?: string;
    }[] = [];
    for (let i = 1; i < selectedCity.runs.length; i++) {
      const prev = selectedCity.runs[i - 1];
      const cur = selectedCity.runs[i];
      if (cur.k !== prev.k) {
        const fromName = meta.kingdoms[prev.k]?.name || prev.k;
        const toName = meta.kingdoms[cur.k]?.name || cur.k;
        const ev = meta.events.find(
          (e) =>
            Math.abs(e.tick - cur.s) <= 1 &&
            (e.countries.includes(cur.k) || e.countries.includes(prev.k))
        );
        list.push({
          tick: cur.s,
          label: `${tickToDateInfo(cur.s).label}: ${fromName} → ${toName}${ev ? ` (${ev.title})` : ""}`,
          wikiUrl: ev?.wikipediaUrl,
        });
      }
    }
    return list;
  }, [selectedCity, meta]);

  // Selected Country border-change / creation / disappearance events!
  const countryEventMarkers = useMemo<HistoricalEventRecord[]>(() => {
    if (!selectedCountry) return [];
    return (selectedCountry.eventIds || [])
      .map((id) => meta.events[id])
      .filter(Boolean)
      .sort((a, b) => a.tick - b.tick);
  }, [selectedCountry, meta.events]);

  // Nearby historical war/treaty event for displayedTick
  const activeEvent = useMemo(() => {
    if (selectedCountry) {
      const exact = countryEventMarkers.find(
        (ev) => Math.abs(ev.tick - displayedTick) <= 2
      );
      if (exact) return exact;
    }
    return meta.events.find(
      (ev) =>
        (ev.kind === "war" || ev.kind === "treaty") &&
        Math.abs(ev.tick - displayedTick) <= 1
    );
  }, [selectedCountry, countryEventMarkers, meta.events, displayedTick]);

  return (
    <div
      id="timeline-bar"
      className="pointer-events-auto w-full max-w-6xl mx-auto px-4 pb-3"
    >
      <div id="timeline-bar-panel" className="atlas-paper px-4 py-2.5">
        {/* Scout Banner when viewing past/future borders */}
        {isPlaying && isScoutingTimeline && (
          <div
            id="timeline-scout-banner"
            className="flex flex-wrap items-center justify-between gap-2 bg-[#8b261d]/12 border border-[#8b261d]/50 px-3 py-1 mb-2 text-xs"
          >
            <div className="flex items-center gap-2 text-[#6e1710] font-semibold">
              <History className="w-3.5 h-3.5 shrink-0" />
              <span>
                Inspecting Historical Borders:{" "}
                <strong>{dateInfo.label}</strong> (Traveler is at{" "}
                <strong>{travelerDateInfo.label}</strong>)
              </span>
            </div>
            <button
              id="timeline-return-to-traveler-button"
              onClick={onReturnToTravelerTick}
              className="atlas-btn px-2.5 py-0.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Return to {travelerDateInfo.shortLabel}</span>
            </button>
          </div>
        )}

        {/* Top Row: Date + Contextual Event / City or Country Timeline Strip */}
        <div
          id="timeline-header-row"
          className="flex flex-wrap items-center justify-between gap-2 mb-1.5"
        >
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div
              id="timeline-date-badge"
              className="border border-[#59432a] bg-[#e6d6b0] px-3 py-0.5 shrink-0"
            >
              <span className="font-serif-atlas text-lg font-bold text-[#23170e]">
                {dateInfo.label}
              </span>
            </div>

            {selectedCity && cityTransitionMarkers.length > 0 && (
              <div
                id="timeline-city-shifts-strip"
                className="flex flex-wrap items-center gap-1.5 text-xs"
              >
                <span className="font-bold text-[#574430]">
                  {selectedCity.name} shifts:
                </span>
                {cityTransitionMarkers.slice(0, 5).map((m, i) => (
                  <button
                    key={i}
                    id={`timeline-city-shift-chip-${i}`}
                    data-component="timeline-city-shift-chip"
                    type="button"
                    onClick={() => onScrubTimeline(m.tick)}
                    className="px-2 py-0.5 border border-[#8b261d] bg-[#8b261d]/15 hover:bg-[#8b261d]/25 text-[#6e1710] font-semibold text-[11px] cursor-pointer"
                    title={m.label}
                  >
                    {tickToDateInfo(m.tick).shortLabel}
                  </button>
                ))}
              </div>
            )}

            {selectedCountry && countryEventMarkers.length > 0 && (
              <div
                id="timeline-country-events-strip"
                className="flex flex-wrap items-center gap-1.5 text-xs overflow-x-auto max-w-2xl"
              >
                <span className="font-bold text-[#1f4b66] shrink-0">
                  {selectedCountry.name} events:
                </span>
                {countryEventMarkers.slice(0, 6).map((ev) => (
                  <button
                    key={ev.id}
                    id={`timeline-country-event-chip-${ev.id}`}
                    data-component="timeline-country-event-chip"
                    type="button"
                    onClick={() => onScrubTimeline(ev.tick)}
                    className={`px-2 py-0.5 border text-[11px] font-semibold cursor-pointer shrink-0 ${
                      ev.kind === "created"
                        ? "border-[#2e5938] bg-[#2e5938]/15 text-[#2e5938]"
                        : ev.kind === "disappeared"
                          ? "border-[#8b261d] bg-[#8b261d]/20 text-[#6e1710]"
                          : "border-[#1f4b66] bg-[#1f4b66]/15 text-[#1f4b66]"
                    }`}
                    title={`${tickToDateInfo(ev.tick).label}: ${ev.title}`}
                  >
                    {tickToDateInfo(ev.tick).shortLabel}
                  </button>
                ))}
              </div>
            )}

            {!selectedCity && !selectedCountry && activeEvent && (
              <div
                id="timeline-active-event-banner"
                className="hidden md:flex items-center gap-2 text-xs text-[#574430] min-w-0"
              >
                <span className="font-bold text-[#23170e] shrink-0">
                  {activeEvent.title}:
                </span>
                <span className="italic truncate max-w-md">
                  {activeEvent.summary}
                </span>
                {activeEvent.wikipediaUrl && (
                  <a
                    id="timeline-active-event-wiki-link"
                    href={activeEvent.wikipediaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-[#1f4b66] font-bold hover:underline shrink-0"
                  >
                    <span>Wikipedia</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Timeline Slider + Markers */}
        <div id="timeline-slider-track" className="relative pt-2 pb-0.5">
          {isPlaying && (
            <div
              id="timeline-traveler-tick-marker"
              className="pointer-events-none absolute top-0 w-0.5 h-5 bg-[#2e5938] z-10"
              style={{
                left: `${(journeyTick / (TOTAL_TICKS - 1)) * 100}%`,
              }}
              title={`Traveler's Current Date: ${travelerDateInfo.label}`}
            />
          )}

          {/* Selected City Country-Change Flags */}
          {cityTransitionMarkers.map((m, idx) => (
            <button
              key={`c-${idx}`}
              id={`timeline-city-shift-marker-${idx}`}
              data-component="timeline-city-shift-marker"
              type="button"
              onClick={() => onScrubTimeline(m.tick)}
              className="absolute -top-0.5 w-2 h-5 -ml-1 bg-[#8b261d] border border-[#f6eed9] z-20 cursor-pointer hover:scale-125 transition-transform"
              style={{ left: `${(m.tick / (TOTAL_TICKS - 1)) * 100}%` }}
              title={m.label}
            />
          ))}

          {/* Selected Country Border-Change / Creation / Disappearance Flags */}
          {countryEventMarkers.map((ev) => (
            <button
              key={`k-${ev.id}`}
              id={`timeline-country-event-marker-${ev.id}`}
              data-component="timeline-country-event-marker"
              type="button"
              onClick={() => onScrubTimeline(ev.tick)}
              className={`absolute -top-0.5 w-2 h-5 -ml-1 border border-[#f6eed9] z-20 cursor-pointer hover:scale-125 transition-transform ${
                ev.kind === "created"
                  ? "bg-[#2e5938]"
                  : ev.kind === "disappeared"
                    ? "bg-[#8b261d]"
                    : "bg-[#1f4b66]"
              }`}
              style={{ left: `${(ev.tick / (TOTAL_TICKS - 1)) * 100}%` }}
              title={`${tickToDateInfo(ev.tick).label} — ${ev.title}`}
            />
          ))}

          <input
            id="timeline-range-slider"
            type="range"
            min={0}
            max={TOTAL_TICKS - 1}
            value={displayedTick}
            onChange={(e) => onScrubTimeline(Number(e.target.value))}
            className="w-full accent-[#8b261d] h-2 bg-[#d7c49b] cursor-pointer"
          />

          <div
            id="timeline-year-labels"
            className="flex justify-between text-[11px] text-[#574430] font-serif-atlas font-semibold mt-0.5 px-0.5"
          >
            <span>1886</span>
            <span>1905</span>
            <span>1914</span>
            <span>1922</span>
            <span>1939</span>
            <span>1947</span>
            <span>1960</span>
            <span>1975</span>
            <span>1991</span>
            <span>2005</span>
            <span>2019</span>
          </div>
        </div>
      </div>
    </div>
  );
}
