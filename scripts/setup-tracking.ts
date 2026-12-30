// Prepare a self-contained web root. The app never needs a CDN or a model server.
import { modelFiles } from "../web/model-files.ts";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";

const vendor = new URL("../web/vendor/mediapipe/", import.meta.url);
const onnxVendor = new URL("../web/vendor/onnx/", import.meta.url);
const ortVendor = new URL("../web/vendor/onnxruntime/", import.meta.url);
const runtime = new URL(import.meta.resolve("@mediapipe/tasks-vision"));
await mkdir(vendor, { recursive: true });
await cp(runtime, new URL("vision_bundle.mjs", vendor));
// The upstream bundle references this map with a different file name.
await cp(new URL("vision_bundle.mjs.map", runtime), new URL("vision_bundle_mjs.js.map", vendor));
await cp(new URL("wasm/", runtime), new URL("wasm/", vendor), { recursive: true });

// ONNX Runtime Web bundle + the one WASM binary the editor loads.
const ortDist = new URL("../node_modules/onnxruntime-web/dist/", import.meta.url);
await mkdir(ortVendor, { recursive: true });
for (const name of [
  "ort.wasm.min.mjs",
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
])
  await cp(new URL(name, ortDist), new URL(name, ortVendor));

function verified(bytes: Uint8Array | undefined, digest: string): boolean {
  return !!bytes && createHash("sha256").update(bytes).digest("hex") === digest;
}

const groups: Array<[URL, Array<(typeof modelFiles)[keyof typeof modelFiles]>]> = [
  [vendor, [modelFiles.face, modelFiles.segment]],
  [onnxVendor, [modelFiles.detector, modelFiles.mesh, modelFiles.canonical]],
];
for (const [dir, files] of groups) {
  await mkdir(dir, { recursive: true });
  for (const { file: name, url, sha256: digest } of files) {
    const file = new URL(name, dir);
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
}
console.log("MediaPipe runtime and models, ONNX models and runtime ready in web/vendor/");
