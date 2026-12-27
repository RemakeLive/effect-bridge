# Send gifts from a Node host to the editor

With an existing [TikTokLive emitter](https://github.com/RemakeLive/tiktok-signer/blob/a7d6a2d213842b7a54224ad4377e3074488980eb/packages/live-sdk/README.md), the host owns the LIVE connection and credentials. Effect Bridge listens for normalized `gift` events in the same Node process, then streams a small subset of each event to the browser. The browser resolves the gift against its local catalog and draws it. The OBS channel carries only rendered frames.

## Rehearse locally

From the repository, prepare the [editor](../README.md) with `npm ci`, `npm run build`, `npm run models` and `npm run gifts`. Then run this in a private terminal.

```sh
node examples/live.mjs
```

1. Open the private editor link printed by the [example](../examples/live.mjs). Wait for **Gifts connected** and **Face tracked**. The cap appears on the sample portrait.
2. Press Enter in the terminal to send a sample Heart Me event. The animated heart replaces the cap for three seconds. Choose **Head turns** to try a moving source.
3. To view the result in OBS, select **OBS output** in the editor and copy its separate Browser Source URL. Keep the editor open and visible.
4. Type `q` and press Enter to close the server and disconnect viewers.

This example uses a local EventEmitter. It runs without a TikTok account or a LIVE room. The standard `npm start` command leaves the gift channel disabled.

## Use an existing LIVE connection

Pass your host's emitter to `startEditor`. The pinned signer SDK is private, so the host supplies the instance. This snippet assumes a prepared Effect Bridge checkout at a known path.

```js
import { startEditor } from "@remakelive/effect-bridge/node";

export async function openGiftEditor(live, openInBrowser) {
  const editor = await startEditor({
    gifts: live,
    webRoot: "/path/to/effect-bridge/web",
  });
  try {
    await openInBrowser(editor.url);
    return editor;
  } catch (error) {
    await editor.close();
    throw error;
  }
}
```

The host supplies `openInBrowser` to navigate to the link in a trusted browser. Select **Camera**, **Head turns**, **Portrait** or **Open media** in that editor. The optional `webRoot` parameter accepts a directory path or a file URL. Use only the prepared web directory, since the server makes its files available locally. It needs `index.html`, the JS and WASM build, `vendor/mediapipe/` for tracking and `live-gifts/` for installed media. The packaged default web root omits downloaded models and TikTok media.

- `port` defaults to 0, which asks the OS to choose a free port on `127.0.0.1`.
- `editor.url` includes a session credential in the fragment when `gifts` is enabled. Keep it out of logs, screenshots and OBS. The server verifies the origin and credential before accepting a gift viewer.
- `editor.viewers` counts connected gift viewers. **Gifts connected** indicates a working local channel. Check the host SDK separately for the LIVE room status.
- Call `await editor.close()` when the host shuts down. It detaches the gift listener and closes both WebSocket channels. The host still owns its LIVE connection. On restart, open the newly generated link.

## What reaches the browser

The [signer event contract](https://github.com/RemakeLive/tiktok-signer/blob/a7d6a2d213842b7a54224ad4377e3074488980eb/docs/14-event-contracts.md) permits missing metadata on streak repeats. The relay requires a positive gift ID. It accepts camelCase events or snake_case JSON, including the `normalized` envelope. Optional metadata includes the gift type, primary and color effect IDs, template ID, duration capped at 60 seconds and MD5 references for the package and up to eight video variants. Large IDs stay decimal strings.

The relay discards history and unsupported personalized prefab compositions. It excludes account data, sender names, URLs and raw payloads. It skips events for backlogged or disconnected viewers. A new recognized gift replaces the current layer, including repeated events in a streak. If you want only the last event of a streak, apply that policy in the host before emitting the event.

## Tests

```sh
node --test tests/relay.mjs
node tests/relay-browser.mjs
```

The first suite checks filtering, session isolation, read-only delivery and cleanup. The second needs the prepared editor and Playwright Chromium. It sends a local event, measures transparent Heart Me pixels in WebGL, verifies expiry and checks that OBS has an independent URL. A rehearsal does not validate the network connection to TikTok.
