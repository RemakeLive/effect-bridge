import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const pkg = JSON.parse(await readFile("package.json", "utf8"));
const crate = JSON.parse(
  execFileSync("cargo", ["metadata", "--locked", "--no-deps", "--format-version", "1"]),
);
const { name, version } = crate.packages[0];
if (version !== pkg.version) throw Error("Rust and npm versions must match");
await mkdir("dist", { recursive: true });
const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
run(process.execPath, [process.env.npm_execpath, "run", "build"]);
run(process.execPath, ["scripts/check-package.mjs", "dist"]);
const inventory = execFileSync("cargo", ["package", "--locked", "--allow-dirty", "--list"], {
  encoding: "utf8",
})
  .trim()
  .split(/\r?\n/);
for (const path of inventory) {
  if (
    !/^(?:\.cargo_vcs_info\.json|Cargo\.(?:toml(?:\.orig)?|lock)|LICENSE|README\.md|THIRD_PARTY_NOTICES\.md|docs\/native\.md|(?:examples|tests)\/\w+\.rs|src\/(?:bin\/)?[\w.-]+)$/.test(
      path,
    )
  )
    throw new Error("Unexpected Rust package file: " + path);
}
run("cargo", ["package", "--locked", "--allow-dirty"]);
const rust = name + "-" + version + ".crate";
const web = pkg.name.slice(1).replace("/", "-") + "-" + version + ".tgz";
await copyFile(join(crate.target_directory, "package", rust), join("dist", rust));
const sums = [];
for (const file of [rust, web]) {
  const bytes = await readFile(join("dist", file));
  sums.push(createHash("sha256").update(bytes).digest("hex") + "  " + file);
}
await writeFile("dist/SHA256SUMS", sums.join("\n") + "\n");
console.log(sums.join("\n"));
