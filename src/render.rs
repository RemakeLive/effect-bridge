//! Convert Studio composer values into a compact WebGL frame plan.
//! All positions start in top-left normalized source coordinates.
use crate::platform::Composer;

/// WebGL 2 fragment shader consuming the 18 uniforms from [`Plan::frame`].
pub const SHADER: &str = include_str!("effect.frag");
/// Foundation control names in the order used by [`Plan::foundation`].
pub const FOUNDATION: [&str; 7] = [
    "Foundation_ALL",
    "Foundation_ALL_02",
    "Foundation_ALL_03",
    "Foundation_ALL_04",
    "Foundation_ALL_05",
    "Foundation_ALL_06",
    "Foundation_ALL_07",
];

/// A snapshot of composer parameters and the resources needed to render them.
///
/// Compile once per preset change. [`Self::frame`] fills a copy of the
/// uniform rows using host-supplied dimensions, time and face geometry.
#[derive(Clone, Debug)]
pub struct Plan {
    /// Static uniforms for [`SHADER`], one GLSL `vec4` per row.
    pub rows: [[f32; 4]; 18],
    /// Whether the host should run its face tracker.
    pub face: bool,
    anchor: u8,
    heart_me_fallback: bool,
    /// Whether the host should supply a person segmentation mask.
    pub segment: bool,
    /// One-based index into [`FOUNDATION`], or zero if no foundation is active.
    pub foundation: usize,
}

impl Plan {
    /// Compile numeric controls, applying default values and clamping ranges.
    pub fn new(c: &Composer) -> Self {
        let n = |k: &str, default: f32| c.number(k).filter(|v| v.is_finite()).unwrap_or(default);
        let unit = |k| n(k, 0.).clamp(0., 1.);
        let percent = |k, d| n(k, d).clamp(0., 100.) * 0.01;
        let shape = |k| {
            let v = n(k, 0.);
            v.clamp(-100., 100.) * 0.01
        };
        let mut r = [[0.; 4]; 18];
        r[4] = [
            shape("Eye_ALL"),
            shape("Face_ALL"),
            shape("Nose_ALL"),
            shape("LipEnhance_ALL"),
        ];
        r[5] = [
            shape("JumpEyebrow_ALL"),
            unit("Smooth_ALL_High"),
            unit("Clear_ALL"),
            unit("Teeth_ALL"),
        ];
        r[6] = [
            unit("Lips_Female"),
            unit("Lips_Male"),
            unit("Eyepart_Female").max(unit("Eyepart_Male")),
            unit("Facial_ALL"),
        ];
        let mut foundation = 0;
        for (index, key) in FOUNDATION.iter().enumerate() {
            if unit(key) > r[7][0] {
                foundation = index + 1;
                r[7][0] = unit(key);
            }
        }
        r[7][1] = unit("lut");
        r[7][2] = unit("blur");
        r[7][3] = unit("cutout").max(unit("virtual_background"));
        let key = |k, d| n(k, d).clamp(0., 255.) / 255.;
        r[8] = [
            key("chroma_key_r", 0.),
            key("chroma_key_g", 255.),
            key("chroma_key_b", 0.),
            unit("enable_chroma_key"),
        ];
        r[9] = [
            percent("similarity", 40.),
            percent("smoothness", 8.),
            percent("spill", 10.),
            percent("opacity", 0.),
        ];
        r[10] = [
            n("portrait_opacity", 1.).clamp(0., 1.),
            unit("outline"),
            percent("extrude", 0.),
            percent("virtual_background_opacity", 100.),
        ];
        r[11] = [
            n("contrast", 100.).clamp(0., 200.) / 100.,
            n("brightness", 0.).clamp(-100., 100.) / 100.,
            n("gamma", 100.).clamp(5., 300.) / 100.,
            n("saturation", 100.).clamp(0., 200.) / 100.,
        ];
        r[12] = [
            unit("effects_adjust_horizontal_chromatic"),
            unit("effects_adjust_vertical_chromatic"),
            unit("effects_adjust_speed"),
            unit("effects_adjust_range"),
        ];
        r[13] = [
            n("overlayX", 0.5).clamp(-1., 2.),
            n("overlayY", 0.5).clamp(-1., 2.),
            n("overlayWidth", 1.).clamp(0.01, 5.),
            unit("overlayOpacity"),
        ];
        r[14] = [
            unit("followFace"),
            n("rotation", 0.).clamp(-180., 180.).to_radians(),
            unit("mirror"),
            unit("overlayOnly"),
        ];
        let uv = c.number("chroma_key_u").is_some() && c.number("chroma_key_v").is_some();
        r[15] = [
            percent("chroma_key_u", 50.),
            percent("chroma_key_v", 50.),
            if uv { 1. } else { 0. },
            unit("virtual_background"),
        ];
        r[16] = [unit("strength"), unit("velocity"), 0., 0.];
        Self {
            face: r[4..7].iter().flatten().any(|v| *v != 0.)
                || foundation > 0
                || r[14][0] > 0.
                || unit("trackFace") > 0.,
            heart_me_fallback: unit("heartMeFallback") > 0.,
            anchor: n("faceAnchor", 1.).round().clamp(1., 6.) as u8,
            segment: r[7][3] > 0. || r[7][2] > 0.,
            rows: r,
            foundation,
        }
    }

    /// Build the `u[18]` uniform array for [`SHADER`].
    ///
    /// Supply output dimensions in pixels and elapsed time in seconds. Pass
    /// an empty slice for no face, or at least 468 MediaPipe landmarks as
    /// interleaved normalized `x, y` pairs with a top-left origin. Incomplete
    /// or non-finite coordinates clear the frame's face geometry.
    pub fn frame(&self, width: u32, height: u32, seconds: f32, points: &[f32]) -> [[f32; 4]; 18] {
        let mut r = self.rows;
        let w = width.max(1) as f32;
        let h = height.max(1) as f32;
        r[0] = [w, h, seconds, 0.];
        if points.len() < 468 * 2 || !points.iter().all(|x| x.is_finite()) {
            // Heart Me effect 2996 has a separate screen sprite when tracking
            // finds no face. Its reference canvas is 720 x 1280, Y points up.
            if self.heart_me_fallback && r[14][0] > 0. {
                r[14][0] = 0.;
                r[13][0] = 0.5 - 123.706 / 720.;
                r[13][1] = 0.5 - 266.240 / 1280.;
                r[13][2] = 185.1068 * 1.2 / 720. * (h / w).min(1.);
            }
            return r;
        }
        let pt = |i: usize| [points[2 * i], points[2 * i + 1]];
        let mid = |a: usize, b: usize| [(pt(a)[0] + pt(b)[0]) * 0.5, (pt(a)[1] + pt(b)[1]) * 0.5];
        let dist =
            |a: usize, b: usize| ((pt(a)[0] - pt(b)[0]) * w).hypot((pt(a)[1] - pt(b)[1]) * h);
        let [lx, ly] = mid(33, 133);
        let [rx, ry] = mid(362, 263);
        let [cx, cy] = mid(234, 454);
        let [mx, my] = mid(13, 14);
        let size = dist(234, 454);
        if size < 2. {
            return r;
        }
        r[0][3] = ((ry - ly) * h).atan2((rx - lx) * w);
        r[1] = [cx, cy, size, dist(10, 152).max(1.)];
        // Keep face effects centered on the cheeks while moving the gift with
        // its own landmark. Offsets use the basis of the eye line in pixels.
        let [ax, ay] = match self.anchor {
            2 => pt(10),
            3 => [(lx + rx) * 0.5, (ly + ry) * 0.5],
            4 => pt(1),
            5 => [mx, my],
            6 => pt(152),
            _ => [cx, cy],
        };
        r[16][2] = ax;
        r[16][3] = ay;
        r[2] = [lx, ly, rx, ry];
        r[3] = [pt(1)[0], pt(1)[1], mx, my];
        r[17] = [dist(61, 291), dist(0, 17), dist(13, 14), dist(33, 133)];
        r
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan(input: &str) -> Plan {
        let mut composer = Composer::default();
        composer.apply_json(input).unwrap();
        Plan::new(&composer)
    }

    #[test]
    fn heart_me_switches_to_its_screen_sprite_only_when_untracked() {
        let p = plan(r#"[{"key":"followFace","value":1},{"key":"heartMeFallback","value":1}]"#);
        let frame = p.frame(720, 1280, 0., &[]);
        assert_eq!(frame[14][0], 0.);
        assert!((frame[13][0] - 0.32818).abs() < 0.0001);
        assert!((frame[13][1] - 0.292).abs() < 0.0001);
        assert!((frame[13][2] - 0.30851).abs() < 0.0001);
        let mut face = vec![0.5; 478 * 2];
        face[234 * 2] = 0.3;
        face[454 * 2] = 0.7;
        assert_eq!(p.frame(720, 1280, 0., &face)[14][0], 1.);
        let cap = plan(r#"[{"key":"followFace","value":1}]"#);
        assert_eq!(cap.frame(720, 1280, 0., &[])[14][0], 1.);
    }

    #[test]
    fn studio_wire_and_ui_values_build_one_plan() {
        let p = plan(
            r#"[
            {"effectId":"1","key":"Eye_ALL","value":1},
            {"effectPath":"smooth","keyVal":{"key":"Smooth_ALL_High","val":"0.6"}},
            {"key":"Foundation_ALL_03","value":0.8},
            {"key":"cutout","value":true},
            {"key":"brightness","value":500}
        ]"#,
        );
        assert!(p.face && p.segment);
        assert_eq!(p.rows[4][0], 0.01);
        assert_eq!(p.rows[5][1], 0.6);
        assert_eq!(p.foundation, 3);
        assert_eq!(p.rows[11][1], 1.);
    }

    #[test]
    fn gifts_follow_independent_features() {
        let mut xy = vec![0.5; 478 * 2];
        let set =
            |mesh: &mut [f32], i: usize, x, y| mesh[2 * i..2 * i + 2].copy_from_slice(&[x, y]);
        set(&mut xy, 234, 0.25, 0.5);
        set(&mut xy, 454, 0.75, 0.5);
        set(&mut xy, 10, 0.4, 0.1);
        set(&mut xy, 1, 0.6, 0.55);
        set(&mut xy, 152, 0.5, 0.9);
        for i in [33, 133] {
            set(&mut xy, i, 0.4, 0.3)
        }
        for i in [362, 263] {
            set(&mut xy, i, 0.6, 0.5)
        }
        for i in [13, 14] {
            set(&mut xy, i, 0.6, 0.7)
        }
        let expected = [
            [0.5, 0.5],
            [0.4, 0.1],
            [0.5, 0.4],
            [0.6, 0.55],
            [0.6, 0.7],
            [0.5, 0.9],
        ];
        for (index, anchor) in expected.into_iter().enumerate() {
            let nodes = serde_json::json!([{"key":"followFace","value":1},{"key":"faceAnchor","value":index+1}]);
            let frame = plan(&nodes.to_string()).frame(800, 400, 0., &xy);
            assert_eq!(frame[16][2..], anchor);
            assert_eq!(frame[1][2], 400.);
            assert!((frame[0][3] - 0.5_f32.atan()).abs() < 0.001);
        }
        assert!(plan(r#"[{"key":"trackFace","value":true}]"#).face);
    }

    #[test]
    fn tracking_is_opt_in_and_never_reuses_stale_geometry() {
        let blank = plan("[]");
        assert!(!blank.face && !blank.segment);
        let p = plan(r#"[{"key":"followFace","value":1}]"#);
        assert!(p.face && !p.segment);
        let mut xy = vec![0.5; 468 * 2];
        xy[234 * 2] = 0.25;
        xy[454 * 2] = 0.75;
        xy[10 * 2 + 1] = 0.25;
        xy[152 * 2 + 1] = 0.75;
        let frame = p.frame(1280, 720, 0., &xy);
        assert_eq!(frame[1], [0.5, 0.5, 640., 360.]);
        xy[0] = f32::NAN;
        assert_eq!(p.frame(1, 1, 0., &xy)[1], [0.; 4]);
        assert_eq!(p.frame(1, 1, 0., &[])[1], [0.; 4]);
    }
}
