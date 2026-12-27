# Contributing

Start with a minimal reproduction or a use case. Reference an issue in your pull request, describe observable behavior and list the commands you ran. Use the organization issue and PR templates, including the disclosure when applicable. Keep changes to the renderer, Node relay and transport provider independently testable.

## Clean checkout

Use Rust 1.100+, Node 22+, npm, wasm-pack 0.15.0, Chromium and FFmpeg with ffprobe. Run from the repository root.

```sh
rustup target add wasm32-unknown-unknown
npm ci
npx playwright install --only-shell chromium
cargo fmt --all --check
cargo test --locked
cargo test --locked --no-default-features
cargo clippy --locked --all-targets -- -D warnings
cargo clippy --locked --no-default-features --lib --target wasm32-unknown-unknown -- -D warnings
npm run typecheck
npm run test:unit
npm run build
npm run test:sdk
npm test
npm run package
```

The package check installs the actual tarball into a temporary project, compiles a TypeScript consumer, opens the included editor and reads a pixel from the WebGL output. Cargo verifies the native archive. Both archives and their SHA-256 checksums are written to `dist/`. Use a clean checkout for distribution. The CI workflow uploads only the archives and checksums.

## Optional coverage

- Run `npm run models` and `npm run gifts` to install pinned assets for the local renderer. Use `npm run test:assets` for gift playback, real head turns, transparent pixels, expiry and relay checks. Run `npm run test:tracking -- web/portrait.jpg` for segmentation.
- Run `npm run test:signer` to replay offline protobuf fixtures with a pinned checkout of the upstream decoder. This needs Git and Cargo and downloads source dependencies on first use.
- Use `npm run import` and `npm run test:library` only with an available Studio installation or a user-supplied package. See the [editor guide](docs/editor.md).
- For a manual LIVE test, record versions, timings and outcomes. Do not post credentials, editor links containing session tokens, usernames, account databases, raw event dumps, imported media or downloaded packages.

## Changes to an effect

Cite the source of each ID, format and timing. Separate a catalog icon from a screen effect or a tracked model. Reject unsupported variants and keep downloaded scripts out of the renderer. Add a regression test for the previous behavior and check cancellation and resource cleanup when an effect is replaced.
