// Run after bun run models. Optionally pass a portrait to verify positive detections.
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
    const built = ["/tracking.js", "/onnx-tracking.js", "/model-files.js"].includes(path);
    if (
      !built &&
      !path.startsWith("/vendor/mediapipe/") &&
      !path.startsWith("/vendor/onnx/") &&
      !path.startsWith("/vendor/onnxruntime/")
    )
      return route.abort();
    const root = built ? "build/web" : "web";
    return route.fulfill({ path: fileURLToPath(new URL(`../${root}${path}`, import.meta.url)) });
  });
  await page.goto("http://localhost/");
  const result = await page.evaluate(async (encoded) => {
    const { createTracker } = (await import(
      new URL("/tracking.js", location.href).href
    )) as typeof import("../web/tracking.ts");
    const tracker = await createTracker({ face: true, segment: true });
    try {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d")!;
      context.fillRect(0, 0, canvas.width, canvas.height);
      const blank = tracker.detect(canvas, 10);
      if (!blank.mask) throw Error("Missing initial mask");
      const info: {
        blank: typeof blank.landmarks;
        dimensions: number[];
        points?: number;
        peak?: number;
      } = {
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
        const { landmarks, mask } = await tracker.detectAsync(canvas, 50);
        info.points = landmarks?.length;
        if (!mask) throw Error("Missing portrait mask");
        const pixels = mask.getContext("2d")!.getImageData(0, 0, mask.width, mask.height).data;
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
    assert.ok(result.points !== undefined && result.points >= 468, "landmark points");
    assert.ok(result.peak && result.peak > 128, "Expected a person in the confidence mask");
  }
  console.log("Offline tracking passed", result);
} finally {
  await browser.close();
}
