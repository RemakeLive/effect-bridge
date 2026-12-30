# Editor, OBS and offline export

[Library overview](../README.md) · [Browser SDK](web-sdk.md) · [LIVE relay](live.md)

## Try the web editor

The [GitHub Pages editor](https://remakelive.github.io/effect-bridge/) opens **Head turns** with tracking off. Choose another sample from the menu above the preview, use **Open media** or select **Camera**. The video stays in your browser. **Voxel village** is a 32-second, original block-built 3D story with Spanish captions, animated lighting and camera movement. It uses no downloaded game assets; pause, scrub, apply color effects or record it like other samples.

1. Select [Heart Me](https://remakelive.github.io/effect-bridge/?gifts=7934) or [Cap](https://remakelive.github.io/effect-bridge/?gifts=6104) under **Gifts** to start face tracking. Enable **Face → Landmarks · preview only** to see the mesh. **Money Gun** plays across the screen and **Rose** shows a tray icon. Each selection replaces the previous gift.
2. Open **Settings** for the selected gift. For Heart Me or Money Gun, pause or scrub the animation independently of the clip. Try **66 / 95** on Heart Me and watch the frozen heart follow the turn. **Play once** starts a timed event, **Loop** returns to preview and **Clear** removes the gift.
3. Use **Presets** to save or restore settings and **Record** to capture the result. Run locally for Hat and Mustache, the gift directory, Studio imports, replaying signer JSON from a file and OBS output.

The [browser loader](../web/ui/hosted-gifts.ts) preloads four icons and three ZIPs from TikTok’s CDN when the page opens. It checks the byte count and SHA-256 of each download, then extracts only the required media and geometry in memory. It never runs package scripts. If a download fails, choose **Retry** or keep editing with the available gifts. Face tracking runs on the bundled ONNX models (YuNet detector + FaceMesh 468; MIT/Apache-2.0) with the MediaPipe landmarker as fallback; pose is recovered by fitting the canonical face model, and segmentation still uses MediaPipe's selfie segmenter fetched from Google only when needed. All model downloads are SHA-256 verified.

## Run locally

Use Rust 1.100+, wasm-pack 0.15.0, Bun 1.4.4 and a WebGL 2 browser. Run these commands from the repository root. Model and gift setup is optional for a color-only session.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-pack --locked --version 0.15.0
bun install --frozen-lockfile
bun run build
bun run models
bun run gifts
bun start
```

Open [the editor](http://127.0.0.1:8795/). The server binds to IPv4 loopback. Set `PORT` to choose another port. Run `bun run build` again after changing the SDK, Rust code or editor sources, before starting the server or running browser tests. The build writes the editor and ESM modules to `build/web/` and the host entry to `build/node/`.

For UI development, `bun run dev` builds the Rust WASM and starts Vite with hot updates. Open the URL printed by Vite. The editor and the [parallel demo](../web/ui/Parallel.vue) use Vue 3 components with TypeScript, Vize compilation and WindRust utilities. The [Vite plugin](../vite.config.ts) generates CSS from literal template classes. The Vite server and `bun start` share the local OBS WebSocket relay. Use [the LIVE example](live.md) for a host that sends gift events.

### Optional assets

The loopback server reads prepared assets from `web/`. Reload the editor after installing or importing assets. Updating media alone requires no rebuild.

- `bun run models` copies the pinned MediaPipe runtime (segmentation and fallback) and downloads the checksum-verified Google models, the ONNX YuNet/FaceMesh weights with the canonical face model, and the ONNX Runtime Web bundle into `web/vendor/`. After setup, inference runs locally. Omit this step for color and untracked overlays.
- `bun run gifts` downloads five catalog icons and four checksum-verified TikTok archives in [the pinned gift list](../web/tiktok-gifts.json). It prepares the browser assets in the ignored `web/live-gifts/` directory. Keep these files local. No Studio installation or account is necessary for these five gifts. The Head turns sample and Money Gun require H.264 playback in the editor.
- `bun run import` scans the 1.42.0 Wine installation under `$WINEPREFIX` or `~/.wine` and the current user's Studio effect cache. Repeat it after adding packages. Without Studio, skip this step and load your own media or tiled PNG LUTs.
- To supply your own roots, use `bun run import "/path/to/resources/app/assets" "/path/to/effect/effect" "/path/to/unpacked/gift"`. Pass all roots in one command. The importer replaces the catalog and retains previously generated media. Use `--out DIR` for a separate catalog. ZIPs must first be unpacked.
- Imported media stays under the ignored `web/library/` directory. Use only media you have permission to use. Keep this directory local. The importer skips scripts, model binaries and shader programs. It strips PNG ancillary metadata, converts supported still images to PNG and copies videos as supplied. The original installation is read-only to this workflow.

## Edit a video

1. Select **Open media**, drop a file onto the preview, or choose **Camera**. Camera capture requests video only. **Demo** switches back to an animated test source. File playback loops muted. The editor scales the longer edge to at most 1920 pixels.
2. Use **Adjust** for color and motion, **Face** for one tracked face and **Matte** for cutout, replacement, blur and chroma key. Use a portrait for face effects. Hold **Original** to compare before recording or sending to OBS.
3. In **Studio library**, filter by **Rebuilt scenes** and try **Pool party**, or choose a still, video or frame sequence. Select **Controls** on a package to edit its original keys. **Layer** positions one overlay on screen or relative to the face. The timed gift button uses the type 4 minimum of three seconds.
4. **Record** then **Stop** saves the live result as WebM. Video-file audio depends on browser capture support. Recording buffers in memory. For longer clips use the MP4 command below.
5. **Save preset** exports numeric parameters and references to local library assets. **Load preset** accepts these JSON arrays and Studio-style `key/value` or `effectPath/keyVal` nodes. External media opened with a file picker, including replacement backgrounds and custom LUTs, must be reopened separately. The MP4 command resolves installed gifts and imported assets. It keeps a saved layer for the whole clip, loops video and hides 3D gifts when there is no face. Live timer events are not saved in the preset.

## TikTok LIVE gifts

Open [Gifts → Directory](http://127.0.0.1:8795/directory.html) to search the [regional gift snapshot](gifts/README.md) by name, ID, color or model. **Supported** shows which primary entries have playback code. The remaining rows are metadata only.

[Guía en español de regalos, animaciones y tiktok-signer](../REGALOS.md)

Open [Gifts](http://127.0.0.1:8795/?gifts) to watch the maintainer's sample recording in **Head turns**. Choose **Portrait** for a [still test image](../portrait.md), **Camera** or **Open media** for your own source. Append `&source=portrait` to a gift link for the still. **Yaw** estimates the head angle. **Landmarks · preview only** draws the 478 tracked points in the editor. OBS and recordings omit these diagnostics.

The last previewed gift is remembered in the browser and restored on the next visit without `?gifts=`, so the editor does not reopen on the bare original video. Enabling **Face** tracking or **Landmarks** with no gift selected picks the remembered gift, or Cap (6104) when there is none yet. Timed LIVE gifts do not overwrite the remembered preview, expiry does not clear it, and **Remove**/**Clear** forgets it on purpose.

Click a gift for a looping preview. **Pause** and the frame slider in **Gifts** control Heart Me or Money Gun independently of the video controls under the preview. **Play once** restarts the gift with its timer or clip duration. Expand **Source files & IDs** to see the gift ID, effect ID and local media. Original packages stay in `target/probes/common/<effectId>.zip`.

The included silent sample `web/head-turns.mp4` is the maintainer's own 13.5 s OBS recording from 2026-12-29, resized to 768 × 432 at 12 fps with no audio, and `web/portrait.jpg` is a frame extracted from it at 0.5 s (see [portrait](../portrait.md)). Both files are © 2026 nglmercer under the MIT License; keep that credit when sharing them. See [third-party notices](../THIRD_PARTY_NOTICES.md).

| Preview                                               | Gift ID | Coins | Type | Primary effect | Source and playback                                                                                                                                                  |
| ----------------------------------------------------- | ------- | ----: | ---: | -------------: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Rose](http://127.0.0.1:8795/?gifts=5655)             | 5655    |     1 |    1 |              0 | Original tray icon for 1 s. No face effect is listed.                                                                                                                |
| [Heart Me](http://127.0.0.1:8795/?gifts=7934)         | 7934    |     1 |    4 |           2996 | 95 original PNG frames at 30 fps. Follows the forehead or plays on screen without a face. The standard event lasts 3 s.                                              |
| [Cap](http://127.0.0.1:8795/?gifts=6104)              | 6104    |    99 |    4 |          24243 | Head-tracked cap, depth mesh and 300 ms fades over 3 s.                                                                                                              |
| [Money Gun](http://127.0.0.1:8795/?gifts=7168)        | 7168    |   500 |    2 |           7839 | Original silent H.264 clip. The shader combines its 720 × 1280 color and matte halves. The clip runs for 116 frames at 30 fps, overriding the 1000 ms catalog field. |
| [Hat and Mustache](http://127.0.0.1:8795/?gifts=6427) | 6427    |    99 |    4 |          90250 | Tan cowboy hat, mustache and head occluder. The first ten updates fade in over the 3 s event.                                                                        |

Gift IDs, types and image URLs match the [public gift list](https://raw.githubusercontent.com/antiops/tiktok-trending-data/main/live-gift-details.json). The pinned fields came from [TikTok's web gift catalog](https://webcast.tiktok.com/webcast/gift/list/?aid=1988&app_language=en&device_platform=web&room_id=7300000000000000001). The room parameter is the numeric test value from the signer project. The [Heart Me asset record](https://webcast.tiktokv.com/webcast/assets/effects/?aid=8311&effect_ids=2996&effect_sdk_version=21.7.0&video_types=h264%2Cwebm_480p%2Cwebm_480p_lowfps) and [Studio effect list](https://webcast.tiktokv.com/webcast/assets/effects/?aid=8311&effect_ids=24243%2C90250%2C7839&effect_sdk_version=21.7.0&video_types=h264%2Cwebm_480p%2Cwebm_480p_lowfps) supplied the CDN URLs and package digests. Availability and prices can vary. The installer uses fixed URLs and SHA-256 checks so catalog changes cannot silently substitute a different effect.

[The converter](../scripts/gift-mesh.ts) reads positions, indices, normals, UVs and transforms from the two pinned `AmazingFeature` scenes. It copies the original color textures and exports five meshes. [The WebGL renderer](../web/gift-model.ts) draws a depth-only head first, followed by the gift meshes. The ONNX tracker supplies landmarks and head pose (MediaPipe remains the fallback) and the Rust/WASM frame plan aligns the layer with the nose and eye line. Local lighting, perspective, tracking, the tray position and the fit of the portrait clip on wide screens may differ from Studio. The editor shows only the Rose icon from the tray. It does not draw sender names or combo counts. The 3D gifts wait for detection and hide if tracking is lost. Heart Me uses the same sequence for its screen fallback. The editor tracks one person and displays one gift at a time. To combine a face gift with a screen gift, try the [parallel demo](http://127.0.0.1:8795/parallel.html) or use the [SDK's parallel mode](web-sdk.md#play-face-and-screen-gifts-together).

For a local PNG, video or Studio sequence, choose **Layer → Open overlay** or **Studio library**, then enable **Attach to face**. Select the anchor and adjust position, width and rotation. With tracking enabled, width and offsets are fractions of the face width, with 0.5 centering each position slider on the chosen anchor. The numeric values of `faceAnchor` are 1 for face center, 2 forehead, 3 eyes, 4 nose, 5 mouth and 6 chin. **Transparent layer only** keeps the background transparent in OBS even when the gift expires. Turn this setting off in **Layer** to show the source again.

### Animation files

- **Heart Me** uses `web/live-gifts/7934/000.png` through `094.png` from [effect 2996](https://sf16-webcast.tiktokcdn.com/obj/maliva/webcast-va/9157439753e8120d06b044bb59ef5bf9.zip). The first frames are transparent. A full loop takes about 3.17 s. The default timed event covers the first 3 s (indices 0–89 at 30 fps).
- **Money Gun** uses `web/live-gifts/7168.mp4`. In a generic player you see two halves. WebGL uses the right half as opacity for the left half.
- **Cap** and **Hat and Mustache** use `web/live-gifts/{cap,hat,mustache}.bin` with matching textures and two occluder meshes. Their motion comes from head pose. Each gift also has a WebP icon, which is the only visual for **Rose**.

### Replay with tiktok-signer

**Gifts → Replay signer JSON** accepts a normalized event or a full envelope from [RemakeLive/tiktok-signer](https://github.com/RemakeLive/tiktok-signer/blob/f8894ebab9fcaa58d263e84e4498c9ff3f4d6280/docs/14-event-contracts.md). A host can call the same adapter. It handles Rust snake_case and JS camelCase, ignores history and rejects conflicting gift types or primary IDs. The adapter never downloads an event-supplied URL or executes package code. Keep large IDs as strings.

In the editor's browser console, run the first call to play Cap. The [typed editor API](../web/editor-api.d.ts) also supports direct local IDs and cancellation.

```ts
await window.effectBridge.playSignerGift({
  type: "gift",
  giftId: "6104",
  giftType: 4,
  primaryEffectId: "24243",
});

// Run these separately to replace the current gift or clear it.
await window.effectBridge.playGift({ id: "7168" });
window.effectBridge.stopGift();
```

Use `const unbind = window.effectBridge.bindSigner(emitter)` with an existing browser-side emitter that implements `.on("gift", handler)` and `.off("gift", handler)`. Call `unbind()` to detach it. For an existing host process, use the [local gift relay](live.md#use-an-existing-live-connection). Explicit color effects take precedence over the primary ID. Unsupported personalized prefab bundles are skipped.

The [pinned event decoder](https://github.com/RemakeLive/tiktok-signer/blob/f8894ebab9fcaa58d263e84e4498c9ff3f4d6280/packages/tiktok-live/src/events.ts#L419-L499) already exposes effect metadata when present. The [tiktok-signer change in PR #28](https://github.com/RemakeLive/tiktok-signer/pull/28) preserves `primaryEffectId` and `duration` in the separate discovery catalog. Playback in this editor works with the original event format.

The optional Studio importer reads four fields from the local `loki_effect` table using `sqlite3 -readonly`. The Wine default locates `data.db` automatically. For other installations, pass `bun run import --studio-db /path/to/data.db /path/to/effect/effect /path/to/assets`. The local sample matched 66 rows to 52 cached folders. Camera presets remain in **Studio library**. They have their own effect IDs and stay out of the gift catalog. Explicit type 4 events can still resolve an imported camera layer by effect ID, prefab template ID or package digest.

### Reproduce the local checks

Install FFmpeg with ffprobe, then run the following after `bun install --frozen-lockfile`. The browser tests use the built application and create their own loopback servers.

```sh
bun run build
bunx playwright install chromium
bun run check
bun run test
```

- `bun run check` verifies formatting, lint, TypeScript, Vue and Vize diagnostics and Bun unit tests. `bun run test` exercises the SDK and editor with a simulated camera and a real WebGL context.
- After `bun run models` and `bun run gifts`, use `bun run test:assets` to test real installed media, the parallel Vue demo, tracking and relay playback. `bun run test:library` requires `bun run import`.
- `bun run test:rea` uses REA 7.1.0 for static analysis of six isolated camera gift handlers from Studio 1.42.0 and three animation/input scripts from the cached Neon Visor package. It uses Acorn to delimit the handlers without executing the bundle. Optional positional paths point to the app root and the visor's AmazingFeature directory. The evidence is under the ignored `target/probes`.
- `bun run test:signer` needs Git, Cargo, the installed gifts, WASM, models and Playwright Chromium. It checks out the merged decoder in `target/probes/signer-test-<revision>`, verifies discovery for 893 gifts, checks the upstream Rose and unknown gift fixtures, and replays catalog-based protobuf messages including 80 color selections. The inputs are synthetic. It measures visible pixels and expiry for the five installed gifts in the browser. The generated events for **Replay signer JSON** are in `target/probes/events/<giftId>.json`. The corresponding **Load preset** files are in `presets/`.
- `bun run test:motion` measures movement, scale, roll, loss and reacquisition for a reference marker and both installed models. `bun run test:gifts` checks the five-item grid, hat and mustache placement, transparent output, timer and preset round trip.
- `bun run test:turns` decodes all 162 Head turns frames, checks detection through both profiles and verifies clearing on empty input. It also tests the independent gift timelines and Heart Me screen fallback.
- The first run of these checks downloads tooling and source dependencies. No TikTok credentials, account or LIVE connection are needed. Keep generated evidence and the copied package assets local.

## OBS

Choose **OBS output** and copy the generated URL. In OBS add a **Browser Source**, paste the URL, and use the dimensions shown by the editor. Keep the server running and the editor visible. Use **Transparent layer only** under **Layer** for a sticker over an existing OBS scene, or **Remove background** under **Matte** for a person cutout. Add audio separately in OBS.

The relay passes WebP frames with alpha over a local WebSocket. It skips frames under load. It sends video only while a viewer is connected. **Stop output** clears the viewer. Refreshing the editor or starting a new output generates a different URL. Browser background throttling can reduce the frame rate. If the source is black with software graphics, try disabling Browser Source hardware acceleration in OBS. This was necessary in the isolated Xvfb test.

### Record test media in OBS and replace the bundled samples

To test face tracking with your own recording instead of `web/head-turns.mp4` and `web/portrait.jpg`, record in OBS as usual (a scene with your camera, then **Start Recording**; take a still with **Screenshot** if you also want a photo). Then convert the OBS files to the bundled sizes and codecs:

```sh
# Newest timestamped recording in $OBS_RECORDING_PATH or ~, plus a photo:
bun run obs-media --photo "/path/to/screenshot.png"

# Explicit files, trimmed to the useful part:
bun run obs-media --video "/home/meme/2026-12-29 18-30-00.mp4" --start 3 --seconds 9

# Vertical 1080×1920 recordings: keep the whole frame instead of cropping:
bun run obs-media --fit pad
```

Pass `--frame-at SECONDS` to take the still from the same recording instead of a separate screenshot (for example `--frame-at 0.5` for an early frontal frame). The converter writes `head-turns.mp4` (H.264, 768 × 432, 12 fps, silent) and `portrait.jpg` (JPEG, 1280 × 720) with FFmpeg, so the editor, the offline renderer and the tests keep working unchanged. The first run backs up the bundled files to `target/test-media-backup/`; `bun run obs-media --restore` puts them back. Rebuild afterwards so `build/web/` picks up the new files (`bun run build`). To use an external file only once, without replacing the samples, use **Open media** in the editor instead.

## Export a complete MP4

Run `bun run build` and `bunx playwright install chromium` first. Install FFmpeg with ffprobe and prepare the assets needed by your preset. Choose one command and supply your own input, or try the bundled head-turn video.

```sh
bun run render input.mp4 presets/portrait.json output.mp4
bun run render input.mp4 presets/rose.json rose.mp4
bun run render web/head-turns.mp4 presets/heart-me.json heart-me.mp4
bun run render input.mp4 presets/cap.json cap.mp4
bun run render input.mp4 presets/money-gun.json money-gun.mp4
bun run render input.mp4 presets/hat-and-mustache.json cowboy.mp4
bun run render input.mp4 presets/pool-party.json party.mp4
```

The pool-party preset requires the cached package beginning with `f01db64b`. Substitute any preset saved from the editor. FFmpeg decodes the input, headless Chromium processes frames through the same Rust/WASM and WebGL code, and FFmpeg writes H.264 plus the first audio track as AAC if present. Timing is constant at the source average frame rate. Odd dimensions are padded to even sizes and transparent regions appear black. Choose a new output filename. Frame processing may be slower than playback.

## Native Rust filter

For CPU-only color correction, tiled cube LUTs or green screen, pipe RGBA8 pixels through the native executable. This example preserves alpha in FFV1. Use the same dimensions and frame rate on both sides of the filter.

```sh
cargo build --locked --release --bin filter
ffmpeg -v error -i input.mp4 -vf scale=1280:720,fps=30 -pix_fmt rgba -f rawvideo - |
  target/release/filter --preset presets/green-screen.json |
  ffmpeg -f rawvideo -pixel_format rgba -video_size 1280x720 -framerate 30 -i - \
    -i input.mp4 -map 0:v -map '1:a?' -c:v ffv1 -c:a copy keyed.mkv
```

Add `--lut /path/to/filter.png` to supply a LUT. Native mode accepts a numeric node array or a composer edit. It warns and skips unsupported keys. It has no tracking, animation or scene execution.

## Coverage and limits

The local 1.42.0 sample contained 4 bundled and 52 cached packages. Its catalog also has a standalone LUT group. Counts refer to reusable inputs. Individual scenes may need additional work.

| Local input                                          | Result                                                                                                                                                                                                                              |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 13 standalone color LUTs and 21 scene LUT references | Tiled RGB cube sampling. 28 unique LUT files. Scene LUT identification includes a pixel heuristic.                                                                                                                                  |
| 45 distinct parameter keys                           | All recognized by the editor. Smoothing, geometry, makeup, masks, chromatic motion and color are independent approximations. Shape controls use an inferred −100 to 100 range. The velocity/strength pair drives a procedural wave. |
| 73 numbered sequences, 249 still entries, 1 MP4      | Usable as overlays. Some textures are intermediate material inputs. Sequence timing defaults to 30 fps.                                                                                                                             |
| 31 rebuilt presets                                   | Hand-arranged combinations of named sequences, including rank variants. Timing and placement differ from the original scenes.                                                                                                       |
| 4 packages without portable media or parameters      | Listed in the library. One bokeh package offers a blur fallback. Supply prerendered video for other unsupported scenes.                                                                                                             |

The two pinned 3D gift packages use a dedicated converter. The renderer cannot run arbitrary `.scene` files, `effect.dll`, Windows plugin exports, Bach model graphs, material scripts, gestures, multi-face logic or gift audio. It cannot guarantee visual parity with Studio. Some packages contain only parts of an effect. The local editor uses installed assets. Neither editor downloads URLs from incoming events or sends acknowledgments to TikTok.
