# Attribution and local resources

The MIT license in this repository covers the original Effect Bridge code. Third-party media, models and dependencies keep their own terms.

## Bundled test media (maintainer's own)

- `web/head-turns.mp4` and `web/portrait.jpg` are an original OBS recording by nglmercer dated 2026-12-29 (13.5 s at 1920 × 1080) and a frame extracted from it at 0.5 s. Both files are © 2026 nglmercer and are distributed with this repository under the MIT License above; keep this credit when redistributing them. The video is resized to 768 × 432 at 12 fps with no audio (SHA-256 `3f817aadd5e05ee39a284614861b5f45a9b196c18d09e5373e474bb81d5e8264`) and the portrait is encoded as a 1280 × 720 JPEG (SHA-256 `77d0a922308c93571457450e7e02327e3de08a48bc442f28bf64a2cca9b649b5`).

## ONNX face tracking

The default face tracker detects with [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) (MIT; the dynamic-input 2026may ONNX weights ship via the [pollen-robotics mirror](https://huggingface.co/pollen-robotics/face_detection_yunet_2026may)) and runs FaceMesh 468 ONNX models converted by [yakhyo/mediapipe-face-mesh-onnx](https://github.com/yakhyo/mediapipe-face-mesh-onnx) (Apache-2.0) from Google's MediaPipe weights (also Apache-2.0, see below), plus MediaPipe's canonical face model from [google-ai-edge/mediapipe](https://github.com/google-ai-edge/mediapipe) (Apache-2.0) for pose fitting. The ROI recipe in `web/onnx-tracking.ts` is adapted from that project's post-processing. Inference uses [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT, Microsoft). SHA-256 pins for every downloaded file live in `web/model-files.ts`.

## GitHub Pages demo

The public editor includes the [Vue runtime](https://github.com/vuejs/core) under MIT and the [MediaPipe Tasks Vision runtime](https://github.com/google-ai-edge/mediapipe) under the [MediaPipe license](https://github.com/RemakeLive/effect-bridge/blob/main/LICENSES/MediaPipe.txt). It uses [fflate](https://github.com/101arrowz/fflate) (copyright 2023 Arjun Barrett, MIT) to unpack selected resources. The embedded [Figtree](https://github.com/erikdkennedy/figtree) font is copyright 2022 The Figtree Project Authors and distributed under the [SIL Open Font License 1.1](https://github.com/RemakeLive/effect-bridge/blob/main/web/ui/figtree/OFL.txt). The published [notices.txt](https://remakelive.github.io/effect-bridge/notices.txt) includes these licenses.

On page load the browser requests four gift icons and three archives directly from TikTok’s CDN. Face tracking and segmentation request model files from Google when enabled. The browser verifies the same SHA-256 digests as the local installers. Camera frames and selected media stay in the browser. The Pages artifact excludes the TikTok media and Google model files.

## Optional downloads

- The editor can use Google's [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) runtime and separately downloaded Face Landmarker and Selfie Segmenter models. The installer verifies the model files against pinned SHA-256 digests. They are excluded from both release archives.
- Gift metadata identifies TikTok LIVE resources. The installer fetches selected archives and icons from the TikTok CDN on demand. Those files, extracted images, converted geometry, video, and imported Studio resources remain outside Git and the package archives. Use only assets you are authorized to use.
- Effect Bridge is an independent implementation. TikTok and TikTok LIVE Studio are trademarks of their respective owners. This project has no affiliation with or endorsement by TikTok.
