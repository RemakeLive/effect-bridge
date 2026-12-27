import assert from "node:assert/strict";
import { chromium } from "playwright";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const work = await mkdtemp(join(tmpdir(), "effect-bridge-"));
const server = spawn(process.execPath, ["scripts/serve.mjs"], { env: { ...process.env, PORT: 0 } });
let browser;
try {
  const [log] = await once(server.stdout, "data");
  const url = log.toString().match(/http:\/\/127.0.0.1:\d+\//)[0];
  browser = await chromium.launch({
    args: [
      "--enable-unsafe-swiftshader",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => {
    console.error(e);
    errors.push(e.message);
  });
  const get = (s) => page.locator(s);
  const click = (s) => get(s).click();
  const upload = async (s, file) => {
    const picker = page.waitForEvent("filechooser");
    await click(s);
    await (await picker).setFiles(file);
  };
  const download = async (s) => {
    const pending = page.waitForEvent("download");
    await click(s);
    const d = await pending;
    const file = join(work, d.suggestedFilename());
    await d.saveAs(file);
    return file;
  };
  const param = (k, v) =>
    get('[data-key="' + k + '"]').evaluate((input, value) => {
      if (input.type === "checkbox") input.checked = !!value;
      else input.value = value;
      input.dispatchEvent(new Event("input"));
    }, v);
  await page.goto(url);
  await get("#status:text('WebGL 2')").waitFor();
  const color = await page.evaluate(async () => {
    const { renderer } = await import("./renderer.js");
    const dst = document.createElement("canvas");
    dst.width = dst.height = 16;
    const r = await renderer(dst, (e) => {
      throw e;
    });
    const src = document.createElement("canvas");
    src.width = src.height = 16;
    const c = src.getContext("2d");
    c.fillStyle = "#00ff00";
    c.fillRect(0, 0, 16, 16);
    const gl = dst.getContext("webgl2");
    function sample(nodes) {
      r.apply(nodes);
      r.draw(src, 100);
      const pixel = new Uint8Array(4);
      gl.readPixels(8, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return [...pixel];
    }
    const first = sample([]);
    const key = sample([{ key: "enable_chroma_key", value: true }]);
    const gray = sample([{ effectPath: "test", keyVal: { key: "saturation", val: "0" } }]);
    const cube = document.createElement("canvas");
    cube.width = cube.height = 8;
    const tex = cube.getContext("2d");
    for (let b = 0; b < 4; b++)
      for (let g = 0; g < 4; g++)
        for (let red = 0; red < 4; red++) {
          tex.fillStyle = "rgb(" + [(3 - red) * 85, (3 - g) * 85, (3 - b) * 85].join(",") + ")";
          tex.fillRect(4 * (b % 2) + red, 4 * (b >> 1) + g, 1, 1);
        }
    r.upload("grade", cube);
    const invert = sample([{ key: "lut", value: 1 }]);
    r.upload("sticker", src);
    const layer = sample([
      { key: "overlayOnly", value: 1 },
      { key: "overlayOpacity", value: 0.5 },
    ]);
    return { first, key, gray, invert, layer, error: gl.getError() };
  });
  assert.deepEqual(color.first, [0, 255, 0, 255]);
  assert.equal(color.key[3], 0);
  assert.deepEqual(color.gray, [182, 182, 182, 255]);
  assert.deepEqual(color.invert, [255, 0, 255, 255]);
  assert.deepEqual(color.layer, [0, 255, 0, 128]);
  assert.equal(color.error, 0);
  console.log("WASM and GPU pixels passed");
  await click("#camera");
  await get("#camera.active").waitFor();
  await click("#demo");
  await get("#demo.active").waitFor();
  const file = join(work, "clip.webm");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=320x180:rate=15",
    "-f",
    "lavfi",
    "-i",
    "anullsrc",
    "-t",
    "4",
    "-c:v",
    "libvpx",
    "-c:a",
    "libopus",
    file,
  ]);
  await upload("#file", file);
  await get("#size:text('320 × 180')").waitFor();
  await param("saturation", 10);
  const preset = await download("#save");
  assert.equal(JSON.parse(await readFile(preset, "utf8")).find((x) => x.key === "saturation").value, 10);
  await click("#reset");
  await upload("#load", preset);
  await get("output:text-is('10')").waitFor();
  await click("#record");
  await page.waitForTimeout(1300);
  const result = await download("#record");
  const streams = JSON.parse(
    execFileSync("ffprobe", ["-loglevel", "error", "-show_streams", "-of", "json", result]),
  ).streams;
  assert.equal(streams.find((s) => s.codec_type === "video").width, 320);
  console.log(
    "Camera simulation, preset, video recording passed",
    streams.map((s) => s.codec_name),
  );
  await click("#obs");
  const obs = await browser.newPage();
  await obs.goto(await get("#link").inputValue());
  await obs.waitForFunction(() => document.querySelector("canvas").width === 320);
  await click("#stop");
  await obs.waitForFunction(
    () => document.querySelector("canvas").getContext("2d").getImageData(100, 80, 1, 1).data[3] === 0,
  );
  await obs.close();
  console.log("Loopback output and disconnect passed");
  if ((await get("#strip button").count()) > 1) {
    await click("#strip button:nth-child(2)");
    await click("#browse");
    await get("#kind").selectOption("sequence");
    if (await get("#results .grid button").count()) {
      await get("#results .grid button").first().click();
      await param("overlayOnly", true);
      await page.waitForFunction(() => {
        const c = document.querySelector("#out"),
          gl = c.getContext("webgl2"),
          data = new Uint8Array(c.width * c.height * 4);
        gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
        return data[3] === 0 && data.some((n, i) => i % 4 === 3 && n > 100);
      });
      const layer = await download("#save");
      await click("#reset");
      await upload("#load", layer);
      await page.waitForFunction(() => document.querySelector("#filterName").textContent.length > 0);
      console.log("Imported LUT, animated layer and transparency passed");
    } else await click("#library .close");
  }
  if (process.argv[2]) {
    await click("#reset");
    await upload("#file", process.argv[2]);
    await click("nav button:text('Face')");
    await param("Eye_ALL", 40);
    await get("#status:text('Face tracked')").waitFor();
    await click("nav button:text('Matte')");
    await param("cutout", true);
    await page.waitForFunction(() => {
      const c = document.querySelector("#out"),
        gl = c.getContext("webgl2"),
        data = new Uint8Array(c.width * c.height * 4);
      gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
      return data.some((n, i) => i % 4 === 3 && n < 5) && data.some((n, i) => i % 4 === 3 && n > 250);
    });
    console.log("Face tracking and segmentation passed");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.kill();
  await rm(work, { recursive: true, force: true });
}
