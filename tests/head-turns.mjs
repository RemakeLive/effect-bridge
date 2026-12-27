import assert from "node:assert/strict";
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";

const server = spawn(process.execPath, ["scripts/serve.mjs"], { env: { ...process.env, PORT: 0 } });
let browser;
try {
  const [log] = await once(server.stdout, "data", { signal: AbortSignal.timeout(10000) });
  const url = log.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  // Sample every decoded frame independently of the monitor's refresh rate.
  await page.goto(url + "obs.html");
  const result = await page.evaluate(async () => {
    const { createTracker } = await import("./tracking.js");
    const video = document.createElement("video");
    video.muted = true;
    video.src = "./head-turns.mp4";
    await video.play();
    video.pause();
    const tracker = await createTracker({ face: true });
    try {
      const yaw = [];
      let retries = 0;
      const count = Math.round(video.duration * 12);
      for (let i = 0; i < count; i++) {
        const t = (i + 0.4) / 12;
        const seek = new Promise((resolve) => (video.onseeked = resolve));
        video.currentTime = t;
        await seek;
        const { landmarks, pose, recovered } = tracker.detect(video, Math.round(t * 1000));
        if (recovered) retries++;
        if (landmarks?.length === 478 && pose)
          yaw.push(Math.round((Math.atan2(pose[8], pose[10]) * 180) / Math.PI));
      }
      const blank = document.createElement("canvas");
      blank.width = video.videoWidth;
      blank.height = video.videoHeight;
      const lost = tracker.detect(blank, Math.ceil(video.duration * 1000));
      return {
        count,
        tracked: yaw.length,
        retries,
        left: Math.min(...yaw),
        right: Math.max(...yaw),
        cleared: !lost.landmarks && !lost.pose,
      };
    } finally {
      tracker.close();
    }
  });
  console.log("Head turns", result);
  assert.equal(result.count, 102);
  assert.ok(result.tracked >= 100, "Tracking lost for more than two frames");
  assert.ok(result.left < -35 && result.right > 30, "Expected turns to both sides");
  assert.ok(result.cleared, "Blank input must clear the previous detection");

  await page.goto(url + "?gifts=7934");
  await page.locator("#motion.active").waitFor();
  await page.locator("#status:text('Face tracked')").waitFor();
  await page.locator("#yaw").waitFor();
  assert.match(
    await page.locator(".giftFiles").textContent(),
    /Effect 2996.*7934\/000.png.*094.png/,
  );
  const seekGift = async (frame) => {
    await page.locator("#animationFrame").evaluate((slider, value) => {
      slider.valueAsNumber = value;
      slider.dispatchEvent(new Event("input"));
    }, frame);
  };
  const count = page.locator("#animationCount");
  await seekGift(65);
  await page.waitForFunction(() => document.querySelector("#animationCount").value === "66 / 95");
  const baseTime = await page.locator("#seek").inputValue();
  await page.waitForFunction((time) => document.querySelector("#seek").value !== time, baseTime);
  assert.equal(await count.textContent(), "66 / 95");
  await page.locator("#animationPlay").click();
  await page.waitForFunction(() => document.querySelector("#animationCount").value !== "66 / 95");

  // Without a face Heart Me should still be visible in its screen placement.
  await seekGift(65);
  await page.evaluate(() => document.querySelector('[data-key="overlayOnly"]').click());
  await page.locator("#demo").click();
  await page.locator("#status:text('No face')").waitFor();
  await page.waitForFunction(() => {
    const c = document.querySelector("#out");
    const gl = c.getContext("webgl2");
    const pixels = new Uint8Array(c.width * c.height * 4);
    gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    if (pixels[3]) return false;
    let visible = 0;
    for (let y = Math.floor(c.height * 0.5); y < c.height; y++)
      for (let x = 0; x < c.width / 2; x++) if (pixels[4 * (y * c.width + x) + 3] > 100) visible++;
    return visible > 300;
  });
  await page.locator('[data-gift="7168"]').click();
  await page.locator('#animationFrame[max="115"]').waitFor();
  assert.match(await page.locator(".giftFiles").textContent(), /Effect 7839.*7168.mp4/);
  await seekGift(80);
  await page.waitForFunction(() => document.querySelector("#animationCount").value === "81 / 116");
  await page.locator("#animationPlay").click();
  await page.waitForFunction(() => document.querySelector("#animationCount").value !== "81 / 116");
  assert.deepEqual(errors, []);
  console.log("Moving source, Heart Me screen fallback and independent animation controls passed.");
} finally {
  await browser?.close();
  server.kill();
}
