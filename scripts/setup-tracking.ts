// Prepare a self-contained web root. The app never needs a CDN or a model server.
import { modelFiles } from "../web/model-files.ts";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const vendor = new URL("../web/vendor/mediapipe/", import.meta.url);
const runtime = new URL(import.meta.resolve("@mediapipe/tasks-vision"));
await mkdir(vendor, { recursive: true });
await cp(runtime, new URL("vision_bundle.mjs", vendor));
// The upstream bundle references this map with a different file name.
await cp(new URL("vision_bundle.mjs.map", runtime), new URL("vision_bundle_mjs.js.map", vendor));
await cp(new URL("wasm/", runtime), new URL("wasm/", vendor), { recursive: true });

function verified(bytes: Uint8Array | undefined, digest: string): boolean {
  return !!bytes && createHash("sha256").update(bytes).digest("hex") === digest;
}

for (const { file: name, url, sha256: digest } of Object.values(modelFiles)) {
  const file = new URL(name, vendor);
  const cached = await readFile(file).catch((error: unknown) => {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (verified(cached, digest)) continue;
  console.log(`Downloading ${name}`);
  const response = await fetch(url, {
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`${name} download failed (HTTP ${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!verified(bytes, digest)) throw new Error(`Unexpected SHA-256 for ${name}`);
  await writeFile(file, bytes);
}
console.log("MediaPipe runtime and both models ready in web/vendor/mediapipe/");
