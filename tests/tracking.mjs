// Run after npm run models. Optionally pass a portrait to verify positive detections.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const portrait = process.argv[2] && (await readFile(process.argv[2])).toString("base64");
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });

try {
  const page = await browser.newPage();
  // Intercept every request. Inference must work without a network or a camera.
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "http://localhost") return route.abort();
    const path = url.pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
    if (path !== "/tracking.js" && !path.startsWith("/vendor/mediapipe/")) return route.abort();
    return route.fulfill({ path: fileURLToPath(new URL(`../web${path}`, import.meta.url)) });
  });
  await page.goto("http://localhost/");
  const result = await page.evaluate(async (encoded) => {
    const { createTracker } = await import("./tracking.js");
    const tracker = await createTracker({ face: true, segment: true });
    try {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      context.fillRect(0, 0, canvas.width, canvas.height);
      const blank = tracker.detect(canvas, 10);
      const info = {
        blank: blank.landmarks,
        dimensions: [blank.mask.width, blank.mask.height],
      };
      if (encoded) {
        const image = new Image();
        image.src = `data:image/jpeg;base64,${encoded}`;
        await image.decode();
        canvas.width = image.width;
        canvas.height = image.height;
        context.drawImage(image, 0, 0);
        const { landmarks, mask } = tracker.detect(canvas, 50);
        info.points = landmarks?.length;
        const pixels = mask.getContext("2d").getImageData(0, 0, mask.width, mask.height).data;
        let peak = 0;
        for (let i = 0; i < pixels.length; i += 4) peak = Math.max(peak, pixels[i]);
        info.peak = peak;
      }
      return info;
    } finally {
      tracker.close();
    }
  }, portrait);
  assert.equal(result.blank, null);
  assert.deepEqual(result.dimensions, [300, 150]);
  if (portrait) {
    assert.equal(result.points, 478);
    assert.ok(result.peak > 128, "Expected a person in the confidence mask");
  }
  console.log("Offline tracking passed", result);
} finally {
  await browser.close();
}
