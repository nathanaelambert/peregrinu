import { NextRequest } from "next/server";
import { attachRoomSubscriber } from "@/lib/roomRealtime";

export const runtime = "nodejs";
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  const { code } = await context.params;
  const playerId = req.nextUrl.searchParams.get("playerId") || "";
  const encoder = new TextEncoder();

  let cleanup: (() => void) | null = null;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      cleanup = attachRoomSubscriber(code, playerId, {
        playerId,
        send: (jsonText) => {
          if (closed) return;
          controller.enqueue(encoder.encode(`data: ${jsonText}\n\n`));
        },
        close: () => {
          if (closed) return;
          closed = true;
          try {
            controller.close();
          } catch {
            // Already closed
          }
        },
        isOpen: () => !closed,
      });

      const keepAlive = setInterval(() => {
        if (closed) {
          clearInterval(keepAlive);
          return;
        }
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          clearInterval(keepAlive);
        }
      }, 25000);

      req.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(keepAlive);
        cleanup?.();
        try {
          controller.close();
        } catch {
          // Ignore
        }
      });
    },
    cancel() {
      closed = true;
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
