import { NextRequest, NextResponse } from "next/server";
import {
  broadcastModeChanged,
  broadcastPlayerEvent,
  broadcastPlayerLocked,
  broadcastRoomSnapshot,
} from "@/lib/roomRealtime";
import {
  advanceToNextRoundOrFinish,
  checkAndAdvanceRoundTimer,
  forceEndRoundOnRoom,
  getModeDurationSec,
  loadRoom,
  recordPlayerSubmission,
  renamePlayerInRoom,
  sanitizeRoomForViewer,
  saveRoom,
  startMatchOnRoom,
  withRoomLock,
} from "@/lib/roomStore";
import { GameMode, PlayerRoundSubmission } from "@/lib/types";

export const runtime = "nodejs";
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  const { code } = await context.params;
  const viewerId = req.nextUrl.searchParams.get("playerId") || undefined;
  const warmOnly = req.nextUrl.searchParams.get("warm") === "1";

  if (warmOnly) {
    // Ensure roomRealtime hub bridge is registered without throwing if room isn't in this VM
    void broadcastRoomSnapshot;
  }

  const result = await withRoomLock(code, async () => {
    const room = await loadRoom(code);
    if (!room) return null;

    if (viewerId) {
      const p = room.players.find((x) => x.id === viewerId);
      if (p) {
        p.lastSeenAt = Date.now();
      }
    }

    const ended = await checkAndAdvanceRoundTimer(room);
    if (ended) {
      broadcastRoomSnapshot(room, "round_end");
    }
    return room;
  });

  if (!result) {
    return NextResponse.json({ error: "Room not found" }, { status: 404 });
  }

  return NextResponse.json({
    room: sanitizeRoomForViewer(result, viewerId),
    serverNow: Date.now(),
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  const { code } = await context.params;

  try {
    const body = await req.json();
    const action = String(body.action || "");
    const playerId = String(body.playerId || "");

    return await withRoomLock(code, async () => {
      const room = await loadRoom(code);
      if (!room) {
        return NextResponse.json({ error: "Room not found" }, { status: 404 });
      }
      const player = room.players.find((p) => p.id === playerId);

      if (!player) {
        return NextResponse.json(
          { error: "Player not in this room" },
          { status: 403 }
        );
      }
      player.lastSeenAt = Date.now();

      if (action === "rename") {
        const res = await renamePlayerInRoom({
          code,
          playerId,
          playerName: String(body.playerName || ""),
        });
        if (res.error || !res.room || !res.player) {
          return NextResponse.json(
            { error: res.error || "Unable to rename player" },
            { status: 400 }
          );
        }
        broadcastPlayerEvent(res.room, "player_updated", res.player);
        return NextResponse.json({
          room: sanitizeRoomForViewer(res.room, playerId),
          serverNow: Date.now(),
        });
      } else if (action === "set_mode") {
        if (!player.isHost || room.status !== "lobby") {
          return NextResponse.json({ error: "Not allowed" }, { status: 403 });
        }
        if (["efficient", "quick", "adventurer"].includes(body.mode)) {
          room.mode = body.mode as GameMode;
          room.roundDurationSec = getModeDurationSec(room.mode);
          await saveRoom(room);
          broadcastModeChanged(room);
        }
      } else if (action === "start") {
        if (!player.isHost) {
          return NextResponse.json(
            { error: "Only the room host can start the game" },
            { status: 403 }
          );
        }
        const mode = ["efficient", "quick", "adventurer"].includes(body.mode)
          ? (body.mode as GameMode)
          : room.mode;
        await startMatchOnRoom(room, mode);
        broadcastRoomSnapshot(room, "round_start");
      } else if (action === "end_round") {
        if (!player.isHost) {
          return NextResponse.json(
            { error: "Only the room host can end the round for everyone" },
            { status: 403 }
          );
        }
        if (room.status === "playing") {
          const ended = await forceEndRoundOnRoom(
            room,
            player,
            body.submission as Partial<PlayerRoundSubmission> | undefined,
            Boolean(body.forceReplace)
          );
          if (ended) {
            broadcastRoomSnapshot(room, "round_end");
          }
        }
      } else if (action === "check_timer") {
        const expired = await checkAndAdvanceRoundTimer(room);
        if (expired) {
          broadcastRoomSnapshot(room, "round_end");
        }
      } else if (action === "submit") {
        const expired = await checkAndAdvanceRoundTimer(room);
        if (expired) {
          broadcastRoomSnapshot(room, "round_end");
        } else if (room.status === "playing") {
          const res = await recordPlayerSubmission(
            room,
            player,
            (body.submission as Partial<PlayerRoundSubmission>) || {},
            Boolean(body.forceReplace)
          );
          if (res.advancedToReveal) {
            broadcastRoomSnapshot(room, "round_end");
          } else if (res.savedSubmission && res.savedSubmission.lockedIn) {
            broadcastPlayerLocked(room, res.savedSubmission);
          }
        }
      } else if (action === "next_round") {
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
      } else if (action === "rematch") {
        if (player.isHost) {
          const mode = ["efficient", "quick", "adventurer"].includes(body.mode)
            ? (body.mode as GameMode)
            : room.mode;
          await startMatchOnRoom(room, mode);
          broadcastRoomSnapshot(room, "rematch");
        }
      }

      return NextResponse.json({
        room: sanitizeRoomForViewer(room, playerId),
        serverNow: Date.now(),
      });
    });
  } catch (err) {
    console.error(`POST /api/rooms/${code} error:`, err);
    return NextResponse.json(
      { error: "Room update failed" },
      { status: 500 }
    );
  }
}
