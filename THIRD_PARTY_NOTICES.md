# Attribution and local resources

The MIT license in this repository covers the original Effect Bridge code. Third-party media, models and dependencies keep their own terms.

## Included examples

- `web/head-turns.mp4` is an excerpt of [Head pose face detection by Intel IoT DevKit](https://github.com/intel-iot-devkit/sample-videos/blob/57978890822836f2b4743852f04f62fc511757e4/head-pose-face-detection-female.mp4) from [sample-videos](https://github.com/intel-iot-devkit/sample-videos), licensed under [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). The excerpt spans 00:40 to 00:48.5, is resized to 768 × 432 at 12 fps, and has no audio. Retain this attribution and indicate further changes when sharing it.
- `web/portrait.jpg` is a fictional adult portrait generated with ImageGen for tracking tests.

## GitHub Pages demo

The public editor includes the [Vue runtime](https://github.com/vuejs/core) under MIT and the [MediaPipe Tasks Vision runtime](https://github.com/google-ai-edge/mediapipe) under the [MediaPipe license](https://github.com/RemakeLive/effect-bridge/blob/main/LICENSES/MediaPipe.txt). The demo includes their notices at `notices.txt`. It requests model files directly from Google when a tracking or segmentation control needs them. The local installer and the web editor verify the same SHA-256 digests. The hosted demo sends no camera frames or selected media to the model host.

## Optional downloads

- The editor can use Google's [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) runtime and separately downloaded Face Landmarker and Selfie Segmenter models. The installer verifies the model files against pinned SHA-256 digests. They are excluded from both release archives.
- Gift metadata identifies TikTok LIVE resources. The installer fetches selected archives and icons from the TikTok CDN on demand. Those files, extracted images, converted geometry, video, and imported Studio resources remain outside Git and the package archives. Use only assets you are authorized to use.
- Effect Bridge is an independent implementation. TikTok and TikTok LIVE Studio are trademarks of their respective owners. This project has no affiliation with or endorsement by TikTok.
