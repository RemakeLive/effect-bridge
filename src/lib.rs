//! Compile camera presets for a native RGBA8 pipeline or a WebGL 2 renderer.
//!
//! Parse a preset once with [`Composer::from_json`]. Build a [`CpuFilter`] for
//! color correction, chroma keying and tiled LUTs. To render face effects,
//! masks or overlays, supply landmarks and textures to a graphics host using
//! [`Plan::frame`] and [`render::SHADER`].
//!
//! # Native frames
//!
//! ```
//! use effect_bridge::{Composer, CpuFilter};
//!
//! let composer = Composer::from_json(r#"[{"key":"saturation","value":0}]"#)?;
//! let filter = CpuFilter::new(&composer, None)?;
//! let mut rgba = [255, 0, 0, 128];
//! filter.process_rgba(&mut rgba)?;
//! assert_eq!(rgba, [54, 54, 54, 128]);
//! # Ok::<(), Box<dyn std::error::Error>>(())
//! ```
//!
//! [`platform`] provides model resolution through a host callback, composer
//! edits and camera gift timing. The library never opens a LIVE connection.
//! Disable default features to omit the command-line tools and image codecs.
#![warn(missing_docs)]

pub mod cpu;
pub mod platform;
pub mod render;

pub use cpu::{CpuFilter, FilterError, TiledLut};
pub use platform::{Composer, Gift, Platform};
pub use render::Plan;

#[cfg(target_arch = "wasm32")]
mod web {
    use crate::{
        platform::{Composer, Gift},
        render::{Plan, SHADER},
    };
    use wasm_bindgen::prelude::*;

    /// Browser bridge for composer updates, frame planning and gift timers.
    #[wasm_bindgen]
    #[derive(Default)]
    pub struct Engine {
        composer: Composer,
        plan: Option<Plan>,
        gift: Option<Gift>,
    }

    #[wasm_bindgen]
    impl Engine {
        /// Create an empty composer.
        #[wasm_bindgen(constructor)]
        pub fn new() -> Self {
            Self::default()
        }
        /// Return the WebGL 2 fragment shader.
        pub fn shader(&self) -> String {
            SHADER.into()
        }
        /// Bit 0 face tracking, bit 1 segmentation, remaining bits foundation LUT.
        pub fn apply(&mut self, message: &str) -> Result<usize, String> {
            self.composer.apply_json(message)?;
            let p = Plan::new(&self.composer);
            let flags = p.face as usize | ((p.segment as usize) << 1) | (p.foundation << 2);
            self.plan = Some(p);
            Ok(flags)
        }
        /// Return 18 flattened vec4 uniforms for the current frame.
        pub fn frame(&mut self, width: u32, height: u32, seconds: f32, xy: &[f32]) -> Vec<f32> {
            self.plan
                .get_or_insert_with(|| Plan::new(&self.composer))
                .frame(width, height, seconds, xy)
                .as_flattened()
                .to_vec()
        }
        /// Replace the active gift and return whether it has a camera timer.
        pub fn gift(&mut self, json: &str) -> Result<bool, String> {
            self.gift = Gift::from_json(json)?;
            Ok(self.gift.is_some())
        }
        /// Tick the active timer and clear it on expiration.
        pub fn expired(&mut self, now_ms: f64) -> bool {
            if self
                .gift
                .as_mut()
                .is_some_and(|gift| gift.on_frame(now_ms as u64))
            {
                self.gift = None;
                return true;
            }
            false
        }
    }
}
