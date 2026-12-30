import { strict as assert } from "node:assert";
import { file, serve } from "bun";
import { chromium, type Page } from "playwright";
import { modelFiles } from "../web/model-files.ts";
import catalog from "../web/tiktok-gifts.json" with { type: "json" };

const args = process.argv.slice(2);
const tracking = args.includes("--tracking");
const gifts = args.includes("--gifts");
const urls = args.filter((arg) => arg !== "--tracking" && arg !== "--gifts");
assert.ok(
  urls.length <= 1 && !urls[0]?.startsWith("-"),
  "Usage: bun tests/pages.ts [--tracking] [--gifts] [https://host/effect-bridge/]",
);
const giftIds = [7934, 6104, 7168, 5655];
const giftUrls = new Set(
  catalog
    .filter((gift) => giftIds.includes(gift.id))
    .flatMap(({ icon, archive }) => (archive ? [icon, archive] : [icon])),
);
const mount = "/effect-bridge/";
const pageAssets = [
  /^(?:app-[\w-]+\.js|assets\/[\w-]+\.css)$/,
  /^pkg\/effect_bridge(?:\.js|_bg\.wasm)$/,
  /^vendor\/mediapipe\/(?:wasm\/)?\w+\.(?:m?js|wasm)$/,
  /^vendor\/onnx\/[\w.-]+$/,
  /^vendor\/onnxruntime\/[\w.-]+$/,
  /^(?:head-turns\.mp4|portrait\.jpg)$/,
];

// Reproduce a project site. A root-relative asset URL must fail here just as it would on Pages.
function preview() {
  return serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (!path.startsWith(mount)) return new Response(null, { status: 404 });
      const asset = file("build/pages/" + (path.slice(mount.length) || "index.html"));
      return (await asset.exists()) ? new Response(asset) : new Response(null, { status: 404 });
    },
  });
}

async function checkLayout(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  const bounds = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  assert.ok(
    bounds.content <= bounds.viewport,
    `Horizontal overflow at ${width}px: ${bounds.content}px of content`,
  );
  const canvas = await page.locator("#out").boundingBox();
  assert.ok(
    canvas && canvas.width > 0 && canvas.x >= 0 && canvas.x + canvas.width <= width,
    `Editor canvas outside the ${width}px viewport`,
  );
}

async function checkGifts(page: Page) {
  for (const id of giftIds) {
    const button = page.locator(`#monitor button[data-gift="${id}"]`);
    await button.click();
    await page.locator(`#monitor [data-gift="${id}"][aria-pressed=true]`).waitFor();
    assert.equal(await page.locator("#monitor [data-gift][aria-pressed=true]").count(), 1);
    const status = id === 7934 || id === 6104 ? "Face tracked" : "WebGL 2";
    await page.locator("#status").filter({ hasText: status }).waitFor({ timeout: 90000 });
    await checkLayout(page, 320);
    await checkLayout(page, 390);
    await checkLayout(page, 1440);
    if (id === 7934) {
      const frame = page.getByLabel("Animation frame");
      await frame.fill("65");
      await page.getByLabel("Resume animation").waitFor();
      assert.equal(await page.locator(".frames output").innerText(), "66 / 95");
      await page.getByLabel("Resume animation").click();
      const overlay = page.locator('[data-key="overlayOnly"]');
      if (!(await overlay.isVisible())) await page.locator("#giftSettings").click();
      await overlay.check();
    }

    // Inspect the transparent compositor output, excluding the motion clip and preview mesh.
    // Rose lives in the left tray. The preceding screen and face gifts must disappear.
    await page.waitForFunction(async (id) => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const canvas = document.querySelector<HTMLCanvasElement>("#out")!;
      const gl = canvas.getContext("webgl2")!;
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let visible = 0;
      let transparent = 0;
      let outsideTray = 0;
      for (let i = 3; i < pixels.length; i += 4) {
        if (pixels[i] < 5) transparent++;
        if (pixels[i] < 100) continue;
        visible++;
        if ((i >> 2) % canvas.width > canvas.width / 5) outsideTray++;
      }
      return visible > 100 && transparent > 100 && (id === 5655 ? !outsideTray : outsideTray > 100);
    }, id);
  }
  await page.locator("#remove").click();
  await page.locator("#monitor [data-gift][aria-pressed=true]").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Layer", exact: true }).click();
  assert.equal(await page.locator('[data-key="overlayOnly"]').isChecked(), false);
  await page.locator("#reset").click();
}

async function checkControls(page: Page) {
  const presets = page.getByLabel("Presets", { exact: true });
  await presets.press("Enter");
  await page.locator("#save").waitFor();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  assert.ok(await presets.evaluate((el) => el === document.activeElement));
  assert.equal(await page.locator("#save").isVisible(), false);
  const brightness = page.locator("#field-brightness");
  await brightness.fill("34");
  await brightness.press("Enter");
  assert.equal(await page.locator('[data-key="brightness"]').inputValue(), "34");
  await page.locator("#reset").click();
  assert.equal(await brightness.inputValue(), "0");
}

async function checkEditor(page: Page, site: URL) {
  const errors: string[] = [];
  const models = new Set<string>();
  const requested = new Set<string>();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.routeWebSocket("**/*", async (ws) => {
    errors.push("Unexpected WebSocket " + ws.url());
    await ws.close();
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (giftUrls.has(url.href)) {
      requested.add(url.href);
      return gifts ? route.continue() : route.abort("blockedbyclient");
    }
    if (
      ((tracking || gifts) && url.href === modelFiles.face.url) ||
      (tracking && url.href === modelFiles.segment.url)
    ) {
      models.add(url.href);
      return route.continue();
    }
    const relative = url.pathname.slice(site.pathname.length);
    if (
      url.origin !== site.origin ||
      !url.pathname.startsWith(site.pathname) ||
      (relative && !pageAssets.some((pattern) => pattern.test(relative)))
    ) {
      errors.push("Unexpected request " + url.href);
      return route.abort();
    }
    return route.continue();
  });
  const response = await page.goto(site.href);
  assert.ok(response?.ok(), `Pages returned HTTP ${response?.status()} for ${site.href}`);
  await page.locator("#status:text('WebGL 2')").waitFor();
  await page.locator("#motion.active").waitFor({ state: "attached" });
  for (const selector of ["#browse", "#obs"]) {
    assert.equal(await page.locator(selector).count(), 0, `Local control on Pages: ${selector}`);
  }
  if (gifts) {
    await page
      .locator("#monitor button[data-gift]:enabled")
      .nth(giftIds.length - 1)
      .waitFor({ timeout: 120000 });
    assert.deepEqual(
      requested,
      giftUrls,
      "Expected all four icons and three effect archives before selection",
    );
    assert.equal(await page.locator("#giftError").isVisible(), false);
  } else {
    await page.locator("#giftError").filter({ hasText: /\S/ }).waitFor();
    assert.ok(requested.size > 0, "Expected a blocked TikTok CDN request");
  }
  const buttons = page.locator("#monitor button[data-gift]:visible");
  assert.deepEqual(
    await buttons.evaluateAll((items) => items.map((button) => Number(button.dataset.gift)).sort()),
    [...giftIds].sort(),
  );
  assert.equal(await page.locator("#monitor [data-gift][aria-pressed=true]").count(), 0);
  assert.equal(models.size, 0, "Face model downloaded before tracking was requested");
  for (const width of [320, 390, 861, 1440]) await checkLayout(page, width);
  await checkControls(page);

  await page.getByLabel("Choose a sample").click();
  await page.locator("#village").click();
  await page.locator("#village.active").waitFor({ state: "attached" });
  await page.getByLabel("Pause", { exact: true }).click();
  const seek = page.getByLabel("Seek", { exact: true });
  assert.equal(await seek.getAttribute("max"), "32");
  await seek.fill("21");
  await page.waitForFunction(() => document.querySelector("#time")?.textContent?.includes("00:21"));
  await checkLayout(page, 390);
  await checkLayout(page, 1440);
  await page.getByLabel("Choose a sample").click();
  await page.locator("#motion").click();
  await page.locator("#motion.active").waitFor({ state: "attached" });

  if (gifts) {
    await checkGifts(page);
    assert.equal(models.size, 0, "ONNX face models must load same-origin, not from Google");
  }
  if (tracking) {
    await page.getByRole("button", { name: "Face", exact: true }).click();
    await page.locator('[data-key="showMesh"]').check();
    await page.locator("#status:text('Face tracked')").waitFor({ timeout: 90000 });
    assert.equal(models.size, 0, "ONNX face models must load same-origin, not from Google");
    await page.locator("#yaw").waitFor();
    assert.match(await page.locator("#yaw").innerText(), /Yaw -?\d+°/);
    await page.waitForFunction(() => {
      const mesh = document.querySelector<HTMLCanvasElement>("#mesh")!;
      const pixels = mesh.getContext("2d")!.getImageData(0, 0, mesh.width, mesh.height).data;
      return pixels.some((value, i) => i % 4 === 3 && value > 0);
    });
    await checkLayout(page, 390);

    await page.locator("#reset").click();
    await page.getByLabel("Choose a sample").click();
    await page.locator("#portrait").click();
    await page.locator("#portrait.active").waitFor({ state: "attached" });
    await page.getByRole("button", { name: "Matte", exact: true }).click();
    await page.locator('[data-key="cutout"]').check();
    await page.locator("#status:text('Person mask')").waitFor({ timeout: 90000 });
    assert.ok(models.has(modelFiles.segment.url));
    await page.waitForFunction(() => {
      const canvas = document.querySelector<HTMLCanvasElement>("#out")!;
      const gl = canvas.getContext("webgl2")!;
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return (
        pixels.some((p, i) => i % 4 === 3 && p < 5) && pixels.some((p, i) => i % 4 === 3 && p > 250)
      );
    });
  }
  assert.deepEqual(errors, [], "Pages must run without local services or unexpected requests");
  console.log(
    `Pages passed at ${site.href} (mobile, desktop, ${gifts ? "four hosted gifts" : "blocked gift CDN"}${tracking ? ", head turns, face mesh and segmentation" : ""}).`,
  );
}

const server = urls.length ? undefined : preview();
try {
  const site = server ? new URL(mount, server.url) : new URL(urls[0]);
  assert.ok(
    site.pathname !== "/" && site.pathname.endsWith("/"),
    "Pass the Pages project URL including its prefix and trailing slash",
  );
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  try {
    await checkEditor(await browser.newPage(), site);
  } finally {
    await browser.close();
  }
} finally {
  server?.stop(true);
}
