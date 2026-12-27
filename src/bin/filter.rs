//! FFmpeg-compatible raw RGBA8 stream filter. This pixel-local CPU subset of
//! effect.frag needs no frame dimensions or clocks.
#[cfg(target_arch = "wasm32")]
fn main() {}

#[cfg(not(target_arch = "wasm32"))]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    native::run()
}

#[cfg(not(target_arch = "wasm32"))]
mod native {
    use effect_bridge::{Composer, CpuFilter, FilterError, TiledLut};
    use std::{env, fs, io};

    pub fn run() -> Result<(), Box<dyn std::error::Error>> {
        let mut args = env::args_os().skip(1);
        let mut composer = Composer::default();
        let mut lut = None;
        while let Some(arg) = args.next() {
            match arg.to_str() {
                Some("--preset") => composer.apply_json(&fs::read_to_string(
                    args.next().ok_or("missing preset path")?,
                )?)?,
                Some("--lut") => {
                    let mut reader =
                        image::ImageReader::open(args.next().ok_or("missing LUT path")?)?;
                    let mut limits = image::Limits::default();
                    limits.max_image_width = Some(4096);
                    limits.max_image_height = Some(4096);
                    reader.limits(limits);
                    let image = reader.decode()?.into_rgb8();
                    lut = Some(TiledLut::from_rgb8(
                        image.width(),
                        image.height(),
                        image.into_raw(),
                    )?);
                }
                Some("--help" | "-h") => {
                    eprintln!(
                        "filter [--preset nodes.json] [--lut grade.png]\nReads tightly packed RGBA8 from stdin and writes RGBA8 to stdout.\nSupports LUTs, contrast, brightness, saturation, gamma and chroma key."
                    );
                    return Ok(());
                }
                _ => return Err(format!("unknown argument {arg:?}, see --help").into()),
            }
        }
        for node in CpuFilter::unsupported_nodes(&composer) {
            match node.key.as_str() {
                "" => eprintln!(
                    "warning: ignoring package without a parameter, use the web renderer for scenes"
                ),
                key => eprintln!("warning: ignoring unsupported native parameter {key:?}"),
            }
        }
        let filter = CpuFilter::new(&composer, lut).map_err(|error| match error {
            FilterError::MissingLut => "preset enables a LUT, supply its PNG with --lut".to_owned(),
            other => other.to_string(),
        })?;
        filter.stream(io::stdin().lock(), io::stdout().lock())?;
        Ok(())
    }
}
