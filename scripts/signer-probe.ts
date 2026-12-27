import { $ } from "bun";
import { copyFile, stat } from "node:fs/promises";

// Build the decoder-only example in a private checkout of the pinned source.
export async function replayFixtures(cases: string[]) {
  const repo = "target/probes/signer-test";
  const revision = "a7d6a2d213842b7a54224ad4377e3074488980eb";
  if (!(await stat(repo + "/.git").catch(() => null))?.isDirectory()) {
    await $`git init -q ${repo}`;
    await $`git -C ${repo} fetch --quiet --depth=1 https://github.com/RemakeLive/tiktok-signer.git ${revision}`;
    await $`git -C ${repo} checkout -q --detach FETCH_HEAD`;
  }
  const actual = (await $`git -C ${repo} rev-parse HEAD`.text()).trim();
  if (actual !== revision) throw Error("Signer fixture checkout differs from pinned revision");
  await copyFile(
    "tests/signer/replay.rs",
    repo + "/crates/ttl-live-events/examples/effect-bridge-replay.rs",
  );
  return $`cargo run --quiet --locked --manifest-path ${repo}/Cargo.toml -p ttl-live-events --example effect-bridge-replay -- ${cases}`.text();
}
