import assert from "node:assert/strict";
import type { Page } from "playwright";
import { withEditor } from "./playwright.ts";

// Optional real-asset probe. Each mode gets a fresh Chromium process and the
// same local clip, tracker and synthetic signer events. No stream connection.
async function measure(page: Page, mode: "replace" | "parallel") {
  return page.evaluate(async (giftMode) => {
    const { createEffectBridge } = (await import(
      new URL("/index.js", location.href).href
    )) as typeof import("../web/index.ts");
    const video = document.querySelector("video")!;
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(Error("Missing or invalid head-turns.mp4"));
      video.src = "/head-turns.mp4";
    });
    const canvas = document.querySelector("canvas")!;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const errors: string[] = [];
    const fx = await createEffectBridge(canvas, {
      giftMode,
      onError: (e) => errors.push(String(e)),
    });
    const gl = canvas.getContext("webgl2")!;
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : "unknown";
    const send = (giftId: string) => fx.playSignerGift({ type: "gift", giftId });
    const burst = () => Promise.all(Array.from({ length: 24 }, () => send("5655")));
    const newestOnly = (accepted: boolean[]) =>
      accepted.at(-1) && accepted.filter(Boolean).length === 1;
    const checkPair = (face: string, screen: string, frame: ReturnType<typeof fx.render>) => {
      if (
        frame.giftId !== screen ||
        (giftMode === "parallel"
          ? frame.giftIds?.face !== face || frame.giftIds.screen !== screen
          : frame.giftIds !== undefined)
      )
        throw Error("Unexpected gift layers: " + JSON.stringify(frame));
    };
    let callback = 0;
    let timer = 0;
    try {
      await fx.apply([{ key: "trackFace", value: 1 }]);
      if (!(await send("6104"))) throw Error("Install the Cap gift before running this probe");
      fx.render(video, 0); // Warm the tracker and renderer on the paused input.
      if (!newestOnly(await burst()))
        throw Error("Expected only the newest Rose in the burst to start");
      checkPair("6104", "5655", fx.render(video, 1));
      const expired = fx.render(video, 1051);
      if (expired.giftId !== (giftMode === "parallel" ? "6104" : null) || expired.giftIds?.screen)
        throw Error("Rose expiration affected the wrong layer");
      fx.stopGift();

      const times: number[] = [];
      const rendered = new Set<number>();
      let tracked = 0;
      let paired = 0;
      let stage = 0;
      const events: number[] = [];
      async function draw({ mediaTime }: VideoFrameCallbackMetadata) {
        const ms = mediaTime * 1000;
        let pair: [string, string] | undefined;
        if (stage === 0) {
          const [cap, roses] = await Promise.all([send("6104"), burst()]);
          if (cap !== (giftMode === "parallel") || !newestOnly(roses))
            throw Error("Cap + Rose failed");
          pair = ["6104", "5655"];
        } else if (stage === 1 && ms >= 3000) {
          const [heart, money] = await Promise.all([send("7934"), send("7168")]);
          if (heart !== (giftMode === "parallel") || !money)
            throw Error("Heart Me + Money Gun failed");
          pair = ["7934", "7168"];
        }
        // Synchronous SDK time only, excluding asset decode waits and GPU completion.
        const start = performance.now();
        const frame = fx.render(video, 2000 + ms);
        times.push(performance.now() - start);
        rendered.add(Math.round(mediaTime * 12));
        if (frame.landmarks) tracked++;
        if (frame.giftIds?.face && frame.giftIds.screen) paired++;
        if (pair) {
          checkPair(pair[0], pair[1], frame);
          events.push(Math.round(ms));
          stage++;
        }
      }

      const start = performance.now();
      await new Promise<void>((resolve, reject) => {
        let pending = Promise.resolve();
        const tick: VideoFrameRequestCallback = (_, meta) => {
          pending = draw(meta)
            .then(() => {
              if (!video.ended) callback = video.requestVideoFrameCallback(tick);
            })
            .catch(reject);
        };
        video.onended = () => void pending.then(resolve, reject);
        video.onerror = () => reject(Error("Head-turn playback failed"));
        timer = window.setTimeout(() => reject(Error("Head-turn playback timed out")), 60000);
        callback = video.requestVideoFrameCallback(tick);
        video.play().catch(reject);
      });
      const elapsedMs = Math.round(performance.now() - start);
      const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality();
      times.sort((a, b) => a - b);
      const percentile = (p: number) => Number(times[Math.ceil(times.length * p) - 1].toFixed(2));
      if (stage !== 2 || !tracked) throw Error("Missing gift phase or face tracking");
      fx.stopGift();
      if (fx.render(video, 2000 + Math.round(video.duration * 1000) + 1).giftId !== null)
        throw Error("stopGift left a layer active");
      const pending = burst();
      await Promise.resolve(); // Allow the first decode and queued selections to start.
      fx.dispose();
      if ((await pending).some(Boolean)) throw Error("Gift started after disposal");
      if (errors.length) throw Error(errors.join("\n"));
      return {
        giftMode,
        renderer,
        elapsedMs,
        events,
        renderP50Ms: percentile(0.5),
        renderP95Ms: percentile(0.95),
        renders: times.length,
        tracked,
        paired,
        totalVideoFrames,
        droppedVideoFrames,
        // Unrendered input timestamps may include browser drops. Do not add the two counts.
        omittedSourceFrames: Math.round(video.duration * 12) - rendered.size,
      };
    } finally {
      clearTimeout(timer);
      video.cancelVideoFrameCallback(callback);
      video.pause();
      fx.dispose();
    }
  }, mode);
}

const results: (Awaited<ReturnType<typeof measure>> & {
  chromium: string;
  peakJsHeapMiB: number;
  samples: number;
})[] = [];
for (const mode of ["replace", "parallel"] as const) {
  await withEditor(async ({ browser, page, url }) => {
    await page.route(url + "probe", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><canvas></canvas><video muted playsinline></video>",
      }),
    );
    await page.goto(url + "probe");
    const cdp = await page.context().newCDPSession(page);
    let peak = 0;
    let samples = 0;
    let done = false;
    const sampling = (async () => {
      while (!done) {
        const { usedSize } = await cdp.send("Runtime.getHeapUsage");
        peak = Math.max(peak, usedSize);
        samples++;
        await Bun.sleep(200);
      }
    })();
    try {
      const result = await measure(page, mode);
      assert.ok(mode === "parallel" ? result.paired > 0 : result.paired === 0);
      assert.ok(samples > 0 && peak > 0, "Missing JavaScript heap samples");
      const row = {
        ...result,
        chromium: browser.version(),
        peakJsHeapMiB: +(peak / 2 ** 20).toFixed(2),
        samples,
      };
      console.log(row);
      results.push(row);
    } finally {
      done = true;
      await sampling;
      await cdp.detach();
    }
  });
}

await Bun.write(
  "target/parallel-load.json",
  JSON.stringify(
    {
      source: "head-turns.mp4, 768x432, 12 fps, 162 frames",
      events: ["Cap 6104 + 24 Rose 5655", "Heart Me 7934 + Money Gun 7168"],
      timing: "Synchronous fx.render wall time. Event times are source milliseconds.",
      memory:
        "CDP Runtime.getHeapUsage.usedSize sampled every ~200 ms including setup. JS heap only, excluding native, WASM linear memory and GPU allocations.",
      frames: "Browser droppedVideoFrames and source frames without a render callback can overlap.",
      results,
    },
    null,
    2,
  ),
);
