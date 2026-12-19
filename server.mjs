import http from "node:http";
import next from "next";
import { WebSocketServer } from "ws";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "localhost";
const port = Number(process.env.PORT || 3000);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

await app.prepare();

const upgradeHandler = app.getUpgradeHandler();
const wss = new WebSocketServer({ noServer: true });

const server = http.createServer((req, res) => {
  handle(req, res);
});

const handleRoomUpgrade = async (req, socket, head) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const match = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9_-]+)\/ws\/?$/);
    if (!match) {
      return upgradeHandler(req, socket, head);
    }

    const code = match[1].toUpperCase();
    const playerId = url.searchParams.get("playerId") || "";

    // Ensure Next VM has loaded roomRealtime (which sets globalThis.__peregrinuAttachRoomSocket)
    if (typeof globalThis.__peregrinuAttachRoomSocket !== "function") {
      await fetch(
        `http://127.0.0.1:${port}/api/rooms/${encodeURIComponent(code)}?playerId=${encodeURIComponent(playerId)}&warm=1`
      ).catch(() => {});
    }

    const attach = globalThis.__peregrinuAttachRoomSocket;
    if (typeof attach !== "function") {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      attach(code, playerId, ws);
    });
  } catch {
    socket.destroy();
  }
};

// NextCustomServer.getRequestHandler() lazily attaches its own `upgrade` listener
// via setupWebSocketHandler(), which calls `socket.end()` on matched App Routes
// (including our Vercel Fluid Compute ws/route.ts). Keep handleRoomUpgrade as the
// sole `upgrade` listener so non-matching upgrades still forward to upgradeHandler.
server.on("newListener", (event, listener) => {
  if (event === "upgrade" && listener !== handleRoomUpgrade) {
    queueMicrotask(() => {
      server.off("upgrade", listener);
    });
  }
});

server.on("upgrade", handleRoomUpgrade);

server.listen(port, () => {
  console.log(`> Ready on http://${hostname}:${port} (WebSockets enabled)`);
});
