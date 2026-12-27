// Requires npm run build, npm run models and a centered, front-facing portrait.
// The test measures the actual pixels that a transparent OBS output would receive.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

if (!process.argv[2]) throw Error("Usage: node tests/motion.mjs /path/to/portrait.jpg");
const portrait = (await readFile(process.argv[2])).toString("base64");
const server = spawn(process.execPath, ["scripts/serve.mjs"], { env: { ...process.env, PORT: 0 } });
let browser;
try {
  const [log] = await once(server.stdout, "data", { signal: AbortSignal.timeout(10000) });
  const url = log.toString().match(/http:\/\/127.0.0.1:\d+\//)[0];
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage();
  await page.goto(url + "obs.html");
  const results = await page.evaluate(async (data) => {
    const { renderer } = await import("./renderer.js");
    const picture = new Image();
    picture.src = "data:image/jpeg;base64," + data;
    await picture.decode();
    const canvas = (width = 640, height = 480) =>
      Object.assign(document.createElement("canvas"), { width, height });
    const input = canvas().getContext("2d");
    const output = canvas();
    const fx = await renderer(output, (error) => {
      throw error;
    });
    const gl = output.getContext("webgl2");
    const { width, height } = output;
    const pixels = new Uint8Array(width * height * 4);
    const sticker = canvas(160, 40).getContext("2d");
    sticker.fillStyle = "red";
    sticker.fillRect(0, 0, 160, 40);
    fx.upload("sticker", sticker.canvas);
    const params = {
      overlayOnly: 1,
      followFace: 1,
      faceAnchor: 3,
      overlayWidth: 0.9,
      overlayOpacity: 1,
      overlayX: 0.5,
      overlayY: 0.5,
    };
    fx.apply(Object.entries(params).map(([key, value]) => ({ key, value })));
    await fx.ready();

    // Recover the rectangle's centroid and principal axis independently of the shader.
    function measure() {
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.getError() !== gl.NO_ERROR) throw Error("Unable to read output");
      let area = 0,
        sx = 0,
        sy = 0,
        xx = 0,
        yy = 0,
        xy = 0;
      for (let i = 0; i < width * height; i++) {
        if (!pixels[4 * i + 3]) continue;
        const x = (i % width) + 0.5;
        const y = height - Math.floor(i / width) - 0.5;
        area++;
        sx += x;
        sy += y;
        xx += x * x;
        yy += y * y;
        xy += x * y;
      }
      if (!area) return null;
      const x = sx / area,
        y = sy / area;
      const radians = 0.5 * Math.atan2(2 * (xy / area - x * y), (xx - yy) / area - x * x + y * y);
      const points = fx.getLandmarks();
      if (!points.length) throw Error("Sticker visible without a tracked face");
      const eyeX = ([33, 133, 362, 263].reduce((n, i) => n + points[i].x, 0) * width) / 4;
      const eyeY = ([33, 133, 362, 263].reduce((n, i) => n + points[i].y, 0) * height) / 4;
      return {
        x,
        y,
        area,
        degrees: (radians * 180) / Math.PI,
        eyeError: Math.hypot(x - eyeX, y - eyeY),
      };
    }

    let ms = 0,
      layer;
    function sample(x, y, scale = 1, tilt = 0) {
      input.save();
      input.fillRect(0, 0, width, height);
      if (scale) {
        const s = (450 * scale) / Math.max(picture.width, picture.height);
        input.translate(x, y);
        input.rotate((tilt * Math.PI) / 180);
        input.scale(s, s);
        input.drawImage(picture, -picture.width / 2, -picture.height / 2);
      }
      input.restore();
      // Let the video detector reacquire after an abrupt jump and settle its temporal smoothing.
      for (let i = 0; i < 5; ++i) fx.draw(input.canvas, (ms += 80), layer);
      return measure();
    }
    function trajectory() {
      return {
        left: sample(205, 245),
        right: sample(405, 255),
        small: sample(405, 255, 0.77),
        tilted: sample(405, 255, 0.77, 25),
        blank: sample(0, 0, 0),
        returned: sample(320, 240),
      };
    }
    try {
      const reference = trajectory();
      const { loadGifts, giftPlacement } = await import("./gifts.js");
      const { giftModel } = await import("./gift-model.js");
      const results = { reference };
      for (const asset of (await loadGifts()).filter((g) => g.kind === "model")) {
        layer = { asset, model: await giftModel(asset.id) };
        fx.apply(
          Object.entries({ ...giftPlacement(asset), overlayOnly: 1 }).map(([key, value]) => ({
            key,
            value,
          })),
        );
        results[asset.name] = trajectory();
      }
      return results;
    } finally {
      fx.close();
    }
  }, portrait);

  for (const [name, track] of Object.entries(results)) {
    console.log(name);
    console.table(track);
    const { left, right, small, tilted, blank, returned } = track;
    assert.equal(blank, null, "The sticker must disappear when the face is gone");
    for (const frame of [left, right, small, tilted, returned]) {
      assert.ok(frame?.area > 100, "Expected a visible sticker over the tracked face");
      if (name === "reference")
        assert.ok(frame.eyeError < 5, "Sticker center must stay within 5 px of the eyes");
    }
    assert.ok(Math.abs(right.x - left.x - 200) < 10, "Sticker must follow horizontal movement");
    assert.ok(Math.abs(right.y - left.y - 10) < 8, "Sticker must follow vertical movement");
    assert.ok(Math.abs(Math.sqrt(small.area / right.area) - 0.77) < 0.1, "Scale with face width");
    assert.ok(Math.abs(tilted.degrees - small.degrees - 25) < 6, "Rotate with the eye line");
    assert.ok(Math.abs(returned.x - left.x - 115) < 10, "Reacquire the new position after absence");
  }
  console.log("Tracked gift placement, scale, tilt, loss and reacquisition passed");
} finally {
  await browser?.close();
  server.kill();
}
