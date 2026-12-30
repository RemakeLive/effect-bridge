# Browser SDK

The ESM entry point exports `createEffectBridge` with declarations generated from the [TypeScript source](https://github.com/RemakeLive/effect-bridge/blob/main/web/index.ts). Each instance owns a WebGL 2 renderer, uses a shared Rust/WASM module and draws into a dedicated canvas. Your application chooses the source, dimensions and clock. Importing the package does not start an editor, request camera access or connect to TikTok.

## Install

Use Bun 1.4.4 with the [Rust/WASM prerequisites](../README.md). To build the archive from a checkout, run these commands at the repository root. Packaging verifies the archive in Chromium and writes the tarball and checksums to `dist/`.

```sh
bun install --frozen-lockfile
bunx playwright install chromium
bun run package
```

In your TypeScript project, install the resulting tarball. Adjust the path for your directory layout.

```sh
bun add file:../effect-bridge/dist/remakelive-effect-bridge-0.1.0.tgz
```

For a browser that loads ES modules directly, run `bun run build` in the checkout. Serve `build/web/` and point an import map for `@remakelive/effect-bridge` to its `index.js`. Keep the `pkg/` directory beside that module and serve `.wasm` as `application/wasm`.

## Render a video

Pass a loaded, playing video and a dedicated canvas. This color-only example needs the SDK and its compiled WASM.

```ts
import { createEffectBridge } from "@remakelive/effect-bridge";

export async function attachEffects(video: HTMLVideoElement, canvas: HTMLCanvasElement) {
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const fx = await createEffectBridge(canvas);
  try {
    await fx.apply([{ key: "saturation", value: 70 }]);
  } catch (error) {
    fx.dispose();
    throw error;
  }

  function frame(ms: number) {
    if (video.readyState >= 2) fx.render(video, ms);
    handle = requestAnimationFrame(frame);
  }
  let handle = requestAnimationFrame(frame);

  return () => {
    cancelAnimationFrame(handle);
    fx.dispose();
  };
}
```

Call `render` with a ready video, decoded image or canvas. Use the same monotonic millisecond clock throughout a session. The default is `performance.now()`. A looping video's playback position can move backwards, so pass the animation frame timestamp instead. The return value contains the status text, landmark count, estimated yaw in degrees or `null`, and current gift ID or `null`.

`apply(nodes)` replaces the base controls, snapshots the node array and waits for any required models. Key/value nodes and Studio-style `effectPath` plus `keyVal` nodes are accepted. The active gift has its own placement and timer. Set the `overlayOnly` control to `1` for a transparent gift layer. Upload a known texture with `fx.setTexture("grade", image)` and enable the `lut` control to apply a tiled color lookup table. Other texture slots are `background`, `foundation` and `clearSkin`. Pass `null` to clear a slot.

## Optional models and gifts

Run `bun run models` and `bun run gifts` in the source checkout to prepare `web/vendor/` and `web/live-gifts/`. Serve those directories alongside your app, or use the [host's optional `assetsRoot`](live.md#use-an-existing-live-connection) with the packaged editor. The package ships the ONNX face models and ONNX Runtime Web bundle, but omits the MediaPipe model downloads, gift media and Studio cache. Use trusted directories under the same origin. Keep downloaded media local and observe the terms for any assets you use.

| Option          | Default relative to the SDK | Contents                                                      |
| --------------- | --------------------------- | ------------------------------------------------------------- |
| `modelsBaseUrl` | `vendor/mediapipe/`         | MediaPipe runtime, `wasm/`, fallback landmarker and segmenter |
| (sibling)       | `vendor/onnx/`              | YuNet detector + FaceMesh 468 ONNX models, canonical model    |
| (sibling)       | `vendor/onnxruntime/`       | ONNX Runtime Web bundle and WASM binary                       |
| `giftsBaseUrl`  | `live-gifts/`               | Prepared `catalog.json`, images, videos, meshes and textures  |
| `wasmUrl`       | `pkg/effect_bridge_bg.wasm` | Rust WASM binary matching the bundled loader                  |

Face tracking defaults to the ONNX provider and falls back to MediaPipe when its models or runtime cannot load. An inference error after startup is reported through the SDK onError callback; it is not treated as an ordinary no-face result. Pass `trackerProvider: "mediapipe"` to force the fallback, or supply `modelLoader(kind)` (`detector`, `mesh`, `canonical`, `face`, `segment`) to load model bytes yourself.

An explicit URL resolves relative to the host document. The first instance initializes the shared WASM module, so set any override on that first call. Bundlers that move the SDK should copy the WASM binary to a static location and supply its URL. Tracking and gifts load on demand.

```ts
import { createEffectBridge } from "@remakelive/effect-bridge";

export async function startHeartMe(canvas: HTMLCanvasElement) {
  const fx = await createEffectBridge(canvas, {
    modelsBaseUrl: "/assets/mediapipe/",
    giftsBaseUrl: "/assets/live-gifts/",
    onError: (error) => console.error("Effect Bridge", error),
  });
  try {
    const installed = await fx.listGifts();
    if (installed.some((gift) => gift.id === "7934")) await fx.playGift("7934");
    return fx; // Call fx.render(source, ms) in the host's frame loop.
  } catch (error) {
    fx.dispose();
    throw error;
  }
}
```

A missing catalog (HTTP 404) yields an empty list. `playGift(id)` and `playSignerGift(event)` resolve to `true` when a matching layer is prepared. They return `false` for unsupported or cancelled selections. Resource failures can reject the promise. Use `onError` for background failures such as later PNG decode errors or an emitter callback rejection.

By default, `giftMode: "replace"` keeps a single gift. Each accepted gift replaces the current one. Use `{ loop: true }` as the second argument to `playGift` for a persistent preview. `stopGift()` also cancels pending selections.

- Rose uses the tray icon. The optional `duration` override is in milliseconds.
- Heart Me follows the forehead or plays on screen if detection is missing. The two 3D gifts wait for detection. Face gifts use a minimum duration of three seconds.
- Money Gun uses the browser's muted H.264 playback clock and expires at the end of the actual video. For frame-by-frame offline export, use the [MP4 command](../README.md) instead of advancing the browser clock artificially.

## Play face and screen gifts together

From the source checkout, install the models and gifts, then run `bun run build` and `bun start`. Open the [parallel demo](http://127.0.0.1:8795/parallel.html). The [Vue component](https://github.com/RemakeLive/effect-bridge/blob/main/web/ui/Parallel.vue) shows how to switch each layer independently. Use `bun run dev` for hot updates through Vite, Vize and WindRust while developing the demo.

Use `giftMode: "parallel"` in the browser SDK to keep a cap visible during a Money Gun event. The renderer composites screen gifts over the tracked face layer in one WebGL pass. The two slots share one tracked person. The screen slot can run even while the face slot is waiting for detection.

```ts
import { createEffectBridge, type FrameResult } from "@remakelive/effect-bridge";

export async function startPair(canvas: HTMLCanvasElement, video: HTMLVideoElement) {
  const fx = await createEffectBridge(canvas, { giftMode: "parallel" });
  try {
    const [cap, moneyGun] = await Promise.all([fx.playGift("6104"), fx.playGift("7168")]);
    if (!cap || !moneyGun) throw new Error("Could not prepare both gifts");
    const frame: FrameResult = fx.render(video, performance.now());
    console.log(frame.giftIds); // { face: "6104", screen: "7168" }
    return fx; // Continue rendering in the application frame loop.
  } catch (error) {
    fx.dispose();
    throw error;
  }
}
```

- Type 4 uses the face slot, including Heart Me when it falls back to a fixed position. Rose and Money Gun use the screen slot. Each slot runs its own timer. Replacing one leaves the other unchanged.
- The most recent supported selection wins within each slot. While a resource is loading, the slot retains at most one pending replacement. A timed selection that spent its full duration waiting is skipped, measured against the host render clock. Skipped and cancelled requests resolve to `false`.
- `frame.giftId` reports the most recent active selection. Parallel mode also reports `frame.giftIds.face` and `frame.giftIds.screen`, each nullable. Use `fx.stopGift("face")` or `fx.stopGift("screen")` to clear one slot and cancel its pending replacement. Use `fx.stopGift()` for both.
- This policy is local to the SDK. The editor and offline exporter retain their original single-layer behavior. Repeated events follow the host's combo policy. Money Gun uses the browser video clock.

## Forward signer events

For a browser-side emitter with `on` and `off` methods, call `const detach = fx.bindSigner(emitter)`. Call `detach()` to unsubscribe. For an existing relay, forward its normalized gift payload directly.

```ts
import type { EffectBridge } from "@remakelive/effect-bridge";

export function replayHeartMe(fx: EffectBridge): Promise<boolean> {
  return fx.playSignerGift({
    type: "gift",
    giftId: "7934",
    giftType: 4,
    primaryEffectId: "2996",
    duration: 3000,
  });
}
```

The adapter accepts camelCase and snake_case fields, including the `normalized` envelope. Preserve identifiers as decimal strings. Events select installed resources. Sender names and event-provided media URLs are unnecessary. Personalized prefab bundles cannot be played from the five standard packages. If a nonzero `colorId` has no effect ID or resolves to the primary effect, the adapter skips the event. The signer can return the primary ID when a color lookup fails. None of the installed gifts has a verified same-ID color choice.

Call `fx.dispose()` when unmounting. It detaches listeners and releases owned models, video playback, GPU resources and WASM state. Disposal is idempotent. The application still owns the source, camera tracks and animation loop.

## Verify

From the checkout, run `bun run build` and `bunx playwright install chromium` before `bun run test:sdk`. The offline fixture checks the exact RGBA result of two overlapping layers. With models and gifts installed, run `bun run test:sdk --gifts` to exercise all five gifts, event routing, tracking loss, rapid repeats, independent expiry and the Vue demo's controls. All six installed face and screen combinations are exercised. The SDK tests start on a separate page without the editor's DOM.

Run `bun run test:burst` with the same assets to compare replacement and parallel playback. The probe sends Cap with 24 Rose requests, followed by Heart Me and Money Gun over the head-turn clip. It also checks expiry and disposal. `target/parallel-load.json` reports synchronous render times, paired frames, source timestamps without a render, Chromium video drops and sampled JavaScript heap. Frame counters may overlap. Heap samples exclude native, WASM linear memory and GPU allocations. These synthetic timings describe this browser and machine only.
