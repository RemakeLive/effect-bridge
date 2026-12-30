import assert from "node:assert/strict";
import { withEditor } from "./playwright.ts";
import { readFile } from "node:fs/promises";

await withEditor(async ({ page, url }) => {
  await page.goto(url + "?gifts&source=portrait");
  const waitStatus = (s: string) => page.locator("#status").filter({ hasText: s }).waitFor();
  await waitStatus("Face tracked");
  const giftIds = await page.evaluate(() => window.effectBridge.gifts.map((x) => x.id));
  assert.deepEqual(giftIds, ["5655", "7934", "6104", "7168", "6427"]);
  assert.equal(await page.locator("[data-gift]").count(), 5);
  assert.equal(
    await page.locator("[data-gift][aria-pressed=true]").getAttribute("data-gift"),
    "6104",
  );
  // The previewed gift is remembered: reopening without ?gifts= restores it
  // instead of showing the bare original source.
  assert.equal(
    await page.evaluate(() => localStorage.getItem("effect-bridge:selected-gift")),
    "6104",
  );
  await page.goto(url + "?source=portrait");
  await page.waitForFunction(() => document.querySelector('[data-gift="6104"][aria-pressed=true]'));
  const toggle = (key: string) =>
    page.evaluate(
      (key) => document.querySelector<HTMLElement>('[data-key="' + key + '"]')!.click(),
      key,
    );
  await toggle("overlayOnly");
  await toggle("showMesh");
  await page.waitForFunction(() => {
    const c = document.querySelector<HTMLCanvasElement>("#mesh")!;
    return c
      .getContext("2d")!
      .getImageData(0, 0, c.width, c.height)
      .data.some((v, i) => i % 4 === 3 && v > 0);
  });
  // Measure the actual output, not the editor's debugging canvas.
  const alpha = async (visible: boolean) =>
    page.waitForFunction((visible) => {
      const c = document.querySelector<HTMLCanvasElement>("#out")!,
        gl = c.getContext("webgl2")!;
      const pixels = new Uint8Array(c.width * c.height * 4);
      gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (pixels[3]) return false;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 100) return visible;
      return !visible;
    }, visible);
  await alpha(true);
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-gift="6427"]')!.click());
  await page.waitForFunction(() => document.querySelector('[data-gift="6427"][aria-pressed=true]'));
  // Both real meshes must be visible. The upper region holds the brim, the
  // lower one the mustache on the supplied portrait. Do not count the mesh UI.
  await page.waitForFunction(() => {
    const out = document.querySelector<HTMLCanvasElement>("#out")!;
    const gl = out.getContext("webgl2")!;
    const pixels = new Uint8Array(out.width * out.height * 4);
    gl.readPixels(0, 0, out.width, out.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const bands = [0, 0];
    for (let i = 0; i < out.width * out.height; i++) {
      if (pixels[4 * i + 3] < 128) continue;
      const y = 1 - Math.floor(i / out.width) / out.height;
      if (y < 0.46) bands[0]++;
      if (y > 0.28 && y < 0.42) bands[1]++;
    }
    return bands[0] > 20000 && bands[1] > 2000 && bands[1] < 15000;
  });
  const pending = page.waitForEvent("download");
  await page.evaluate(() => document.querySelector<HTMLElement>("#save")!.click());
  const file = await (await pending).path();
  assert.ok(file);
  const nodes: { asset: string; effectPath: string }[] = JSON.parse(await readFile(file, "utf8"));
  assert.equal(nodes.find((n) => n.asset === "sticker")?.effectPath, "gift/6427");
  await page.evaluate(() => document.querySelector<HTMLElement>("#demo")!.click());
  await waitStatus("No face");
  await alpha(false);
  await page.evaluate(() => window.effectBridge.playGift({ type: 4, id: "6104", duration: 50 }));
  await page.waitForFunction(() =>
    document.querySelector("#timerStatus")?.textContent?.includes("Waiting"),
  );
  await page.waitForTimeout(3200);
  assert.equal(await page.locator("#timerStatus").count(), 1);
  await page.evaluate(() => document.querySelector<HTMLElement>("#portrait")!.click());
  await waitStatus("Face tracked");
  await alpha(true);
  await page.waitForFunction(() => !document.querySelector("#timerStatus"));
  await alpha(false);
  const picker = page.waitForEvent("filechooser");
  await page.evaluate(() => document.querySelector<HTMLElement>("#load")!.click());
  await (await picker).setFiles(file);
  await waitStatus("Face tracked");
  await alpha(true);
  console.log(
    "Gift tracking, preview mesh, waiting, expiry, transparent output and preset round trip passed.",
  );
});
