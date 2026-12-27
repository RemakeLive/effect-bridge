// Replay through the pinned signer codec and measure the WebGL output.
import { replayFixtures } from "../scripts/signer-probe.ts";
import { rows } from "../web/ui/directory-rows.ts";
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
interface DiscoveredGift {
  id: number;
  giftType: number;
  primaryEffectId: string;
  duration: number;
}
interface ReplayGift {
  duration?: string;
  gift_id: string;
  gift_type: string;
  color_id?: string;
  color_effect_id?: string;
  primary_effect_id?: string;
  type: "gift";
}
// Replay the complete public snapshot. Only the five entries with verified
// local media are eligible for the browser rendering check below.
const snapshot = rows(await readFile("docs/gifts/primary.tsv", "utf8"));
const gifts: CatalogGift[] = snapshot.map((row) => ({
  id: Number(row.giftId),
  name: row.name,
  type: Number(row.giftType),
  duration: Number(row.durationMs),
  diamond_count: Number(row.coins),
  primary_effect_id: Number(row.effectId),
}));
const colors = rows(await readFile("docs/gifts/variants.tsv", "utf8"))
  .filter((r) => r.kind === "color")
  .map(({ giftId, colorId, effectId }) => ({ giftId, colorId, effectId }));
const [catalog, ...lines] = (await replayFixtures(gifts, colors)).trim().split("\n");
const discovered: DiscoveredGift[] = JSON.parse(catalog);
assert.equal(discovered.length, gifts.length);
const [rose, unknown, ...events]: ReplayGift[] = lines.map((line) => JSON.parse(line));
assert.equal(events.length, gifts.length + colors.length);
const messages = events.filter((event) => !event.color_id);
assert.equal(messages.length, gifts.length);
assert.deepEqual(
  events
    .filter((event) => event.color_id)
    .map((event) => ({
      giftId: event.gift_id,
      colorId: event.color_id,
      effectId: event.color_effect_id,
    })),
  colors,
);
console.log(
  "Decoded",
  colors.length,
  "exact color selections from catalog-based protobuf messages.",
);
for (const [index, gift] of gifts.entries()) {
  const entry = discovered[index];
  assert.equal(entry.id, gift.id);
  assert.equal(entry.giftType, gift.type);
  assert.equal(entry.primaryEffectId, String(gift.primary_effect_id));
  assert.equal(entry.duration, gift.duration);
  const event = messages[index];
  assert.equal(event.gift_id, String(gift.id));
  assert.equal(event.gift_type, String(gift.type));
  assert.equal(event.primary_effect_id ?? "0", String(gift.primary_effect_id));
  assert.equal(event.duration ?? "0", String(gift.duration));
}
console.log(
  "Discovery preserved effect IDs and durations for",
  discovered.length,
  "catalog gifts through protobuf replay.",
);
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
    if (snapshot[index].supported !== "1") continue;
    const event = messages[index];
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
