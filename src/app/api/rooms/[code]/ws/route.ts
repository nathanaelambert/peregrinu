import { upgradeWebSocket } from "@vercel/functions";
import { NextRequest, NextResponse } from "next/server";
import { attachRoomWebSocket } from "@/lib/roomRealtime";

export const runtime = "nodejs";
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";

const REQ_CTX_SYMBOL = Symbol.for("@vercel/request-context");

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  const { code } = await context.params;
  const playerId = req.nextUrl.searchParams.get("playerId") || "";

  const ctxStore = (
    globalThis as Record<
      symbol,
      { get?: () => { upgradeWebSocket?: unknown } } | undefined
    >
  )[REQ_CTX_SYMBOL];
  const canUpgradeOnPlatform =
    typeof ctxStore?.get?.()?.upgradeWebSocket === "function";

  if (!canUpgradeOnPlatform) {
    return NextResponse.json(
      {
        error:
          "WebSocket upgrade is handled by Vercel Fluid Compute or server.mjs.",
      },
      { status: 426 }
    );
  }

  return upgradeWebSocket((ws) => {
    attachRoomWebSocket(code, playerId, ws);
  });
}
