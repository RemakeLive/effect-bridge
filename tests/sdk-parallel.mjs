import assert from "node:assert/strict";

export async function testParallel(page, withGifts) {
  // Offline shader fixture. Half-transparent blue under packed red at 50%
  // opacity should yield straight-alpha (170, 0, 85, 192) at their overlap.
  const pixels = await page.evaluate(async () => {
    const { renderer } = await import("/renderer.js");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 16;
    const fx = await renderer(canvas, (e) => {
      throw e;
    });
    const gl = canvas.getContext("webgl2");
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
    const errors = [];
    const fx = await createEffectBridge(canvas, {
      giftMode: "parallel",
      onError: (e) => errors.push(String(e)),
    });
    const gl = canvas.getContext("webgl2");
    const pixels = new Uint8Array(canvas.width * canvas.height * 4);
    const draw = (t, src = input) => {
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
    let video;
    for (let i = 0; i < 60; i++) {
      await new Promise(requestAnimationFrame);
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
    async function burst(expire) {
      const { promise, resolve } = Promise.withResolvers();
      count = 0;
      HTMLImageElement.prototype.decode = async function () {
        if (++count === 1) await promise;
        return original.call(this);
      };
      try {
        const attempts = Array.from({ length: 24 }, () => fx.playGift(5655));
        await Promise.resolve();
        if (expire) draw(10000);
        resolve();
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
  assert.equal(states.returned.landmarks, 478);
  assert.deepEqual(states.faceExpired.giftIds, { face: null, screen: "5655" });
  assert.equal(states.faceExpired.cap, 0);
  assert.deepEqual(states.video.giftIds, { face: "6104", screen: "7168" });
  assert.ok(states.video.total > states.onlyFace.total + 200);
  assert.deepEqual(states.onlyVideo.giftIds, { face: null, screen: "7168" });
  assert.equal(states.empty.total, 0);
  assert.deepEqual(states.latest, { count: 2, accepted: 1, latest: true });
  assert.deepEqual(states.stale, { count: 1, accepted: 0, latest: false });
  assert.equal(states.after.total, 0);
  assert.equal(states.disposed, false);
  console.log(
    "Simultaneous face and screen gifts, expiry, replacement, repeated events and cancellation passed.",
  );
}
