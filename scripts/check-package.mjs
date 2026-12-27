// Exercise the shipped files, including the wasm-pack output ignored by Git.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const pkg = JSON.parse(await readFile("package.json", "utf8"));
const work = await mkdtemp(join(tmpdir(), "effect-bridge-consumer-"));
const npm = (args, cwd = process.cwd()) =>
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, encoding: "utf8" });
let browser, editor;
try {
  const destination = process.argv[2] ? resolve(process.argv[2]) : work;
  const output = JSON.parse(
    npm(["pack", "--json", "--ignore-scripts", "--pack-destination", destination]),
  );
  // npm 12 keys results by package name. Previous releases return an array.
  const { files, filename } = output[0] ?? output[pkg.name];
  const paths = files.map(({ path }) => path);
  for (const name of [
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "web/index.js",
    "web/index.d.ts",
    "web/pkg/effect_bridge.js",
    "web/pkg/effect_bridge_bg.wasm",
    "node/index.js",
    "node/index.d.ts",
  ])
    assert.ok(paths.includes(name), "Missing " + name);
  for (const path of paths) {
    assert.match(
      path,
      /^(?:package\.json|LICENSE|README\.md|THIRD_PARTY_NOTICES\.md|docs\/[\w-]+\.md|examples\/live\.mjs|node\/[\w.-]+|web\/(?:[\w.-]+|pkg\/effect_bridge[\w.]+))$/,
    );
  }

  await writeFile(join(work, "package.json"), '{"name":"consumer","type":"module","private":true}');
  npm(
    ["install", "--no-audit", "--no-fund", "--ignore-scripts", join(destination, filename)],
    work,
  );
  await copyFile("tests/consumer.ts", join(work, "consumer.ts"));
  await writeFile(
    join(work, "tsconfig.json"),
    (await readFile("tsconfig.json", "utf8")).replace("tests/consumer.ts", "consumer.ts"),
  );
  execFileSync(process.execPath, [resolve("node_modules/typescript/bin/tsc"), "--noEmit"], {
    cwd: work,
    stdio: "inherit",
  });
  await writeFile(
    join(work, "host.mjs"),
    `
    import { createEffectBridge } from "@remakelive/effect-bridge";
    import { startEditor } from "@remakelive/effect-bridge/node";
    if (typeof createEffectBridge !== "function") throw Error("Missing browser entry");
    export const editor = await startEditor();
  `,
  );
  ({ editor } = await import(pathToFileURL(join(work, "host.mjs"))));
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(editor.url);
  await page.locator("#status:text('WebGL 2')").waitFor();
  const pixel = await page.evaluate(async () => {
    const { createEffectBridge } = await import("./index.js");
    const input = document.createElement("canvas"),
      output = document.createElement("canvas");
    const ctx = input.getContext("2d");
    ctx.fillStyle = "#f00";
    ctx.fillRect(0, 0, input.width, input.height);
    const fx = await createEffectBridge(output);
    try {
      await fx.apply([{ key: "saturation", value: 0 }]);
      fx.render(input, 0);
      const gl = output.getContext("webgl2");
      const result = new Uint8Array(4);
      gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, result);
      return [...result];
    } finally {
      fx.dispose();
    }
  });
  assert.deepEqual(pixel, [54, 54, 54, 255]);
  assert.deepEqual(errors, []);
  console.log(
    filename,
    paths.length,
    "files. Downstream TypeScript, Node, editor and WASM pixel checks passed.",
  );
} finally {
  await browser?.close();
  await editor?.close();
  await rm(work, { recursive: true, force: true });
}
