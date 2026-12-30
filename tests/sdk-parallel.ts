import assert from "node:assert/strict";
import type { Page } from "playwright";

export async function testParallel(page: Page, withGifts: boolean) {
  // Offline shader fixture. Half-transparent blue under packed red at 50%
  // opacity should yield straight-alpha (170, 0, 85, 192) at their overlap.
  const pixels = await page.evaluate(async () => {
    const { renderer } = (await import(
      new URL("/renderer.js", location.href).href
    )) as typeof import("../web/renderer.ts");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 16;
    const fx = await renderer(canvas, (e) => {
      throw e;
    });
    const gl = canvas.getContext("webgl2")!;
    const sample = () => {
      const pixel = new Uint8Array(4);
      gl.readPixels(8, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return [...pixel];
    };
    fx.apply([
      { key: "overlayOnly", value: 1 },
      { key: "overlayOpacity", value: 1 },
    ]);
    fx.upload("sticker", new ImageData(new Uint8ClampedArray([0, 0, 255, 128]), 1));
    fx.upload(
      "screenGift",
      new ImageData(new Uint8ClampedArray([255, 0, 0, 255, 128, 128, 128, 255]), 2),
    );
    const input = document.createElement("canvas");
    const screen = {
      asset: { packedAlpha: true },
      placement: { overlayX: 0.5, overlayY: 0.5, overlayWidth: 1 },
    };
    fx.draw(input, 0, null, screen);
    const mixed = sample();
    fx.draw(input, 10);
    const single = sample();
    fx.close();
    return { mixed, single };
  });
  assert.deepEqual(pixels, { mixed: [170, 0, 85, 192], single: [0, 0, 255, 128] });
  console.log("Parallel straight-alpha and packed screen composition passed.");
  if (!withGifts) return;

  const states = await page.evaluate(async () => {
    const { createEffectBridge } = await import("@remakelive/effect-bridge");
    const input = new Image();
    input.src = "/portrait.jpg";
    await input.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const blank = document.createElement("canvas");
    blank.width = canvas.width;
    blank.height = canvas.height;
    const errors: string[] = [];
    const fx = await createEffectBridge(canvas, {
      giftMode: "parallel",
      onError: (e) => errors.push(String(e)),
    });
    const gl = canvas.getContext("webgl2")!;
    const pixels = new Uint8Array(canvas.width * canvas.height * 4);
    const draw = (t: number, src: HTMLImageElement | HTMLCanvasElement = input) => {
      const { giftIds, landmarks } = fx.render(src, t);
      gl.readPixels(0, 0, 640, 360, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let cap = 0,
        rose = 0,
        total = 0;
      for (let i = 0; i < 640 * 360; i++) {
        if (pixels[i * 4 + 3] < 100) continue;
        const x = i % 640,
          y = i / 640;
        if (y > 200) cap++;
        if (x < 135 && y < 160) rose++;
        total++;
      }
      return { giftIds, landmarks, cap, rose, total };
    };
    await fx.apply([{ key: "overlayOnly", value: 1 }]);
    const pair = await Promise.all([
      fx.playGift(6104),
      fx.playSignerGift({ type: "gift", giftId: "5655" }),
    ]);
    const waiting = draw(0, blank);
    const expired = draw(1050, blank);
    draw(2000);
    await fx.playGift(5655, { duration: 4000 });
    const both = draw(2500);
    const lost = draw(3000, blank);
    const returned = draw(3600);
    const faceExpired = draw(5100);
    await fx.playGift(6104, { loop: true });
    const onlyFace = draw(6600);
    await fx.playSignerGift({ type: "gift", giftId: "7168" });
    let video = onlyFace;
    for (let i = 0; i < 60; i++) {
      await new Promise<number>((resolve) => requestAnimationFrame(resolve));
      video = draw(6700 + i * 20);
      if (video.total > onlyFace.total + 200) break;
    }
    fx.stopGift("face");
    const onlyVideo = draw(8000);
    fx.stopGift();
    const empty = draw(8100);

    // Hold one decode in flight, then deliver rapid repeats to the same slot.
    // Only the last pending request may start a second decode.
    const original = HTMLImageElement.prototype.decode;
    let count = 0;
    async function burst(expire: boolean) {
      let release!: () => void;
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      count = 0;
      HTMLImageElement.prototype.decode = async function () {
        if (++count === 1) await promise;
        return original.call(this);
      };
      try {
        const attempts = Array.from({ length: 24 }, () => fx.playGift(5655));
        await Promise.resolve();
        if (expire) draw(10000);
        release();
        const results = await Promise.all(attempts);
        return { count, accepted: results.filter(Boolean).length, latest: results.at(-1) };
      } finally {
        HTMLImageElement.prototype.decode = original;
      }
    }
    const latest = await burst(false);
    fx.stopGift("screen");
    const stale = await burst(true);
    const after = draw(10100);
    // Both event formats and every installed pair. An alternate Heart Me
    // reference from the gift panel must leave both active slots untouched.
    const pairs = [];
    let time = 11000;
    for (const face of ["6104", "6427", "7934"]) {
      for (const screen of ["5655", "7168"]) {
        const accepted = await Promise.all([
          fx.playSignerGift({ type: "gift", gift_id: face, gift_type: "4" }),
          fx.playSignerGift({ type: "gift", giftId: screen }),
        ]);
        if (!accepted.every(Boolean)) throw Error("Pair rejected");
        const alternate = await fx.playSignerGift({
          type: "gift",
          giftId: "7934",
          giftType: 4,
          primaryEffectId: "20019",
        });
        if (alternate) throw Error("Unsupported alternate replaced the active gift");
        const frame = draw(time);
        if (frame.giftIds?.face !== face || frame.giftIds.screen !== screen)
          throw Error("Wrong active pair");
        pairs.push([face, screen]);
        time += 100;
      }
    }
    const pending = fx.playGift(5655);
    fx.dispose();
    return {
      errors,
      pair,
      waiting,
      expired,
      both,
      lost,
      returned,
      faceExpired,
      onlyFace,
      video,
      onlyVideo,
      empty,
      latest,
      stale,
      after,
      pairs,
      disposed: await pending,
    };
  });
  assert.deepEqual(states.errors, []);
  assert.deepEqual(states.pair, [true, true]);
  assert.ok(states.waiting.rose > 100 && states.waiting.cap === 0);
  assert.equal(states.expired.total, 0);
  assert.deepEqual(states.both.giftIds, { face: "6104", screen: "5655" });
  assert.ok(states.both.cap > 1000 && states.both.rose > 100);
  assert.ok(states.lost.cap === 0 && states.lost.rose > 100);
  assert.ok(states.returned.landmarks >= 468, "returned landmarks");
  assert.deepEqual(states.faceExpired.giftIds, { face: null, screen: "5655" });
  assert.equal(states.faceExpired.cap, 0);
  assert.deepEqual(states.video.giftIds, { face: "6104", screen: "7168" });
  assert.ok(states.video.total > states.onlyFace.total + 200);
  assert.deepEqual(states.onlyVideo.giftIds, { face: null, screen: "7168" });
  assert.equal(states.empty.total, 0);
  assert.deepEqual(states.latest, { count: 2, accepted: 1, latest: true });
  assert.deepEqual(states.stale, { count: 1, accepted: 0, latest: false });
  assert.equal(states.after.total, 0);
  assert.equal(states.pairs.length, 6);
  assert.equal(states.disposed, false);
  console.log(
    "All six installed face and screen pairs, expiry, replacement, repeated events and cancellation passed.",
  );
  await testParallelControls(page);
}

// Exercise the visible controls as a consumer of the built SDK. The demo
// must preserve the other slot when the user changes a selection.
async function testParallelControls(page: Page) {
  await page.goto(new URL("/parallel.html", page.url()).href);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const pressed = (name: string) =>
    button(name).and(page.locator('[aria-pressed="true"]')).waitFor();
  await pressed("Cap");
  await pressed("Money Gun");
  await page.getByRole("status").filter({ hasText: "Face tracked" }).waitFor();
  await button("Pause video").click();
  await page.waitForFunction(() => document.querySelector("video")?.paused);
  await button("Heart Me").click();
  await pressed("Heart Me");
  assert.equal(await button("Money Gun").getAttribute("aria-pressed"), "true");
  await button("Rose").click();
  await pressed("Rose");
  assert.equal(await button("Heart Me").getAttribute("aria-pressed"), "true");
  const face = page.locator("#face");
  await face.getByRole("button", { name: "Clear" }).click();
  await face.locator('[data-id=""][aria-pressed="true"]').waitFor();
  assert.equal(await button("Rose").getAttribute("aria-pressed"), "true");
  await button("Resume video").click();
  await page.waitForFunction(() => document.querySelector("video")?.paused === false);
  assert.equal(await page.getByRole("alert").count(), 0);
  await page.setViewportSize({ width: 390, height: 800 });
  assert.equal(await face.evaluate((row) => getComputedStyle(row).display), "flex");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log("Parallel gift demo selection and video controls passed.");
}
