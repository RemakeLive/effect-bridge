import assert from "node:assert/strict";
import { withEditor } from "./playwright.ts";

await withEditor(async ({ page, url }) => {
  // Sample every decoded frame independently of the monitor's refresh rate.
  await page.goto(url + "obs.html");
  const result = await page.evaluate(async () => {
    const { createTracker } = (await import(
      new URL("/tracking.js", location.href).href
    )) as typeof import("../web/tracking.ts");
    const video = document.createElement("video");
    video.muted = true;
    video.src = "./head-turns.mp4";
    await video.play();
    video.pause();
    const tracker = await createTracker({ face: true });
    try {
      const yaw: number[] = [];
      let retries = 0;
      const count = Math.round(video.duration * 12);
      for (let i = 0; i < count; i++) {
        const t = (i + 0.4) / 12;
        const seek = new Promise<Event>((resolve) => (video.onseeked = resolve));
        video.currentTime = t;
        await seek;
        const { landmarks, pose, recovered } = await tracker.detectAsync(
          video,
          Math.round(t * 1000),
        );
        if (recovered) retries++;
        if (landmarks && landmarks.length >= 468 && pose)
          yaw.push(Math.round((Math.atan2(pose[8], pose[10]) * 180) / Math.PI));
      }
      const blank = document.createElement("canvas");
      blank.width = video.videoWidth;
      blank.height = video.videoHeight;
      const lost = await tracker.detectAsync(blank, Math.ceil(video.duration * 1000));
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
  assert.equal(result.count, 162);
  assert.ok(result.tracked >= 160, "Tracking lost for more than two frames");
  assert.ok(result.left < -30 && result.right > 38, "Expected turns to both sides");
  assert.ok(result.cleared, "Blank input must clear the previous detection");

  await page.goto(url + "?gifts=7934");
  await page.locator("#motion.active").waitFor();
  await page.locator("#status:text('Face tracked')").waitFor();
  await page.locator("#yaw").waitFor();
  assert.match(
    (await page.locator(".giftFiles").textContent()) ?? "",
    /Effect 2996.*7934\/000.png.*094.png/,
  );
  const seekGift = async (frame: number) => {
    await page.locator("#animationFrame").evaluate((slider, value) => {
      if (!(slider instanceof HTMLInputElement)) throw Error("Missing gift timeline");
      slider.valueAsNumber = value;
      slider.dispatchEvent(new Event("input"));
    }, frame);
  };
  const count = page.locator("#animationCount");
  await seekGift(65);
  await page.waitForFunction(
    () => document.querySelector<HTMLOutputElement>("#animationCount")?.value === "66 / 95",
  );
  const baseTime = await page.locator("#seek").inputValue();
  await page.waitForFunction(
    (time) => document.querySelector<HTMLInputElement>("#seek")!.value !== time,
    baseTime,
  );
  assert.equal(await count.textContent(), "66 / 95");
  await page.locator("#animationPlay").click();
  await page.waitForFunction(
    () => document.querySelector<HTMLOutputElement>("#animationCount")?.value !== "66 / 95",
  );

  // Without a face Heart Me should still be visible in its screen placement.
  await seekGift(65);
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('[data-key="overlayOnly"]')!.click(),
  );
  await page.locator("#demo").click();
  await page.locator("#status:text('No face')").waitFor();
  await page.waitForFunction(() => {
    const c = document.querySelector<HTMLCanvasElement>("#out")!;
    const gl = c.getContext("webgl2")!;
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
  assert.match((await page.locator(".giftFiles").textContent()) ?? "", /Effect 7839.*7168.mp4/);
  await seekGift(80);
  await page.waitForFunction(
    () => document.querySelector<HTMLOutputElement>("#animationCount")?.value === "81 / 116",
  );
  await page.locator("#animationPlay").click();
  await page.waitForFunction(
    () => document.querySelector<HTMLOutputElement>("#animationCount")?.value !== "81 / 116",
  );
  console.log("Moving source, Heart Me screen fallback and independent animation controls passed.");
});
