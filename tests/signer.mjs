// Replay through the pinned signer codec and measure the WebGL output.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

const gifts = JSON.parse(await readFile("web/tiktok-gifts.json", "utf8"));
const cases = gifts.map((g) =>
  [g.id, g.type, g.primary_effect_id, g.duration, g.diamond_count, g.name].join("|"),
);
const [rose, unknown, ...messages] = execFileSync("bash", ["scripts/signer-probe.sh", ...cases], {
  encoding: "utf8",
})
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
const server = spawn(process.execPath, ["scripts/serve.mjs"], { env: { ...process.env, PORT: 0 } });
let browser;
try {
  const [log] = await once(server.stdout, "data", { signal: AbortSignal.timeout(10000) });
  const url = log.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url + "?gifts&source=portrait");
  await page.waitForFunction(
    () => document.querySelector("#status").textContent === "Face tracked",
  );
  const play = (event) => page.evaluate((event) => window.effectBridge.playGift(event), event);
  assert.equal(rose.gift_id, "5655");
  assert.equal(await play(rose), true);
  assert.equal(await play(unknown), false);
  await page.evaluate(() => document.querySelector('[data-key="overlayOnly"]').click());
  await mkdir("target/probes/events", { recursive: true });
  for (const [index, gift] of gifts.entries()) {
    const event = messages[index];
    assert.equal(event.gift_id, String(gift.id));
    assert.equal(event.gift_type, String(gift.type));
    assert.equal(Number(event.primary_effect_id ?? 0), gift.primary_effect_id);
    assert.equal(await play(event), true);
    const chosen = page.locator('[data-gift][aria-pressed="true"]');
    assert.equal(await chosen.getAttribute("data-gift"), String(gift.id));
    const visible = await page.evaluate(async (type) => {
      const out = document.querySelector("#out"),
        gl = out.getContext("webgl2");
      const pixels = new Uint8Array(out.width * out.height * 4);
      const areas = new Set();
      const end = performance.now() + 6500;
      while (performance.now() < end && document.querySelector("#timerStatus")) {
        await new Promise(requestAnimationFrame);
        gl.readPixels(0, 0, out.width, out.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let area = 0;
        for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 100) area++;
        if (area > 100 && area < (out.width * out.height) / 3) areas.add(area);
        if (areas.size >= (type === 2 ? 2 : 1)) break;
      }
      return [...areas];
    }, gift.type);
    assert.ok(visible.length > 0, "Missing transparent layer for " + gift.name);
    if (gift.type === 2) assert.equal(visible.length, 2, "Video alpha must change over time");
    await page.waitForFunction(() => !document.querySelector("#timerStatus"), null, {
      timeout: 12000,
    });
    await writeFile(
      "target/probes/events/" + gift.id + ".json",
      JSON.stringify(event, null, 2) + "\n",
    );
    console.log(gift.id, gift.name, "visible pixels", visible, "timer expired");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.kill();
}
