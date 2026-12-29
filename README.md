# Effect Bridge

[![CI](https://github.com/RemakeLive/effect-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/RemakeLive/effect-bridge/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Apply effects to video frames in Rust or in a browser. Track a face, play a LIVE gift and send transparent video to OBS. The editor and SDK share a Rust frame planner and a WebGL 2 renderer. Processing stays on your machine.

[**Open the web editor**](https://remakelive.github.io/effect-bridge/) · [Browser SDK](docs/web-sdk.md) · [Native Rust](docs/native.md) · [Bun, Node and LIVE](docs/live.md) · [Editor and OBS](docs/editor.md) · [Guía en español](REGALOS.md)

| Entry point                      | Use it for                                                                          | Runtime                              |
| -------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------ |
| `effect-bridge`                  | Process packed or strided RGBA8 buffers, apply a LUT or chroma key, compile presets | Rust 1.100+                          |
| `@remakelive/effect-bridge`      | Render video, camera or canvas frames with face tracking, segmentation and gifts    | Browser with WebGL 2 and WebAssembly |
| `@remakelive/effect-bridge/node` | Serve the editor and connect an existing gift emitter to a local session            | Bun 1.4.4 or Node 22+                |

## Try the editor

[Open the web editor](https://remakelive.github.io/effect-bridge/). The **Head turns** clip starts with no gift selected. Try [Heart Me](https://remakelive.github.io/effect-bridge/?gifts=7934) or [Cap](https://remakelive.github.io/effect-bridge/?gifts=6104) to follow the face, [Money Gun](https://remakelive.github.io/effect-bridge/?gifts=7168) for a screen animation or [Rose](https://remakelive.github.io/effect-bridge/?gifts=5655) for a tray icon. Each selection replaces the previous gift. Enable **Face → Landmarks · preview only** to see the mesh.

The browser preloads four icons and three archives from TikTok’s CDN and verifies their sizes and SHA-256 hashes. Face tracking and segmentation load models from Google on demand. Your video stays in the browser. See the [web editor guide](docs/editor.md#try-the-web-editor) for animation controls and download troubleshooting.

### Run locally

The local editor adds Hat and Mustache, the searchable gift directory, the Studio library and the OBS relay.

Use Rust 1.100+, Bun 1.4.4 and Node 22+ for the build tools. From the repository root, run the following commands.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-pack --locked --version 0.15.0
bun install --frozen-lockfile
bun run build
bun start
```

Open [the editor](http://127.0.0.1:8795/). Try **Open media** and adjust saturation. For tracking and the five supported LIVE gifts, run `bun run models` and `bun run gifts` in a second terminal. Open [Heart Me with head turns](http://127.0.0.1:8795/?gifts=7934) and drag the gift slider to frame 66 to watch the heart follow the moving face.

| Gift             | Gift ID | Effect ID | Playback                                    |
| ---------------- | ------: | --------: | ------------------------------------------- |
| Rose             |    5655 |         0 | Tray icon                                   |
| Heart Me         |    7934 |      2996 | 95-frame sequence on the forehead or screen |
| Cap              |    6104 |     24243 | Face-tracked 3D model                       |
| Money Gun        |    7168 |      7839 | Video with a separate alpha mask            |
| Hat and Mustache |    6427 |     90250 | Tracked hat, mustache and head occlusion    |

Use **Gifts → Directory** to [search by gift, effect or variant](http://127.0.0.1:8795/directory.html). The [regional snapshot and sources](docs/gifts/README.md) cover 893 unique gifts. A listed effect is a metadata reference. Only the five gifts above have local previews.

The optional installers verify downloads against pinned hashes. The packages exclude TikTok media, Studio caches and MediaPipe models. See [asset sources and attribution](THIRD_PARTY_NOTICES.md).

## Rust

Add the Git dependency to an application and commit its lockfile. Disabling the CLI keeps image codecs out of the dependency graph.

```toml
[dependencies]
effect-bridge = { git = "https://github.com/RemakeLive/effect-bridge.git", default-features = false }
```

```rust
use effect_bridge::{Composer, CpuFilter};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let preset = Composer::from_json(r#"[{"key":"saturation","value":0}]"#)?;
    let filter = CpuFilter::new(&preset, None)?;
    let mut pixel = [255, 0, 0, 128];
    filter.process_rgba(&mut pixel)?;
    assert_eq!(pixel, [54, 54, 54, 128]);
    Ok(())
}
```

For a runnable example, use `cargo run --locked --example native --no-default-features`. The CPU filter implements pixel operations. Tracking, animation and scene rendering use the browser pipeline.

## TypeScript SDK

Install the tarball from the [CI artifacts](https://github.com/RemakeLive/effect-bridge/actions/workflows/ci.yml) or build it locally with `bun run package`. From the directory containing the two archives and `SHA256SUMS`, verify both files and install the browser and Node package.

```sh
sha256sum -c SHA256SUMS
bun add ./remakelive-effect-bridge-0.1.0.tgz
```

The browser entry has no editor or Node startup side effects. For a loaded video and an output canvas of the same size, render a frame with a monotonic timestamp in milliseconds.

```ts
import { createEffectBridge } from "@remakelive/effect-bridge";

const video = document.querySelector<HTMLVideoElement>("#source")!;
const canvas = document.querySelector<HTMLCanvasElement>("#output")!;
const fx = await createEffectBridge(canvas);
await fx.apply([{ key: "saturation", value: 70 }]);
fx.render(video, performance.now());
fx.dispose();
```

Keep the instance across frames in a live application. The [browser guide](docs/web-sdk.md) shows the frame loop, model and gift directories, and explicit WASM URL for bundlers. The binary is exported at `@remakelive/effect-bridge/wasm`.

## Connect LIVE and OBS

Pass a normalized gift emitter from your LIVE client to the Bun or Node host. The host serves the packaged editor. Use `assetsRoot` to mount the optional `live-gifts/`, `vendor/` and `library/` directories from a local installation.

```ts
import { startEditor, type GiftEmitter } from "@remakelive/effect-bridge/node";

declare const live: GiftEmitter;
const editor = await startEditor({ gifts: live, assetsRoot: "/path/to/effect-bridge/web" });
// Open editor.url privately. Use the separate OBS output URL for a Browser Source.
// At shutdown, await editor.close().
```

Use `bun examples/live.ts` to rehearse with a local emitter. The relay forwards only routing metadata. Playback ignores history and unsupported personalized compositions. The editor uses one tracked person and one active gift. The [browser SDK](docs/web-sdk.md#play-face-and-screen-gifts-together) also supports a face gift and screen gift together with `giftMode: "parallel"`. This version does not implement the full TikTok LIVE Studio runtime. See the [compatibility notes](docs/editor.md#coverage-and-limits) and [open issues](https://github.com/RemakeLive/effect-bridge/issues).

## Development

The editor uses Vue 3 single-file components in [web/ui](web/ui). Vite compiles the templates with Vize and the utility classes with [WindRust](https://github.com/RemakeLive/windrust). The SDK and host are written in strict TypeScript. Bun builds the distributable ESM modules and declarations alongside the Rust WASM binary.

```sh
bun run dev        # Vite with hot updates
bun run fmt        # Oxfmt and rustfmt
bun run lint       # Oxlint and Clippy
bun run check      # Format, lint, WASM, type checks and unit tests
bun run build      # Production editor, host and SDK
bun run test       # Bun tests and Chromium integration tests
bun run package    # Verified .tgz, .crate and checksums
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the clean build, browser tests, optional asset checks and packaging. The [MIT license](LICENSE) applies to the original code. See [third-party notices](THIRD_PARTY_NOTICES.md) for the bundled test media and optional resources.
