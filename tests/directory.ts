import assert from "node:assert/strict";
import { withEditor } from "./playwright.ts";

await withEditor(async ({ page, url }) => {
  const external: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(url) || request.url().includes("/live-gifts/"))
      external.push(request.url());
  });
  await page.goto(url + "directory.html");
  const count = page.locator("#resultCount");
  const search = page.locator("#giftSearch");
  const filter = (key: string) => page.locator('[data-filter="' + key + '"]');
  const totals = {
    all: 893,
    face: 280,
    video: 457,
    colors: 8,
    random: 2,
    "cross-screen": 3,
    page: 2,
    supported: 5,
  };
  for (const [name, value] of Object.entries(totals)) {
    await filter(name).click();
    assert.equal(await count.innerText(), String(value), name);
  }
  assert.deepEqual(
    await page
      .locator("[data-preview]")
      .evaluateAll((links) => links.map((link) => link.getAttribute("href"))),
    ["5655", "6104", "6427", "7168", "7934"].map((id) => "./?gifts=" + id),
  );
  await filter("all").click();
  await search.fill("#20019");
  assert.equal(await count.innerText(), "1");
  const heart = page.locator('details[data-gift-id="7934"]');
  await heart.locator("summary").click();
  assert.match(await heart.locator('[data-variant="page"]').innerText(), /20019/);
  assert.match(await heart.locator("a").innerText(), /2996/);
  assert.equal(await heart.locator("[data-variant] a").count(), 0);
  await search.fill("Come On! Peru");
  const cheers = page.locator('details[data-gift-id="130787"]');
  await cheers.locator("summary").click();
  const colors = cheers.locator('[data-variant="color"]');
  assert.equal(await colors.count(), 46);
  assert.match(await colors.filter({ hasText: "Peru" }).innerText(), /Default.*24513/);
  assert.match(await colors.filter({ hasText: "Universal" }).innerText(), /Picker default.*24530/);
  assert.equal(await cheers.locator("a").count(), 0);
  for (const width of [1366, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      String(width),
    );
  }
  await search.fill("20019");
  await filter("colors").click();
  assert.equal(await count.innerText(), "0");
  await page.getByRole("button", { name: "Clear search and filters" }).click();
  assert.equal(await count.innerText(), "893");
  await page.goto(url + "directory.html?filter=face&q=20019");
  assert.equal(await count.innerText(), "1");
  assert.equal(await filter("face").getAttribute("aria-pressed"), "true");
  assert.match(await heart.innerText(), /Heart Me/);
  assert.deepEqual(external, []);
  console.log("Directory filters, mobile layout, alternate effects and local-only links passed.");
});
