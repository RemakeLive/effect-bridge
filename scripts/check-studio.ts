// Inspect only the camera-gift handlers and a cached package. Never execute package JS.
import { parse, type ClassDeclaration } from "acorn";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { homedir, userInfo } from "node:os";

const drive = join(process.env.WINEPREFIX || join(homedir(), ".wine"), "drive_c");
const studio =
  process.argv[2] || join(drive, "Program Files/TikTok LIVE Studio/1.42.0/resources/app");
const lens =
  process.argv[3] ||
  join(
    drive,
    "users",
    userInfo().username,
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
const classes: string[] = [];
const expected = names.size;
function collect(node: unknown): void {
  if (!node || typeof node !== "object") return;
  if ("type" in node && node.type === "ClassDeclaration") {
    // Preserve the original containing declaration so REA sees each selected
    // handler in context. Drop every unrelated member before writing evidence.
    const declaration = node as ClassDeclaration;
    const { body } = declaration;
    const methods = body.body.filter(
      (member) =>
        member.type === "MethodDefinition" &&
        member.key.type === "Identifier" &&
        names.delete(member.key.name),
    );
    if (methods.length)
      classes.push(
        [
          source.slice(declaration.start, body.start + 1),
          ...methods.map((member) => source.slice(member.start, member.end)),
          source.slice(body.end - 1, declaration.end),
        ].join("\n"),
      );
  }
  for (const value of Object.values(node)) collect(value);
}
collect(parse(source, { ecmaVersion: "latest" }));
assert.deepEqual([...names], [], "Studio build differs, review handlers");
const handlers = classes.join("\n");
for (const symbol of ["effect_gift", "addEffectComposerNodes", "gift_duration", "primaryEffectId"])
  assert.ok(handlers.includes(symbol), symbol);
writeFileSync(join(subset, "handlers.js"), handlers, { mode: 0o600 });

interface Analysis {
  records: Array<{
    operation: string;
    normalized_result: {
      statistics: {
        parse_failures: number;
        parsed_javascript_files: number;
        visited_ast_nodes: number;
      };
    };
  }>;
}

function inspect(root: string, paths: string[], output: string) {
  const evidence = join(run, output + ".json");
  execFileSync(
    process.execPath,
    [
      "x",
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
  const report: Analysis = JSON.parse(readFileSync(evidence, "utf8"));
  const record = report.records.find((r) => r.operation === "analyze_javascript_application");
  assert.ok(record, "REA did not emit an analysis record");
  const stats = record.normalized_result.statistics;
  assert.equal(stats.parse_failures, 0);
  assert.equal(stats.parsed_javascript_files, paths.length);
  console.log(
    output,
    stats.parsed_javascript_files,
    "files,",
    stats.visited_ast_nodes,
    "AST nodes",
  );
}
inspect(subset, ["handlers.js"], "dispatch");
inspect(
  lens,
  ["js/JSAssetAnimSequenceScript.js", "js/CGGestureDetection.js", "js/CGScreenTap.js"],
  "lens",
);
console.log("Checked", expected, "handlers. Local REA evidence:", run);
