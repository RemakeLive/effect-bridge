import assert from "node:assert/strict";
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { testParallel } from "./sdk-parallel.mjs";

const withGifts = process.argv.includes("--gifts");
const server = spawn(process.execPath, ["scripts/serve.mjs"], { env: { ...process.env, PORT: 0 } });
let browser;
try {
  const [log] = await once(server.stdout, "data", { signal: AbortSignal.timeout(10000) });
  const url = log.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
  browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage();
  const errors = [],
    requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (r) => requests.push(new URL(r.url()).pathname));
  // A consumer at a different URL from the SDK and its optional media.
  await page.route(url + "consumer/nested/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><script type="importmap">{"imports":{"@remakelive/effect-bridge":"/index.js"}}</script>`,
    }),
  );
  await page.route(url + "fixture/**", (route) =>
    route.continue({ url: route.request().url().replace("/fixture/", "/") }),
  );
  await page.goto(url + "consumer/nested/");
  const basic = await page.evaluate(async () => {
    const { createEffectBridge } = await import("@remakelive/effect-bridge");
    const canvas = () => {
      const c = document.createElement("canvas");
      c.width = c.height = 16;
      return c;
    };
    const input = canvas();
    const ctx = input.getContext("2d");
    ctx.fillStyle = "#00ff00";
    ctx.fillRect(0, 0, 16, 16);
    const output = canvas();
    const [fx, other] = await Promise.all([
      createEffectBridge(output),
      createEffectBridge(canvas()),
    ]);
    const gl = output.getContext("webgl2");
    const pixel = new Uint8Array(4);
    await fx.apply([{ key: "saturation", value: 0 }]);
    const state = fx.render(input, 0);
    gl.readPixels(8, 8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    let handler;
    const emitter = {
      on(_, fn) {
        handler = fn;
      },
      off(_, fn) {
        if (fn === handler) handler = null;
      },
    };
    const off = fx.bindSigner(emitter);
    off();
    off();
    const detached = handler === null;
    fx.bindSigner(emitter);
    fx.dispose();
    fx.dispose();
    let closed = false;
    try {
      fx.render(input, 1);
    } catch {
      closed = true;
    }
    await other.apply([]);
    const independent = other.render(input, 42).status;
    let monotonic = false;
    try {
      other.render(input, 41);
    } catch {
      monotonic = true;
    }
    other.dispose();
    return {
      state,
      pixel: [...pixel],
      detached,
      cleaned: handler === null,
      closed,
      independent,
      monotonic,
    };
  });
  assert.deepEqual(basic, {
    state: { status: "WebGL 2", landmarks: 0, yaw: null, giftId: null },
    pixel: [182, 182, 182, 255],
    detached: true,
    cleaned: true,
    closed: true,
    independent: "WebGL 2",
    monotonic: true,
  });
  assert.equal(requests.filter((p) => p.endsWith(".wasm")).length, 1);
  assert.ok(!requests.some((p) => /catalog\.json|mediapipe|app\.js|controls\.js/.test(p)));
  console.log("SDK import, WebGL pixels, lazy loading, multiple instances and disposal passed.");

  if (withGifts) {
    const result = await page.evaluate(async () => {
      const { createEffectBridge } = await import("@remakelive/effect-bridge");
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const portrait = new Image();
      portrait.src = "/portrait.jpg";
      await portrait.decode();
      const errors = [];
      const fx = await createEffectBridge(canvas, {
        modelsBaseUrl: new URL("/fixture/vendor/mediapipe", location.href),
        giftsBaseUrl: "../../fixture/live-gifts/",
        onError: (e) => errors.push(String(e)),
      });
      const gl = canvas.getContext("webgl2");
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      const count = () => {
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let visible = 0;
        for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 100) visible++;
        return visible;
      };
      const waitFrame = () => new Promise(requestAnimationFrame);
      let t = 0;
      const render = (delta = 40) => fx.render(portrait, (t += delta));
      const ids = (await fx.listGifts()).map(({ id }) => id);
      const nodes = [{ key: "overlayOnly", value: 1 }];
      await fx.apply(nodes);
      nodes.length = 0;
      const blocked = await fx.playSignerGift({ type: "gift", isHistory: true, giftId: "5655" });
      const cancelled = fx.playGift("5655");
      fx.stopGift();
      const stopped = await cancelled;
      const results = {};
      for (const id of ["5655", "7934", "6104", "6427", "7168"]) {
        const ok = await fx.playGift(id);
        const state = render();
        let area = 0;
        for (let i = 0; i < 50 && area < 10; i++) {
          await waitFrame();
          render();
          area = count();
        }
        if (id === "7168") {
          const deadline = performance.now() + 6500;
          while (render().giftId && performance.now() < deadline) await waitFrame();
        }
        const expired = render(5000).giftId;
        results[id] = { ok, state, area, expired, left: count() };
      }
      let emit;
      const off = fx.bindSigner({
        on(_, fn) {
          emit = fn;
        },
        off() {
          emit = null;
        },
      });
      await emit({ normalized: { type: "gift", gift_id: "5655" } });
      const emitted = render().giftId;
      off();
      const loop = await fx.playGift(5655, { loop: true });
      render();
      const held = render(10000).giftId;
      fx.stopGift();
      const cleared = render().giftId;
      fx.dispose();
      return { ids, blocked, stopped, results, errors, emitted, loop, held, cleared };
    });
    assert.deepEqual(result.ids, ["5655", "7934", "6104", "7168", "6427"]);
    assert.equal(result.blocked, false);
    assert.equal(result.stopped, false);
    assert.deepEqual(result.errors, []);
    for (const [id, { ok, state, area, expired, left }] of Object.entries(result.results)) {
      assert.equal(ok, true, id);
      assert.equal(state.giftId, id);
      assert.ok(area > 10 && area < (640 * 360) / 2, "Unexpected " + id + " coverage " + area);
      if (["6104", "6427", "7934"].includes(id)) assert.equal(state.landmarks, 478, id);
      assert.equal(expired, null, id);
      assert.equal(left, 0, id);
    }
    assert.equal(result.emitted, "5655");
    assert.equal(result.loop, true);
    assert.equal(result.held, "5655");
    assert.equal(result.cleared, null);
    assert.ok(requests.some((p) => p.startsWith("/fixture/live-gifts/")));
    assert.ok(requests.some((p) => p.startsWith("/fixture/vendor/mediapipe/")));
    assert.ok(!requests.some((p) => p.startsWith("/live-gifts/") || p.startsWith("/vendor/")));
    console.log(
      "SDK installed gifts, tracking, timed playback, event relay and custom asset paths passed.",
    );
  }
  await testParallel(page, withGifts);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.kill();
}
