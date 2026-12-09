import { NextRequest, NextResponse } from "next/server";
import {
  advanceToNextRoundOrFinish,
  checkAndAdvanceRoundTimer,
  getModeDurationSec,
  loadRoom,
  sanitizeRoomForViewer,
  saveRoom,
  startMatchOnRoom,
} from "@/lib/roomStore";
import { CompactPathPoint, GameMode, PlayerRoundSubmission } from "@/lib/types";

/**
 * Keeps full path fidelity up to `maxPoints` without ever truncating the end of a journey.
 * If a path exceeds `maxPoints`, preserves every milestone (start, end, cities, events,
 * tick/medium/kingdom transitions) and uniformly thins only intermediate cruising samples.
 */
function compactSubmissionPath(
  raw: CompactPathPoint[],
  maxPoints = 2400
): CompactPathPoint[] {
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
      const idx = optionalIndices[Math.min(optionalIndices.length - 1, Math.floor(k * step))];
      chosen.add(idx);
    }
  }
  const out: CompactPathPoint[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (chosen.has(i)) out.push(raw[i]);
  }
  return out;
}

export const runtime = "nodejs";
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  const { code } = await context.params;
  const viewerId = req.nextUrl.searchParams.get("playerId") || undefined;

  const room = await loadRoom(code);
  if (!room) {
    return NextResponse.json({ error: "Room not found" }, { status: 404 });
  }

  if (viewerId) {
    const p = room.players.find((x) => x.id === viewerId);
    if (p) {
      p.lastSeenAt = Date.now();
    }
  }

  await checkAndAdvanceRoundTimer(room);

  return NextResponse.json({
    room: sanitizeRoomForViewer(room, viewerId),
    serverNow: Date.now(),
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  const { code } = await context.params;
  const room = await loadRoom(code);
  if (!room) {
    return NextResponse.json({ error: "Room not found" }, { status: 404 });
  }

  try {
    const body = await req.json();
    const action = String(body.action || "");
    const playerId = String(body.playerId || "");
    const player = room.players.find((p) => p.id === playerId);

    if (!player) {
      return NextResponse.json(
        { error: "Player not in this room" },
        { status: 403 }
      );
    }
    player.lastSeenAt = Date.now();

    if (action === "set_mode") {
      if (!player.isHost || room.status !== "lobby") {
        return NextResponse.json({ error: "Not allowed" }, { status: 403 });
      }
      if (["efficient", "quick", "adventurer"].includes(body.mode)) {
        room.mode = body.mode as GameMode;
        room.roundDurationSec = getModeDurationSec(room.mode);
        await saveRoom(room);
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
    } else if (action === "submit") {
      await checkAndAdvanceRoundTimer(room);
      if (room.status === "playing") {
        const roundNum = room.currentRound;
        if (!room.submissions[roundNum]) {
          room.submissions[roundNum] = {};
        }
        const prevSub = room.submissions[roundNum][playerId];
        const incoming = body.submission as Partial<PlayerRoundSubmission>;

        const newSub: PlayerRoundSubmission = {
          playerId,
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

        // In Efficient mode, if player already had a BETTER reached-destination path and isn't explicitly overwriting with a lower score on timeout, keep their best reached run!
        if (
          room.mode === "efficient" &&
          prevSub &&
          prevSub.reachedDestination &&
          (!newSub.reachedDestination ||
            (!body.forceReplace && newSub.totalPoints > prevSub.totalPoints))
        ) {
          prevSub.lockedIn = prevSub.lockedIn || newSub.lockedIn;
          room.submissions[roundNum][playerId] = prevSub;
        } else {
          room.submissions[roundNum][playerId] = newSub;
        }

        await saveRoom(room);
        await checkAndAdvanceRoundTimer(room);
      }
    } else if (action === "next_round") {
      if (room.status === "reveal") {
        player.readyForNext = true;
        // Host can advance immediately, or if all players clicked ready
        const allReady = room.players.every((p) => p.readyForNext);
        if (player.isHost || allReady) {
          await advanceToNextRoundOrFinish(room);
        } else {
          await saveRoom(room);
        }
      }
    } else if (action === "rematch") {
      if (player.isHost) {
        const mode = ["efficient", "quick", "adventurer"].includes(body.mode)
          ? (body.mode as GameMode)
          : room.mode;
        await startMatchOnRoom(room, mode);
      }
    }

    return NextResponse.json({
      room: sanitizeRoomForViewer(room, playerId),
      serverNow: Date.now(),
    });
  } catch (err) {
    console.error(`POST /api/rooms/${code} error:`, err);
    return NextResponse.json(
      { error: "Room update failed" },
      { status: 500 }
    );
  }
}
