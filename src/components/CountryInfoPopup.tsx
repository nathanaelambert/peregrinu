"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Landmark,
  X,
} from "lucide-react";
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
  /** Round start date JDN: events strictly prior to this date are completely hidden */
  roundStartJdn: number;
  /** Player's current date JDN: events between roundStartJdn and currentDateJdn are grayed out & disabled */
  currentDateJdn: number;
  onHoverEventJdn: (jdn: number | null) => void;
  onFocusCity: (city: WorldCity) => void;
  onClose: () => void;
}

export default function CountryInfoPopup({
  polity,
  world,
  displayedJdn,
  roundStartJdn,
  currentDateJdn,
  onHoverEventJdn,
  onFocusCity,
  onClose,
}: CountryInfoPopupProps) {
  const [expandedEventId, setExpandedEventId] = useState<number | null>(null);

  // Reset expansion and hover preview whenever polity changes or popup unmounts
  useEffect(() => {
    setExpandedEventId(null);
    onHoverEventJdn(null);
    return () => {
      onHoverEventJdn(null);
    };
  }, [polity.id, onHoverEventJdn]);

  const countryEvents = useMemo(() => {
    return world
      .getPolityEvents(polity.id)
      .filter((ev) => ev.jdn >= roundStartJdn);
  }, [world, polity.id, roundStartJdn]);

  const expandedCityChanges = useMemo(() => {
    if (expandedEventId === null) return null;
    return world.getPolityEventCityChanges(polity.id, expandedEventId);
  }, [world, polity.id, expandedEventId]);

  return (
    <div
      id="country-info-popup"
      className="pointer-events-auto fixed top-20 right-4 sm:right-5 z-30 w-[min(24rem,calc(100vw-2rem))] atlas-paper p-4 max-h-[calc(100dvh-6.5rem)] flex flex-col"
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
          onClick={() => {
            onHoverEventJdn(null);
            onClose();
          }}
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

      {/* Scrollable Section: Wars, Treaties & Border Shifts (Hover = world border preview, Click = expand gained/lost cities) */}
      <div
        id="country-info-sections"
        className="flex-1 overflow-y-auto pr-1"
      >
        <div id="country-info-events-section">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#574430] font-bold mb-1.5">
            <span>
              Wars, Treaties & Border Shifts ({countryEvents.length})
            </span>
            <span className="text-[10px] font-normal italic lowercase text-[#7a644b]">
              hover preview · click details
            </span>
          </div>

          {countryEvents.length === 0 ? (
            <div className="text-xs italic text-[#7a644b] py-1">
              No border shifts from this date onward.
            </div>
          ) : (
            <div id="country-info-events-list" className="space-y-1.5">
              {countryEvents.map((ev) => {
                const isPastInRound = ev.jdn <= currentDateJdn;
                const isExpanded = !isPastInRound && expandedEventId === ev.id;

                return (
                  <div
                    key={ev.id}
                    id={`country-info-event-${ev.id}`}
                    data-component="country-info-event"
                    data-event-jdn={ev.jdn}
                    data-past={isPastInRound ? "true" : "false"}
                    data-expanded={isExpanded ? "true" : "false"}
                    onMouseEnter={() => {
                      if (!isPastInRound) onHoverEventJdn(ev.jdn);
                    }}
                    onMouseLeave={() => {
                      if (!isPastInRound) onHoverEventJdn(null);
                    }}
                    className={`border p-2 text-xs transition ${
                      isPastInRound
                        ? "bg-[#e7dec7]/65 border-[#856b49]/35 opacity-55"
                        : isExpanded
                          ? "bg-[#ebdcb9] border-2 border-[#6e5638]"
                          : "bg-[#f6eed9]/90 border-[#856b49]/55 hover:border-[#59432a]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        id={`country-info-event-button-${ev.id}`}
                        type="button"
                        disabled={isPastInRound}
                        onClick={() => {
                          if (isPastInRound) return;
                          setExpandedEventId((prev) =>
                            prev === ev.id ? null : ev.id
                          );
                        }}
                        className={`flex items-start gap-1.5 text-left flex-1 min-w-0 ${
                          isPastInRound
                            ? "text-[#7a644b] cursor-not-allowed"
                            : "text-[#8b261d] cursor-pointer"
                        }`}
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        )}
                        <span className="font-bold leading-snug">
                          {formatAtlasDate(ev.jdn)} — {ev.title}
                        </span>
                      </button>
                      {ev.wikipediaUrl && !isPastInRound && (
                        <a
                          href={ev.wikipediaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-[#1f4b66] hover:text-[#23170e] shrink-0 mt-0.5"
                          title="Open event on Wikipedia"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>

                    {isExpanded && (
                      <div
                        id={`country-info-event-details-${ev.id}`}
                        className="mt-2 pt-2 border-t border-[#856b49]/40 space-y-2"
                      >
                        {ev.summary && (
                          <p className="text-[11px] text-[#574430] leading-snug">
                            {ev.summary}
                          </p>
                        )}

                        {expandedCityChanges &&
                        (expandedCityChanges.gained.length > 0 ||
                          expandedCityChanges.lost.length > 0) ? (
                          <div className="space-y-1">
                            {expandedCityChanges.gained.map((c) => (
                              <button
                                key={`gain-${c.id}`}
                                type="button"
                                data-component="country-event-gained-city"
                                onClick={() => onFocusCity(c)}
                                className="w-full flex items-center gap-1.5 px-2 py-1 bg-[#2e5938]/10 hover:bg-[#2e5938]/20 border border-[#2e5938]/35 text-left text-[11px] text-[#23170e] cursor-pointer"
                                title="Click to zoom to city"
                              >
                                <ArrowUp className="w-3.5 h-3.5 text-[#2e5938] shrink-0" />
                                <span className="font-semibold truncate">
                                  {getCityDisplayName(c, ev.jdn)}
                                </span>
                                <span className="ml-auto text-[9px] uppercase font-bold text-[#2e5938] shrink-0">
                                  Gained
                                </span>
                              </button>
                            ))}
                            {expandedCityChanges.lost.map((c) => (
                              <button
                                key={`loss-${c.id}`}
                                type="button"
                                data-component="country-event-lost-city"
                                onClick={() => onFocusCity(c)}
                                className="w-full flex items-center gap-1.5 px-2 py-1 bg-[#8b261d]/10 hover:bg-[#8b261d]/20 border border-[#8b261d]/35 text-left text-[11px] text-[#23170e] cursor-pointer"
                                title="Click to zoom to city"
                              >
                                <ArrowDown className="w-3.5 h-3.5 text-[#8b261d] shrink-0" />
                                <span className="font-semibold truncate">
                                  {getCityDisplayName(c, ev.jdn)}
                                </span>
                                <span className="ml-auto text-[9px] uppercase font-bold text-[#8b261d] shrink-0">
                                  Lost
                                </span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="text-[11px] italic text-[#7a644b]">
                            No mapped cities transferred in this event.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
