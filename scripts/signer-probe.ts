import { $ } from "bun";
import { copyFile, stat } from "node:fs/promises";

// RemakeLive/tiktok-signer#28 preserves effect IDs and duration at discovery time.
// Each revision gets a separate checkout so updates cannot reuse a stale decoder.
const revision = "f8894ebab9fcaa58d263e84e4498c9ff3f4d6280";
const repo = "target/probes/signer-test-" + revision;

export async function replayFixtures(
  gifts: readonly unknown[],
  colors: readonly { giftId: string; colorId: string; effectId: string }[],
) {
  if (!(await stat(repo + "/.git").catch(() => null))?.isDirectory()) {
    await $`git init -q ${repo}`;
  }
  const head = await $`git -C ${repo} rev-parse --verify --quiet HEAD`.quiet().nothrow();
  if (head.exitCode !== 0) {
    await $`git -C ${repo} fetch --quiet --depth=1 https://github.com/RemakeLive/tiktok-signer.git ${revision}`;
    await $`git -C ${repo} checkout -q --detach ${revision}`;
  }
  const actual = (await $`git -C ${repo} rev-parse HEAD`.text()).trim();
  if (actual !== revision) throw Error("Signer fixture checkout differs from pinned revision");
  await $`git -C ${repo} diff --quiet HEAD --`;
  await copyFile(
    "tests/signer/replay.rs",
    repo + "/crates/ttl-live-events/examples/effect-bridge-replay.rs",
  );
  const input = Buffer.from(JSON.stringify({ status_code: 0, data: { gifts }, colors }));
  return $`cargo run --quiet --locked --manifest-path ${repo}/Cargo.toml -p ttl-live-events --example effect-bridge-replay < ${input}`.text();
}
