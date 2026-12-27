// Drive the browser's WASM/WebGL pipeline by frame number. FFmpeg handles
// codecs, orientation and audio.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { link, mkdtemp, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer, createWebSocketStream } from "ws";

const args = process.argv.slice(2);
if (args.length !== 3 || !/\.mp4$/i.test(args[2])) {
  console.error("Usage: node scripts/render.mjs input.mp4 preset.json output.mp4");
  process.exit(2);
}
const [input, preset, output] = args.map((path) => resolve(path));
if (existsSync(output)) throw Error("Output already exists. Choose a new filename.");
const nodes = JSON.parse(await readFile(preset, "utf8"));
if (!Array.isArray(nodes)) throw Error("Expected a JSON array of composer nodes.");

const info = JSON.parse(
  execFileSync("ffprobe", [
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
  ]),
);
const video = info.streams[0];
if (!video) throw Error("No video stream found.");
let { width, height } = video;
if (video.side_data_list?.some((s) => Math.abs(s.rotation) === 90))
  [width, height] = [height, width];
const rate = video.avg_frame_rate === "0/0" ? video.r_frame_rate : video.avg_frame_rate;
const [num, den] = rate.split("/").map(Number);
if (!num || !den) throw Error("Could not determine frame rate.");

const processes = [];
function child(command, args, options) {
  const handle = spawn(command, args, options);
  processes.push(handle);
  return handle;
}

function decode(path, loop = false) {
  return child(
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
  );
}

// A rawvideo frame may span many pipe chunks. Reuse a single frame buffer,
// only advancing the decoder when the previous draw has completed.
async function* frames(stream, w, h) {
  if (!(w > 0 && h > 0)) throw Error("Invalid video dimensions.");
  const frame = new Uint8ClampedArray(w * h * 4);
  let offset = 0;
  for await (const chunk of stream) {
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
async function initialize({ nodes, width, height, socketURL, num, den }) {
  const { renderer } = await import("./renderer.js");
  const { image, assetUrl } = await import("./media.js");
  const { loadGifts } = await import("./gifts.js");
  const { giftModel } = await import("./gift-model.js");
  const { withScenes, painter } = await import("./scenes.js");
  const canvas = () => Object.assign(document.createElement("canvas"), { width, height });
  const output = canvas();
  const host = await renderer(output, (error) => {
    throw error;
  });
  const foundation = host.apply(nodes.filter((n) => !n.asset));
  await host.ready();
  const response = await fetch("./library/catalog.json");
  const assets = response.ok
    ? withScenes((await response.json()).packages).flatMap((p) => p.assets)
    : [];
  assets.push(...(await loadGifts()));
  const load = (file) => image(`./library/${file}`);
  const clear = assets.find((a) => a.name === "clear_filter");
  if (clear) host.upload("clearSkin", await load(clear.frames[0]));
  if (foundation) {
    const tone = assets.find((a) => a.name === `foundation0${foundation}_filter`);
    if (!tone) throw Error("Import Studio's foundation filters before rendering.");
    host.upload("foundation", await load(tone.frames[0]));
  }
  let layer;
  for (const { asset, effectPath } of nodes.filter((n) => n.asset)) {
    const entry = assets.find(
      (a) =>
        (a.ref ?? a.frames[0]) === effectPath && (a.kind === "lut" ? "grade" : "sticker") === asset,
    );
    if (!entry) throw Error("Missing Studio asset. Reimport the preset's library.");
    if (asset === "grade") host.upload(asset, await load(effectPath));
    else layer = entry;
  }
  const speed = nodes.findLast((n) => (n.keyVal?.key ?? n.key) === "fps");
  const fps = Number(speed?.keyVal?.val ?? speed?.value ?? (layer?.fps || 30));
  const source = canvas().getContext("2d");
  const result = canvas().getContext("2d", { alpha: false, willReadFrequently: true });
  const paint = layer?.kind === "scene" ? painter(layer) : null;
  const model = layer?.kind === "model" ? await giftModel(layer.id) : null;
  let previous;
  async function render(frame, overlay, ms) {
    if (overlay) host.upload("sticker", new ImageData(overlay, layer.width, layer.height));
    else if (layer && !model) {
      const index = Math.floor((ms * fps) / 1000);
      const at = (asset) => asset.frames[index % asset.frames.length];
      if (paint) {
        const images = await Promise.all(layer.parts.map((part) => load(at(part.asset))));
        host.upload("sticker", paint(images));
      } else if (previous !== at(layer)) {
        host.upload("sticker", await image(assetUrl(layer, at(layer))));
        previous = at(layer);
      }
    }
    source.putImageData(new ImageData(frame, width, height), 0, 0);
    host.draw(source.canvas, ms, { asset: layer, model });
    // H.264 has no alpha, so composite transparency against black.
    result.clearRect(0, 0, width, height);
    result.drawImage(output, 0, 0);
    return result.getImageData(0, 0, width, height).data;
  }
  const socket = new WebSocket(socketURL);
  socket.binaryType = "arraybuffer";
  let index = 0;
  socket.onmessage = async ({ data }) => {
    try {
      const size = width * height * 4;
      const frame = new Uint8ClampedArray(data, 0, size);
      const overlay = data.byteLength > size ? new Uint8ClampedArray(data, size) : null;
      socket.send(await render(frame, overlay, (index++ * den * 1000) / num));
    } catch (error) {
      socket.send(String(error));
    }
  };
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(Error("Could not connect to frame pipe."));
  });
  return layer?.kind === "video" ? layer : null;
}

let browser, transport;
const temp = await mkdtemp(join(dirname(output), ".render-"));
const file = join(temp, "render.mp4");
function stopChildren() {
  // A looping overlay decoder can be blocked writing to a full pipe.
  for (const p of processes) if (p.exitCode === null && !p.killed) p.kill("SIGKILL");
}
process.once("exit", stopChildren);
try {
  const server = child(process.execPath, [fileURLToPath(new URL("./serve.mjs", import.meta.url))], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, PORT: "0" },
  });
  const [line] = await once(server.stdout, "data", { signal: AbortSignal.timeout(10000) });
  const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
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
    verifyClient: ({ origin }) => origin === new URL(url).origin,
  });
  await once(transport, "listening");
  const socketURL = `ws://127.0.0.1:${transport.address().port}${path}`;
  const layer = await page.evaluate(initialize, { nodes, width, height, socketURL, num, den });
  const [socket] = transport.clients;
  const replies = createWebSocketStream(socket, { readableObjectMode: true })[
    Symbol.asyncIterator
  ]();
  let overlays;
  if (layer) {
    const path = layer.frames[0];
    if (!/^[a-f0-9]+\.(mp4|webm)$/.test(path)) throw Error("Invalid library video filename.");
    const folder = layer.packedAlpha ? "live-gifts" : "library";
    const decoder = decode(
      fileURLToPath(new URL(`../web/${folder}/${path}`, import.meta.url)),
      true,
    );
    overlays = frames(decoder.stdout, layer.width, layer.height);
  }
  const decoder = decode(input);
  const encoder = child(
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
  );
  let count = 0;
  async function* draw() {
    for await (const frame of frames(decoder.stdout, width, height)) {
      const overlay = (await overlays?.next())?.value;
      if (overlays && !overlay) throw Error("Could not decode overlay.");
      if (overlay) socket.send(frame, { fin: false });
      socket.send(overlay ?? frame);
      const { value } = await replies.next();
      if (typeof value === "string") throw Error(value);
      if (value?.length !== frame.length) throw Error("Incomplete frame from browser.");
      yield value;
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
