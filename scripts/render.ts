// Drive the browser's WASM/WebGL pipeline by frame number. FFmpeg handles
// codecs, orientation and audio.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { link, mkdtemp, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import { WebSocketServer, type RawData, type WebSocket as Peer } from "ws";
import type { Asset } from "../web/scenes.ts";
import type { ComposerNode } from "../web/index.ts";

interface ProbedVideo {
  width: number;
  height: number;
  avg_frame_rate: string;
  r_frame_rate: string;
  side_data_list?: { rotation?: number }[];
}

interface DrawOptions {
  nodes: ComposerNode[];
  width: number;
  height: number;
  socketURL: string;
  num: number;
  den: number;
}

interface VideoLayer {
  name: string;
  width: number;
  height: number;
  packedAlpha: boolean;
}

const args = process.argv.slice(2);
if (args.length !== 3 || !/\.mp4$/i.test(args[2])) {
  console.error("Usage: bun scripts/render.ts input.mp4 preset.json output.mp4");
  process.exit(2);
}
const [input, preset, output] = args.map((path) => resolve(path));
if (existsSync(output)) throw Error("Output already exists. Choose a new filename.");
const nodes: ComposerNode[] = JSON.parse(await readFile(preset, "utf8"));
if (!Array.isArray(nodes)) throw Error("Expected a JSON array of composer nodes.");

const info: { streams: ProbedVideo[] } = JSON.parse(
  execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-select_streams",
      "V:0",
      "-show_entries",
      "stream=width,height,avg_frame_rate,r_frame_rate:stream_side_data=rotation",
      "-of",
      "json",
      input,
    ],
    { encoding: "utf8" },
  ),
);
const video = info.streams[0];
if (!video) throw Error("No video stream found.");
let { width, height } = video;
if (video.side_data_list?.some((s) => Math.abs(s.rotation ?? 0) === 90))
  [width, height] = [height, width];
const rate = video.avg_frame_rate === "0/0" ? video.r_frame_rate : video.avg_frame_rate;
const [num, den] = rate.split("/").map(Number);
if (!num || !den) throw Error("Could not determine frame rate.");

const processes: ChildProcess[] = [];
function track<T extends ChildProcess>(handle: T): T {
  processes.push(handle);
  return handle;
}

function decode(path: string, loop = false) {
  return track(
    spawn(
      "ffmpeg",
      [
        "-v",
        "error",
        "-xerror",
        "-protocol_whitelist",
        "file",
        ...(loop ? ["-stream_loop", "-1"] : []),
        "-i",
        path,
        "-map",
        "0:V:0",
        "-vf",
        `fps=${rate}`,
        "-pix_fmt",
        "rgba",
        "-f",
        "rawvideo",
        "pipe:1",
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    ),
  );
}

// A rawvideo frame may span many pipe chunks. Reuse a single frame buffer,
// only advancing the decoder when the previous draw has completed.
async function* frames(stream: Readable, w: number, h: number) {
  if (!(w > 0 && h > 0)) throw Error("Invalid video dimensions.");
  const frame = Buffer.alloc(w * h * 4);
  let offset = 0;
  for await (const chunk of stream) {
    if (!(chunk instanceof Uint8Array)) throw Error("Expected raw video bytes.");
    for (let i = 0; i < chunk.length;) {
      const n = Math.min(chunk.length - i, frame.length - offset);
      frame.set(chunk.subarray(i, i + n), offset);
      offset += n;
      i += n;
      if (offset === frame.length) {
        yield frame;
        offset = 0;
      }
    }
  }
  if (offset) throw Error("Truncated video frame.");
}

// Runs inside Chromium. Resolve only catalog entries, never paths supplied by
// a preset. Animated overlays must finish decoding before each draw.
async function initialize({
  nodes,
  width,
  height,
  socketURL,
  num,
  den,
}: DrawOptions): Promise<VideoLayer | null> {
  // Chromium imports the compiled ESM from the editor's origin. No preset
  // or user media can influence these entry points.
  const { renderer }: typeof import("../web/renderer.ts") = await import(
    new URL("renderer.js", location.href).href
  );
  const { image, assetUrl }: typeof import("../web/media.ts") = await import(
    new URL("media.js", location.href).href
  );
  const { loadGifts }: typeof import("../web/catalog.ts") = await import(
    new URL("catalog.js", location.href).href
  );
  const { giftModel }: typeof import("../web/gift-model.ts") = await import(
    new URL("gift-model.js", location.href).href
  );
  const { withScenes, painter }: typeof import("../web/scenes.ts") = await import(
    new URL("scenes.js", location.href).href
  );
  const canvas = () => Object.assign(document.createElement("canvas"), { width, height });
  const output = canvas();
  const host = await renderer(output, (error) => {
    throw error;
  });
  const foundation = host.apply(nodes.filter((n) => !n.asset));
  await host.ready();
  const response = await fetch("./library/catalog.json");
  const assets: Asset[] = response.ok
    ? withScenes((await response.json()).packages).flatMap((p) => p.assets)
    : [];
  assets.push(...(await loadGifts()));
  const load = (file: string) => image(`./library/${file}`);
  const clear = assets.find((a) => a.name === "clear_filter");
  if (clear) host.upload("clearSkin", await load(clear.frames[0]));
  if (foundation) {
    const tone = assets.find((a) => a.name === `foundation0${foundation}_filter`);
    if (!tone) throw Error("Import Studio's foundation filters before rendering.");
    host.upload("foundation", await load(tone.frames[0]));
  }
  let layer: Asset | undefined;
  for (const { asset, effectPath } of nodes.filter((n) => n.asset)) {
    const entry = assets.find(
      (a) =>
        (a.ref ?? a.frames[0]) === effectPath && (a.kind === "lut" ? "grade" : "sticker") === asset,
    );
    if (!entry) throw Error("Missing Studio asset. Reimport the preset's library.");
    if (asset === "grade") host.upload(asset, await load(entry.frames[0]));
    else layer = entry;
  }
  const speed = nodes.findLast((n) => (n.keyVal?.key ?? n.key) === "fps");
  const fps = Number(speed?.keyVal?.val ?? speed?.value ?? (layer?.fps || 30));
  function surface(read = false) {
    const ctx = canvas().getContext("2d", { alpha: !read, willReadFrequently: read });
    if (!ctx) throw Error("Could not create a 2D frame buffer.");
    return ctx;
  }
  const source = surface();
  const result = surface(true);
  const scene = layer?.kind === "scene" ? layer : undefined;
  const paint = scene && painter(scene);
  const model = layer?.kind === "model" ? await giftModel(layer.id) : null;
  let previous: string | undefined;
  async function render(
    frame: Uint8ClampedArray<ArrayBuffer>,
    overlay: Uint8ClampedArray<ArrayBuffer> | null,
    ms: number,
  ) {
    if (overlay && layer?.width && layer.height)
      host.upload("sticker", new ImageData(overlay, layer.width, layer.height));
    else if (layer && !model) {
      const index = Math.floor((ms * fps) / 1000);
      const at = (asset: { frames: readonly string[] }) =>
        asset.frames[index % asset.frames.length];
      if (paint && scene?.parts) {
        const images = await Promise.all(scene.parts.map((part) => load(at(part.asset))));
        host.upload("sticker", paint(images));
      } else if (previous !== at(layer)) {
        host.upload("sticker", await image(assetUrl(layer, at(layer))));
        previous = at(layer);
      }
    }
    source.putImageData(new ImageData(frame, width, height), 0, 0);
    host.draw(source.canvas, ms, layer ? { asset: layer, model } : null);
    // H.264 has no alpha, so composite transparency against black.
    result.clearRect(0, 0, width, height);
    result.drawImage(output, 0, 0);
    return result.getImageData(0, 0, width, height).data;
  }
  const socket = new WebSocket(socketURL);
  socket.binaryType = "arraybuffer";
  let index = 0;
  socket.onmessage = async ({ data }: MessageEvent<ArrayBuffer>) => {
    try {
      const size = width * height * 4;
      const frame = new Uint8ClampedArray(data, 0, size);
      const overlay = data.byteLength > size ? new Uint8ClampedArray(data, size) : null;
      socket.send(await render(frame, overlay, (index++ * den * 1000) / num));
    } catch (error) {
      socket.send(String(error));
    }
  };
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(Error("Could not connect to frame pipe."));
  });
  if (!layer || layer.kind !== "video") return null;
  if (!layer.width || !layer.height) throw Error("Missing video layer dimensions.");
  return {
    name: layer.frames[0],
    width: layer.width,
    height: layer.height,
    packedAlpha: "packedAlpha" in layer && layer.packedAlpha === true,
  };
}

// A single complete message works on both ws and Bun's WebSocket server.
// Wait for each response before reusing the input and overlay buffers.
function exchange(socket: Peer, frame: Buffer, overlay?: Buffer): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail(new Error("Frame render timed out.")), 30000);
    function clear() {
      clearTimeout(timer);
      socket.off("message", received);
      socket.off("error", fail);
      socket.off("close", closed);
    }
    function fail(error: Error) {
      clear();
      reject(error);
    }
    function closed() {
      fail(new Error("Browser closed the frame pipe."));
    }
    function received(value: RawData, binary: boolean) {
      clear();
      if (!binary) return reject(new Error(String(value)));
      const bytes = Array.isArray(value)
        ? Buffer.concat(value)
        : value instanceof ArrayBuffer
          ? new Uint8Array(value)
          : value;
      if (bytes.byteLength !== frame.byteLength)
        return reject(new Error("Incomplete frame from browser."));
      resolve(bytes);
    }
    socket.once("message", received);
    socket.once("error", fail);
    socket.once("close", closed);
    socket.send(overlay ? Buffer.concat([frame, overlay]) : frame);
  });
}

let browser: Browser | undefined, transport: WebSocketServer | undefined;
const temp = await mkdtemp(join(dirname(output), ".render-"));
const file = join(temp, "render.mp4");
function stopChildren() {
  // A looping overlay decoder can be blocked writing to a full pipe.
  for (const p of processes) if (p.exitCode === null && !p.killed) p.kill("SIGKILL");
}
process.once("exit", stopChildren);
try {
  const server = track(
    spawn(process.execPath, [fileURLToPath(new URL("./serve.ts", import.meta.url))], {
      stdio: ["ignore", "pipe", "inherit"],
      env: { ...process.env, PORT: "0" },
    }),
  );
  const [line] = await once(server.stdout, "data", { signal: AbortSignal.timeout(10000) });
  const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
  if (!url) throw Error("Could not start the local editor server.");
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage();
  // A local text document gives Chromium the app's origin without starting
  // the editor and its own animation loop.
  await page.goto(new URL("renderer.js", url).href);
  // Binary loopback avoids serializing full-resolution frames as JSON.
  // Only one input and its optional overlay are in flight at a time.
  const path = `/${crypto.randomUUID()}`;
  transport = new WebSocketServer({
    host: "127.0.0.1",
    port: 0,
    path,
    maxPayload: width * height * 4,
    verifyClient: ({ origin }: { origin: string }) => origin === new URL(url).origin,
  });
  await once(transport, "listening");
  const address = transport.address();
  if (typeof address === "string" || !address) throw Error("Could not open frame pipe.");
  const socketURL = `ws://127.0.0.1:${address.port}${path}`;
  const layer = await page.evaluate(initialize, { nodes, width, height, socketURL, num, den });
  const [socket] = transport.clients;
  if (!socket) throw Error("Browser did not open the frame pipe.");
  let overlays: ReturnType<typeof frames> | undefined;
  if (layer) {
    const path = layer.name;
    if (!/^[a-f0-9]+\.(mp4|webm)$/.test(path)) throw Error("Invalid library video filename.");
    const folder = layer.packedAlpha ? "live-gifts" : "library";
    const decoder = decode(
      fileURLToPath(new URL(`../web/${folder}/${path}`, import.meta.url)),
      true,
    );
    overlays = frames(decoder.stdout, layer.width, layer.height);
  }
  const decoder = decode(input);
  const encoder = track(
    spawn(
      "ffmpeg",
      [
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pixel_format",
        "rgba",
        "-video_size",
        `${width}x${height}`,
        "-framerate",
        rate,
        "-i",
        "pipe:0",
        "-protocol_whitelist",
        "file",
        "-i",
        input,
        "-map",
        "0:v",
        "-map",
        "1:a:0?",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-c:v",
        "libx264",
        "-crf",
        "18",
        "-vf",
        "pad=ceil(iw/2)*2:ceil(ih/2)*2",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        file,
      ],
      { stdio: ["pipe", "ignore", "inherit"] },
    ),
  );
  let count = 0;
  async function* draw() {
    for await (const frame of frames(decoder.stdout, width, height)) {
      const overlay = (await overlays?.next())?.value;
      if (overlays && !overlay) throw Error("Could not decode overlay.");
      yield await exchange(socket, frame, overlay || undefined);
      count++;
      if (count % 100 === 0) console.log(count, "frames rendered");
    }
  }
  const [dec, enc] = await Promise.all([
    once(decoder, "close"),
    once(encoder, "close"),
    pipeline(draw(), encoder.stdin),
  ]);
  if (dec[0] !== 0 || enc[0] !== 0 || !count) throw Error("FFmpeg export failed.");
  await link(file, output);
  console.log(`Exported ${count} frames at ${rate} fps to ${output}`);
} finally {
  stopChildren();
  transport?.close();
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
}
