import fs from "fs";
import os from "os";
import path from "path";
import {
  haversineKm,
  initialBearingRad,
  landPointsPerKm,
  stepLatLng,
} from "./geography";
import {
  GameMode,
  PlayerRoundSubmission,
  RoomPlayer,
  RoomState,
} from "./types";
import { pickRandomNickname } from "./nicknames";
import { EMPTY_BEST_PATH } from "./solver";
import { getServerSolver, getWorldVersion } from "./worldDataServer";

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
  // eslint-disable-next-line no-var
  var __peregrinuRoomLocks: Map<string, Promise<unknown>> | undefined;
}

/**
 * Per-room async mutex so concurrent player submissions / seals / timer checks
 * never overwrite each other's `lockedIn` flags in memory, tmp disk, or Redis KV.
 */
export async function withRoomLock<T>(
  code: string,
  fn: () => Promise<T>
): Promise<T> {
  const clean = code.trim().toUpperCase();
  if (!globalThis.__peregrinuRoomLocks) {
    globalThis.__peregrinuRoomLocks = new Map();
  }
  const locks = globalThis.__peregrinuRoomLocks;
  const prev = locks.get(clean) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((res) => {
    release = res;
  });
  const chained = prev.catch(() => {}).then(() => current);
  locks.set(clean, chained);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(clean) === chained) {
      locks.delete(clean);
    }
  }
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
    await fetch(
      `${kv.url}/set/peregrinu:roomrev:${room.code}/${room.updatedAt}?EX=21600`,
      {
        headers: { Authorization: `Bearer ${kv.token}` },
      }
    );
  } catch {
    // Ignore KV network hiccups
  }
}

export async function kvGetRoomRevision(code: string): Promise<number | null> {
  const kv = getKvRestConfig();
  if (!kv) return null;
  try {
    const res = await fetch(`${kv.url}/get/peregrinu:roomrev:${code}`, {
      headers: { Authorization: `Bearer ${kv.token}` },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: string | number | null };
    return data.result !== null && data.result !== undefined
      ? Number(data.result)
      : null;
  } catch {
    return null;
  }
}

export function hasExternalKvStore(): boolean {
  return getKvRestConfig() !== null;
}

export async function loadRoom(code: string): Promise<RoomState | null> {
  const clean = code.trim().toUpperCase();
  const kvRoom = await kvGetRoom(clean);
  if (kvRoom) {
    getMemoryMap().set(clean, kvRoom);
    return kvRoom;
  }
  const map = getMemoryMap();
  const memRoom = map.get(clean) || null;
  // Always check tmp disk for newer updatedAt in case another local worker wrote an update
  try {
    if (fs.existsSync(TMP_STORE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(TMP_STORE_PATH, "utf8")) as Record<
        string,
        RoomState
      >;
      const diskRoom = raw[clean];
      if (diskRoom && (!memRoom || diskRoom.updatedAt > memRoom.updatedAt)) {
        map.set(clean, diskRoom);
        return diskRoom;
      }
    }
  } catch {
    // Ignore
  }
  return memRoom;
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
  const cleanInput = params.hostName.trim().slice(0, 24);
  const chosenName =
    cleanInput && cleanInput.toLowerCase() !== "marco polo"
      ? cleanInput
      : pickRandomNickname();
  const player: RoomPlayer = {
    id: params.hostId,
    name: chosenName,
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
    worldVersion: getWorldVersion(),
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
}): Promise<{ room?: RoomState; player?: RoomPlayer; isNew?: boolean; error?: string }> {
  const room = await loadRoom(params.code);
  if (!room) {
    return { error: "Room not found. Check your 6-letter invite code." };
  }
  const cleanInput = params.playerName.trim().slice(0, 24);
  const existing = room.players.find((p) => p.id === params.playerId);
  if (existing) {
    if (cleanInput && cleanInput.toLowerCase() !== "marco polo") {
      existing.name = cleanInput;
    }
    existing.lastSeenAt = Date.now();
    await saveRoom(room);
    return { room, player: existing, isNew: false };
  }
  if (room.players.length >= MAX_PLAYERS) {
    return { error: `Room is full (maximum ${MAX_PLAYERS} players).` };
  }
  if (room.status !== "lobby") {
    return { error: "Game is already in progress in this room." };
  }

  const now = Date.now();
  const color = PLAYER_PALETTE[room.players.length % PLAYER_PALETTE.length];
  const existingNames = room.players.map((p) => p.name);
  const assignedName =
    cleanInput && cleanInput.toLowerCase() !== "marco polo"
      ? cleanInput
      : pickRandomNickname(existingNames);

  const player: RoomPlayer = {
    id: params.playerId,
    name: assignedName,
    color,
    isHost: false,
    joinedAt: now,
    lastSeenAt: now,
    totalScore: 0,
    roundScores: [null, null, null],
    readyForNext: false,
  };
  room.players.push(player);

  await saveRoom(room);
  return { room, player, isNew: true };
}

export async function renamePlayerInRoom(params: {
  code: string;
  playerId: string;
  playerName: string;
}): Promise<{ room?: RoomState; player?: RoomPlayer; error?: string }> {
  const room = await loadRoom(params.code);
  if (!room) return { error: "Room not found" };
  const player = room.players.find((p) => p.id === params.playerId);
  if (!player) return { error: "Player not in this room" };
  if (room.status !== "lobby") {
    return { error: "Nicknames can only be changed in the lobby" };
  }
  const clean = params.playerName.trim().slice(0, 24);
  player.name =
    clean ||
    pickRandomNickname(
      room.players.filter((p) => p.id !== player.id).map((p) => p.name)
    );
  player.lastSeenAt = Date.now();
  await saveRoom(room);
  return { room, player };
}

export async function startMatchOnRoom(
  room: RoomState,
  overrideMode?: GameMode
): Promise<RoomState> {
  if (overrideMode) {
    room.mode = overrideMode;
  }
  room.roundDurationSec = getModeDurationSec(room.mode);
  room.worldVersion = getWorldVersion();
  const { solver } = getServerSolver();
  // Fast start: pick (startCityId, destCityId, startJdn) without blocking on all 3 full reference solves!
  // Each round's exact reference path is solved cleanly at round_end / reveal.
  room.rounds = solver.generateRounds(room.totalRounds, room.mode, false);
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

export function ensureRoundBestPath(room: RoomState, roundNum: number): void {
  const rSpec = room.rounds[roundNum - 1];
  if (!rSpec) return;
  if (rSpec.bestPath && rSpec.bestPath.path.length > 0) return;

  const { solver, world } = getServerSolver();
  const solved = solver.solve(
    rSpec.startCityId,
    rSpec.destCityId,
    rSpec.startJdn,
    room.mode,
    60
  );
  if (solved) {
    rSpec.bestPath = solved;
    return;
  }
  const c1 = world.cities[rSpec.startCityId];
  const c2 = world.cities[rSpec.destCityId];
  const pid1 = c1 ? world.getCityOwnerAt(c1.id, rSpec.startJdn) : 0;
  rSpec.bestPath = c1 && c2
    ? {
        yearsElapsed: 6,
        daysElapsed: 2191,
        landKm: 800,
        seaKm: 6500,
        totalPoints: 7450,
        path: [
          {
            lat: c1.lat,
            lng: c1.lng,
            jdn: rSpec.startJdn,
            medium: "land",
            pawnState: "stagecoach",
            polityId: pid1,
            cityId: c1.id,
          },
          {
            lat: c2.lat,
            lng: c2.lng,
            jdn: rSpec.startJdn + 2191,
            medium: "sea",
            pawnState: "boat",
            polityId: world.getCityOwnerAt(c2.id, rSpec.startJdn + 2191),
            cityId: c2.id,
          },
        ],
        summarySteps: [`${c1.name}`],
        chronicle: [
          {
            kind: "arrival",
            text: `${c1.name}`,
            jdn: rSpec.startJdn,
            lat: c1.lat,
            lng: c1.lng,
            medium: "land",
            pawnState: "stagecoach",
            polityId: pid1,
            cityId: c1.id,
          },
        ],
      }
    : EMPTY_BEST_PATH();
}

/**
 * Computes the cost of wandering along the straight-line (great-circle) path
 * from (fromLat, fromLng) to (toLat, toLng).
 * - In efficient/quick mode: 1.0 pts/km -> exact great-circle distance in km.
 * - In adventurer mode: integrates `landPointsPerKm` terrain multiplier along the arc.
 */
export function computeGreatCircleWanderCost(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  mode: GameMode,
  terrainGrid: number[]
): number {
  const totalKm = haversineKm(fromLat, fromLng, toLat, toLng);
  if (totalKm <= 0.01) return 0;
  if (mode !== "adventurer") {
    return totalKm;
  }
  const steps = Math.max(1, Math.min(180, Math.ceil(totalKm / 60)));
  const stepKm = totalKm / steps;
  const brg = initialBearingRad(fromLat, fromLng, toLat, toLng);
  let curLat = fromLat;
  let curLng = fromLng;
  let cost = 0;
  for (let i = 0; i < steps; i++) {
    const mid = stepLatLng(curLat, curLng, brg, stepKm * 0.5);
    const mult = landPointsPerKm(mode, mid.lat, mid.lng, terrainGrid);
    cost += stepKm * mult;
    if (i + 1 < steps) {
      const next = stepLatLng(curLat, curLng, brg, stepKm);
      curLat = next.lat;
      curLng = next.lng;
    }
  }
  return cost;
}

/**
 * Finalizes the active round (computing the Reference Route first, applying the
 * distance- and country-based unfinished attempt penalty, updating standings, and
 * transitioning `room.status` to `"reveal"`).
 */
export async function finalizePlayingRound(
  room: RoomState,
  forceEnd = false
): Promise<boolean> {
  if (room.status !== "playing") return false;

  const roundNum = room.currentRound;
  const subs = room.submissions[roundNum] || {};
  const allLocked =
    room.players.length > 0 &&
    room.players.every((p) => subs[p.id]?.lockedIn === true);
  const timerExpired =
    room.roundEndsAt !== null && Date.now() >= room.roundEndsAt;

  if (!forceEnd && !allLocked && !timerExpired) {
    return false;
  }

  // Solve the Reference Route FIRST so its score is available for unfinished penalties!
  ensureRoundBestPath(room, roundNum);

  const { world } = getServerSolver();
  const rSpec = room.rounds[roundNum - 1];
  const refScore = Math.max(0, Math.round(rSpec.bestPath.totalPoints));
  const startCity = world.cities[rSpec.startCityId];
  const destCity = world.cities[rSpec.destCityId];
  const startPolityId = world.getCityOwnerAt(startCity.id, rSpec.startJdn);

  for (const p of room.players) {
    let sub = subs[p.id];
    if (!sub) {
      // Player submitted nothing at all before round ended -> unfinished attempt at starting city
      const destPolityAtStart = world.getCityOwnerAt(
        destCity.id,
        rSpec.startJdn
      );
      const differsCountry =
        startPolityId <= 0 ||
        destPolityAtStart <= 0 ||
        startPolityId !== destPolityAtStart;
      const straightWanderPts = computeGreatCircleWanderCost(
        startCity.lat,
        startCity.lng,
        destCity.lat,
        destCity.lng,
        room.mode,
        world.terrainGrid
      );
      const dnfPts = Math.round(
        refScore + (differsCountry ? refScore : 0) + straightWanderPts
      );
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
            pawnState: "stagecoach",
            polityId: startPolityId,
            cityId: startCity.id,
            event: "Did not reach destination before round ended",
          },
        ],
        summarySteps: ["Did not reach destination before round ended"],
        chronicle: [
          {
            kind: "arrival",
            text: "Did not reach destination before round ended",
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
      // Unfinished penalty:
      //   unfinishedScore + referenceScore
      //   + (endingCountry !== destinationCountry ? referenceScore : 0)
      //   + straight-line (great-circle) wander cost from current position to target city
      const lastPt = sub.path[sub.path.length - 1] || {
        lat: startCity.lat,
        lng: startCity.lng,
        jdn: rSpec.startJdn,
        polityId: startPolityId,
      };
      const endJdn = lastPt.jdn ?? rSpec.startJdn;
      const endPolityId =
        lastPt.polityId > 0
          ? lastPt.polityId
          : world.getPolityAtPoint(lastPt.lng, lastPt.lat, endJdn);
      const destPolityId = world.getCityOwnerAt(destCity.id, endJdn);
      const differsCountry =
        endPolityId <= 0 ||
        destPolityId <= 0 ||
        endPolityId !== destPolityId;
      const straightWanderPts = computeGreatCircleWanderCost(
        lastPt.lat,
        lastPt.lng,
        destCity.lat,
        destCity.lng,
        room.mode,
        world.terrainGrid
      );
      const unfinishedPts = Math.max(0, sub.totalPoints);
      sub.totalPoints = Math.round(
        unfinishedPts +
          refScore +
          (differsCountry ? refScore : 0) +
          straightWanderPts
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

/**
 * Check if round timer expired or all players locked in; if so, finalize round scores & enter "reveal"
 */
export async function checkAndAdvanceRoundTimer(
  room: RoomState
): Promise<boolean> {
  return finalizePlayingRound(room, false);
}

/**
 * Immediately ends the active round (e.g. when the host clicks "End & Replay"),
 * optionally saving the host's latest submission first, then finalizing scores & reveal.
 */
export async function forceEndRoundOnRoom(
  room: RoomState,
  hostPlayer: RoomPlayer,
  incoming?: Partial<PlayerRoundSubmission>,
  forceReplace = false
): Promise<boolean> {
  if (room.status !== "playing") return false;
  if (incoming) {
    applySubmissionToRoom(room, hostPlayer, incoming, forceReplace);
  }
  return finalizePlayingRound(room, true);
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
 * Keeps full path fidelity up to `maxPoints` without ever truncating the end of a journey.
 */
export function compactSubmissionPath(
  raw: RoomState["rounds"][number]["bestPath"]["path"],
  maxPoints = 2400
) {
  if (raw.length <= maxPoints) return raw;
  const mustKeep = new Set<number>([0, raw.length - 1]);
  for (let i = 1; i < raw.length - 1; i++) {
    const p = raw[i];
    const prev = raw[i - 1];
    if (
      p.cityId !== undefined ||
      p.event ||
      p.jdn !== prev.jdn ||
      p.medium !== prev.medium ||
      p.pawnState !== prev.pawnState ||
      p.polityId !== prev.polityId
    ) {
      mustKeep.add(i);
      mustKeep.add(i - 1);
    }
  }
  const budget = Math.max(0, maxPoints - mustKeep.size);
  const optionalIndices: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (!mustKeep.has(i)) optionalIndices.push(i);
  }
  const chosen = new Set<number>(mustKeep);
  if (budget > 0 && optionalIndices.length > 0) {
    const step = optionalIndices.length / budget;
    for (let k = 0; k < budget; k++) {
      const idx =
        optionalIndices[
          Math.min(optionalIndices.length - 1, Math.floor(k * step))
        ];
      chosen.add(idx);
    }
  }
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    if (chosen.has(i)) out.push(raw[i]);
  }
  return out;
}

function applySubmissionToRoom(
  room: RoomState,
  player: RoomPlayer,
  incoming: Partial<PlayerRoundSubmission>,
  forceReplace = false
): PlayerRoundSubmission {
  const roundNum = room.currentRound;
  if (!room.submissions[roundNum]) {
    room.submissions[roundNum] = {};
  }
  const prevSub = room.submissions[roundNum][player.id];
  const newSub: PlayerRoundSubmission = {
    playerId: player.id,
    playerName: player.name,
    playerColor: player.color,
    reachedDestination: Boolean(incoming.reachedDestination),
    lockedIn: Boolean(incoming.lockedIn),
    submittedAt: Date.now(),
    yearsElapsed: Number(incoming.yearsElapsed || 0),
    daysElapsed: Math.round(Number(incoming.daysElapsed || 0)),
    landKm: Math.round(Number(incoming.landKm || 0)),
    seaKm: Math.round(Number(incoming.seaKm || 0)),
    totalPoints: Math.round(Number(incoming.totalPoints || 0)),
    path: Array.isArray(incoming.path)
      ? compactSubmissionPath(incoming.path, 2400)
      : [],
    summarySteps: Array.isArray(incoming.summarySteps)
      ? incoming.summarySteps.slice(0, 80)
      : [],
    chronicle: Array.isArray(incoming.chronicle)
      ? incoming.chronicle.slice(0, 120)
      : [],
  };

  if (
    room.mode === "efficient" &&
    prevSub &&
    prevSub.reachedDestination &&
    (!newSub.reachedDestination ||
      (!forceReplace && newSub.totalPoints > prevSub.totalPoints))
  ) {
    prevSub.lockedIn = prevSub.lockedIn || newSub.lockedIn;
    room.submissions[roundNum][player.id] = prevSub;
  } else if (prevSub && prevSub.lockedIn && !newSub.lockedIn && !forceReplace) {
    // Never let a stale periodic partial sync unlock a player who already sealed!
    room.submissions[roundNum][player.id] = prevSub;
  } else {
    room.submissions[roundNum][player.id] = newSub;
  }
  return room.submissions[roundNum][player.id];
}

export async function recordPlayerSubmission(
  room: RoomState,
  player: RoomPlayer,
  incoming: Partial<PlayerRoundSubmission>,
  forceReplace = false
): Promise<{
  savedSubmission?: PlayerRoundSubmission;
  advancedToReveal: boolean;
}> {
  if (room.status !== "playing") {
    return { advancedToReveal: false };
  }
  const saved = applySubmissionToRoom(room, player, incoming, forceReplace);
  await saveRoom(room);
  const advancedToReveal = await checkAndAdvanceRoundTimer(room);
  return {
    savedSubmission: room.submissions[room.currentRound]?.[player.id] || saved,
    advancedToReveal,
  };
}

/**
 * Hide other players' movements, reference paths, and prior rounds' bloat while status === "playing"
 */
export function sanitizeRoomForViewer(
  room: RoomState,
  viewerId?: string
): RoomState {
  if (room.status !== "playing") {
    return room;
  }

  const curRound = room.currentRound;
  const maskedRounds = room.rounds.map((r) => ({
    ...r,
    bestPath: EMPTY_BEST_PATH(),
  }));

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
      [curRound]: maskedCurSubs,
    },
  };
}
