import { $ } from "bun";
import { copyFile, cp, mkdir, rm } from "node:fs/promises";

await rm("build", { recursive: true, force: true });
await $`tsc -p tsconfig.build.json`;
await mkdir("build/web/pkg", { recursive: true });
for (const name of [
  "pkg/effect_bridge.js",
  "pkg/effect_bridge.d.ts",
  "pkg/effect_bridge_bg.wasm",
  "pkg/effect_bridge_bg.wasm.d.ts",
  "head-turns.mp4",
  "portrait.jpg",
])
  await copyFile("web/" + name, "build/web/" + name);
await $`vite build`;
// Prepared ONNX models/runtime (bun run models) ship beside the editor when
// present; without them the tracker falls back to MediaPipe at runtime.
for (const dir of ["vendor/onnx", "vendor/onnxruntime"]) {
  try {
    await cp("web/" + dir, "build/web/" + dir, { recursive: true });
  } catch {
    console.log(dir + " not prepared; run bun run models for the ONNX tracker.");
  }
}
