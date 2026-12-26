import type { WebSocket } from "ws";
import {
  advanceToNextRoundOrFinish,
  checkAndAdvanceRoundTimer,
  forceEndRoundOnRoom,
  hasExternalKvStore,
  kvGetRoomRevision,
  loadRoom,
  recordPlayerSubmission,
  renamePlayerInRoom,
  sanitizeRoomForViewer,
  saveRoom,
  startMatchOnRoom,
  withRoomLock,
} from "./roomStore";
import {
  GameMode,
  PlayerRoundSubmission,
  RoomPlayer,
  RoomServerPushEvent,
  RoomState,
} from "./types";

interface RoomSubscriber {
  playerId: string;
  send: (jsonText: string) => void;
  close: () => void;
  isOpen: () => boolean;
}

interface RoomHub {
  subscribers: Set<RoomSubscriber>;
  expiryTimer: ReturnType<typeof setTimeout> | null;
  kvWatcher: ReturnType<typeof setInterval> | null;
  lastKnownUpdatedAt: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __peregrinuRoomHubs: Map<string, RoomHub> | undefined;
  // eslint-disable-next-line no-var
  var __peregrinuAttachRoomSocket:
    | ((code: string, playerId: string, ws: WebSocket) => void)
    | undefined;
}

function getHubs(): Map<string, RoomHub> {
  if (!globalThis.__peregrinuRoomHubs) {
    globalThis.__peregrinuRoomHubs = new Map<string, RoomHub>();
  }
  return globalThis.__peregrinuRoomHubs;
}

function getOrCreateHub(code: string): RoomHub {
  const clean = code.trim().toUpperCase();
  const hubs = getHubs();
  let hub = hubs.get(clean);
  if (!hub) {
    hub = {
      subscribers: new Set(),
      expiryTimer: null,
      kvWatcher: null,
      lastKnownUpdatedAt: 0,
    };
    hubs.set(clean, hub);
  }
  return hub;
}

function scheduleRoomExpiryTimer(room: RoomState, hub: RoomHub) {
  if (hub.expiryTimer) {
    clearTimeout(hub.expiryTimer);
    hub.expiryTimer = null;
  }
  if (room.status !== "playing" || !room.roundEndsAt || hub.subscribers.size === 0) {
    return;
  }
  const delayMs = Math.max(50, room.roundEndsAt - Date.now() + 80);
  hub.expiryTimer = setTimeout(async () => {
    hub.expiryTimer = null;
    try {
      await withRoomLock(room.code, async () => {
        const latest = await loadRoom(room.code);
        if (!latest) return;
        const ended = await checkAndAdvanceRoundTimer(latest);
        if (ended) {
          broadcastRoomSnapshot(latest, "round_end");
        } else if (latest.status === "playing" && latest.roundEndsAt) {
          scheduleRoomExpiryTimer(latest, hub);
        }
      });
    } catch {
      // Ignore transient timer failure
    }
  }, delayMs);
}

function ensureKvWatcher(code: string, hub: RoomHub) {
  if (!hasExternalKvStore() || hub.kvWatcher || hub.subscribers.size === 0) {
    return;
  }
  const clean = code.trim().toUpperCase();
  // Server-side revision check when scaled across multiple serverless instances with Redis
  hub.kvWatcher = setInterval(async () => {
    if (hub.subscribers.size === 0) {
      if (hub.kvWatcher) {
        clearInterval(hub.kvWatcher);
        hub.kvWatcher = null;
      }
      return;
    }
    const rev = await kvGetRoomRevision(clean);
    if (rev && rev > hub.lastKnownUpdatedAt) {
      const latest = await loadRoom(clean);
      if (latest && latest.updatedAt > hub.lastKnownUpdatedAt) {
        const type =
          latest.status === "reveal" || latest.status === "finished"
            ? "round_end"
            : latest.status === "playing"
              ? "round_start"
              : "room_snapshot";
        broadcastRoomSnapshot(latest, type);
      }
    } else {
      // Also check whether an active round timer has expired across instances
      const latest = await loadRoom(clean);
      if (
        latest &&
        latest.status === "playing" &&
        latest.roundEndsAt !== null &&
        Date.now() >= latest.roundEndsAt
      ) {
        await withRoomLock(clean, async () => {
          const fresh = await loadRoom(clean);
          if (!fresh) return;
          const ended = await checkAndAdvanceRoundTimer(fresh);
          if (ended) {
            broadcastRoomSnapshot(fresh, "round_end");
          }
        });
      }
    }
  }, 600);
}

function sendEventToSubscriber(sub: RoomSubscriber, ev: RoomServerPushEvent) {
  if (!sub.isOpen()) return;
  try {
    sub.send(JSON.stringify(ev));
  } catch {
    // Ignore broken pipe
  }
}

export function broadcastRoomSnapshot(
  room: RoomState,
  eventType:
    | "room_snapshot"
    | "round_start"
    | "round_end"
    | "rematch" = "room_snapshot"
): void {
  const hub = getOrCreateHub(room.code);
  hub.lastKnownUpdatedAt = Math.max(hub.lastKnownUpdatedAt, room.updatedAt);
  scheduleRoomExpiryTimer(room, hub);

  const now = Date.now();
  for (const sub of Array.from(hub.subscribers)) {
    if (!sub.isOpen()) {
      hub.subscribers.delete(sub);
      continue;
    }
    sendEventToSubscriber(sub, {
      type: eventType,
      room: sanitizeRoomForViewer(room, sub.playerId),
      serverNow: now,
    });
  }
}

export function broadcastRoomDelta(
  room: RoomState,
  ev: RoomServerPushEvent
): void {
  const hub = getOrCreateHub(room.code);
  hub.lastKnownUpdatedAt = Math.max(hub.lastKnownUpdatedAt, room.updatedAt);
  scheduleRoomExpiryTimer(room, hub);

  const jsonText = JSON.stringify(ev);
  for (const sub of Array.from(hub.subscribers)) {
    if (!sub.isOpen()) {
      hub.subscribers.delete(sub);
      continue;
    }
    try {
      sub.send(jsonText);
    } catch {
      hub.subscribers.delete(sub);
    }
  }
}

export function broadcastPlayerEvent(
  room: RoomState,
  type: "player_joined" | "player_updated",
  player: RoomPlayer
): void {
  broadcastRoomDelta(room, {
    type,
    player,
    players: room.players,
    updatedAt: room.updatedAt,
    serverNow: Date.now(),
  });
}

export function broadcastModeChanged(room: RoomState): void {
  broadcastRoomDelta(room, {
    type: "mode_changed",
    mode: room.mode,
    roundDurationSec: room.roundDurationSec,
    updatedAt: room.updatedAt,
    serverNow: Date.now(),
  });
}

export function broadcastPlayerLocked(
  room: RoomState,
  submission: PlayerRoundSubmission
): void {
  const hub = getOrCreateHub(room.code);
  hub.lastKnownUpdatedAt = Math.max(hub.lastKnownUpdatedAt, room.updatedAt);
  const now = Date.now();
  for (const sub of Array.from(hub.subscribers)) {
    if (!sub.isOpen()) {
      hub.subscribers.delete(sub);
      continue;
    }
    const payloadSub =
      sub.playerId === submission.playerId
        ? submission
        : {
            ...submission,
            yearsElapsed: 0,
            daysElapsed: 0,
            landKm: 0,
            seaKm: 0,
            totalPoints: 0,
            path: [],
            summarySteps: [],
            chronicle: [],
          };
    sendEventToSubscriber(sub, {
      type: "player_locked",
      roundNumber: room.currentRound,
      submission: payloadSub,
      updatedAt: room.updatedAt,
      serverNow: now,
    });
  }
}

async function handleSocketClientMessage(
  code: string,
  playerId: string,
  rawText: string,
  sub: RoomSubscriber
): Promise<void> {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return;
  }
  const type = String(msg.type || msg.action || "");
  if (type === "ping") {
    sendEventToSubscriber(sub, { type: "pong", serverNow: Date.now() });
    return;
  }

  await withRoomLock(code, async () => {
    const room = await loadRoom(code);
    if (!room) return;
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return;
    player.lastSeenAt = Date.now();

    if (type === "rename") {
      const res = await renamePlayerInRoom({
        code,
        playerId,
        playerName: String(msg.playerName || ""),
      });
      if (res.room && res.player) {
        broadcastPlayerEvent(res.room, "player_updated", res.player);
      }
    } else if (type === "set_mode") {
      if (!player.isHost || room.status !== "lobby") return;
      if (["efficient", "quick", "adventurer"].includes(String(msg.mode))) {
        room.mode = msg.mode as GameMode;
        room.roundDurationSec = room.mode === "efficient" ? 300 : 120;
        await saveRoom(room);
        broadcastModeChanged(room);
      }
    } else if (type === "start") {
      if (!player.isHost) return;
      const mode = ["efficient", "quick", "adventurer"].includes(String(msg.mode))
        ? (msg.mode as GameMode)
        : room.mode;
      await startMatchOnRoom(room, mode);
      broadcastRoomSnapshot(room, "round_start");
    } else if (type === "end_round") {
      if (!player.isHost || room.status !== "playing") return;
      const ended = await forceEndRoundOnRoom(
        room,
        player,
        msg.submission as Partial<PlayerRoundSubmission> | undefined,
        Boolean(msg.forceReplace)
      );
      if (ended) {
        broadcastRoomSnapshot(room, "round_end");
      }
    } else if (type === "check_timer") {
      if (room.status !== "playing") {
        sendEventToSubscriber(sub, {
          type:
            room.status === "reveal" || room.status === "finished"
              ? "round_end"
              : "room_snapshot",
          room: sanitizeRoomForViewer(room, playerId),
          serverNow: Date.now(),
        });
        return;
      }
      const endedByTimer = await checkAndAdvanceRoundTimer(room);
      if (endedByTimer) {
        broadcastRoomSnapshot(room, "round_end");
      }
    } else if (type === "submit") {
      if (room.status !== "playing") {
        sendEventToSubscriber(sub, {
          type:
            room.status === "reveal" || room.status === "finished"
              ? "round_end"
              : "room_snapshot",
          room: sanitizeRoomForViewer(room, playerId),
          serverNow: Date.now(),
        });
        return;
      }
      const endedByTimer = await checkAndAdvanceRoundTimer(room);
      if (endedByTimer) {
        broadcastRoomSnapshot(room, "round_end");
        return;
      }
      const res = await recordPlayerSubmission(
        room,
        player,
        (msg.submission as Partial<PlayerRoundSubmission>) || {},
        Boolean(msg.forceReplace)
      );
      if (res.advancedToReveal) {
        broadcastRoomSnapshot(room, "round_end");
      } else if (res.savedSubmission && res.savedSubmission.lockedIn) {
        broadcastPlayerLocked(room, res.savedSubmission);
      }
    } else if (type === "next_round") {
      if (room.status === "reveal") {
        player.readyForNext = true;
        const allReady = room.players.every((p) => p.readyForNext);
        if (player.isHost || allReady) {
          await advanceToNextRoundOrFinish(room);
          if ((room.status as string) === "playing") {
            broadcastRoomSnapshot(room, "round_start");
          } else {
            broadcastRoomSnapshot(room, "round_end");
          }
        } else {
          await saveRoom(room);
          broadcastPlayerEvent(room, "player_updated", player);
        }
      }
    } else if (type === "rematch") {
      if (!player.isHost) return;
      const mode = ["efficient", "quick", "adventurer"].includes(String(msg.mode))
        ? (msg.mode as GameMode)
        : room.mode;
      await startMatchOnRoom(room, mode);
      broadcastRoomSnapshot(room, "rematch");
    }
  });
}

export function attachRoomSubscriber(
  code: string,
  playerId: string,
  sub: RoomSubscriber
): () => void {
  const clean = code.trim().toUpperCase();
  const hub = getOrCreateHub(clean);
  hub.subscribers.add(sub);
  ensureKvWatcher(clean, hub);

  // Push immediate snapshot upon subscription
  void (async () => {
    try {
      const room = await loadRoom(clean);
      if (!room || !sub.isOpen()) return;
      const ended = await checkAndAdvanceRoundTimer(room);
      hub.lastKnownUpdatedAt = Math.max(hub.lastKnownUpdatedAt, room.updatedAt);
      scheduleRoomExpiryTimer(room, hub);
      sendEventToSubscriber(sub, {
        type: ended ? "round_end" : "room_snapshot",
        room: sanitizeRoomForViewer(room, playerId),
        serverNow: Date.now(),
      });
    } catch {
      // Ignore initial snapshot error
    }
  })();

  return () => {
    hub.subscribers.delete(sub);
    if (hub.subscribers.size === 0) {
      if (hub.expiryTimer) {
        clearTimeout(hub.expiryTimer);
        hub.expiryTimer = null;
      }
      if (hub.kvWatcher) {
        clearInterval(hub.kvWatcher);
        hub.kvWatcher = null;
      }
    }
  };
}

export function attachRoomWebSocket(
  code: string,
  playerId: string,
  ws: WebSocket
): void {
  const sub: RoomSubscriber = {
    playerId,
    send: (txt) => ws.send(txt),
    close: () => ws.close(),
    isOpen: () => ws.readyState === ws.OPEN,
  };

  const cleanup = attachRoomSubscriber(code, playerId, sub);

  ws.on("message", (data) => {
    const rawText = typeof data === "string" ? data : data.toString("utf8");
    void handleSocketClientMessage(code, playerId, rawText, sub);
  });
  ws.on("close", cleanup);
  ws.on("error", cleanup);
}

// Expose bridge so local dev/prod custom HTTP+WS server hands sockets into the same Next VM hub
globalThis.__peregrinuAttachRoomSocket = attachRoomWebSocket;
