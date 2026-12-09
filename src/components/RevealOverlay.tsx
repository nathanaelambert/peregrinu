"use client";

import React from "react";
import {
  Award,
  Compass,
  Hourglass,
  MousePointerClick,
  Play,
  RotateCcw,
  Ship,
  Square,
  Trophy,
} from "lucide-react";
import { normalizeChronicleEntries } from "@/lib/chronicleFormat";
import { getCountryColor } from "@/lib/countryColors";
import { getKingdomDisplayName } from "@/lib/countryEras";
import { tickToDateInfo } from "@/lib/geography";
import { WorldMetaData } from "@/lib/solver";
import {
  ChronicleEntry,
  PlayerRoundSubmission,
  RoomState,
  RoundSpec,
} from "@/lib/types";

interface RevealOverlayProps {
  room: RoomState;
  meta: WorldMetaData;
  playerId: string;
  roundSpec: RoundSpec;
  isCinematicPlaying: boolean;
  displayedTick: number;
  currentKingdomId: string;
  replayingPathId: string | null;
  replayingPathLabel: string;
  selectedPathId: string | null;
  activeChronicleIndex: number | null;
  onSelectPath: (id: string) => void;
  onReplayPath: (id: string) => void;
  onClickChronicleEntry: (entry: ChronicleEntry, index: number) => void;
  onSkipCinematic: () => void;
  onNextRound: () => void;
  onRematch: () => void;
  onExitToMenu: () => void;
}

export default function RevealOverlay({
  room,
  meta,
  playerId,
  roundSpec,
  isCinematicPlaying,
  displayedTick,
  currentKingdomId,
  replayingPathId,
  replayingPathLabel,
  selectedPathId,
  activeChronicleIndex,
  onSelectPath,
  onReplayPath,
  onClickChronicleEntry,
  onSkipCinematic,
  onNextRound,
  onRematch,
  onExitToMenu,
}: RevealOverlayProps) {
  const isHost = Boolean(
    room.players.find((p) => p.id === playerId)?.isHost
  );
  const startCity = meta.cities[roundSpec.startCityId];
  const destCity = meta.cities[roundSpec.destCityId];

  const roundSubsObj = room.submissions[room.currentRound] || {};
  const sortedSubs: PlayerRoundSubmission[] = Object.values(roundSubsObj).sort(
    (a, b) => a.totalPoints - b.totalPoints
  );

  const inspectingBest = selectedPathId === "best" || selectedPathId === null;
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
    const replayDate = tickToDateInfo(displayedTick);
    const replayRealmName = currentKingdomId
      ? getKingdomDisplayName(
          currentKingdomId,
          displayedTick,
          meta.kingdoms[currentKingdomId]?.name
        )
      : "";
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
            </div>
            <div className="font-serif-atlas text-sm font-bold text-[#23170e]">
              {replayingPathLabel} ({startCity?.name} → {destCity?.name})
            </div>
          </div>
          <div className="h-7 w-px bg-[#856b49]/50" />
          <div id="replay-hud-status" className="flex items-center gap-2 text-xs">
            <span
              id="replay-hud-date-badge"
              className="font-mono font-bold text-[#23170e] bg-[#e6d6b0] border border-[#856b49] px-2 py-0.5"
            >
              {replayDate.seasonName} {replayDate.year}
            </span>
            {replayRealmName && (
              <span
                id="replay-hud-realm-badge"
                className="inline-flex items-center gap-1.5 font-semibold text-[#23170e]"
              >
                <span
                  className="w-2.5 h-2.5 border border-[#23170e] shrink-0"
                  style={{
                    backgroundColor: getCountryColor(
                      currentKingdomId,
                      meta.kingdoms[currentKingdomId]?.color
                    ),
                  }}
                />
                <span>{replayRealmName}</span>
              </span>
            )}
          </div>
          <button
            id="replay-return-to-ledger-button"
            onClick={onSkipCinematic}
            className="atlas-btn px-2.5 py-1 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Square className="w-3 h-3 fill-current text-[#8b261d]" />
            <span>Return to Ledger</span>
          </button>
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
  const detailYears = inspectedPlayerSub
    ? inspectedPlayerSub.yearsElapsed
    : roundSpec.bestPath.yearsElapsed;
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
              tick: pt?.tick ?? roundSpec.startTick,
              lat: pt?.lat ?? startCity.lat,
              lng: pt?.lng ?? startCity.lng,
              medium: pt?.medium ?? "land",
              pawnState: pt?.pawnState ?? "stagecoach",
              kingdomId: pt?.kingdomId ?? "",
              cityId: pt?.cityId,
            };
          })
      : roundSpec.bestPath.chronicle || [],
    meta
  );

  return (
    <>
      {/* Left Sheet: Round Leaderboard & Per-Row Play Buttons */}
      <div
        id="reveal-ledger-panel"
        className="pointer-events-auto fixed top-20 left-5 z-30 w-80 sm:w-96 atlas-paper p-4 max-h-[calc(100vh-13rem)] flex flex-col"
      >
        <div
          id="reveal-ledger-header"
          className="border-b border-[#856b49]/50 pb-2 mb-2.5"
        >
          <div className="text-[10px] uppercase tracking-widest text-[#8b261d] font-bold">
            Round {room.currentRound} of {room.totalRounds} Ledger
          </div>
          <h3 className="font-serif-atlas text-lg font-bold text-[#23170e]">
            {startCity?.name} → {destCity?.name}
          </h3>
        </div>

        <div
          id="reveal-ledger-hint"
          className="flex items-center gap-1.5 text-[11px] text-[#3d2c19] bg-[#e6d6b0]/70 border border-[#856b49]/60 px-2.5 py-1.5 mb-2.5"
        >
          <MousePointerClick className="w-3.5 h-3.5 shrink-0 text-[#8b261d]" />
          <span>
            Click any row to inspect, or press Play to replay its journey on the
            globe.
          </span>
        </div>

        {/* Optimal Benchmark Row with Play Button Inside */}
        <div
          id="reveal-optimal-route-row"
          onClick={() => onSelectPath("best")}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") onSelectPath("best");
          }}
          className={`w-full flex items-center justify-between px-2.5 py-2 mb-2 border text-left text-xs transition cursor-pointer ${
            inspectingBest
              ? "bg-[#e3d0a4] border-2 border-[#9c6b19]"
              : "bg-[#faf5e8] border-[#856b49] hover:border-[#59432a]"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              id="reveal-optimal-play-button"
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onReplayPath("best");
              }}
              className="atlas-btn px-1.5 py-1 flex items-center gap-1 text-[10px] font-bold uppercase shrink-0 cursor-pointer"
              title="Replay Optimal Historical Route"
            >
              <Play className="w-3 h-3 fill-current text-[#8b261d]" />
              <span>Play</span>
            </button>
            <span
              className="w-2.5 h-2.5 border border-[#23170e] shrink-0"
              style={{ backgroundColor: "#b8860b" }}
            />
            <span className="font-bold text-[#23170e] truncate">
              Optimal Route
            </span>
          </div>
          <span className="font-mono font-bold text-[#8b261d] shrink-0 ml-2">
            {roundSpec.bestPath.totalPoints.toLocaleString()} pts
          </span>
        </div>

        {/* Player Submissions — Every Player (Even Incomplete) Has a Play Button Inside! */}
        <div
          id="reveal-submissions-list"
          className="flex-1 overflow-y-auto space-y-1.5 pr-1 mb-3"
        >
          {sortedSubs.map((sub, idx) => {
            const isMe = sub.playerId === playerId;
            const lineColor = isMe ? "#1f4b66" : sub.playerColor;
            const isSelected = selectedPathId === sub.playerId;
            const isCurrentlyReplaying = replayingPathId === sub.playerId;
            return (
              <div
                key={sub.playerId}
                id={`reveal-submission-row-${sub.playerId}`}
                data-component="reveal-submission-row"
                onClick={() => onSelectPath(sub.playerId)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ")
                    onSelectPath(sub.playerId);
                }}
                className={`w-full flex items-center justify-between px-2.5 py-2 border text-left text-xs transition cursor-pointer ${
                  isSelected || isCurrentlyReplaying
                    ? "bg-[#d6e2e8] border-2 border-[#1f4b66]"
                    : "bg-[#faf5e8] border-[#856b49] hover:border-[#59432a]"
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    id={`reveal-submission-play-button-${sub.playerId}`}
                    data-component="reveal-submission-play-button"
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onReplayPath(sub.playerId);
                    }}
                    className="atlas-btn px-1.5 py-1 flex items-center gap-1 text-[10px] font-bold uppercase shrink-0 cursor-pointer"
                    title={`Replay ${sub.playerName}'s route${!sub.reachedDestination ? " (incomplete)" : ""}`}
                  >
                    <Play className="w-3 h-3 fill-current text-[#1f4b66]" />
                    <span>Play</span>
                  </button>
                  <span className="font-mono text-[#574430] w-3.5 shrink-0">
                    {idx + 1}.
                  </span>
                  <span
                    className="w-2.5 h-2.5 border border-[#23170e] shrink-0"
                    style={{ backgroundColor: lineColor }}
                  />
                  <span className="font-bold text-[#23170e] truncate">
                    {sub.playerName}
                    {isMe ? " (You)" : ""}
                  </span>
                  {!sub.reachedDestination && (
                    <span className="text-[9px] text-[#8b261d] font-bold uppercase shrink-0">
                      Incomplete
                    </span>
                  )}
                </div>
                <span className="font-mono font-bold text-[#23170e] shrink-0 ml-2">
                  {sub.totalPoints.toLocaleString()} pts
                </span>
              </div>
            );
          })}
        </div>

        <button
          id="reveal-next-round-button"
          onClick={onNextRound}
          className="w-full atlas-btn-primary py-2.5 px-4 text-xs sm:text-sm font-serif-atlas font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
        >
          <Play className="w-4 h-4 fill-current" />
          <span>
            {room.currentRound >= room.totalRounds
              ? "Open Final Match Standings"
              : isHost
                ? `Commence Round ${room.currentRound + 1} of ${room.totalRounds}`
                : `Ready for Round ${room.currentRound + 1}`}
          </span>
        </button>
      </div>

      {/* Right Sheet: Selected Trajectory Metrics & Interactive Chronicle */}
      <div
        id="reveal-record-panel"
        className="pointer-events-auto fixed top-20 right-5 z-30 w-80 sm:w-96 atlas-paper p-4 max-h-[calc(100vh-13rem)] flex flex-col"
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
              <div className="text-[10px] uppercase tracking-widest text-[#574430] font-bold">
                Selected Expedition Record
              </div>
              <h4 className="font-serif-atlas font-bold text-base text-[#23170e] truncate">
                {detailTitle}
              </h4>
            </div>
          </div>
          <button
            id="reveal-record-play-button"
            type="button"
            onClick={() =>
              onReplayPath(inspectedPlayerSub ? inspectedPlayerSub.playerId : "best")
            }
            className="atlas-btn px-2 py-1 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <Play className="w-3 h-3 fill-current text-[#8b261d]" />
            <span>Play</span>
          </button>
        </div>

        <div id="reveal-record-metrics" className="grid grid-cols-3 gap-2 mb-2.5">
          <div
            id="reveal-record-years-metric"
            className="bg-[#faf5e8] border border-[#856b49] p-2 text-center"
          >
            <Hourglass className="w-3.5 h-3.5 text-[#8b261d] mx-auto mb-0.5" />
            <div className="font-mono text-xs font-bold text-[#23170e]">
              {detailYears} yr
            </div>
            <div className="text-[10px] text-[#574430]">
              {Math.round(detailYears * 1000).toLocaleString()} pts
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
    </>
  );
}
