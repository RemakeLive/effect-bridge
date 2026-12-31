// Serve only the web build. Relay rendered frames between local browser sources.
// No camera, model or video files are uploaded or saved by this server.
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { once } from "node:events";
import { subscribe } from "./gifts.js";
import { createOutput } from "./obs.js";

/** Structural subset of TikTokLive and Node's EventEmitter. */
export interface GiftEmitter {
  on(event: "gift", listener: (gift: unknown) => void): unknown;
  off(event: "gift", listener: (gift: unknown) => void): unknown;
}

export interface EditorOptions {
  /** Choose a free port by default. The server always binds to 127.0.0.1. */
  port?: number;
  /** A trusted directory containing a prepared Effect Bridge editor. */
  webRoot?: string | URL;
  /**
   * Directory containing the optional vendor, live-gifts and library subdirectories.
   * Its files take precedence. The editor files are used for any that it does not include.
   */
  assetsRoot?: string | URL;
  /** Attach a gift listener for the lifetime of this editor. Disabled by default. */
  gifts?: GiftEmitter;
}

export interface Editor {
  /** Private local editor URL, including the current session's credential when gifts are enabled. */
  readonly url: string;
  /** Connected gift viewers, independent of the OBS video relay. */
  readonly viewers: number;
  /** Detach listeners and shut down all editor connections. Safe to await repeatedly. */
  close(): Promise<void>;
}

const types: Record<string, string> = {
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
async function findInside(base: string, relative: string): Promise<string> {
  const file = await realpath(resolve(base, relative));
  if (!file.startsWith(base + sep)) throw Error("Outside editor root");
  return file;
}

// Do not expose the rest of the source tree as a fallback for unbuilt paths.
async function findFile(root: string, assets: string | undefined, path: string): Promise<string> {
  const mount = assets && /^\/(vendor|live-gifts|library)\//.exec(path)?.[1];
  if (mount) {
    try {
      return await findInside(resolve(assets, mount), path.slice(mount.length + 2));
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    }
  }
  return findInside(root, path === "/" ? "index.html" : "." + path);
}

/** Serve the editor over IPv4 loopback. A host can supply its own gift emitter. */
export async function startEditor({
  port = 0,
  webRoot,
  assetsRoot,
  gifts,
}: EditorOptions = {}): Promise<Editor> {
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new RangeError("port must be an integer from 0 through 65535");
  const source = !webRoot && import.meta.url.endsWith(".ts");
  const root = await realpath(
    webRoot ?? new URL(source ? "../build/web/" : "../web/", import.meta.url),
  );
  const assets = assetsRoot ?? (source ? new URL("../web/", import.meta.url) : undefined);
  const media = assets ? await realpath(assets) : undefined;
  if (!(await stat(resolve(root, "index.html"))).isFile())
    throw new Error("Missing web/index.html");
  let host: string;
  const live = gifts == null ? null : subscribe(gifts);
  const server = createServer(async (req, res) => {
    try {
      if (req.headers.host !== host || !req.url || (req.method !== "HEAD" && req.method !== "GET"))
        throw Error();
      const pathname = decodeURIComponent(new URL(req.url, "http://" + host).pathname);
      const file = await findFile(root, media, pathname);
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
      if (size === 0) return res.end();
      const stream = createReadStream(file, { start, end });
      res.on("close", () => stream.destroy());
      stream.on("error", () => res.destroy()).pipe(res);
    } catch {
      res.writeHead(404).end();
    }
  });

  const output = createOutput();
  server.on("upgrade", (req, socket, head) => {
    if (live && req.url === "/gifts") {
      if (req.headers.host !== host || req.headers.origin !== "http://" + host)
        return socket.destroy();
      return live.upgrade(req, socket, head);
    }
    return output.upgrade(host, req, socket, head);
  });
  try {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw Error("Failed to bind loopback server.");
    host = "127.0.0.1:" + address.port;
  } catch (error) {
    live?.close();
    output.close();
    throw error;
  }

  let stopping: Promise<void> | undefined;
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
        output.close();
      });
      return stopping;
    },
  };
}
