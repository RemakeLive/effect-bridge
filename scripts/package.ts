import assert from "node:assert/strict";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";
import pkg from "../package.json" with { type: "json" };
import { checkPackage } from "./check-package.ts";

interface CargoMetadata {
  packages: { name: string; version: string }[];
  target_directory: string;
}

const workspace: CargoMetadata =
  await $`cargo metadata --locked --no-deps --format-version 1`.json();
const crate = workspace.packages.find(({ name }) => pkg.name.endsWith("/" + name));
assert.ok(crate, "Missing Rust package matching " + pkg.name);
assert.equal(crate.version, pkg.version, "Rust and browser package versions must match");

const expected = [
  "Cargo.toml",
  "Cargo.toml.orig",
  "Cargo.lock",
  "LICENSE",
  "README.md",
  "THIRD_PARTY_NOTICES.md",
  "docs/native.md",
  "examples/native.rs",
  "tests/native.rs",
  "src/bin/filter.rs",
  "src/bin/import.rs",
  "src/cpu.rs",
  "src/effect.frag",
  "src/lib.rs",
  "src/platform.rs",
  "src/render.rs",
];
const paths = (await $`cargo package --locked --allow-dirty --list`.text()).trim().split(/\r?\n/);
assert.deepEqual(
  paths.filter((p) => p !== ".cargo_vcs_info.json").sort(),
  expected.sort(),
  "Unexpected Rust package contents",
);

// Cargo builds the unpacked .crate with verification enabled. Check the final
// archive too, including generated manifest and optional VCS metadata.
await $`cargo package --locked --allow-dirty`;
const stem = crate.name + "-" + crate.version;
const rust = stem + ".crate";
const source = join(workspace.target_directory, "package", rust);
const archive = new Bun.Archive(await Bun.file(source).arrayBuffer());
const files = await archive.files();
assert.deepEqual([...files.keys()].sort(), paths.map((path) => stem + "/" + path).sort());

await mkdir("dist", { recursive: true });
const web = await checkPackage("dist");
await copyFile(source, join("dist", rust));
const sums: string[] = [];
for (const file of [rust, web]) {
  const bytes = await Bun.file(join("dist", file)).arrayBuffer();
  const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  sums.push(sha256 + "  " + file);
}
await Bun.write("dist/SHA256SUMS", sums.join("\n") + "\n");
console.log(sums.join("\n"));
