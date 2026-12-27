import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chromium } from "playwright";
import { startEditor } from "../node/index.js";

const gifts = new EventEmitter();
const editor = await startEditor({ gifts });
let browser;
try {
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const scene = new URL(editor.url);
  scene.search = "?gifts=6104&source=portrait";
  await page.goto(scene.href);
  const status = page.locator("#liveStatus");
  await status.filter({ hasText: "Gifts connected" }).waitFor();
  await page.locator("#status:text('Face tracked')").waitFor();
  assert.equal(editor.viewers, 1);

  // Feed a live-shaped event with sensitive metadata. Browser playback
  // receives only local gift identifiers and the catalog duration.
  await page.evaluate(() => document.querySelector('[data-key="overlayOnly"]').click());
  gifts.emit("gift", {
    type: "gift",
    giftId: "7934",
    giftType: 4,
    primaryEffectId: "2996",
    duration: 3000,
    user: { nickname: "sender" },
    giftAsset: { resourceUrl: "https://example.com/media.zip" },
  });
  await page.locator('[data-gift="7934"][aria-pressed="true"]').waitFor();
  await page.locator("#timerStatus:text('Playing on face')").waitFor();
  await page.waitForFunction(() => {
    const canvas = document.querySelector("#out");
    const gl = canvas.getContext("webgl2");
    const pixels = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const alpha = pixels.reduce((n, byte, i) => (i % 4 === 3 && byte > 100 ? n + 1 : n), 0);
    return alpha > 100 && alpha < (canvas.width * canvas.height) / 4;
  });
  await page.locator("#timerStatus").waitFor({ state: "detached" });
  await page.locator("#obs").click();
  const output = new URL(await page.locator("#link").inputValue());
  assert.equal(output.pathname, "/obs.html");
  assert.match(output.hash, /^#[a-f0-9]{32}$/);
  await page.locator("#stop").click();
  await editor.close();
  await status.filter({ hasText: "Gifts disconnected" }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Local emitter → authenticated editor → Heart Me pixels, expiry and disconnect passed.",
  );
} finally {
  await browser?.close();
  await editor.close();
}
