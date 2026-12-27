# Gift directory

[Browse the local directory](http://127.0.0.1:8795/directory.html) · [Primary gifts](primary.tsv) · [All alternatives](variants.tsv) · [Separate candidates](candidates.tsv)

Run `bun run build` and `bun start` from the repository root. **Gifts → Directory** works without any TikTok downloads, a camera or a stream. Search by name, exact ID, variant or model. The five **Supported** links need the [local installation](../editor.md#run-locally). The directory is a lookup table. It never downloads or executes resources from matching events.

## Scope and evidence

The [TikTok gift list](https://webcast.tiktok.com/webcast/gift/list/?aid=1988&app_language=en&device_platform=web&room_id=7300000000000000001) snapshot is from Peru on 2026-12-27 at 13:28:34 UTC. The response reported `is_full_gift_data=false`. Region, time and panel choice can change results. The source can also return an empty body. The raw response stays local. Its SHA-256 is `e53459476274357344dfaf08f90de9d9ea50a1c1ecff8d5658d828433c05ae3d`.

| What was counted                                                                         | Result |
| ---------------------------------------------------------------------------------------- | -----: |
| Discovery rows in `data.gifts`                                                           |    897 |
| Unique gifts after collapsing four repeats by ID                                         |    893 |
| Gifts with a nonzero primary effect                                                      |    739 |
| Distinct nonzero primary effect IDs                                                      |    723 |
| Gifts with at least one listed alternative                                               |     15 |
| Additional rows across colors, random choices, cross-screen roles and panel alternatives |    109 |
| Distinct nonzero effect IDs across both tables                                           |    825 |

Every nonzero ID was looked up in [TikTok effect metadata](https://webcast.tiktokv.com/webcast/assets/effects/?aid=8311&effect_ids=2996%2C20019%2C21459%2C24269%2C24530%2C24513&effect_sdk_version=21.7.0&video_types=h264%2Cwebm_480p%2Cwebm_480p_lowfps). No media, sender data, tokens, package scripts or CDN URLs are part of these tables. A metadata match alone establishes neither visual parity nor compatibility with the renderer.

- [Face](http://127.0.0.1:8795/directory.html?filter=face) counts 280 primary effects by gift ID. The archive lists `faceDetect` in its requirements or `tt_face` in its model names. This includes 278 type 4 gifts and two type 21 gifts, Eye on the Ball and Steady on the Beam. Style Me Up (18107) is type 4 with no such signal. Of these 280, the editor supports Heart Me, Cap and Hat and Mustache.
- [Video](http://127.0.0.1:8795/directory.html?filter=video) counts 457 gifts whose primary effect lists a video format. Travel with You has no top-level video format for its primary ID. Its nine random choices have their own entries.
- Zero primary effect means there is no primary animation ID in discovery. Rose (5655) has an icon. Panel entries may carry extra information for other gifts. `durationMs` preserves the discovery value, including zero. It can differ from the media duration.
- [Other candidates](candidates.tsv) are excluded from every count above. The [dated Antiops list](https://github.com/antiops/tiktok-trending-data/blob/cca2ec62af991403060e4fc756de6d7a55bdf9ec/live-gift-details.json) adds 18 type 4 IDs with no effect mapping. A [2022 snapshot](https://gist.github.com/alberand/ce890338db1a97af07802d5d59c72309/9909d89eb2b5e00c8c9bb2c4d1793afbbf8e4d50) adds Goggles, Wizard Hat and Ski Goggles. Their [historical effect IDs](https://webcast.tiktokv.com/webcast/assets/effects/?aid=8311&effect_ids=246%2C461%2C583&effect_sdk_version=21.7.0&video_types=h264%2Cwebm_480p%2Cwebm_480p_lowfps) still resolve to facial metadata, but the current gift mappings remain unconfirmed.

## Which gifts have alternatives?

The [80 color choices](http://127.0.0.1:8795/directory.html?filter=colors) include entries from both `color_infos` and `color_picker_info.groups[].color_infos`. The two default flags refer to those respective lists. A blank means the field was unavailable. The combined table keeps the original color IDs even when names are empty.

| Gift        | Gift ID | Primary | Choices | Default effect in the short list |
| ----------- | ------: | ------: | ------: | -------------------------------: |
| Sunglasses  |    5509 |   21459 |       4 |                            24269 |
| Paper Crane |    5659 |     217 |       4 |                              217 |
| Motorcycle  |    5765 |     486 |       6 |                              486 |
| Private Jet |    5767 |    8829 |       4 |                              474 |
| Sports Car  |    6089 |     365 |       6 |                              365 |
| Fireworks   |    6090 |    9639 |       4 |                              478 |
| Rose Hand   |   17004 |   16331 |       6 |                            16331 |
| Come On!    |  130787 |   24530 |      46 |                            24513 |

**Sunglasses** and **Come On!** declare facial models. Come On! defaults to Peru (color 31, effect 24513) in the regional short list and Universal (color 1, effect 24530) in the full picker. Rose Hand supplies six color IDs with empty names.

- **Random** lists nine possible effects each for Travel with You and Lucky Airdrop Box. The catalog does not tell us which one a sender received.
- **Cross-screen** records separate single, action and reaction IDs for Umbrella of Love, Fiery Dragon and Rocky's Punch. These roles describe one gift. They differ from two independent gifts playing at the same time.
- **Panel alternatives** come from `data.pages[].gifts`. [Heart Me](http://127.0.0.1:8795/directory.html?q=20019) has primary 2996 and panel 20019. Both declare facial requirements. Only 2996 has verified playback. Songs of LIVE has primary 0 and panel 235012. A panel difference alone cannot establish a personalized composition.

## Rebuild and verify

Use a saved successful TikTok gift-list JSON response. The first command sends only effect IDs and fixed SDK parameters to the metadata endpoint. The second uses a directory containing only successful effect-response JSON files. Both write to `target/gift-directory/` by default. Review changes before updating the checked-in tables and their snapshot notes.

```sh
bun run catalog /path/to/gifts.json --fetch
bun run catalog /path/to/gifts.json /path/to/effect-json
bun run test:directory
bun run test:signer
```

The [importer](../../scripts/gift-directory.ts) rejects conflicting top-level IDs and missing effect metadata. The [signer replay](../../tests/signer.ts) uses [tiktok-signer #28](https://github.com/RemakeLive/tiktok-signer/pull/28) to parse discovery fields, then constructs protobuf events for the 893 gifts and 80 color choices. Colors are supplied separately from the snapshot. The discovery fix preserves the primary ID and duration. The browser checks visible pixels and expiry only for the five supported gifts. See [test prerequisites](../editor.md#replay-with-tiktok-signer).
