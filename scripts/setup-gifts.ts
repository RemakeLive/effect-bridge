// Install only the repository's pinned resources. Neither LIVE message URLs
// nor scripts from the downloaded archives are used here.
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { unzipSync } from "fflate";
import { exportMeshes } from "./gift-mesh.ts";
import entries from "../web/tiktok-gifts.json" with { type: "json" };

const root = join(import.meta.dir, "..");
const cache = join(root, "target", "probes", "common");
const output = join(root, "web", "live-gifts");
const maxBytes = 4 * 1024 * 1024;

function sha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function verified(path: string, url: string, digest: string) {
  const file = Bun.file(path);
  if ((await file.exists()) && file.size <= maxBytes) {
    const local = await file.bytes();
    if (sha256(local) === digest) return local;
  }

  const response = await fetch(url, { signal: AbortSignal.timeout(40000) });
  if (!response.ok || !response.body)
    throw Error(`Failed to download ${basename(path)} (HTTP ${response.status})`);
  const reader = response.body.getReader();
  const buffer = new Uint8Array(maxBytes);
  let offset = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (offset + value.length > maxBytes) {
      await reader.cancel();
      throw Error("Size limit exceeded for " + basename(path));
    }
    buffer.set(value, offset);
    offset += value.length;
  }
  const data = buffer.subarray(0, offset);
  if (sha256(data) !== digest)
    throw Error(
      `Unexpected bytes for ${basename(path)}. Verify the TikTok catalog before updating.`,
    );
  await Bun.write(path, data);
  return data;
}

async function heartMe(archive: Uint8Array, count: number) {
  // Both the face sprite and the screen fallback use the same sequence.
  const folder = join(output, "7934");
  await mkdir(folder, { recursive: true });
  const prefix = "AmazingFeature/Aniseq_1675423930/Aniseq_1675423930_";
  const sequence = unzipSync(archive, {
    filter: ({ name }) => name.startsWith(prefix) && name.endsWith(".png"),
  });
  for (let i = 0; i < count; i++) {
    const name = String(i).padStart(3, "0") + ".png";
    const frame = sequence[prefix + name];
    if (!frame) throw Error("Missing Heart Me frame " + name);
    await Bun.write(join(folder, name), frame);
  }
}

async function moneyGun(archive: Uint8Array) {
  const packet = unzipSync(archive, {
    filter: ({ name }) => name === "config.json" || name === "output.mp4",
  });
  const config: {
    portrait: { has_audio: boolean; rgbFrame: number[]; aFrame: number[]; f: number };
  } = JSON.parse(new TextDecoder().decode(packet["config.json"]));
  const video = config.portrait;
  if (
    video.has_audio ||
    JSON.stringify(video.rgbFrame) !== "[0,0,720,1280]" ||
    JSON.stringify(video.aFrame) !== "[720,0,720,1280]" ||
    video.f !== 116 ||
    !packet["output.mp4"]
  )
    throw Error("Unsupported AlphaPlayer layout");
  await Bun.write(join(output, "7168.mp4"), packet["output.mp4"]);
}

await mkdir(cache, { recursive: true });
await mkdir(output, { recursive: true });
for (const entry of entries) {
  console.log(`Preparing ${entry.name} (${entry.id})`);
  await verified(join(output, entry.id + ".webp"), entry.icon, entry.icon_sha256);
  if (entry.type === 1) continue;
  if (!entry.archive || !entry.sha256) throw Error("Missing archive pin for " + entry.name);
  const archive = await verified(
    join(cache, entry.primary_effect_id + ".zip"),
    entry.archive,
    entry.sha256,
  );
  if (entry.id === 7934 && entry.sequence) await heartMe(archive, entry.sequence.frames);
  else if (entry.id === 7168) await moneyGun(archive);
  else if (entry.id !== 6104 && entry.id !== 6427) throw Error("Unsupported gift " + entry.id);
}
await exportMeshes(cache, output);
await Bun.write(join(output, "catalog.json"), JSON.stringify(entries, null, 2) + "\n");
