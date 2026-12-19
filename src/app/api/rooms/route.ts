import { NextRequest, NextResponse } from "next/server";
import {
  broadcastPlayerEvent,
} from "@/lib/roomRealtime";
import {
  createRoom,
  joinRoom,
  sanitizeRoomForViewer,
} from "@/lib/roomStore";
import { GameMode } from "@/lib/types";

export const runtime = "nodejs";
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = body.action as string;

    if (action === "create") {
      const hostId = String(body.playerId || "");
      const hostName = String(body.playerName || "");
      const mode = (["efficient", "quick", "adventurer"].includes(body.mode)
        ? body.mode
        : "efficient") as GameMode;
      const autoStartSolo = Boolean(body.autoStartSolo);

      if (!hostId) {
        return NextResponse.json(
          { error: "Missing playerId" },
          { status: 400 }
        );
      }

      const room = await createRoom({
        hostId,
        hostName,
        mode,
        autoStartSolo,
      });
      return NextResponse.json({
        room: sanitizeRoomForViewer(room, hostId),
        serverNow: Date.now(),
      });
    }

    if (action === "join") {
      const code = String(body.code || "");
      const playerId = String(body.playerId || "");
      const playerName = String(body.playerName || "");
      if (!code || !playerId) {
        return NextResponse.json(
          { error: "Missing invite code or playerId" },
          { status: 400 }
        );
      }
      const res = await joinRoom({ code, playerId, playerName });
      if (res.error || !res.room) {
        return NextResponse.json(
          { error: res.error || "Unable to join room" },
          { status: 400 }
        );
      }
      if (res.player) {
        broadcastPlayerEvent(
          res.room,
          res.isNew ? "player_joined" : "player_updated",
          res.player
        );
      }
      return NextResponse.json({
        room: sanitizeRoomForViewer(res.room, playerId),
        serverNow: Date.now(),
      });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    console.error("POST /api/rooms error:", err);
    return NextResponse.json(
      { error: "Failed to process room request" },
      { status: 500 }
    );
  }
}
