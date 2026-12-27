// Replay through the pinned signer codec and measure the WebGL output.
import { replayFixtures } from "../scripts/signer-probe.ts";
import { withEditor } from "./playwright.ts";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

interface CatalogGift {
  id: number;
  type: number;
  primary_effect_id: number;
  duration: number;
  diamond_count: number;
  name: string;
}
interface ReplayGift {
  gift_id: string;
  gift_type: string;
  primary_effect_id?: string;
  type: "gift";
}
const gifts: CatalogGift[] = JSON.parse(await readFile("web/tiktok-gifts.json", "utf8"));
const cases = gifts.map((g) =>
  [g.id, g.type, g.primary_effect_id, g.duration, g.diamond_count, g.name].join("|"),
);
const [rose, unknown, ...messages]: ReplayGift[] = (await replayFixtures(cases))
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
await withEditor(async ({ page, url }) => {
  await page.goto(url + "?gifts&source=portrait");
  await page.waitForFunction(
    () => document.querySelector("#status")?.textContent === "Face tracked",
  );
  const play = (event: ReplayGift) =>
    page.evaluate((event) => window.effectBridge.playGift(event), event);
  assert.equal(rose.gift_id, "5655");
  assert.equal(await play(rose), true);
  assert.equal(await play(unknown), false);
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('[data-key="overlayOnly"]')!.click(),
  );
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
      const out = document.querySelector<HTMLCanvasElement>("#out")!,
        gl = out.getContext("webgl2")!;
      const pixels = new Uint8Array(out.width * out.height * 4);
      const areas = new Set<number>();
      const end = performance.now() + 6500;
      while (performance.now() < end && document.querySelector("#timerStatus")) {
        await new Promise<number>((resolve) => requestAnimationFrame(resolve));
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
});
