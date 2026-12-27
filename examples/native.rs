//! Run with `cargo run --example native --no-default-features`.
//! A host hands the same filter two input frames with different row layouts.

use effect_bridge::{Composer, CpuFilter};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let preset = r#"[
        {"key":"enable_chroma_key","value":true},
        {"key":"saturation","value":0}
    ]"#;
    let composer = Composer::from_json(preset)?;
    let filter = CpuFilter::new(&composer, None)?;

    let mut packed = [0, 255, 0, 255, 255, 0, 0, 128];
    filter.process_rgba(&mut packed)?;
    assert_eq!(packed, [0, 0, 0, 0, 54, 54, 54, 128]);

    // Two 1-pixel rows with four padding bytes between them.
    let mut padded = [0, 255, 0, 255, 7, 7, 7, 7, 255, 0, 0, 128];
    filter.process_strided_rgba(&mut padded, 1, 2, 8)?;
    assert_eq!(padded, [0, 0, 0, 0, 7, 7, 7, 7, 54, 54, 54, 128]);
    println!("Keyed green, preserved the red pixel's alpha and left row padding intact.");
    Ok(())
}
