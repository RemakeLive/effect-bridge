// Serve only the web build. Relay rendered frames between local browser sources.
// No camera, model or video files are uploaded or saved by this server.
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { once } from "node:events";
import { subscribe } from "./gifts.js";
import { WebSocketServer } from "ws";

const types = {
  ".html": "text/html",
  ".mjs": "text/javascript",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};
/** Serve the editor over IPv4 loopback. A host can supply its own gift emitter. */
export async function startEditor({
  port = 0,
  webRoot = new URL("../web/", import.meta.url),
  gifts,
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new RangeError("port must be an integer from 0 through 65535");
  const root = await realpath(webRoot);
  if (!(await stat(resolve(root, "index.html"))).isFile())
    throw new Error("Missing web/index.html");
  let host;
  const live = gifts == null ? null : subscribe(gifts);
  const server = createServer(async (req, res) => {
    try {
      if (req.headers.host !== host || !["HEAD", "GET"].includes(req.method)) throw Error();
      const pathname = decodeURIComponent(new URL(req.url, "http://" + host).pathname);
      const file = await realpath(resolve(root, pathname === "/" ? "index.html" : "." + pathname));
      if (!file.startsWith(root + sep)) throw Error();
      const info = await stat(file);
      if (!info.isFile()) throw Error();
      const { size } = info;
      let start = 0,
        end = size - 1;
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
      if (range) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(end, Number(range[2]));
        if (start > end) {
          res.writeHead(416).end();
          return;
        }
        res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
      }
      res.writeHead(range ? 206 : 200, {
        "Content-Type": types[extname(file)] || "application/octet-stream",
        "Content-Length": end - start + 1,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-cache",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Security-Policy": "frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff",
      });
      if (req.method === "HEAD") return res.end();
      const stream = createReadStream(file, { start, end });
      res.on("close", () => stream.destroy());
      stream.on("error", () => res.destroy()).pipe(res);
    } catch {
      res.writeHead(404).end();
    }
  });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  server.on("upgrade", (req, socket, head) => {
    if (req.headers.host !== host || req.headers.origin !== "http://" + host)
      return socket.destroy();
    if (live && req.url === "/gifts") return live.upgrade(req, socket, head);
    const match = /^\/(publish|watch)\/([a-f0-9]{32})$/.exec(req.url);
    if (!match) return socket.destroy();
    sockets.handleUpgrade(req, socket, head, (ws) => {
      const [, role, id] = match;
      ws.on("error", () => ws.terminate());
      const peers = () =>
        [...sockets.clients].filter(
          (c) => c !== ws && c.id === id && c.role !== role && c.readyState === 1,
        );
      ws.id = id;
      ws.role = role;
      if (role === "watch") {
        const update = () =>
          peers().forEach((c) =>
            c.send(
              String(
                [...sockets.clients].filter(
                  (w) => w.id === id && w.role === "watch" && w.readyState === 1,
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
  });
  try {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    host = "127.0.0.1:" + server.address().port;
  } catch (error) {
    live?.close();
    sockets.close();
    throw error;
  }

  let stopping;
  return {
    url: "http://" + host + "/" + (live ? "#gifts=" + live.token : ""),
    get viewers() {
      return live?.viewers ?? 0;
    },
    close() {
      if (stopping) return stopping;
      stopping = new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
        live?.close();
        for (const viewer of sockets.clients) viewer.terminate();
        sockets.close();
      });
      return stopping;
    },
  };
}
