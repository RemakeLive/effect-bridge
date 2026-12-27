# Contributing

Start with a minimal reproduction or a use case. Reference an issue in your pull request, describe observable behavior and list the commands you ran. Use the organization issue and PR templates, including the disclosure when applicable. Keep changes to the renderer, Node relay and transport provider independently testable.

## Clean checkout

Use Rust 1.100+, Bun 1.4.4, Node 22+, wasm-pack 0.15.0, Chromium and FFmpeg with ffprobe. Run from the repository root.

```sh
rustup target add wasm32-unknown-unknown
bun install --frozen-lockfile
bun x --no-install playwright install --only-shell chromium
bun run check
cargo test --locked
cargo test --locked --no-default-features
cargo clippy --locked --no-default-features --lib --target wasm32-unknown-unknown -- -D warnings
bun run build
bun run test:browser
bun run package
```

Use `bun run dev` for the Vue editor and `bun start` to serve the last build on port 8795. Keep browser, relay, tool and test sources in TypeScript. Use `<script setup lang="ts">` in Vue files. Vize compiles the templates and WindRust reads their literal utility classes. The NodeNext SDK imports use the emitted module extensions so consumers can load type declarations and ESM without a bundler.

Run `bun run fmt` to apply Oxfmt and rustfmt. Run `bun run lint` for Oxlint and Clippy. The combined `bun run check` verifies formatting, lint, the WASM build, Vue and TypeScript types using vue-tsc and Vize, and Bun unit tests. Rebuild after editing sources. The browser tests exercise `build/web/` and run `bun run test:dev` against Vite to check the editor and OBS relay without optional media.

The package check installs the actual tarball into a temporary project, compiles a TypeScript consumer, opens the included editor and reads a pixel from the WebGL output. Cargo verifies the native archive. Both archives and their SHA-256 checksums are written to `dist/`. Use a clean checkout for distribution. The CI workflow uploads only the archives and checksums.

## Public editor

`bun run build:pages` builds [Studio.vue](web/ui/Studio.vue) into `build/pages/` with the MediaPipe runtime, Rust WASM, sample media and license notices. The staging script checks the entire inventory and rejects unexpected files and links. Keep downloaded gift media, models and Studio packages out of the artifact. The [browser loader](web/ui/hosted-gifts.ts) verifies the four pinned previews at runtime.

- `bun run test:pages` serves the build under `/effect-bridge/` in Chromium. It checks mobile and desktop layouts, controls and the error shown when the TikTok CDN is blocked. This is the default CI check and needs no external media.
- `bun run test:pages --tracking` fetches the two pinned Google models to check the face mesh and segmentation.
- `bun run test:pages --gifts` allows the four icons, three archives and face model. It checks preloading, visible pixels on transparent output and replacement of the active gift.

Combine the flags and append a project URL with its trailing slash to test a deployment, e.g. `bun run test:pages --tracking --gifts https://remakelive.github.io/effect-bridge/`. Successful builds on `main` deploy through the `github-pages` environment.

## Optional coverage

- Run `bun run models` and `bun run gifts` to install pinned assets for the local renderer. Use `bun run test:assets` for gift playback, real head turns, transparent pixels, expiry and relay checks. Run `bun run test:tracking web/portrait.jpg` for segmentation.
- Run `bun run test:signer` to replay offline protobuf fixtures with a pinned checkout of the upstream decoder. This needs Git and Cargo and downloads source dependencies on first use.
- Use [the directory guide](docs/gifts/README.md) to refresh and verify metadata. Run `bun run test:directory` without media, then `bun run test:burst` with models and gifts installed to compare the two slot policies.
- Use `bun run import` and `bun run test:library` only with an available Studio installation or a user-supplied package. See the [editor guide](docs/editor.md).
- For a manual LIVE test, record versions, timings and outcomes. Do not post credentials, editor links containing session tokens, usernames, account databases, raw event dumps, imported media or downloaded packages.

## Changes to an effect

Cite the source of each ID, format and timing. Separate a catalog icon from a screen effect or a tracked model. Reject unsupported variants and keep downloaded scripts out of the renderer. Add a regression test for the previous behavior and check cancellation and resource cleanup when an effect is replaced.
