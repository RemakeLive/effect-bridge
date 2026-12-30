// Validate the actual tarball from an isolated host with no project dependencies.
import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { $ } from "bun";
import { chromium } from "playwright";
import pkg from "../package.json" with { type: "json" };

const modules = [
  "node/index",
  "node/gifts",
  "node/obs",
  "web/index",
  "web/catalog",
  "web/controls",
  "web/gift-model",
  "web/gifts",
  "web/media",
  "web/renderer",
  "web/scenes",
  "web/signer",
  "web/tracking",
  "web/face-queue",
  "web/onnx-tracking",
  "web/model-files",
  "web/pkg/effect_bridge",
];
const required = new Set([
  "package.json",
  "LICENSE",
  "README.md",
  "THIRD_PARTY_NOTICES.md",
  "docs/web-sdk.md",
  "docs/live.md",
  "examples/live.ts",
  "build/web/index.html",
  "build/web/obs.html",
  "build/web/parallel.html",
  "build/web/directory.html",
  "build/web/head-turns.mp4",
  "build/web/portrait.jpg",
  "build/web/pkg/effect_bridge_bg.wasm",
  "build/web/pkg/effect_bridge_bg.wasm.d.ts",
  "build/web/vendor/onnx/face_detection_yunet_2026may.onnx",
  "build/web/vendor/onnx/face_mesh_Nx3x192x192.onnx",
  "build/web/vendor/onnx/canonical_face_model.obj",
  "build/web/vendor/onnxruntime/ort.wasm.min.mjs",
  "build/web/vendor/onnxruntime/ort-wasm-simd-threaded.mjs",
  "build/web/vendor/onnxruntime/ort-wasm-simd-threaded.wasm",
  ...modules.flatMap((name) => ["build/" + name + ".js", "build/" + name + ".d.ts"]),
]);

async function inventory(tarball: string) {
  const files = await new Bun.Archive(await Bun.file(tarball).arrayBuffer()).files();
  for (const path of required)
    assert.ok(files.has("package/" + path), "Missing " + path + ". Run bun run build first.");

  // Only ship the hashed chunks and styles referenced by Vite's entry pages.
  // The editor and SDK must share the one WASM binary in web/pkg.
  const allowed = new Set(required);
  for (const page of ["index", "parallel", "directory", "obs"]) {
    const html = await files.get("package/build/web/" + page + ".html")?.text();
    assert.ok(html, "Missing HTML for " + page);
    assert.match(html, new RegExp('src="\\./app-' + page + '-[\\w-]{8}\\.js"'));
    for (const [, asset] of html.matchAll(
      /(?:src|href)="\.\/(app-[\w-]+-[\w-]{8}\.js|assets\/[\w-]+-[\w-]{8}\.css)"/g,
    )) {
      const path = "build/web/" + asset;
      assert.ok(files.has("package/" + path), "Missing Vite asset " + path);
      allowed.add(path);
    }
  }
  for (const file of files.keys()) {
    assert.ok(file.startsWith("package/"), "Unexpected archive prefix " + file);
    const path = file.slice("package/".length);
    assert.ok(allowed.has(path), "Unexpected package file " + path);
  }
  return files;
}

async function install(tarball: string, work: string) {
  await Bun.write(
    join(work, "package.json"),
    JSON.stringify({
      name: "consumer",
      type: "module",
      private: true,
      dependencies: { [pkg.name]: "file:./" + tarball },
    }),
  );
  await $`bun install --ignore-scripts --no-progress --prefer-offline`.cwd(work).quiet();
  await copyFile("tests/consumer.ts", join(work, "consumer.ts"));
  await Bun.write(
    join(work, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        strict: true,
        types: [],
        lib: ["ES2022", "DOM"],
        noEmit: true,
      },
      files: ["consumer.ts"],
    }),
  );
  const compiler = resolve("node_modules/typescript/bin/tsc");
  await $`bun ${compiler} -p tsconfig.json`.cwd(work);
}

async function verifyEditor(work: string) {
  // Check that each exported path resolves inside this clean installation.
  function entry(suffix: string, file: string) {
    const path = Bun.resolveSync(pkg.name + suffix, work);
    assert.equal(path, join(work, "node_modules", pkg.name, "build", file));
    return pathToFileURL(path).href;
  }
  entry("/wasm", "web/pkg/effect_bridge_bg.wasm");
  const sdk: typeof import("../web/index.ts") = await import(entry("", "web/index.js"));
  assert.equal(typeof sdk.createEffectBridge, "function");
  const host: typeof import("../node/index.ts") = await import(entry("/node", "node/index.js"));
  const editor = await host.startEditor();
  try {
    const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(editor.url);
      await page.locator("#status:text('WebGL 2')").waitFor();
      const pixel = await page.evaluate(async () => {
        const { createEffectBridge }: typeof import("../web/index.ts") = await import(
          new URL("./index.js", location.href).href
        );
        const input = document.createElement("canvas");
        const output = document.createElement("canvas");
        const ctx = input.getContext("2d");
        if (!ctx) throw Error("Canvas 2D unavailable");
        ctx.fillStyle = "#f00";
        ctx.fillRect(0, 0, input.width, input.height);
        const fx = await createEffectBridge(output);
        try {
          await fx.apply([{ key: "saturation", value: 0 }]);
          fx.render(input, 0);
          const gl = output.getContext("webgl2");
          if (!gl) throw Error("WebGL 2 unavailable");
          const result = new Uint8Array(4);
          gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, result);
          return [...result];
        } finally {
          fx.dispose();
        }
      });
      assert.deepEqual(pixel, [54, 54, 54, 255]);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  } finally {
    await editor.close();
  }
}

export async function checkPackage(destination?: string): Promise<string> {
  const work = await mkdtemp(join(tmpdir(), "effect-bridge-consumer-"));
  const filename = pkg.name.slice(1).replace("/", "-") + "-" + pkg.version + ".tgz";
  const archive = join(work, filename);
  try {
    await $`bun pm pack --filename ${archive} --ignore-scripts --quiet`.quiet();
    const files = await inventory(archive);
    await install(filename, work);
    await verifyEditor(work);
    if (destination) {
      await mkdir(destination, { recursive: true });
      await copyFile(archive, join(destination, filename));
    }
    console.log(
      filename,
      files.size,
      "files. Isolated Bun install, TypeScript, editor and WASM pixel checks passed.",
    );
    return filename;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (import.meta.main) await checkPackage(process.argv[2]);
