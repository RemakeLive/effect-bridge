// Replace the bundled test files (web/portrait.jpg, web/head-turns.mp4) with
// a video and/or photo recorded in OBS. The originals are backed up once
// under target/test-media-backup/ and restored with --restore.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const backupDir = join(root, "target", "test-media-backup");
const videoSpec = { width: 768, height: 432, name: "head-turns.mp4" };
const photoSpec = { width: 1280, height: 720, name: "portrait.jpg" };

const args = process.argv.slice(2);
function flag(name: string) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
}
const has = (name: string) => args.includes(name);
if (has("--help") || has("-h")) {
  console.log(`Usage: bun run obs-media [options]

Convert OBS recordings into the editor test files (web/portrait.jpg and
web/head-turns.mp4, same size/codec as the bundled samples).

  --video PATH      OBS recording (.mp4/.mkv/.mov/.webm).
                    Default: newest timestamped recording in
                    $OBS_RECORDING_PATH or your home directory.
  --photo PATH      Still image or OBS screenshot (.png/.jpg/.webp/...).
  --latest-photo    Use the newest screenshot in ~/Imágenes/Capturas de
                    pantalla (or ~/Pictures/Screenshots, then OBS path).
  --frame-at SEC    Take portrait.jpg from this second of the video
                    instead of a separate photo (ignored with --photo).
  --start SECONDS   Skip this many seconds at the start of the video.
  --seconds SECONDS Keep only this many seconds of video.
  --fit crop|pad    crop (default, keeps the upper-centre of the frame) or
                    pad (whole frame, black bars).
  --no-video        Do not replace the video (skip auto-detection).
  --out-dir DIR     Destination directory (default: web/).
  --restore         Copy the backed-up bundled files back.
  --help            Show this text.

Either --video or --photo may be omitted to replace only one file.
After replacing, run: bun run build   (or bun start / bun run dev)`);
  process.exit(0);
}

const outDir = resolve(flag("--out-dir") ?? join(root, "web"));
const fit = flag("--fit") ?? "crop";
if (fit !== "crop" && fit !== "pad") throw Error("--fit must be crop or pad");

const obsDir = resolve(process.env.OBS_RECORDING_PATH || process.env.HOME || "~");
const recordingName = /^\d{4}-\d{2}-\d{2}[\sT].*\.(mp4|mkv|mov|webm)$/i;
function latest(dir: string, test: (name: string) => boolean) {
  if (!existsSync(dir)) return undefined;
  return readdirSync(dir)
    .filter(test)
    .map((name) => join(dir, name))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

if (has("--restore")) {
  for (const spec of [photoSpec, videoSpec]) {
    const backup = join(backupDir, spec.name);
    if (!existsSync(backup)) throw Error("No backup at " + backup + "; nothing to restore.");
    mkdirSync(outDir, { recursive: true });
    copyFileSync(backup, join(outDir, spec.name));
    console.log("restored " + spec.name + " <- " + backup);
  }
  process.exit(0);
}

let video = flag("--video");
if (!video && !has("--no-video")) video = latest(obsDir, (n) => recordingName.test(n));
let photo = flag("--photo");
if (!photo && has("--latest-photo"))
  photo =
    latest(join(process.env.HOME ?? "~", "Imágenes", "Capturas de pantalla"), (n) =>
      /\.(png|jpe?g|webp)$/i.test(n),
    ) ??
    latest(join(process.env.HOME ?? "~", "Pictures", "Screenshots"), (n) =>
      /\.(png|jpe?g|webp)$/i.test(n),
    ) ??
    latest(obsDir, (n) => /\.(png|jpe?g|webp)$/i.test(n));
const frameAt = flag("--frame-at");
let photoSeek: string | undefined;
if (frameAt !== undefined && !photo) {
  if (!video) throw Error("--frame-at needs a video: pass --video or record in OBS.");
  photo = video;
  photoSeek = frameAt;
}
if (!video && !photo) {
  console.error(
    "Nothing to convert. Pass --video and/or --photo, or record in OBS first.\n" +
      "OBS recordings are looked up in " +
      obsDir +
      ". Set OBS_RECORDING_PATH to override.",
  );
  process.exit(2);
}

function backup(name: string) {
  const target = join(backupDir, name);
  const current = join(outDir, name);
  if (!existsSync(target) && existsSync(current)) {
    mkdirSync(backupDir, { recursive: true });
    copyFileSync(current, target);
    console.log("backup " + name + " -> " + target);
  }
}

function cover(w: number, h: number) {
  return fit === "pad"
    ? `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1`
    : `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:(iw-${w})/2:(ih-${h})*0.35,setsar=1`;
}

function convert(input: string, output: string, filter: string, extra: string[], seek?: string) {
  if (!existsSync(input)) throw Error("Input not found: " + input);
  const tmp = output.replace(/(\.[^.]+)$/, ".tmp$1");
  const run = spawnSync(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      ...(seek ? ["-ss", seek] : []),
      "-i",
      input,
      "-vf",
      filter,
      ...extra,
      tmp,
    ],
    { stdio: "inherit" },
  );
  if (run.status !== 0) throw Error("ffmpeg failed for " + input);
  renameSync(tmp, output);
}

function probe(path: string) {
  const out = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=codec_name,width,height",
      "-of",
      "json",
      path,
    ],
    { encoding: "utf8" },
  );
  return JSON.parse(out).streams?.[0] as
    | { codec_name: string; width: number; height: number }
    | undefined;
}

function check(path: string, spec: typeof videoSpec, codec: string) {
  const s = probe(path);
  if (!s || s.width !== spec.width || s.height !== spec.height || s.codec_name !== codec)
    throw Error(`Unexpected output for ${spec.name}: ${JSON.stringify(s)}`);
  console.log(`${spec.name}: ${s.codec_name} ${s.width}x${s.height} <- ${path}`);
}

mkdirSync(outDir, { recursive: true });
if (photo) {
  backup(photoSpec.name);
  const dest = join(outDir, photoSpec.name);
  convert(
    resolve(photo),
    dest,
    cover(photoSpec.width, photoSpec.height),
    ["-frames:v", "1", "-q:v", "4"],
    photoSeek,
  );
  check(dest, photoSpec, "mjpeg");
}
if (video) {
  backup(videoSpec.name);
  const dest = join(outDir, videoSpec.name);
  convert(
    resolve(video),
    dest,
    `fps=12,${cover(videoSpec.width, videoSpec.height)}`,
    [
      ...(flag("--seconds") ? ["-t", flag("--seconds")!] : []),
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
    ],
    flag("--start"),
  );
  check(dest, videoSpec, "h264");
}
console.log("Done. Rebuild or restart the editor: bun run build && bun start");
console.log("Undo with: bun run obs-media --restore");
