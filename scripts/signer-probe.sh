#!/usr/bin/env bash
# Build a decoder-only example in a private test checkout, never the user's clone.
set -euo pipefail
cd "$(dirname "$0")/.."
repo=target/probes/signer-test
rev=a7d6a2d213842b7a54224ad4377e3074488980eb
if [[ ! -d "$repo/.git" ]]; then
  git init -q "$repo"
  git -C "$repo" fetch --quiet --depth=1 https://github.com/RemakeLive/tiktok-signer.git "$rev"
  git -C "$repo" checkout -q --detach FETCH_HEAD
fi
test "$(git -C "$repo" rev-parse HEAD)" = "$rev"
cp tests/signer/replay.rs "$repo/crates/ttl-live-events/examples/effect-bridge-replay.rs"
cargo run --quiet --locked --manifest-path "$repo/Cargo.toml" -p ttl-live-events --example effect-bridge-replay -- "$@"
