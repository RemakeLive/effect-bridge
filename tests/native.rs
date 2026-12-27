use effect_bridge::{Composer, CpuFilter, FilterError, TiledLut};
use std::io::{self, Read};

#[test]
fn identity_handles_split_pixels_and_fails_on_truncation() {
    let filter = CpuFilter::new(&Composer::default(), None).unwrap();
    let input: Vec<u8> = (0..=255).cycle().take(65540).collect();
    let mut output = Vec::new();
    filter
        .stream(input[..3].chain(&input[3..]), &mut output)
        .unwrap();
    assert_eq!(output, input);
    assert_eq!(
        filter.stream(&input[..7], io::sink()).unwrap_err().kind(),
        io::ErrorKind::UnexpectedEof
    );
}

#[test]
fn grade_matches_trilinear_cube_including_tile_boundaries() {
    let mut rgb = Vec::new();
    for y in 0u8..8 {
        for x in 0u8..8 {
            let z = (y / 4) * 2 + x / 4;
            rgb.extend([x % 4, y % 4, z].map(|v| 255 - v * 85));
        }
    }
    let lut = TiledLut::from_rgb8(8, 8, rgb).unwrap();
    let filter = CpuFilter::new(&Composer::default(), Some(lut)).unwrap();
    for i in 0..=255 {
        let j = 255 - i;
        assert_eq!(filter.pixel([i, 65, j, 122]), [j, 190, i, 122]);
    }
}

#[test]
fn key_uses_ungraded_rgb_and_keeps_input_alpha() {
    let mut c = Composer::default();
    c.apply_json(r#"[{"key":"enable_chroma_key","value":true},{"key":"saturation","value":0}]"#)
        .unwrap();
    let filter = CpuFilter::new(&c, None).unwrap();
    assert_eq!(filter.pixel([0, 255, 0, 255]), [0; 4]);
    assert_eq!(filter.pixel([255, 0, 0, 120]), [54, 54, 54, 120]);
    c.apply_json(r#"[{"key":"lut","value":0.5}]"#).unwrap();
    assert!(CpuFilter::new(&c, None).is_err());
}

#[test]
fn packed_and_padded_buffers_leave_unrelated_bytes_intact() {
    let composer = Composer::from_json(r#"[{"key":"saturation","value":0}]"#).unwrap();
    let filter = CpuFilter::new(&composer, None).unwrap();
    let mut packed = [255, 0, 0, 128, 0, 255, 0, 255];
    filter.process_rgba(&mut []).unwrap();
    filter.process_rgba(&mut packed).unwrap();
    assert_eq!(packed, [54, 54, 54, 128, 182, 182, 182, 255]);

    // Last row may end at the final pixel. Never touch extra host bytes.
    let mut padded = [255, 0, 0, 128, 11, 12, 13, 0, 255, 0, 255, 14];
    filter
        .process_strided_rgba(&mut padded[..11], 1, 2, 7)
        .unwrap();
    assert_eq!(
        padded,
        [54, 54, 54, 128, 11, 12, 13, 182, 182, 182, 255, 14]
    );
    filter.process_strided_rgba(&mut padded, 1, 2, 7).unwrap();
    assert_eq!(padded[11], 14);
}

#[test]
fn invalid_frame_layouts_fail_before_writing() {
    let composer = Composer::from_json(r#"[{"key":"brightness","value":100}]"#).unwrap();
    let filter = CpuFilter::new(&composer, None).unwrap();
    let mut frame = [0; 16];
    assert_eq!(
        filter.process_rgba(&mut frame[..7]),
        Err(FilterError::PartialPixel)
    );
    for (w, h, stride) in [
        (0, 1, 4),
        (1, 0, 4),
        (2, 1, 7),
        (2, 2, 9),
        (1, 2, usize::MAX),
        (1, 3, usize::MAX),
        (u32::MAX, 1, usize::MAX),
    ] {
        assert_eq!(
            filter.process_strided_rgba(&mut frame, w, h, stride),
            Err(FilterError::InvalidLayout)
        );
    }
    assert_eq!(frame, [0; 16]);
}

#[test]
fn malformed_lut_geometry_and_byte_counts_are_rejected() {
    for (w, h, size) in [
        (1, 1, 3),
        (8, 9, 8 * 9 * 3),
        (9, 9, 9 * 9 * 3),
        (8, 8, 191),
        (8, 8, 193),
        (4096, u32::MAX, 0),
        (u32::MAX, u32::MAX, 0),
    ] {
        assert!(matches!(
            TiledLut::from_rgb8(w, h, vec![0; size]),
            Err(FilterError::InvalidLut)
        ));
    }
}

#[test]
fn preset_validation_distinguishes_unsupported_controls_from_bad_values() {
    let mut composer = Composer::from_json(
        r#"[{"effectPath":"sticker"},{"key":"Eye_ALL","value":2},{"key":"gamma","value":"NaN"}]"#,
    )
    .unwrap();
    let skipped: Vec<_> = CpuFilter::unsupported_nodes(&composer)
        .map(|node| node.key.as_str())
        .collect();
    assert_eq!(skipped, ["", "Eye_ALL"]);
    assert!(
        matches!(CpuFilter::new(&composer, None), Err(FilterError::InvalidValue(key)) if key == "gamma")
    );
    composer
        .apply_json(r#"{"op":"update_composer","nodes":[{"key":"gamma","value":100}]}"#)
        .unwrap();
    let filter = CpuFilter::new(&composer, None).unwrap();
    composer.apply_json(r#"[{"key":"lut","value":1}]"#).unwrap();
    assert!(matches!(
        CpuFilter::new(&composer, None),
        Err(FilterError::MissingLut)
    ));
    // The previously compiled snapshot still works.
    assert_eq!(filter.pixel([23, 45, 67, 89]), [23, 45, 67, 89]);
}
