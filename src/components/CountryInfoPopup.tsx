"use client";

import React, { useMemo } from "react";
import { BookOpen, ExternalLink, Landmark, MapPin, X } from "lucide-react";
import {
  formatAtlasDate,
  formatShortAtlasDate,
  getCityDisplayName,
} from "@/lib/geography";
import { WorldCity, WorldPolity } from "@/lib/types";
import { WorldModel } from "@/lib/worldModel";

interface CountryInfoPopupProps {
  polity: WorldPolity;
  world: WorldModel;
  displayedJdn: number;
  onSelectCity: (city: WorldCity) => void;
  onInspectJdn: (jdn: number) => void;
  onClose: () => void;
}

export default function CountryInfoPopup({
  polity,
  world,
  displayedJdn,
  onSelectCity,
  onInspectJdn,
  onClose,
}: CountryInfoPopupProps) {
  const countryCities = useMemo(() => {
    return world.getPolityCitiesAt(polity.id, displayedJdn);
  }, [world, polity.id, displayedJdn]);

  const countryEvents = useMemo(() => {
    return world.getPolityEvents(polity.id);
  }, [world, polity.id]);

  return (
    <div
      id="country-info-popup"
      className="pointer-events-auto fixed top-20 right-5 z-30 w-84 sm:w-96 atlas-paper p-4 max-h-[calc(100vh-12rem)] flex flex-col"
    >
      {/* Header */}
      <div
        id="country-info-header"
        className="flex items-start justify-between gap-2 border-b border-[#856b49]/60 pb-2.5 mb-3"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-widest text-[#7a644b] font-bold">
            <Landmark className="w-3.5 h-3.5 text-[#8b261d] shrink-0" />
            <span>Sovereign Realm · {formatAtlasDate(displayedJdn)}</span>
          </div>
          <div className="flex items-center gap-2 mt-1">
            <span
              className="w-3.5 h-3.5 border border-[#23170e] shrink-0"
              style={{ backgroundColor: polity.color || "#8c7a5b" }}
            />
            <h3 className="font-serif-atlas text-2xl font-bold text-[#23170e] leading-tight truncate">
              {polity.name}
            </h3>
          </div>
        </div>
        <button
          id="country-info-close-button"
          onClick={onClose}
          className="atlas-btn p-1 cursor-pointer shrink-0"
          aria-label="Close country overview"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Wikipedia Historical Overview + Link */}
      <div
        id="country-info-overview"
        className="bg-[#faf5e8] border border-[#856b49]/60 p-3 mb-3"
      >
        <p className="text-xs text-[#23170e] leading-relaxed">
          {polity.summary ||
            `${polity.name} tracked across historical border revisions.`}
        </p>
        {polity.wikipediaUrl && (
          <a
            id="country-info-wiki-link"
            href={polity.wikipediaUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 mt-2 text-xs font-bold text-[#1f4b66] hover:underline"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Read Historical Entry on Wikipedia</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>

      {/* Lifespan Summary */}
      {polity.firstJdn !== null && polity.lastJdn !== null && (
        <div
          id="country-info-lifespan"
          className="text-[11px] text-[#574430] mb-2.5"
        >
          <span className="font-bold text-[#23170e]">Existence on Map: </span>
          {formatShortAtlasDate(polity.firstJdn)} –{" "}
          {formatShortAtlasDate(polity.lastJdn)}
          {polity.qid && (
            <span className="ml-2 font-mono text-[10px] text-[#7a644b]">
              ({polity.qid})
            </span>
          )}
        </div>
      )}

      {/* Scrollable Sections: Cities List + Border Events */}
      <div
        id="country-info-sections"
        className="flex-1 overflow-y-auto space-y-3 pr-1"
      >
        {/* Cities in Country */}
        <div id="country-info-cities-section">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#574430] font-bold mb-1.5">
            <span>
              Cities in {polity.name} ({countryCities.length})
            </span>
            <span className="text-[10px] font-normal italic lowercase text-[#7a644b]">
              click to inspect city
            </span>
          </div>
          {countryCities.length === 0 ? (
            <div className="text-xs italic text-[#7a644b] py-1">
              No mapped cities held on {formatAtlasDate(displayedJdn)}.
            </div>
          ) : (
            <div
              id="country-info-cities-list"
              className="grid grid-cols-2 gap-1 max-h-40 overflow-y-auto pr-0.5"
            >
              {countryCities.map((c) => (
                <button
                  key={c.id}
                  id={`country-info-city-button-${c.id}`}
                  data-component="country-info-city-button"
                  type="button"
                  onClick={() => onSelectCity(c)}
                  className="flex items-center gap-1.5 px-2 py-1 bg-[#f6eed9] hover:bg-[#e3d0a4] border border-[#856b49]/55 text-left text-xs text-[#23170e] cursor-pointer truncate"
                >
                  <MapPin className="w-3 h-3 text-[#23170e] shrink-0" />
                  <span className="truncate font-medium">
                    {getCityDisplayName(c, displayedJdn)}
                  </span>
                  {c.isPort && (
                    <span className="ml-auto text-[9px] uppercase text-[#1f4b66] font-bold shrink-0">
                      Port
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Wars, Occupations & Treaties Changing Borders */}
        {countryEvents.length > 0 && (
          <div id="country-info-events-section">
            <div className="text-[11px] uppercase tracking-wider text-[#574430] font-bold mb-1.5">
              Wars, Treaties & Border Shifts ({countryEvents.length})
            </div>
            <div id="country-info-events-list" className="space-y-1.5">
              {countryEvents.map((ev) => (
                <div
                  key={ev.id}
                  id={`country-info-event-${ev.id}`}
                  data-component="country-info-event"
                  className="bg-[#f6eed9]/90 border border-[#856b49]/55 p-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      id={`country-info-event-button-${ev.id}`}
                      type="button"
                      onClick={() => onInspectJdn(ev.jdn)}
                      className="font-bold text-[#8b261d] hover:underline text-left cursor-pointer"
                    >
                      {formatAtlasDate(ev.jdn)} — {ev.title}
                    </button>
                    {ev.wikipediaUrl && (
                      <a
                        href={ev.wikipediaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#1f4b66] hover:text-[#23170e] shrink-0"
                        title="Open event on Wikipedia"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                  {ev.summary && (
                    <p className="text-[11px] text-[#574430] mt-0.5 line-clamp-2 leading-snug">
                      {ev.summary}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
