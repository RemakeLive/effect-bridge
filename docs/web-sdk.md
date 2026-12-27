# Browser SDK

The ESM entry point exports `createEffectBridge` with [TypeScript declarations](../web/index.d.ts). Each instance owns a WebGL 2 renderer, uses a shared Rust/WASM module and draws into a dedicated canvas. Your application chooses the source, dimensions and clock. Importing the package does not start an editor, request camera access or connect to TikTok.

## Render a video

Install the [package from this checkout](../README.md). When serving the built `web/` directory directly, replace the bare import with the URL of `index.js` in that directory. Serve `.wasm` files as `application/wasm`. The example only needs the SDK and its compiled WASM.

```js
import { createEffectBridge } from "@remakelive/effect-bridge";

export async function attachEffects(video, canvas) {
  // The caller has already loaded and started the input video.
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const fx = await createEffectBridge(canvas);
  await fx.apply([{ key: "saturation", value: 70 }]);

  let handle;
  function frame(ms) {
    if (video.readyState >= 2) fx.render(video, ms);
    handle = requestAnimationFrame(frame);
  }
  handle = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(handle);
    fx.dispose();
  };
}
```

Call `render` with a ready video, decoded image or canvas. Use the same monotonic millisecond clock throughout a session. The default is `performance.now()`. A looping video's playback position can move backwards, so pass the animation frame timestamp instead. The return value contains the status text, landmark count, estimated yaw in degrees or `null`, and current gift ID or `null`.

`apply(nodes)` replaces the base controls, snapshots the node array and waits for any required models. Key/value nodes and Studio-style `effectPath` plus `keyVal` nodes are accepted. The active gift has its own placement and timer. Set the `overlayOnly` control to `1` for a transparent gift layer. Upload a known texture with `fx.setTexture("grade", image)` and enable the `lut` control to apply a tiled color lookup table. Other texture slots are `background`, `foundation` and `clearSkin`. Pass `null` to clear a slot.

## Optional models and gifts

Run `npm run models` and `npm run gifts` in the source checkout to prepare local files. The package omits the model downloads, gift media and Studio cache. Use trusted directories under the same origin. Keep downloaded media local and observe the terms for any assets you use.

| Option | Default relative to the SDK | Contents |
| --- | --- | --- |
| `modelsBaseUrl` | `vendor/mediapipe/` | MediaPipe runtime, `wasm/`, face landmarker and segmenter |
| `giftsBaseUrl` | `live-gifts/` | Prepared `catalog.json`, images, videos, meshes and textures |
| `wasmUrl` | `pkg/effect_bridge_bg.wasm` | Rust WASM binary matching the bundled loader |

An explicit URL resolves relative to the host document. The first instance initializes the shared WASM module, so set any override on that first call. Bundlers that move the SDK should copy the WASM binary to a static location and supply its URL. Tracking and gifts load on demand.

```js
import { createEffectBridge } from "@remakelive/effect-bridge";

const fx = await createEffectBridge(canvas, {
  modelsBaseUrl: "/assets/mediapipe/",
  giftsBaseUrl: "/assets/live-gifts/",
  onError: (error) => console.error("Effect Bridge", error),
});

const installed = await fx.listGifts();
if (installed.some((gift) => gift.id === "7934")) {
  await fx.playGift("7934");
}
// Keep calling fx.render(source, ms) from the host's frame loop.
```

A missing catalog (HTTP 404) yields an empty list. `playGift(id)` and `playSignerGift(event)` resolve to `true` when a matching layer is prepared. They return `false` for unsupported or cancelled selections. Resource failures can reject the promise. Use `onError` for background failures such as later PNG decode errors or an emitter callback rejection.

Only one gift and one tracked person are active. A new accepted gift replaces the current one. Use `{ loop: true }` as the second argument to `playGift` for a persistent preview. `stopGift()` also cancels pending selections.

- Rose uses the tray icon. The optional `duration` override is in milliseconds.
- Heart Me follows the forehead or plays on screen if detection is missing. The two 3D gifts wait for detection. Face gifts use a minimum duration of three seconds.
- Money Gun uses the browser's muted H.264 playback clock and expires at the end of the actual video. For frame-by-frame offline export, use the [MP4 command](../README.md) instead of advancing the browser clock artificially.

## Forward signer events

For a browser-side emitter with `on` and `off` methods, call `const detach = fx.bindSigner(emitter)`. Call `detach()` to unsubscribe. For an existing relay, forward its normalized gift payload directly.

```js
await fx.playSignerGift({
  type: "gift",
  giftId: "7934",
  giftType: 4,
  primaryEffectId: "2996",
  duration: 3000,
});
```

The adapter accepts camelCase and snake_case fields, including the `normalized` envelope. Preserve identifiers as decimal strings. Events select installed resources. Sender names and event-provided media URLs are unnecessary. Personalized prefab bundles cannot be played from the five standard packages.

Call `fx.dispose()` when unmounting. It detaches listeners and releases owned models, video playback, GPU resources and WASM state. Disposal is idempotent. The application still owns the source, camera tracks and animation loop.

## Verify

Run `node tests/sdk.mjs` after the WASM build and Playwright Chromium installation. Add `--gifts` to exercise installed models, all five gifts, event routing and expiry. The consumer runs on a separate page without the editor's DOM.
