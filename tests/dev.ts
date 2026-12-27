import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright";

// Exercise the actual Vite configuration without moving a user's installed catalogs.
const server = await createServer({ server: { port: 0, strictPort: false }, logLevel: "error" });
try {
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  assert.ok(url);
  const missing = new URL("live-gifts/absent-catalog.json", url).href;
  assert.equal(
    (await fetch(missing)).status,
    404,
    "Vite must not return HTML for missing catalogs",
  );
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/catalog.json", (route) => route.continue({ url: missing }));
    await page.goto(url);
    await page.locator("#status:text('WebGL 2')").waitFor();
    assert.equal(await page.locator("#count").innerText(), "0 packages");
    await page.getByRole("button", { name: "Gifts", exact: true }).click();
    await page.getByText("Run bun run gifts", { exact: false }).waitFor();
    assert.equal(await page.locator("[data-gift]").count(), 0);
    assert.equal(
      await page.locator(".gifts").evaluate((el) => getComputedStyle(el).display),
      "grid",
    );
    await page.locator("#obs").click();
    const output = await browser.newPage();
    await output.goto(await page.locator("#link").inputValue());
    await output.waitForFunction(() => document.querySelector("canvas")?.width === 1280);
    await page.locator("#stop").click();
    await output.waitForFunction(
      () =>
        document.querySelector("canvas")!.getContext("2d")!.getImageData(100, 80, 1, 1).data[3] ===
        0,
    );
    assert.deepEqual(errors, []);
    console.log("Vite, Vue, WindRust and OBS on a checkout without optional media passed.");
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
