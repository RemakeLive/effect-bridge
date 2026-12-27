import { strict as assert } from "node:assert";
import { file, serve } from "bun";
import { chromium, type Page } from "playwright";
import { modelFiles } from "../web/model-files.ts";

const args = process.argv.slice(2);
const tracking = args.includes("--tracking");
const urls = args.filter((arg) => arg !== "--tracking");
assert.ok(urls.length <= 1, "Usage: bun tests/pages.ts [--tracking] [https://host/effect-bridge/]");
const mount = "/effect-bridge/";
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

async function checkEditor(page: Page, site: URL) {
  const errors: string[] = [];
  const models = new Set<string>();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.routeWebSocket("**/*", async (ws) => {
    errors.push("Unexpected WebSocket " + ws.url());
    await ws.close();
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (tracking && Object.values(modelFiles).some((entry) => entry.url === url.href)) {
      models.add(url.href);
      return route.continue();
    }
    const localOnly =
      /\/(?:live-gifts|library|gifts|publish|watch|obs\.html|catalog\.json)(?:\/|$)/;
    if (
      url.origin !== site.origin ||
      !url.pathname.startsWith(site.pathname) ||
      localOnly.test(url.pathname)
    ) {
      errors.push("Unexpected request " + url.href);
      return route.abort();
    }
    return route.continue();
  });
  const response = await page.goto(site.href);
  assert.ok(response?.ok(), `Pages returned HTTP ${response?.status()} for ${site.href}`);
  await page.locator("#status:text('WebGL 2')").waitFor();
  for (const selector of [".gifts", "#browse", "#obs"]) {
    assert.equal(await page.locator(selector).count(), 0, `Local control on Pages: ${selector}`);
  }
  assert.equal(models.size, 0, "Face model downloaded before tracking was requested");
  await checkLayout(page, 390);
  await checkLayout(page, 1440);

  if (tracking) {
    await page.locator("#motion").click();
    await page.locator("#motion.active").waitFor();
    await page.locator("#status:text('Face tracked')").waitFor({ timeout: 90000 });
    assert.deepEqual([...models], [modelFiles.face.url]);
    await page.locator("#yaw").waitFor();
    assert.match(await page.locator("#yaw").innerText(), /Yaw -?\d+°/);
    await page.waitForFunction(() => {
      const mesh = document.querySelector<HTMLCanvasElement>("#mesh")!;
      const pixels = mesh.getContext("2d")!.getImageData(0, 0, mesh.width, mesh.height).data;
      return pixels.some((value, i) => i % 4 === 3 && value > 0);
    });
    await checkLayout(page, 390);

    await page.locator("#reset").click();
    await page.locator("#portrait").click();
    await page.locator("#portrait.active").waitFor();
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
    `Pages passed at ${site.href} (mobile, desktop${tracking ? ", head turns, face mesh and segmentation" : ""}).`,
  );
}

const server = urls.length ? undefined : preview();
try {
  const site = server ? new URL(mount, server.url) : new URL(urls[0]);
  assert.ok(site.pathname.endsWith("/"), "Pass the Pages project URL with its trailing slash");
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  try {
    await checkEditor(await browser.newPage(), site);
  } finally {
    await browser.close();
  }
} finally {
  server?.stop(true);
}
