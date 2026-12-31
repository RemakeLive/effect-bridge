# Send gifts from a TypeScript host to the editor

The application owns the LIVE connection and its credentials. The [host entry point](https://github.com/RemakeLive/effect-bridge/blob/main/node/index.ts) subscribes to normalized `gift` events from an existing [TikTokLive emitter](https://github.com/RemakeLive/tiktok-signer/blob/f8894ebab9fcaa58d263e84e4498c9ff3f4d6280/packages/live-sdk/README.md). It forwards only the fields used to select installed resources. The editor draws the gift locally. OBS receives rendered frames on a separate channel.

## Rehearse locally

From a source checkout with the [Rust/WASM prerequisites](../README.md) installed, run the following in a private terminal. The last command starts its own local server.

```sh
bun install --frozen-lockfile
bun run build
bun run models
bun run gifts
bun examples/live.ts
```

1. Open the private editor link printed by the [example](../examples/live.ts). Wait for **Gifts connected** and **Face tracked**. The cap appears on the sample portrait.
2. Press Enter in the terminal to send a sample Heart Me event. The animated heart replaces the cap for three seconds. Choose **Head turns** to try a moving source.
3. To view the result in OBS, select **OBS output** in the editor and copy its separate Browser Source URL. Keep the editor open and visible.
4. Type `q` and press Enter to close the server and disconnect viewers.

This example uses a local EventEmitter. It runs without a TikTok account or a LIVE room. The standard `bun start` command serves the built editor with the gift channel disabled.

## Use an existing LIVE connection

The `@remakelive/effect-bridge/node` export accepts an emitter with `on` and `off` methods. Install the [built package](../README.md) in the host application. Supply the trusted directory containing the models and gifts when you start the editor.

```ts
import { startEditor, type Editor, type GiftEmitter } from "@remakelive/effect-bridge/node";

export async function openGiftEditor(
  live: GiftEmitter,
  assetsRoot: string | URL,
  openInBrowser: (url: string) => Promise<void>,
): Promise<Editor> {
  const editor = await startEditor({ gifts: live, assetsRoot });
  try {
    await openInBrowser(editor.url);
    return editor;
  } catch (error) {
    await editor.close();
    throw error;
  }
}
```

The host supplies `openInBrowser` to navigate to the link in a trusted browser. Select **Camera**, **Head turns**, **Portrait** or **Open media** in the editor.

- `assetsRoot` optionally mounts the `vendor/`, `live-gifts/` and `library/` subdirectories. Its files take precedence, and the editor files are used for any that it does not include. A directory with only `live-gifts/` therefore keeps the packaged face models. The package archive includes the ONNX face models and runtime, but omits the MediaPipe models, TikTok media and the Studio cache. For a local installation, pass the absolute path to the source checkout's `web/` directory after running `bun run models` and `bun run gifts`. The same path can be passed to the rehearsal with `bun examples/live.ts /path/to/effect-bridge/web`.
- `webRoot` optionally replaces the editor files. It defaults to the bundled `build/web/` in a package installation. A custom build must include `index.html`, compiled modules, assets and the matching WASM files. Supply only a directory whose contents may be served locally. Both root options accept a directory path or file URL.
- `port` defaults to 0, which asks the OS to choose a free port on `127.0.0.1`.
- `editor.url` includes a session credential in the fragment when `gifts` is enabled. Keep it out of logs, screenshots and OBS. The server verifies the origin and credential before accepting a gift viewer.
- `editor.viewers` counts connected gift viewers. **Gifts connected** indicates a working local channel. Check the host SDK separately for the LIVE room status.
- Call `await editor.close()` when the host shuts down. It detaches the gift listener and closes both WebSocket channels. The host still owns its LIVE connection. On restart, open the newly generated link.

## What reaches the browser

The [signer event contract](https://github.com/RemakeLive/tiktok-signer/blob/f8894ebab9fcaa58d263e84e4498c9ff3f4d6280/docs/14-event-contracts.md) permits missing metadata on streak repeats. The relay requires a positive gift ID. It accepts camelCase events or snake_case JSON, including the `normalized` envelope. Optional metadata includes the gift type, primary effect, color and color effect IDs, template ID, duration capped at 60 seconds and MD5 references for the package and up to eight video variants. Large IDs stay decimal strings.

The relay discards history and unsupported personalized prefab compositions. It excludes account data, sender names, URLs and raw payloads. It skips events for backlogged or disconnected viewers. A new recognized gift replaces the current layer, including repeated events in a streak. If you want only the last event of a streak, apply that policy in the host before emitting the event.

## Tests

After installing dependencies, build the editor before running the Playwright test. The relay browser test also needs the models and gifts from the rehearsal.

```sh
bun run build
bunx playwright install chromium
bun run test:unit
bun run test:relay
```

The Bun unit tests check event filtering, session isolation, local asset mounts, read-only delivery and cleanup. The browser test sends a local event, measures transparent Heart Me pixels in WebGL, verifies expiry and checks that OBS has an independent URL. A rehearsal does not validate the network connection to TikTok.
