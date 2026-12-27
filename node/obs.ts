import { WebSocketServer, type WebSocket } from "ws";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

// Shared by the packaged host and the local Vite server. Callers own routing
// of other WebSocket endpoints such as HMR and the authenticated LIVE channel.
export function createOutput() {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  const rooms = new WeakMap<WebSocket, { id: string; role: string }>();

  return {
    upgrade(host: string, req: IncomingMessage, socket: Duplex, head: Buffer) {
      if (req.headers.host !== host || req.headers.origin !== "http://" + host)
        return socket.destroy();
      const match = /^\/(publish|watch)\/([a-f0-9]{32})$/.exec(req.url ?? "");
      if (!match) return socket.destroy();
      sockets.handleUpgrade(req, socket, head, (ws) => {
        const [, role, id] = match;
        if (!role || !id) return ws.terminate();
        ws.on("error", () => ws.terminate());
        const peers = () =>
          [...sockets.clients].filter(
            (c) =>
              c !== ws &&
              rooms.get(c)?.id === id &&
              rooms.get(c)?.role !== role &&
              c.readyState === 1,
          );
        rooms.set(ws, { id, role });
        if (role === "watch") {
          const update = () =>
            peers().forEach((c) =>
              c.send(
                String(
                  [...sockets.clients].filter(
                    (w) =>
                      rooms.get(w)?.id === id &&
                      rooms.get(w)?.role === "watch" &&
                      w.readyState === 1,
                  ).length,
                ),
              ),
            );
          update();
          ws.on("close", update);
        } else {
          ws.send(String(peers().length));
          ws.on("message", (data, binary) => {
            if (binary) for (const viewer of peers()) if (!viewer.bufferedAmount) viewer.send(data);
          });
          ws.on("close", () => peers().forEach((c) => c.send("clear")));
        }
      });
    },
    close() {
      for (const viewer of sockets.clients) viewer.terminate();
      sockets.close();
    },
  };
}
