// Inspect only the camera-gift handlers and a cached package. Never execute package JS.
import { parse } from "acorn";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const drive = join(process.env.WINEPREFIX || join(process.env.HOME, ".wine"), "drive_c");
const studio = process.argv[2] || join(drive, "Program Files/TikTok LIVE Studio/1.42.0/resources/app");
const lens =
  process.argv[3] ||
  join(
    drive,
    "users",
    process.env.USER,
    "AppData/Roaming/TikTok LIVE Studio/effect/effect/e1a05435f944a6a4e957b2076a7bffe1/AmazingFeature",
  );
const out = resolve("target/probes");
mkdirSync(out, { recursive: true });
const run = mkdtempSync(join(out, "rea-"));
const subset = join(run, "subset");
mkdirSync(subset);
const source = readFileSync(join(studio, "static/js/async/94598.0445a172.js"), "utf8");
const names = new Set([
  "handleGetFaceGiftAsset",
  "showFaceGift",
  "showSingleFaceGift",
  "_sendFaceGiftEffectMessage",
  "_stopPlayFaceGift",
  "clearFaceGift",
]);
const methods = [];
function collect(node) {
  if (!node || typeof node !== "object") return;
  if (node.type === "MethodDefinition" && names.delete(node.key?.name))
    methods.push(source.slice(node.start, node.end));
  for (const value of Object.values(node)) collect(value);
}
collect(parse(source, { ecmaVersion: "latest" }));
assert.deepEqual([...names], [], "Studio build differs, review handlers");
const handlers = "class GiftSample {\n" + methods.join("\n") + "\n}";
for (const symbol of ["effect_gift", "addEffectComposerNodes", "gift_duration", "primaryEffectId"])
  assert.ok(handlers.includes(symbol), symbol);
writeFileSync(join(subset, "handlers.js"), handlers, { mode: 0o600 });

function inspect(root, paths, output) {
  const evidence = join(run, output + ".json");
  execFileSync(
    "npx",
    [
      "--yes",
      "rea-agents@7.1.0",
      "analyze-javascript-application",
      root,
      ...paths.flatMap((p) => ["--source-path", p]),
      "--analysis-timeout-ms",
      "60000",
      "--json",
      "--detail",
      "summary",
      "--evidence_output",
      evidence,
    ],
    { timeout: 85000, stdio: ["ignore", "ignore", "inherit"] },
  );
  const record = JSON.parse(readFileSync(evidence)).records.find(
    (r) => r.operation === "analyze_javascript_application",
  );
  const stats = record.normalized_result.statistics;
  assert.equal(stats.parse_failures, 0);
  assert.equal(stats.parsed_javascript_files, paths.length);
  console.log(output, stats.parsed_javascript_files, "files,", stats.visited_ast_nodes, "AST nodes");
}
inspect(subset, ["handlers.js"], "dispatch");
inspect(
  lens,
  ["js/JSAssetAnimSequenceScript.js", "js/CGGestureDetection.js", "js/CGScreenTap.js"],
  "lens",
);
console.log("Checked", methods.length, "handlers. Local REA evidence:", run);
