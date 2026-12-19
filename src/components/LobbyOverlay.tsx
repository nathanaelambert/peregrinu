"use client";

import React, { useEffect, useState } from "react";
import {
  Check,
  Compass,
  Copy,
  Crown,
  Dices,
  Mountain,
  Play,
  Timer,
  Users,
} from "lucide-react";
import { GameMode, RoomState } from "@/lib/types";

interface LobbyOverlayProps {
  room: RoomState | null;
  playerId: string;
  playerName: string;
  onPlayerNameChange: (name: string) => void;
  onRandomizeName: () => void;
  worldReady: boolean;
  selectedMode: GameMode;
  onSelectMode: (mode: GameMode) => void;
  initialJoinCode: string;
  busy: boolean;
  errorMsg: string | null;
  onStartSolo: () => void;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onHostStartMatch: () => void;
  onLeaveRoom: () => void;
}

const MODE_CARDS: {
  id: GameMode;
  title: string;
  time: string;
  undo: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  {
    id: "efficient",
    title: "Efficient",
    time: "5 min / round",
    undo: "Undo Permitted",
    desc: "Plan, test, and revise routes freely. 1 yr = 1,000 pts · 1,000 km land = 1,000 pts · 10,000 km sea = 1,000 pts.",
    icon: <Compass className="w-4 h-4 text-[#8b261d]" />,
  },
  {
    id: "quick",
    title: "Quick",
    time: "2 min / round",
    undo: "No Undo",
    desc: "Brisk historical expedition under time pressure. Every league traveled and season settled is permanent.",
    icon: <Timer className="w-4 h-4 text-[#1f4b66]" />,
  },
  {
    id: "adventurer",
    title: "Adventurer",
    time: "2 min / round",
    undo: "Terrain & Currents",
    desc: "Mountain ranges & deserts multiply overland cost up to 3.5x. Sea voyages are costly unless following ocean currents.",
    icon: <Mountain className="w-4 h-4 text-[#2e5938]" />,
  },
];

export default function LobbyOverlay({
  room,
  playerId,
  playerName,
  onPlayerNameChange,
  onRandomizeName,
  worldReady,
  selectedMode,
  onSelectMode,
  initialJoinCode,
  busy,
  errorMsg,
  onStartSolo,
  onCreateRoom,
  onJoinRoom,
  onHostStartMatch,
  onLeaveRoom,
}: LobbyOverlayProps) {
  const [joinCode, setJoinCode] = useState(initialJoinCode);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (initialJoinCode && !joinCode) {
      setJoinCode(initialJoinCode);
    }
  }, [initialJoinCode, joinCode]);

  const isHost = Boolean(
    room?.players.find((p) => p.id === playerId)?.isHost
  );
  const activeMode = room ? room.mode : selectedMode;

  const copyCode = () => {
    if (!room) return;
    navigator.clipboard.writeText(room.code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const copyInviteLink = () => {
    if (!room || typeof window === "undefined") return;
    const url = `${window.location.origin}?room=${room.code}`;
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  return (
    <div
      id="lobby-overlay"
      className="pointer-events-none fixed inset-0 z-20 flex items-center justify-center p-4 pb-6 overflow-y-auto"
    >
      <div
        id="lobby-card"
        className="pointer-events-auto w-full max-w-2xl atlas-paper p-6 sm:p-8"
      >
        {/* Antique Atlas Cartouche Header */}
        <div
          id="lobby-header"
          className="text-center border-b-2 border-double border-[#6e5638] pb-4 mb-5"
        >
          <div className="text-[11px] uppercase tracking-[0.28em] text-[#7a644b] font-semibold">
            Orbis Terrarum · Anno Domini 1789–2025
          </div>
          <h1 className="font-serif-atlas text-4xl sm:text-5xl font-bold tracking-[0.14em] text-[#23170e] mt-1">
            PEREGRINU
          </h1>
          <p className="text-sm italic text-[#574430] mt-1">
            A Cartographic Game of Shifting Borders, Stagecoaches, Tall Ships &
            Historical Migration
          </p>
        </div>

        {errorMsg && (
          <div
            id="lobby-error-banner"
            className="mb-4 bg-[#8b261d]/12 border border-[#8b261d] px-3.5 py-2 text-xs text-[#6e1710] font-semibold"
          >
            {errorMsg}
          </div>
        )}

        {!room ? (
          <div id="lobby-setup-panel">
            {/* Traveler Name */}
            <div id="lobby-traveler-name-field" className="mb-4">
              <label
                htmlFor="lobby-traveler-name-input"
                className="block text-[11px] font-bold uppercase tracking-widest text-[#574430] mb-1"
              >
                Traveler&apos;s Nickname
              </label>
              <div className="flex gap-2">
                <input
                  id="lobby-traveler-name-input"
                  type="text"
                  maxLength={24}
                  value={playerName}
                  onChange={(e) => onPlayerNameChange(e.target.value)}
                  placeholder="Enter nickname or roll random..."
                  className="flex-1 bg-[#faf5e8] border border-[#6e5638] focus:border-[#8b261d] focus:outline-none px-3.5 py-2 text-sm text-[#23170e]"
                />
                <button
                  id="lobby-randomize-name-button"
                  type="button"
                  onClick={onRandomizeName}
                  title="Assign random explorer nickname"
                  className="atlas-btn px-3 py-2 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Dices className="w-4 h-4 text-[#8b261d]" />
                  <span className="hidden sm:inline">Random</span>
                </button>
              </div>
            </div>

            {/* Game Modes */}
            <div id="lobby-mode-selector" className="mb-5">
              <label className="block text-[11px] font-bold uppercase tracking-widest text-[#574430] mb-1.5">
                Expedition Rubric
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {MODE_CARDS.map((mc) => {
                  const active = activeMode === mc.id;
                  return (
                    <button
                      key={mc.id}
                      id={`lobby-mode-card-${mc.id}`}
                      data-component="lobby-mode-card"
                      type="button"
                      onClick={() => onSelectMode(mc.id)}
                      className={`text-left p-3 border transition cursor-pointer ${
                        active
                          ? "bg-[#e3d0a4] border-2 border-[#8b261d]"
                          : "bg-[#f7f0dd]/80 border-[#856b49] hover:border-[#59432a]"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="font-serif-atlas font-bold text-base text-[#23170e]">
                          {mc.title}
                        </span>
                        {mc.icon}
                      </div>
                      <div className="text-[11px] font-bold text-[#8b261d] mb-1">
                        {mc.time} · {mc.undo}
                      </div>
                      <p className="text-xs text-[#574430] leading-snug">
                        {mc.desc}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Launch Solo or Host Room */}
            <div
              id="lobby-launch-actions"
              className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4"
            >
              <button
                id="lobby-start-solo-button"
                disabled={busy}
                onClick={onStartSolo}
                className="atlas-btn-primary py-2.5 px-4 text-sm font-serif-atlas font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Begin Solo Expedition</span>
              </button>

              <button
                id="lobby-host-room-button"
                disabled={busy}
                onClick={onCreateRoom}
                className="atlas-btn py-2.5 px-4 text-sm font-serif-atlas font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
              >
                <Users className="w-4 h-4 text-[#8b261d]" />
                <span>Host Salon (Up to 20)</span>
              </button>
            </div>

            {/* Join Room by Code */}
            <div
              id="lobby-join-room-bar"
              className="bg-[#e8d9b6]/70 border border-[#856b49] p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
            >
              <div className="text-xs text-[#3d2c19] font-semibold shrink-0">
                Join by Dispatch Code:
              </div>
              <input
                id="lobby-join-code-input"
                type="text"
                maxLength={8}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="6-LETTER CODE"
                className="flex-1 bg-[#faf5e8] border border-[#6e5638] focus:border-[#1f4b66] focus:outline-none px-3 py-1.5 text-sm font-mono tracking-widest uppercase text-center sm:text-left text-[#23170e]"
              />
              <button
                id="lobby-enter-room-button"
                disabled={busy || joinCode.trim().length < 4}
                onClick={() => onJoinRoom(joinCode)}
                className="atlas-btn-maritime px-4 py-1.5 text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-40"
              >
                Enter Salon
              </button>
            </div>

            <div
              id="lobby-rules-summary"
              className="mt-4 text-xs text-[#574430] leading-relaxed border-t border-[#856b49]/50 pt-3"
            >
              <strong className="text-[#23170e]">Laws of Passage:</strong>{" "}
              Movement is strictly confined within the borders of your current
              sovereign realm. Drive your <strong>Stagecoach</strong> with{" "}
              <kbd className="px-1.5 py-0.5 bg-[#e3d2aa] border border-[#856b49] text-[#23170e] font-mono text-[11px]">
                Arrow Keys
              </kbd>
              , sail between seaports of your realm, click any city to inspect
              its history, and{" "}
              <strong className="text-[#8b261d]">
                settle in a city to let historical years pass
              </strong>{" "}
              until treaties or revolutions redraw the borders around you.
            </div>
          </div>
        ) : (
          /* Multiplayer Room Lobby */
          <div id="lobby-room-panel">
            <div
              id="lobby-room-code-banner"
              className="flex flex-wrap items-center justify-between gap-3 bg-[#e6d6b0] border border-[#6e5638] p-4 mb-4"
            >
              <div>
                <div className="text-[10px] uppercase tracking-widest text-[#574430] font-bold">
                  Salon Dispatch Code ({room.players.length} / 20 Travelers)
                </div>
                <div
                  id="lobby-room-code-value"
                  className="font-mono text-3xl font-bold tracking-[0.22em] text-[#8b261d] mt-0.5"
                >
                  {room.code}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  id="lobby-copy-code-button"
                  onClick={copyCode}
                  className="atlas-btn px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedCode ? (
                    <Check className="w-3.5 h-3.5 text-[#2e5938]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedCode ? "Copied" : "Copy Code"}</span>
                </button>
                <button
                  id="lobby-copy-invite-link-button"
                  onClick={copyInviteLink}
                  className="atlas-btn-maritime px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedLink ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedLink ? "Link Copied" : "Copy Invite Link"}</span>
                </button>
              </div>
            </div>

            <div id="lobby-room-mode-selector" className="mb-4">
              <div className="text-[11px] font-bold uppercase tracking-widest text-[#574430] mb-1.5">
                Expedition Mode {isHost ? "(Select)" : "(Chosen by Host)"}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {MODE_CARDS.map((mc) => {
                  const active = room.mode === mc.id;
                  return (
                    <button
                      key={mc.id}
                      id={`lobby-room-mode-card-${mc.id}`}
                      data-component="lobby-room-mode-card"
                      disabled={!isHost}
                      onClick={() => onSelectMode(mc.id)}
                      className={`p-2.5 border text-left ${
                        active
                          ? "bg-[#e3d0a4] border-2 border-[#8b261d]"
                          : "bg-[#f7f0dd]/70 border-[#856b49]"
                      } ${isHost ? "cursor-pointer" : "cursor-default"}`}
                    >
                      <div className="font-serif-atlas font-bold text-sm flex items-center justify-between text-[#23170e]">
                        <span>{mc.title}</span>
                        {mc.icon}
                      </div>
                      <div className="text-[10px] text-[#8b261d] font-semibold mt-0.5">
                        {mc.time}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div id="lobby-room-players-section" className="mb-5">
              <div className="text-[11px] font-bold uppercase tracking-widest text-[#574430] mb-1.5">
                Assembled Travelers
              </div>
              {/* Let host & guests adjust their nickname inside the room before start */}
              <div className="flex items-center gap-2 mb-2.5">
                <input
                  id="lobby-room-nickname-input"
                  type="text"
                  maxLength={24}
                  value={playerName}
                  onChange={(e) => onPlayerNameChange(e.target.value)}
                  placeholder="Your nickname"
                  aria-label="Your nickname"
                  className="flex-1 bg-[#faf5e8] border border-[#856b49] focus:border-[#8b261d] focus:outline-none px-2.5 py-1 text-xs text-[#23170e]"
                />
                <button
                  id="lobby-room-randomize-name-button"
                  type="button"
                  onClick={onRandomizeName}
                  title="Assign random explorer nickname"
                  className="atlas-btn px-2.5 py-1 text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Dices className="w-3.5 h-3.5 text-[#8b261d]" />
                  <span>Random</span>
                </button>
              </div>
              <div
                id="lobby-room-players-list"
                className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-44 overflow-y-auto pr-1"
              >
                {room.players.map((p) => (
                  <div
                    key={p.id}
                    id={`lobby-room-player-${p.id}`}
                    data-component="lobby-room-player"
                    className="flex items-center gap-2 bg-[#faf5e8] border border-[#856b49] px-2.5 py-1.5 text-xs"
                  >
                    <span
                      className="w-2.5 h-2.5 border border-[#23170e] shrink-0"
                      style={{ backgroundColor: p.color }}
                    />
                    <span className="font-bold text-[#23170e] truncate">
                      {p.name}
                    </span>
                    {p.id === playerId && (
                      <span className="text-[10px] italic text-[#1f4b66]">
                        (You)
                      </span>
                    )}
                    {p.isHost && (
                      <Crown className="w-3.5 h-3.5 text-[#9c6b19] ml-auto shrink-0" />
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div
              id="lobby-room-footer-actions"
              className="flex items-center justify-between gap-3"
            >
              <button
                id="lobby-leave-room-button"
                onClick={onLeaveRoom}
                className="atlas-btn px-4 py-2 text-xs font-bold uppercase tracking-wider cursor-pointer"
              >
                Depart Salon
              </button>

              {isHost ? (
                <button
                  id="lobby-start-match-button"
                  disabled={busy}
                  onClick={onHostStartMatch}
                  className="flex-1 atlas-btn-primary py-2.5 px-5 text-sm font-serif-atlas font-bold uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>
                    Commence 3-Round Match ({room.players.length}{" "}
                    {room.players.length === 1 ? "Traveler" : "Travelers"})
                  </span>
                </button>
              ) : (
                <div
                  id="lobby-awaiting-host-banner"
                  className="flex-1 text-center text-xs italic text-[#574430] bg-[#e6d6b0]/60 border border-[#856b49] py-2.5 px-4"
                >
                  Awaiting host&apos;s signal to commence Round I...
                </div>
              )}
            </div>
          </div>
        )}
        <div
          id="lobby-atlas-status-bar"
          className="mt-3 text-[11px] flex items-center justify-between text-[#574430] border-t border-[#856b49]/35 pt-2"
        >
          <span className="flex items-center gap-1.5">
            <span
              className={`w-2 h-2 rounded-full ${
                worldReady ? "bg-[#2e5938]" : "bg-[#b8860b] animate-pulse"
              }`}
            />
            <span>
              {worldReady
                ? "Local World Atlas cached & ready"
                : "Downloading compressed World Atlas in background..."}
            </span>
          </span>
          {room && (
            <span className="text-[10px] font-mono text-[#1f4b66]">
              Live Push Connected
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
