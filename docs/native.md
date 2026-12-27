# Effect Bridge for Rust

Use the library when your application already has decoded frames. The CPU filter works on straight-alpha RGBA8 buffers. It can also read and write raw pixels through Rust's `Read` and `Write` traits. The application owns the camera, decoder, frame rate, audio and output.

## Add the dependency

For a checkout next to your application, add this to its `Cargo.toml`.

```toml
[dependencies]
effect-bridge = { path = "../effect-bridge", default-features = false }
```

For a Git dependency, use the repository URL. Commit your application's `Cargo.lock` to keep the selected revision reproducible. You can also set `rev` to an approved commit hash.

```toml
[dependencies]
effect-bridge = { git = "https://github.com/RemakeLive/effect-bridge.git", default-features = false }
```

Disabling default features omits the `filter` and `import` executables and their image codecs. The Rust library keeps the CPU filter, composer, frame planner and gift timers. No browser, FFmpeg process, Studio installation or network connection is required to process frames.

## Filter frames

Compile the preset once, then reuse the resulting filter. This example keys out green pixels and desaturates the foreground while preserving its alpha.

```rust
use effect_bridge::{Composer, CpuFilter};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let composer = Composer::from_json(r#"[
        {"key":"enable_chroma_key","value":true},
        {"key":"saturation","value":0}
    ]"#)?;
    let filter = CpuFilter::new(&composer, None)?;
    let mut frame = [0, 255, 0, 255, 255, 0, 0, 128];
    filter.process_rgba(&mut frame)?;
    assert_eq!(frame, [0, 0, 0, 0, 54, 54, 54, 128]);
    Ok(())
}
```

Run the [native example](../examples/native.rs) from the repository root to check packed and padded frames.

```sh
cargo run --locked --example native --no-default-features
cargo doc --locked --no-deps --lib --open
```

| Input               | API                                                              | Contract                                                                                                                |
| ------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Single pixel        | `filter.pixel([r, g, b, a])`                                     | Returns an RGBA8 pixel.                                                                                                 |
| Packed frame or row | `filter.process_rgba(&mut bytes)`                                | Mutates the buffer in place. The length must be a multiple of four.                                                     |
| Padded frame        | `filter.process_strided_rgba(&mut bytes, width, height, stride)` | Width and height are positive pixel counts. Stride is the distance in bytes between row starts. Padding remains intact. |
| Raw stream          | `filter.stream(reader, writer)`                                  | Handles split reads and returns `UnexpectedEof` if the final pixel is incomplete.                                       |

Convert BGRA, premultiplied alpha or YUV to straight RGBA8 first. Both in-place APIs check the whole layout before modifying any pixels. A stream can emit complete pixels before returning an error. A filter is immutable and can be shared across threads processing disjoint buffers.

## Controls and lookup tables

The CPU filter supports brightness, contrast, gamma, saturation, a tiled color lookup table (LUT), and chroma keying with RGB or UV selection, similarity, smoothness, spill reduction and opacity. It measures key distance against the original pixel before grading.

Use `TiledLut::from_rgb8(width, height, rgb)` with a tightly packed, decoded RGB8 `Vec<u8>`. A 512 × 512 grade has an 8 × 8 grid of tiles. Each 64 × 64 tile contains one blue slice, with red increasing along X and green along Y. Pass the table as `Some(lut)` to `CpuFilter::new`. An omitted `lut` control means full strength when a table is supplied. A positive weight without a table returns `FilterError::MissingLut`.

Use `CpuFilter::unsupported_nodes(&composer)` to inspect controls that the CPU filter will skip. The library lets the host decide whether to warn or reject a preset. The CLI emits warnings on standard error. To change a preset, apply a message with `composer.apply_json(...)` and rebuild the filter. A failed edit leaves the composer unchanged.

## Face effects and gifts

For a graphics host, `Plan::new(&composer)` reports whether the preset needs facial landmarks or a segmentation mask. Call `plan.frame(width, height, seconds, &xy)` for the 18 vector uniforms consumed by `effect_bridge::render::SHADER`. Supply normalized, top-left-origin MediaPipe landmarks in interleaved X/Y order, or an empty slice when no face is present. The host provides tracking, textures, compositing and a WebGL 2 context.

`Gift::from_json` takes a camera-effect request with a numeric `type` and a resolved effect identifier or path. For type 4 the timer starts at the first call to `gift.on_frame(now_ms)` and lasts at least three seconds. Type 22 supports template metadata and host-controlled completion. The CPU filter does not draw either gift. For playback of normalized LIVE events, use the browser SDK.
