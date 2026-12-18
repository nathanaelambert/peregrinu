import fs from "fs";
import os from "os";
import path from "path";
import { haversineKm } from "./geography";
import {
  GameMode,
  PlayerRoundSubmission,
  RoomPlayer,
  RoomState,
} from "./types";
import { getServerSolver } from "./worldDataServer";

const MAX_PLAYERS = 20;
const ROOM_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours
const TMP_STORE_PATH = path.join(os.tmpdir(), "peregrinu-rooms-v2.json");

const PLAYER_PALETTE = [
  "#1d4e6e", // Prussian blue
  "#8b261d", // Carmine ink
  "#355e3b", // Hunter green
  "#7a3b69", // Imperial plum
  "#9c5221", // Burnt sienna
  "#2f5d62", // Verdigris
  "#5a3e7a", // Deep violet ink
  "#7f5f1a", // Antique bronze
  "#8c3b4a", // Claret
  "#2d4a73", // Cobalt ink
  "#4a6332", // Olive ink
  "#6e3c28", // Sepia umber
  "#3e5c76", // Slate indigo
  "#7a2e2e", // Venetian red
  "#3b6954", // Malachite
  "#6b4468", // Mulberry
  "#87581d", // Raw sienna
  "#284b63", // Navy ink
  "#5c4d3c", // Iron gall
  "#734f38", // Chestnut
];

declare global {
  // eslint-disable-next-line no-var
  var __peregrinuRooms: Map<string, RoomState> | undefined;
}

function getMemoryMap(): Map<string, RoomState> {
  if (!globalThis.__peregrinuRooms) {
    globalThis.__peregrinuRooms = new Map<string, RoomState>();
    try {
      if (fs.existsSync(TMP_STORE_PATH)) {
        const raw = JSON.parse(fs.readFileSync(TMP_STORE_PATH, "utf8")) as Record<
          string,
          RoomState
        >;
        const cutoff = Date.now() - ROOM_TTL_MS;
        for (const [k, v] of Object.entries(raw)) {
          if (v && v.updatedAt >= cutoff) {
            globalThis.__peregrinuRooms.set(k, v);
          }
        }
      }
    } catch {
      // Ignore corrupt tmp file
    }
  }
  return globalThis.__peregrinuRooms;
}

function syncToTmpDisk(map: Map<string, RoomState>) {
  try {
    const cutoff = Date.now() - ROOM_TTL_MS;
    const obj: Record<string, RoomState> = {};
    for (const [k, v] of map.entries()) {
      if (v.updatedAt >= cutoff) {
        obj[k] = v;
      } else {
        map.delete(k);
      }
    }
    fs.writeFileSync(TMP_STORE_PATH, JSON.stringify(obj), "utf8");
  } catch {
    // Non-fatal on read-only edge environments
  }
}

function getKvRestConfig(): { url: string; token: string } | null {
  const url =
    process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token =
    process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return { url, token };
}

async function kvGetRoom(code: string): Promise<RoomState | null> {
  const kv = getKvRestConfig();
  if (!kv) return null;
  try {
    const res = await fetch(`${kv.url}/get/peregrinu:room:${code}`, {
      headers: { Authorization: `Bearer ${kv.token}` },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: string | null };
    return data.result ? (JSON.parse(data.result) as RoomState) : null;
  } catch {
    return null;
  }
}

async function kvSetRoom(room: RoomState): Promise<void> {
  const kv = getKvRestConfig();
  if (!kv) return;
  try {
    await fetch(`${kv.url}/set/peregrinu:room:${room.code}?EX=21600`, {
      method: "POST",
      headers: { Authorization: `Bearer ${kv.token}` },
      body: JSON.stringify(room),
    });
  } catch {
    // Ignore KV network hiccups
  }
}

export async function loadRoom(code: string): Promise<RoomState | null> {
  const clean = code.trim().toUpperCase();
  const kvRoom = await kvGetRoom(clean);
  if (kvRoom) {
    getMemoryMap().set(clean, kvRoom);
    return kvRoom;
  }
  const map = getMemoryMap();
  if (!map.has(clean)) {
    // Refresh from tmp disk in case another local worker wrote it
    try {
      if (fs.existsSync(TMP_STORE_PATH)) {
        const raw = JSON.parse(fs.readFileSync(TMP_STORE_PATH, "utf8")) as Record<
          string,
          RoomState
        >;
        if (raw[clean]) {
          map.set(clean, raw[clean]);
        }
      }
    } catch {
      // Ignore
    }
  }
  return map.get(clean) || null;
}

export async function saveRoom(room: RoomState): Promise<void> {
  room.updatedAt = Date.now();
  const map = getMemoryMap();
  map.set(room.code, room);
  syncToTmpDisk(map);
  await kvSetRoom(room);
}

function generateInviteCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const map = getMemoryMap();
  for (let tries = 0; tries < 50; tries++) {
    let code = "";
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!map.has(code)) return code;
  }
  return "PRG" + Math.floor(100 + Math.random() * 900);
}

export function getModeDurationSec(mode: GameMode): number {
  return mode === "efficient" ? 300 : 120;
}

export async function createRoom(params: {
  hostId: string;
  hostName: string;
  mode: GameMode;
  autoStartSolo?: boolean;
}): Promise<RoomState> {
  const code = generateInviteCode();
  const now = Date.now();
  const player: RoomPlayer = {
    id: params.hostId,
    name: params.hostName.trim().slice(0, 24) || "Traveler 1",
    color: PLAYER_PALETTE[0],
    isHost: true,
    joinedAt: now,
    lastSeenAt: now,
    totalScore: 0,
    roundScores: [null, null, null],
    readyForNext: false,
  };

  const room: RoomState = {
    code,
    mode: params.mode,
    status: "lobby",
    createdAt: now,
    updatedAt: now,
    currentRound: 0,
    totalRounds: 3,
    roundDurationSec: getModeDurationSec(params.mode),
    roundStartedAt: null,
    roundEndsAt: null,
    players: [player],
    rounds: [],
    submissions: {},
  };

  if (params.autoStartSolo) {
    await startMatchOnRoom(room);
  } else {
    await saveRoom(room);
  }
  return room;
}

export async function joinRoom(params: {
  code: string;
  playerId: string;
  playerName: string;
}): Promise<{ room?: RoomState; error?: string }> {
  const room = await loadRoom(params.code);
  if (!room) {
    return { error: "Room not found. Check your 6-letter invite code." };
  }
  const existing = room.players.find((p) => p.id === params.playerId);
  if (existing) {
    existing.name = params.playerName.trim().slice(0, 24) || existing.name;
    existing.lastSeenAt = Date.now();
    await saveRoom(room);
    return { room };
  }
  if (room.players.length >= MAX_PLAYERS) {
    return { error: `Room is full (maximum ${MAX_PLAYERS} players).` };
  }
  if (room.status !== "lobby") {
    return { error: "Game is already in progress in this room." };
  }

  const now = Date.now();
  const color = PLAYER_PALETTE[room.players.length % PLAYER_PALETTE.length];
  room.players.push({
    id: params.playerId,
    name:
      params.playerName.trim().slice(0, 24) ||
      `Traveler ${room.players.length + 1}`,
    color,
    isHost: false,
    joinedAt: now,
    lastSeenAt: now,
    totalScore: 0,
    roundScores: [null, null, null],
    readyForNext: false,
  });

  await saveRoom(room);
  return { room };
}

export async function startMatchOnRoom(
  room: RoomState,
  overrideMode?: GameMode
): Promise<RoomState> {
  if (overrideMode) {
    room.mode = overrideMode;
  }
  room.roundDurationSec = getModeDurationSec(room.mode);
  const { solver } = getServerSolver();
  room.rounds = solver.generateRounds(room.totalRounds, room.mode);
  room.submissions = { 1: {}, 2: {}, 3: {} };
  room.currentRound = 1;
  room.status = "playing";
  const now = Date.now();
  room.roundStartedAt = now;
  room.roundEndsAt = now + room.roundDurationSec * 1000;
  for (const p of room.players) {
    p.totalScore = 0;
    p.roundScores = [null, null, null];
    p.readyForNext = false;
  }
  await saveRoom(room);
  return room;
}

/**
 * Check if round timer expired or all players locked in; if so, finalize round scores & enter "reveal"
 */
export async function checkAndAdvanceRoundTimer(
  room: RoomState
): Promise<boolean> {
  if (room.status !== "playing") return false;

  const roundNum = room.currentRound;
  const subs = room.submissions[roundNum] || {};
  const allLocked =
    room.players.length > 0 &&
    room.players.every((p) => subs[p.id]?.lockedIn === true);
  const timerExpired =
    room.roundEndsAt !== null && Date.now() >= room.roundEndsAt;

  if (!allLocked && !timerExpired) {
    return false;
  }

  const { world } = getServerSolver();
  const rSpec = room.rounds[roundNum - 1];
  const startCity = world.cities[rSpec.startCityId];
  const destCity = world.cities[rSpec.destCityId];
  const startPolityId = world.getCityOwnerAt(startCity.id, rSpec.startJdn);

  for (const p of room.players) {
    let sub = subs[p.id];
    if (!sub) {
      // Player submitted nothing at all before timer expired -> DNF fallback at starting city
      const remKm = haversineKm(
        startCity.lat,
        startCity.lng,
        destCity.lat,
        destCity.lng
      );
      const dnfPts = 50000 + Math.round(remKm * 2);
      sub = {
        playerId: p.id,
        playerName: p.name,
        playerColor: p.color,
        reachedDestination: false,
        lockedIn: true,
        submittedAt: Date.now(),
        yearsElapsed: 0,
        daysElapsed: 0,
        landKm: 0,
        seaKm: 0,
        totalPoints: dnfPts,
        path: [
          {
            lat: startCity.lat,
            lng: startCity.lng,
            jdn: rSpec.startJdn,
            medium: "land",
            polityId: startPolityId,
            cityId: startCity.id,
            event: "Did not reach destination before timer expired",
          },
        ],
        summarySteps: ["Did not reach destination in time (DNF penalty)"],
        chronicle: [
          {
            text: "Did not reach destination before timer expired",
            jdn: rSpec.startJdn,
            lat: startCity.lat,
            lng: startCity.lng,
            medium: "land",
            pawnState: "stagecoach",
            polityId: startPolityId,
            cityId: startCity.id,
          },
        ],
      };
      subs[p.id] = sub;
    } else if (!sub.reachedDestination) {
      // Player moved partially, apply DNF penalty on top of accumulated points + remaining distance
      const lastPt = sub.path[sub.path.length - 1] || {
        lat: startCity.lat,
        lng: startCity.lng,
      };
      const remKm = haversineKm(
        lastPt.lat,
        lastPt.lng,
        destCity.lat,
        destCity.lng
      );
      sub.totalPoints = Math.max(
        sub.totalPoints,
        40000 + Math.round(sub.totalPoints + remKm * 2)
      );
      sub.lockedIn = true;
    } else {
      sub.lockedIn = true;
    }

    p.roundScores[roundNum - 1] = sub.totalPoints;
    p.totalScore = p.roundScores.reduce<number>(
      (acc, v) => acc + (v ?? 0),
      0
    );
    p.readyForNext = false;
  }

  room.submissions[roundNum] = subs;
  room.status = "reveal";
  await saveRoom(room);
  return true;
}

export async function advanceToNextRoundOrFinish(
  room: RoomState
): Promise<RoomState> {
  if (room.status !== "reveal") return room;
  if (room.currentRound >= room.totalRounds) {
    room.status = "finished";
    room.roundStartedAt = null;
    room.roundEndsAt = null;
  } else {
    room.currentRound += 1;
    room.status = "playing";
    const now = Date.now();
    room.roundStartedAt = now;
    room.roundEndsAt = now + room.roundDurationSec * 1000;
    for (const p of room.players) {
      p.readyForNext = false;
    }
  }
  await saveRoom(room);
  return room;
}

/**
 * Hide other players' movements and optimal path while status === "playing"
 */
export function sanitizeRoomForViewer(
  room: RoomState,
  viewerId?: string
): RoomState {
  if (room.status !== "playing") {
    return room;
  }

  const curRound = room.currentRound;
  const maskedRounds = room.rounds.map((r) => {
    if (r.roundNumber < curRound) return r;
    // Hide bestPath for current & future rounds while playing!
    return {
      ...r,
      bestPath: {
        daysElapsed: 0,
        yearsElapsed: 0,
        landKm: 0,
        seaKm: 0,
        totalPoints: 0,
        path: [],
        summarySteps: [],
        chronicle: [],
      },
    };
  });

  const curSubs = room.submissions[curRound] || {};
  const maskedCurSubs: Record<string, PlayerRoundSubmission> = {};
  for (const [pid, sub] of Object.entries(curSubs)) {
    if (pid === viewerId) {
      maskedCurSubs[pid] = sub;
    } else {
      // Only expose whether they locked in, NOT their path, score, or movement!
      maskedCurSubs[pid] = {
        playerId: sub.playerId,
        playerName: sub.playerName,
        playerColor: sub.playerColor,
        reachedDestination: sub.reachedDestination && sub.lockedIn,
        lockedIn: sub.lockedIn,
        submittedAt: sub.submittedAt,
        daysElapsed: 0,
        yearsElapsed: 0,
        landKm: 0,
        seaKm: 0,
        totalPoints: 0,
        path: [],
        summarySteps: [],
        chronicle: [],
      };
    }
  }

  return {
    ...room,
    rounds: maskedRounds,
    submissions: {
      ...room.submissions,
      [curRound]: maskedCurSubs,
    },
  };
}
