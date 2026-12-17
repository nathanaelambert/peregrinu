"use client";

import React, { useState } from "react";
import {
  Award,
  ChevronLeft,
  ChevronRight,
  Compass,
  Hourglass,
  RotateCcw,
  Ship,
  Square,
  Trophy,
} from "lucide-react";
import { normalizeChronicleEntries } from "@/lib/chronicleFormat";
import {
  daysToTimePoints,
  daysToYears,
  formatAtlasDate,
  getCityDisplayName,
} from "@/lib/geography";
import { ChronicleEntry, RoomState, RoundSpec } from "@/lib/types";
import { WorldModel } from "@/lib/worldModel";

interface RevealOverlayProps {
  room: RoomState;
  world: WorldModel;
  playerId: string;
  roundSpec: RoundSpec;
  isCinematicPlaying: boolean;
  isOptimalIntroPlaying?: boolean;
  isReplayPaused?: boolean;
  displayedJdn: number;
  currentPolityId: number;
  replayingPathLabel: string;
  selectedPathId: string | null;
  activeChronicleIndex: number | null;
  onClickChronicleEntry: (entry: ChronicleEntry, index: number) => void;
  onExitReplayToAllRoutes: () => void;
  onRematch: () => void;
  onExitToMenu: () => void;
}

export default function RevealOverlay({
  room,
  world,
  playerId,
  roundSpec,
  isCinematicPlaying,
  isOptimalIntroPlaying = false,
  isReplayPaused = false,
  displayedJdn,
  currentPolityId,
  replayingPathLabel,
  selectedPathId,
  activeChronicleIndex,
  onClickChronicleEntry,
  onExitReplayToAllRoutes,
  onRematch,
  onExitToMenu,
}: RevealOverlayProps) {
  const [isFolded, setIsFolded] = useState(false);
  const isHost = Boolean(
    room.players.find((p) => p.id === playerId)?.isHost
  );
  const startCity = world.cities[roundSpec.startCityId];
  const destCity = world.cities[roundSpec.destCityId];
  const startName = startCity
    ? getCityDisplayName(startCity, roundSpec.startJdn)
    : "Start";
  const destName = destCity
    ? getCityDisplayName(destCity, displayedJdn)
    : "Destination";

  const roundSubsObj = room.submissions[room.currentRound] || {};
  const inspectedPlayerSub =
    selectedPathId && selectedPathId !== "best"
      ? roundSubsObj[selectedPathId]
      : null;

  if (room.status === "finished") {
    const standings = [...room.players].sort(
      (a, b) => a.totalScore - b.totalScore
    );
    const winner = standings[0];

    return (
      <div
        id="final-standings-overlay"
        className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center p-4"
      >
        <div
          id="final-standings-card"
          className="pointer-events-auto w-full max-w-2xl atlas-paper p-6 sm:p-8"
        >
          <div
            id="final-standings-header"
            className="text-center border-b-2 border-double border-[#6e5638] pb-4 mb-5"
          >
            <div className="inline-flex items-center justify-center w-12 h-12 border border-[#8b261d] bg-[#8b261d]/10 mb-2">
              <Trophy className="w-6 h-6 text-[#8b261d]" />
            </div>
            <div className="text-[11px] uppercase tracking-[0.22em] text-[#7a644b] font-bold">
              Final Ledger of the Three Expeditions
            </div>
            <h2 className="font-serif-atlas text-3xl sm:text-4xl font-bold text-[#23170e] mt-1">
              {winner ? `${winner.name} Prevails` : "Expedition Standings"}
            </h2>
            {winner && (
              <p className="text-sm text-[#574430] mt-1">
                Lowest cumulative migration score:{" "}
                <span className="text-[#8b261d] font-mono font-bold">
                  {winner.totalScore.toLocaleString()} pts
                </span>
              </p>
            )}
          </div>

          <div
            id="final-standings-list"
            className="space-y-2 max-h-64 overflow-y-auto mb-6 pr-1"
          >
            {standings.map((p, idx) => (
              <div
                key={p.id}
                id={`final-standings-player-${p.id}`}
                data-component="final-standings-player"
                className={`flex items-center justify-between px-4 py-2.5 border ${
                  idx === 0
                    ? "bg-[#e3d0a4] border-2 border-[#8b261d]"
                    : "bg-[#faf5e8] border-[#856b49]"
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="font-mono font-bold text-sm text-[#8b261d] w-5">
                    #{idx + 1}
                  </span>
                  <span
                    className="w-3 h-3 border border-[#23170e]"
                    style={{ backgroundColor: p.color }}
                  />
                  <span className="font-bold text-[#23170e]">
                    {p.name}
                    {p.id === playerId ? " (You)" : ""}
                  </span>
                </div>
                <div className="flex items-center gap-4 text-xs font-mono">
                  <span className="text-[#574430] hidden sm:inline">
                    I: {p.roundScores[0]?.toLocaleString() ?? "-"} · II:{" "}
                    {p.roundScores[1]?.toLocaleString() ?? "-"} · III:{" "}
                    {p.roundScores[2]?.toLocaleString() ?? "-"}
                  </span>
                  <span className="text-sm font-bold text-[#8b261d]">
                    {p.totalScore.toLocaleString()} pts
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div
            id="final-standings-actions"
            className="flex items-center justify-between gap-3"
          >
            <button
              id="final-exit-menu-button"
              onClick={onExitToMenu}
              className="atlas-btn px-4 py-2 text-xs font-bold uppercase tracking-wider cursor-pointer"
            >
              Return to Title Atlas
            </button>
            {isHost && (
              <button
                id="final-rematch-button"
                onClick={onRematch}
                className="atlas-btn-primary px-5 py-2.5 text-sm font-serif-atlas font-bold uppercase tracking-wider flex items-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Commence New Match</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  /* Sleek non-blocking header bar while replaying any route (synced live with replay date & realm!) */
  if (isCinematicPlaying) {
    const replayPolity =
      currentPolityId > 0 ? world.polities[currentPolityId] : null;
    return (
      <div
        id="replay-hud-bar"
        className="pointer-events-none fixed inset-x-0 top-4 z-30 flex justify-center px-4"
      >
        <div
          id="replay-hud-panel"
          className="pointer-events-auto atlas-paper px-4 py-2 flex items-center gap-4 shadow-md"
        >
          <div id="replay-hud-route-title">
            <div className="text-[10px] uppercase tracking-[0.18em] text-[#8b261d] font-bold">
              Round {room.currentRound} · Expedition Replay
              {isReplayPaused ? " (Paused)" : ""}
            </div>
            <div className="font-serif-atlas text-sm font-bold text-[#23170e]">
              {replayingPathLabel} ({startName} → {destName})
            </div>
          </div>
          <div className="h-7 w-px bg-[#856b49]/50" />
          <div id="replay-hud-status" className="flex items-center gap-2 text-xs">
            <span
              id="replay-hud-date-badge"
              className="font-mono font-bold text-[#23170e] bg-[#e6d6b0] border border-[#856b49] px-2 py-0.5"
            >
              {formatAtlasDate(displayedJdn)}
            </span>
            {replayPolity && (
              <span
                id="replay-hud-realm-badge"
                className="inline-flex items-center gap-1.5 font-semibold text-[#23170e]"
              >
                <span
                  className="w-2.5 h-2.5 border border-[#23170e] shrink-0"
                  style={{
                    backgroundColor: replayPolity.color || "#8c7a5b",
                  }}
                />
                <span>{replayPolity.name}</span>
              </span>
            )}
          </div>
          {!isOptimalIntroPlaying && (
            <button
              id="replay-show-all-routes-button"
              onClick={onExitReplayToAllRoutes}
              className="atlas-btn px-2.5 py-1 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current text-[#8b261d]" />
              <span>All Routes</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const detailTitle = inspectedPlayerSub
    ? `${inspectedPlayerSub.playerName}${inspectedPlayerSub.playerId === playerId ? " (Your Route)" : ""}`
    : "Optimal Historical Route (Benchmark)";
  const detailColor = inspectedPlayerSub
    ? inspectedPlayerSub.playerId === playerId
      ? "#1f4b66"
      : inspectedPlayerSub.playerColor
    : "#9c6b19";
  const detailDays = inspectedPlayerSub
    ? inspectedPlayerSub.daysElapsed
    : roundSpec.bestPath.daysElapsed;
  const detailYears = daysToYears(detailDays);
  const detailTimePts = daysToTimePoints(detailDays);
  const detailLand = inspectedPlayerSub
    ? inspectedPlayerSub.landKm
    : roundSpec.bestPath.landKm;
  const detailSea = inspectedPlayerSub
    ? inspectedPlayerSub.seaKm
    : roundSpec.bestPath.seaKm;
  const detailPts = inspectedPlayerSub
    ? inspectedPlayerSub.totalPoints
    : roundSpec.bestPath.totalPoints;

  const rawChronicle: ChronicleEntry[] = normalizeChronicleEntries(
    inspectedPlayerSub
      ? inspectedPlayerSub.chronicle && inspectedPlayerSub.chronicle.length > 0
        ? inspectedPlayerSub.chronicle
        : inspectedPlayerSub.summarySteps.map((s, i) => {
            const pt =
              inspectedPlayerSub.path[
                Math.min(i, Math.max(0, inspectedPlayerSub.path.length - 1))
              ];
            return {
              text: s,
              jdn: pt?.jdn ?? roundSpec.startJdn,
              lat: pt?.lat ?? startCity.lat,
              lng: pt?.lng ?? startCity.lng,
              medium: pt?.medium ?? "land",
              pawnState: pt?.pawnState ?? "stagecoach",
              polityId: pt?.polityId ?? 0,
              cityId: pt?.cityId,
            };
          })
      : roundSpec.bestPath.chronicle || [],
    world
  );

  if (isFolded) {
    return (
      <button
        id="reveal-record-expand-button"
        type="button"
        onClick={() => setIsFolded(false)}
        className="pointer-events-auto fixed top-5 left-3 z-30 atlas-paper px-3 py-2 flex items-center gap-2 shadow-md hover:bg-[#ede0bf] transition cursor-pointer"
        title={`Expand ${detailTitle}`}
      >
        <span
          className="w-3 h-3 border border-[#23170e] shrink-0"
          style={{ backgroundColor: detailColor }}
        />
        <span className="font-serif-atlas text-xs font-bold text-[#23170e] whitespace-nowrap">
          {inspectedPlayerSub ? inspectedPlayerSub.playerName : "Optimal Route"}
        </span>
        <ChevronRight className="w-4 h-4 text-[#59432a] shrink-0" />
      </button>
    );
  }

  return (
    /* Left Sheet: Selected Trajectory Metrics & Interactive Chronicle (foldable to the left; never overlaps right-side popups!) */
    <div
      id="reveal-record-panel"
      className="pointer-events-auto fixed top-5 left-4 sm:left-5 z-30 w-[min(24rem,calc(100vw-2rem))] atlas-paper p-4 max-h-[calc(100dvh-13rem)] flex flex-col"
    >
      <div
        id="reveal-record-header"
        className="flex items-center justify-between gap-2 border-b border-[#856b49]/50 pb-2 mb-3"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-3.5 h-3.5 border border-[#23170e] shrink-0"
            style={{ backgroundColor: detailColor }}
          />
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-widest text-[#8b261d] font-bold">
              Round {room.currentRound} of {room.totalRounds} · {startName} →{" "}
              {destName}
            </div>
            <h4 className="font-serif-atlas font-bold text-base text-[#23170e] truncate">
              {detailTitle}
            </h4>
          </div>
        </div>
        <button
          id="reveal-record-fold-button"
          type="button"
          onClick={() => setIsFolded(true)}
          className="atlas-btn p-1.5 shrink-0 cursor-pointer"
          title="Fold panel to the left"
          aria-label="Fold expedition record panel to the left"
        >
          <ChevronLeft className="w-4 h-4 text-[#23170e]" />
        </button>
      </div>

      <div id="reveal-record-metrics" className="grid grid-cols-3 gap-2 mb-2.5">
        <div
          id="reveal-record-years-metric"
          className="bg-[#faf5e8] border border-[#856b49] p-2 text-center"
        >
          <Hourglass className="w-3.5 h-3.5 text-[#8b261d] mx-auto mb-0.5" />
          <div className="font-mono text-xs font-bold text-[#23170e]">
            {detailYears.toFixed(1)} yr
          </div>
          <div className="text-[10px] text-[#574430]">
            {Math.round(detailTimePts).toLocaleString()} pts
          </div>
        </div>
        <div
          id="reveal-record-land-metric"
          className="bg-[#faf5e8] border border-[#856b49] p-2 text-center"
        >
          <Compass className="w-3.5 h-3.5 text-[#2e5938] mx-auto mb-0.5" />
          <div className="font-mono text-xs font-bold text-[#23170e]">
            {detailLand.toLocaleString()} km
          </div>
          <div className="text-[10px] text-[#574430]">Overland</div>
        </div>
        <div
          id="reveal-record-sea-metric"
          className="bg-[#faf5e8] border border-[#856b49] p-2 text-center"
        >
          <Ship className="w-3.5 h-3.5 text-[#1f4b66] mx-auto mb-0.5" />
          <div className="font-mono text-xs font-bold text-[#23170e]">
            {detailSea.toLocaleString()} km
          </div>
          <div className="text-[10px] text-[#574430]">Maritime</div>
        </div>
      </div>

      <div
        id="reveal-record-total-score"
        className="flex items-center justify-between bg-[#e6d6b0] border border-[#6e5638] px-3 py-1.5 mb-3 text-xs"
      >
        <span className="flex items-center gap-1.5 font-bold text-[#23170e]">
          <Award className="w-4 h-4 text-[#8b261d]" />
          Total Round Score
        </span>
        <span className="font-mono text-sm font-extrabold text-[#8b261d]">
          {detailPts.toLocaleString()} pts
        </span>
      </div>

      <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#574430] mb-1.5">
        <span>Chronicle of Movements & Settlements</span>
        <span className="text-[10px] font-normal italic lowercase text-[#7a644b]">
          click any entry
        </span>
      </div>
      <div
        id="reveal-chronicle-list"
        className="flex-1 overflow-y-auto space-y-1.5 pr-1 text-xs"
      >
        {rawChronicle.length === 0 ? (
          <div className="text-[#574430] italic">No movements recorded.</div>
        ) : (
          rawChronicle.map((entry, idx) => {
            const isActive = activeChronicleIndex === idx;
            return (
              <button
                key={idx}
                id={`reveal-chronicle-entry-${idx}`}
                data-component="reveal-chronicle-entry"
                type="button"
                onClick={() => onClickChronicleEntry(entry, idx)}
                className={`w-full text-left px-2.5 py-2 border transition cursor-pointer leading-snug ${
                  isActive
                    ? "bg-[#e3d0a4] border-2 border-[#8b261d] font-semibold text-[#23170e]"
                    : "bg-[#faf5e8]/90 border-[#856b49]/60 hover:border-[#59432a] text-[#23170e]"
                }`}
                title="Click to place the globe, pawn, and timeline at this historical event"
              >
                {entry.text}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
