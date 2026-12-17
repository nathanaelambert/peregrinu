"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Anchor,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  MapPin,
  X,
} from "lucide-react";
import { formatAtlasDate, getCityDisplayName } from "@/lib/geography";
import { WorldCity } from "@/lib/types";
import { WorldModel } from "@/lib/worldModel";

interface CityInfoPopupProps {
  city: WorldCity;
  world: WorldModel;
  displayedJdn: number;
  /** Round start date JDN: events strictly prior to this date are completely hidden */
  roundStartJdn: number;
  /** Player's current date JDN: events between roundStartJdn and currentDateJdn are grayed out & disabled */
  currentDateJdn: number;
  onHoverEventJdn: (jdn: number | null) => void;
  onSelectCountry: (polityId: number) => void;
  onClose: () => void;
}

export default function CityInfoPopup({
  city,
  world,
  displayedJdn,
  roundStartJdn,
  currentDateJdn,
  onHoverEventJdn,
  onSelectCountry,
  onClose,
}: CityInfoPopupProps) {
  const [expandedEventId, setExpandedEventId] = useState<number | null>(null);

  useEffect(() => {
    setExpandedEventId(null);
    onHoverEventJdn(null);
    return () => {
      onHoverEventJdn(null);
    };
  }, [city.id, onHoverEventJdn]);

  const displayCityName = getCityDisplayName(city, displayedJdn);
  const region = world.regions[city.regionId];

  const cityEvents = useMemo(() => {
    return world
      .getCityBorderEvents(city.id)
      .filter((item) => item.event.jdn >= roundStartJdn);
  }, [world, city.id, roundStartJdn]);

  const latLabel = `${Math.abs(city.lat).toFixed(2)}° ${city.lat >= 0 ? "N" : "S"}`;
  const lngLabel = `${Math.abs(city.lng).toFixed(2)}° ${city.lng >= 0 ? "E" : "W"}`;

  return (
    <div
      id="city-info-popup"
      className="pointer-events-auto fixed top-20 right-4 sm:right-5 z-30 w-[min(23rem,calc(100vw-2rem))] atlas-paper p-4 max-h-[calc(100dvh-6.5rem)] flex flex-col"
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
            <span className="font-mono">
              {latLabel}, {lngLabel}
            </span>
          </div>
          <h3 className="font-serif-atlas text-2xl font-bold text-[#23170e] leading-tight mt-0.5">
            {displayCityName}
          </h3>
          {displayCityName !== city.name && (
            <div className="text-[11px] italic text-[#7a644b]">
              Modern name: {city.name}
            </div>
          )}
          {region && (
            <div className="text-[10px] text-[#7a644b] mt-0.5">
              Region: {region.name}
            </div>
          )}
        </div>
        <button
          id="city-info-close-button"
          onClick={() => {
            onHoverEventJdn(null);
            onClose();
          }}
          className="atlas-btn p-1 cursor-pointer"
          aria-label="Close city popup"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Wars, Treaties & Border Shifts involving this city */}
      <div
        id="city-info-events-section"
        className="flex-1 overflow-y-auto pr-1"
      >
        <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#574430] font-bold mb-1.5">
          <span>Wars, Treaties & Border Shifts ({cityEvents.length})</span>
          <span className="text-[10px] font-normal italic lowercase text-[#7a644b]">
            click details
          </span>
        </div>

        {cityEvents.length === 0 ? (
          <div className="text-xs italic text-[#7a644b] py-1">
            No border shifts involving {displayCityName} from this date onward.
          </div>
        ) : (
          <div id="city-info-events-list" className="space-y-1.5">
            {cityEvents.map(({ event: ev, oldPolityId, newPolityId }) => {
              const isPastInRound = ev.jdn <= currentDateJdn;
              const isExpanded = !isPastInRound && expandedEventId === ev.id;
              const oldPol = oldPolityId > 0 ? world.polities[oldPolityId] : null;
              const newPol = newPolityId > 0 ? world.polities[newPolityId] : null;

              return (
                <div
                  key={ev.id}
                  id={`city-info-event-${ev.id}`}
                  data-component="city-info-event"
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
                      id={`city-info-event-button-${ev.id}`}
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
                      id={`city-info-event-details-${ev.id}`}
                      className="mt-2 pt-2 border-t border-[#856b49]/40 space-y-1.5"
                    >
                      {ev.summary && (
                        <p className="text-[11px] text-[#574430] leading-snug">
                          {ev.summary}
                        </p>
                      )}

                      {/* Exiting country (down red arrow) */}
                      <button
                        type="button"
                        data-component="city-event-exiting-country"
                        disabled={!oldPol}
                        onClick={() => {
                          if (oldPol) {
                            onHoverEventJdn(null);
                            onSelectCountry(oldPol.id);
                          }
                        }}
                        className={`w-full flex items-center gap-1.5 px-2 py-1 bg-[#8b261d]/10 border border-[#8b261d]/35 text-left text-[11px] text-[#23170e] ${
                          oldPol
                            ? "hover:bg-[#8b261d]/20 cursor-pointer"
                            : "cursor-default"
                        }`}
                      >
                        <ArrowDown className="w-3.5 h-3.5 text-[#8b261d] shrink-0" />
                        <span
                          className="w-2.5 h-2.5 border border-[#23170e] shrink-0"
                          style={{
                            backgroundColor: oldPol?.color || "#d8ccb0",
                          }}
                        />
                        <span className="font-semibold truncate">
                          {oldPol ? oldPol.name : "Unclaimed Land"}
                        </span>
                        <span className="ml-auto text-[9px] uppercase font-bold text-[#8b261d] shrink-0">
                          Exiting
                        </span>
                      </button>

                      {/* Incoming country (green up arrow) */}
                      <button
                        type="button"
                        data-component="city-event-incoming-country"
                        disabled={!newPol}
                        onClick={() => {
                          if (newPol) {
                            onHoverEventJdn(null);
                            onSelectCountry(newPol.id);
                          }
                        }}
                        className={`w-full flex items-center gap-1.5 px-2 py-1 bg-[#2e5938]/10 border border-[#2e5938]/35 text-left text-[11px] text-[#23170e] ${
                          newPol
                            ? "hover:bg-[#2e5938]/20 cursor-pointer"
                            : "cursor-default"
                        }`}
                      >
                        <ArrowUp className="w-3.5 h-3.5 text-[#2e5938] shrink-0" />
                        <span
                          className="w-2.5 h-2.5 border border-[#23170e] shrink-0"
                          style={{
                            backgroundColor: newPol?.color || "#d8ccb0",
                          }}
                        />
                        <span className="font-semibold truncate">
                          {newPol ? newPol.name : "Unclaimed Land"}
                        </span>
                        <span className="ml-auto text-[9px] uppercase font-bold text-[#2e5938] shrink-0">
                          Incoming
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
