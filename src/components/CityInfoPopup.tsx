"use client";

import React, { useMemo } from "react";
import { Anchor, ExternalLink, Landmark, MapPin, X } from "lucide-react";
import {
  formatAtlasDate,
  formatShortAtlasDate,
  getCityDisplayName,
} from "@/lib/geography";
import { WorldCity } from "@/lib/types";
import { WorldModel } from "@/lib/worldModel";

interface CityInfoPopupProps {
  city: WorldCity;
  world: WorldModel;
  displayedJdn: number;
  onSelectCountry: (polityId: number) => void;
  onInspectJdn: (jdn: number) => void;
  onClose: () => void;
}

export default function CityInfoPopup({
  city,
  world,
  displayedJdn,
  onSelectCountry,
  onInspectJdn,
  onClose,
}: CityInfoPopupProps) {
  const curPolityId = world.getCityOwnerAt(city.id, displayedJdn);
  const curPolity = curPolityId > 0 ? world.polities[curPolityId] : null;
  const displayCityName = getCityDisplayName(city, displayedJdn);
  const region = world.regions[city.regionId];

  const sovereigntyEras = useMemo(() => {
    return world.getCitySovereigntyHistory(city.id);
  }, [world, city.id]);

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
          Belongs to Land ({formatAtlasDate(displayedJdn)})
        </div>
        <div className="flex items-center justify-between gap-2 mt-1">
          {curPolity ? (
            <>
              <button
                id="city-info-realm-name-button"
                type="button"
                onClick={() => onSelectCountry(curPolity.id)}
                className="flex items-center gap-2 text-left hover:underline cursor-pointer"
              >
                <span
                  className="w-3 h-3 border border-[#23170e] shrink-0"
                  style={{ backgroundColor: curPolity.color || "#8c7a5b" }}
                />
                <span className="font-serif-atlas text-lg font-bold text-[#23170e]">
                  {curPolity.name}
                </span>
              </button>
              <button
                id="city-info-realm-inspect-button"
                type="button"
                onClick={() => onSelectCountry(curPolity.id)}
                className="atlas-btn px-2 py-0.5 text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Landmark className="w-3 h-3" />
                <span>Realm</span>
              </button>
            </>
          ) : (
            <span className="font-serif-atlas text-base italic text-[#574430]">
              Unclaimed / Stateless Territory
            </span>
          )}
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
              ? `${sovereigntyEras.length - 1} transitions`
              : "unchanged"}
          </span>
        </div>

        <div id="city-info-sovereignty-list" className="space-y-1.5">
          {sovereigntyEras.map((era, idx) => {
            const pol = era.polityId > 0 ? world.polities[era.polityId] : null;
            const isCurrent =
              displayedJdn >= era.startJdn && displayedJdn <= era.endJdn;
            const matchingEv =
              era.eventId != null
                ? world.eventsById.get(era.eventId) ?? null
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
                    onClick={() => onInspectJdn(era.startJdn)}
                    className="flex items-center gap-2 min-w-0 text-left hover:underline cursor-pointer"
                  >
                    <span
                      className="w-2.5 h-2.5 border border-[#23170e] shrink-0"
                      style={{ backgroundColor: pol?.color || "#d8ccb0" }}
                    />
                    <span className="font-bold text-[#23170e] truncate">
                      {pol ? pol.name : "Unclaimed Land"}
                    </span>
                  </button>
                  <button
                    id={`city-info-era-dates-button-${idx}`}
                    type="button"
                    onClick={() => onInspectJdn(era.startJdn)}
                    className="font-mono text-[10px] text-[#574430] hover:text-[#8b261d] shrink-0 cursor-pointer"
                  >
                    {formatShortAtlasDate(era.startJdn)} –{" "}
                    {formatShortAtlasDate(era.endJdn)}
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
