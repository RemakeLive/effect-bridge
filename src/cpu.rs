//! Native color correction, tiled color lookup tables and chroma keying.
//!
//! All operations accept straight-alpha RGBA8. Compile one [`CpuFilter`] per
//! preset and share it across frames or disjoint rows. The filter never opens
//! files, logs warnings or allocates per pixel.

use crate::{Composer, Plan, platform::Node};
use std::{
    fmt,
    io::{self, Read, Write},
    sync::Arc,
};

/// Invalid filter configuration or input buffer.
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum FilterError {
    /// A supported parameter could not be interpreted as a finite number.
    InvalidValue(String),
    /// The preset requests a positive LUT weight without a table.
    MissingLut,
    /// The table dimensions or RGB byte count are invalid.
    InvalidLut,
    /// A packed buffer ends partway through an RGBA pixel.
    PartialPixel,
    /// Row dimensions, buffer size or byte stride cannot describe this frame.
    InvalidLayout,
}

impl fmt::Display for FilterError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidValue(key) => write!(f, "expected a finite number or boolean for {key:?}"),
            Self::MissingLut => f.write_str("preset enables a LUT but no table was provided"),
            Self::InvalidLut => {
                f.write_str("expected square RGB8 LUT tiles with a cubic side length, e.g. 512x512")
            }
            Self::PartialPixel => f.write_str("partial RGBA pixel"),
            Self::InvalidLayout => f.write_str("invalid RGBA frame size or row stride"),
        }
    }
}

impl std::error::Error for FilterError {}

type Color = [f32; 3];

fn mix(a: Color, b: Color, amount: f32) -> Color {
    std::array::from_fn(|i| a[i] + (b[i] - a[i]) * amount)
}

fn chroma([r, g, b]: Color) -> [f32; 2] {
    [
        0.5 - 0.169 * r - 0.331 * g + 0.5 * b,
        0.5 + 0.5 * r - 0.419 * g - 0.081 * b,
    ]
}

/// A color lookup table made of blue slices arranged in a square tile grid.
///
/// Clone the table to share its backing bytes across multiple filters.
#[derive(Clone)]
pub struct TiledLut {
    rgb: Arc<Vec<u8>>,
    grid: u32,
}

impl TiledLut {
    /// Take ownership of tightly packed RGB8 bytes in top-to-bottom row order.
    ///
    /// A grid of `g` × `g` tiles has `g²` pixels per tile edge and `g³` pixels
    /// per image edge. For example, a 512 × 512 image stores a 64³ cube.
    /// Within each tile red increases rightward and green increases downward.
    /// Blue increases with the tile index in row-major order.
    ///
    /// Returns [`FilterError::InvalidLut`] for a grid outside 2 through 16,
    /// nonconforming dimensions or a byte count other than `width * height * 3`.
    pub fn from_rgb8(width: u32, height: u32, rgb: Vec<u8>) -> Result<Self, FilterError> {
        let grid = (2_u32..=16)
            .find(|g| g.pow(3) == width)
            .ok_or(FilterError::InvalidLut)?;
        // Width is now at most 4096. Check the height before multiplying.
        if width != height || rgb.len() != (width * height * 3) as usize {
            return Err(FilterError::InvalidLut);
        }
        Ok(Self {
            rgb: Arc::new(rgb),
            grid,
        })
    }

    /// Bilinear interpolation within a tile, then between blue slices.
    fn sample(&self, rgb: Color) -> Color {
        let edge = self.grid * self.grid;
        let width = edge * self.grid;
        let [r, g, b] = rgb.map(|x| x.clamp(0., 1.) * (edge - 1) as f32);
        let plane = |z: u32| {
            let x = z % self.grid * edge;
            let y = z / self.grid * edge;
            let row = |v: u32| {
                let pixel = |u: u32| {
                    let offset = (((y + v) * width + x + u) * 3) as usize;
                    std::array::from_fn(|channel| self.rgb[offset + channel] as f32 / 255.)
                };
                mix(pixel(r as u32), pixel(r.ceil() as u32), r.fract())
            };
            mix(row(g as u32), row(g.ceil() as u32), g.fract())
        };
        mix(plane(b as u32), plane(b.ceil() as u32), b.fract())
    }
}

/// Pixel-local CPU operations compiled from a snapshot of a [`Composer`].
///
/// Color correction uses the same parameter ranges as [`Plan`]. The chroma
/// key is measured against the original, ungraded RGB. Scene drawing, face
/// tracking, segmentation and temporal effects require a separate renderer.
#[derive(Clone)]
pub struct CpuFilter {
    lut: Option<TiledLut>,
    weight: f32,
    transfer: [f32; 256],
    saturation: f32,
    key: Option<[f32; 2]>,
    matte: [f32; 4],
}

impl CpuFilter {
    fn supports(key: &str) -> bool {
        matches!(
            key,
            "contrast"
                | "brightness"
                | "gamma"
                | "saturation"
                | "lut"
                | "enable_chroma_key"
                | "chroma_key_r"
                | "chroma_key_g"
                | "chroma_key_b"
                | "chroma_key_u"
                | "chroma_key_v"
                | "similarity"
                | "smoothness"
                | "spill"
                | "opacity"
        )
    }

    /// List nodes that [`Self::new`] will skip, in preset order.
    pub fn unsupported_nodes(composer: &Composer) -> impl Iterator<Item = &Node> {
        composer
            .nodes()
            .iter()
            .filter(|node| !Self::supports(&node.key))
    }

    /// Prepare transfer curves and keying parameters for repeated use.
    ///
    /// A supplied table defaults to full strength if `lut` is absent.
    /// Unsupported nodes are skipped. Inspect [`Self::unsupported_nodes`]
    /// first if your application requires every node to be supported.
    ///
    /// Returns [`FilterError::InvalidValue`] for malformed numeric controls
    /// and [`FilterError::MissingLut`] for a positive weight without a table.
    pub fn new(composer: &Composer, lut: Option<TiledLut>) -> Result<Self, FilterError> {
        for node in composer.nodes() {
            if Self::supports(&node.key) && node.number().is_none() {
                return Err(FilterError::InvalidValue(node.key.clone()));
            }
        }
        let rows = Plan::new(composer).rows;
        let weight = if lut.is_some() && composer.number("lut").is_none() {
            1.
        } else {
            rows[7][1]
        };
        if weight > 0. && lut.is_none() {
            return Err(FilterError::MissingLut);
        }
        let [contrast, brightness, gamma, saturation] = rows[11];
        // Precompute the power curve once for each possible channel byte.
        let transfer = std::array::from_fn(|i| {
            ((i as f32 / 255. - 0.5) * contrast + 0.5 + brightness)
                .max(0.)
                .powf(1. / gamma)
        });
        let [r, g, b, enabled] = rows[8];
        let [u, v, use_uv, _] = rows[15];
        let key = (enabled > 0.5).then(|| {
            if use_uv > 0.5 {
                [u, v]
            } else {
                chroma([r, g, b])
            }
        });
        Ok(Self {
            lut,
            weight,
            transfer,
            saturation,
            key,
            matte: rows[9],
        })
    }

    /// Transform one straight-alpha RGBA8 pixel.
    #[must_use]
    pub fn pixel(&self, [r, g, b, a]: [u8; 4]) -> [u8; 4] {
        let rgb = [r, g, b].map(|v| self.transfer[v as usize]);
        let luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
        let mut c = mix([luma; 3], rgb, self.saturation);
        if let Some(lut) = &self.lut {
            c = mix(c, lut.sample(c), self.weight);
        }
        let mut alpha = a as f32;
        if let Some([u, v]) = self.key {
            let [x, y] = chroma([r, g, b].map(|v| v as f32 / 255.));
            let d = ((x - u).powi(2) + (y - v).powi(2)).sqrt();
            let [threshold, smoothness, spill, opacity] = self.matte;
            let ramp = |width: f32| {
                let t = ((d - threshold) / width.max(0.001)).clamp(0., 1.);
                t * t * (3. - 2. * t)
            };
            alpha *= opacity + (1. - opacity) * ramp(smoothness);
            if alpha == 0. {
                return [0; 4];
            }
            let luma = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
            c = mix([luma; 3], c, ramp(spill));
        }
        let [r, g, b] = c.map(|v| (255. * v).round() as u8);
        [r, g, b, alpha.round() as u8]
    }

    fn process_pixels(&self, pixels: &mut [[u8; 4]]) {
        for pixel in pixels {
            *pixel = self.pixel(*pixel);
        }
    }

    /// Transform tightly packed RGBA8 bytes in place.
    ///
    /// Empty buffers are valid. Returns [`FilterError::PartialPixel`] before
    /// writing anything if the byte count is not a multiple of four.
    pub fn process_rgba(&self, bytes: &mut [u8]) -> Result<(), FilterError> {
        let (pixels, tail) = bytes.as_chunks_mut::<4>();
        if !tail.is_empty() {
            return Err(FilterError::PartialPixel);
        }
        self.process_pixels(pixels);
        Ok(())
    }

    /// Transform a frame with `stride` bytes between successive row starts.
    ///
    /// Leaves row padding and trailing bytes unchanged. Padding after the
    /// final row is optional. Returns [`FilterError::InvalidLayout`] before
    /// writing anything if either dimension is zero, if the stride is less
    /// than `width * 4` or if the last pixel is outside the buffer.
    pub fn process_strided_rgba(
        &self,
        bytes: &mut [u8],
        width: u32,
        height: u32,
        stride: usize,
    ) -> Result<(), FilterError> {
        let row_bytes = (width as usize)
            .checked_mul(4)
            .ok_or(FilterError::InvalidLayout)?;
        let len = (height as usize)
            .checked_sub(1)
            .and_then(|last| last.checked_mul(stride))
            .and_then(|base| base.checked_add(row_bytes))
            .ok_or(FilterError::InvalidLayout)?;
        if row_bytes == 0 || stride < row_bytes || bytes.len() < len {
            return Err(FilterError::InvalidLayout);
        }
        for row in bytes[..len].chunks_mut(stride) {
            self.process_pixels(row[..row_bytes].as_chunks_mut::<4>().0);
        }
        Ok(())
    }

    /// Copy packed RGBA8 pixels from a reader to a writer, filtering in chunks.
    ///
    /// Flushes the writer on success. Returns the underlying I/O error, or
    /// [`io::ErrorKind::UnexpectedEof`] for a partial pixel at the end.
    /// Complete pixels may already have been written when an error occurs.
    pub fn stream(&self, mut input: impl Read, mut output: impl Write) -> io::Result<()> {
        let mut buf = [0_u8; 65536];
        let mut left = 0;
        loop {
            let n = match input.read(&mut buf[left..]) {
                Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
                result => result?,
            };
            if n == 0 {
                if left != 0 {
                    return Err(io::Error::new(
                        io::ErrorKind::UnexpectedEof,
                        "partial RGBA pixel",
                    ));
                }
                return output.flush();
            }
            let size = n + left;
            left = size % 4;
            self.process_pixels(buf[..size - left].as_chunks_mut::<4>().0);
            output.write_all(&buf[..size - left])?;
            buf.copy_within(size - left..size, 0);
        }
    }
}
