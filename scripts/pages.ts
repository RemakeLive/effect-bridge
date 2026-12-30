import { $ } from "bun";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { modelFiles } from "../web/model-files.ts";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Stage only the public entry. The selected gift files are verified in the browser.
const out = "build/pages";
await $`bun x --no-install vite build --mode pages`;
const html = await readFile(join(out, "index.html"), "utf8");
const files = new Set(["index.html", "notices.txt"]);
for (const [, name] of html.matchAll(
  /(?:src|href)="\.\/(app-[\w-]+-[\w-]{8}\.js|assets\/[\w-]+-[\w-]{8}\.css)"/g,
))
  files.add(name);
assert.match(html, /src="\.\/app-index-[\w-]{8}\.js"/);
async function include(from: string, name: string) {
  const dest = join(out, name);
  await mkdir(dirname(dest), { recursive: true });
  await copyFile(from, dest);
  files.add(name);
}
for (const name of [
  "head-turns.mp4",
  "portrait.jpg",
  "pkg/effect_bridge.js",
  "pkg/effect_bridge_bg.wasm",
])
  await include(join("web", name), name);

// Use the lockfile's package, never the user's installed tracking cache.
const runtime = dirname(fileURLToPath(import.meta.resolve("@mediapipe/tasks-vision")));
for (const name of [
  "vision_bundle.mjs",
  "wasm/vision_wasm_internal.js",
  "wasm/vision_wasm_internal.wasm",
  "wasm/vision_wasm_nosimd_internal.js",
  "wasm/vision_wasm_nosimd_internal.wasm",
  "wasm/vision_wasm_module_internal.js",
  "wasm/vision_wasm_module_internal.wasm",
]) {
  await include(join(runtime, name), "vendor/mediapipe/" + name);
}
// ONNX face models ship in the artifact (same-origin; the release host
// sends no CORS headers). Downloads are SHA-256 pinned like the installers.
await mkdir(join(out, "vendor/onnx"), { recursive: true });
for (const kind of ["detector", "mesh", "canonical"] as const) {
  const { file, url, sha256 } = modelFiles[kind];
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw Error(`${file} download failed (HTTP ${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== sha256)
    throw Error(`Unexpected SHA-256 for ${file}`);
  await writeFile(join(out, "vendor/onnx", file), bytes);
  files.add("vendor/onnx/" + file);
}
for (const name of [
  "ort.wasm.min.mjs",
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
])
  await include(join("node_modules/onnxruntime-web/dist", name), "vendor/onnxruntime/" + name);
const notices = await Promise.all(
  [
    "THIRD_PARTY_NOTICES.md",
    "LICENSE",
    "node_modules/vue/LICENSE",
    "LICENSES/MediaPipe.txt",
    "web/ui/figtree/OFL.txt",
    "node_modules/fflate/LICENSE",
  ].map((file) => readFile(file, "utf8")),
);
await writeFile(join(out, "notices.txt"), notices.join("\n\n"));
const actual = (await readdir(out, { recursive: true, withFileTypes: true }))
  .filter((entry) => !entry.isDirectory())
  .map((entry) => {
    assert.ok(entry.isFile(), "Unexpected link in Pages artifact");
    return join(entry.parentPath, entry.name)
      .slice(out.length + 1)
      .replaceAll("\\", "/");
  });
assert.deepEqual(actual.sort(), [...files].sort(), "Unexpected Pages contents");
console.log("Verified " + files.size + " deployable files for the static editor.");
