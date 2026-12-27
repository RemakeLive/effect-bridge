import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";
const server = spawn(process.execPath, ["scripts/serve.mjs"], { env: { ...process.env, PORT: 0 } });
let browser;
try {
  const [log] = await once(server.stdout, "data");
  const url = log.toString().match(/http:\/\/127.0.0.1:\d+\//)[0];
  browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(url + "obs.html");
  const stats = await page.evaluate(async () => {
    const { withScenes, painter } = await import("./scenes.js");
    const { image, media } = await import("./media.js");
    const { tabs } = await import("./controls.js");
    const packages = withScenes((await (await fetch("./library/catalog.json")).json()).packages);
    const supported = new Set([
      ...Object.values(tabs)
        .flat()
        .filter(Array.isArray)
        .map((row) => row[0]),
      "chroma_key_u",
      "chroma_key_v",
    ]);
    const allKeys = [...new Set(packages.flatMap((p) => p.params.map((x) => x.key)))];
    const assets = packages.flatMap((p) => p.assets);
    const sequences = assets.filter((a) => a.kind === "sequence");
    const scenes = assets.filter((a) => a.kind === "scene");
    const videos = assets.filter((a) => a.kind === "video");
    const files = [
      ...new Set(
        assets.filter((a) => a.kind !== "scene" && a.kind !== "video").flatMap((a) => a.frames),
      ),
    ];
    let cursor = 0;
    const load = (f) => image("./library/" + f);
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        while (cursor < files.length) {
          const file = files[cursor++];
          try {
            await load(file);
          } catch {
            throw Error("Failed to decode " + file);
          }
        }
      }),
    );
    for (const a of videos) {
      const video = await media("./library/" + a.frames[0], true);
      video.close();
    }
    for (const a of scenes) {
      const composite = painter(a)(await Promise.all(a.parts.map((p) => load(p.asset.preview))));
      const data = composite.getContext("2d").getImageData(0, 0, a.width, a.height).data;
      if (!data.some((v, i) => i % 4 === 3 && v > 0)) throw Error("Empty scene " + a.name);
    }
    return {
      groups: packages.length,
      images: files.length,
      videos: videos.length,
      scenes: scenes.length,
      sequences: sequences.length,
      uniqueSequences: new Set(sequences.map((a) => a.ref)).size,
      keys: allKeys.length,
      unknownKeys: allKeys.filter((k) => !supported.has(k)),
    };
  });
  console.log(stats);
  assert.equal(stats.sequences, stats.uniqueSequences);
  assert.deepEqual(stats.unknownKeys, []);
} finally {
  await browser?.close();
  server.kill();
}
