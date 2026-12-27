//! Local, one-way Studio data import. Never execute scripts, resolve a URL,
//! or use a path from a scene/config to open a file.
#[cfg(target_arch = "wasm32")]
fn main() {}

#[cfg(not(target_arch = "wasm32"))]
fn main() -> std::io::Result<()> {
    native::run()
}

#[cfg(not(target_arch = "wasm32"))]
mod native {
    use serde::{Deserialize, Serialize};
    use serde_json::Value;
    use std::{
        collections::{BTreeMap, BTreeSet},
        env, fs,
        hash::{DefaultHasher, Hash, Hasher},
        io::{self, Write},
        path::{Path, PathBuf},
        process::Command,
    };

    #[derive(Serialize)]
    struct Package {
        id: String,
        name: String,
        studio: Vec<StudioEffect>,
        models: BTreeSet<String>,
        params: Vec<Param>,
        assets: Vec<Asset>,
        unsupported: bool,
    }

    #[derive(Clone, Deserialize, Serialize)]
    #[serde(rename_all = "camelCase")]
    struct StudioEffect {
        effect_id: String,
        resource_id: String,
        name: String,
    }

    type StudioIndex = BTreeMap<String, Vec<StudioEffect>>;
    const EMPTY_INIT: &str = if cfg!(windows) { "NUL" } else { "/dev/null" };

    // Keep Studio's potentially 64-bit identifiers as decimal strings. Never
    // copy the database, read account tables or run the user's sqlite startup file.
    fn studio_index(path: &Path) -> io::Result<StudioIndex> {
        #[derive(Deserialize)]
        struct Row {
            #[serde(rename = "effectFileId")]
            file_id: String,
            #[serde(flatten)]
            effect: StudioEffect,
        }
        let data = Command::new("sqlite3")
            .args(["-readonly", "-json", "-init", EMPTY_INIT])
            .arg(path.canonicalize()?)
            .arg(
                "SELECT DISTINCT CAST(effectFileId AS TEXT) AS effectFileId,
                         CAST(coalesce(effectId, '') AS TEXT) AS effectId,
                         CAST(coalesce(resourceId, '') AS TEXT) AS resourceId,
                         CAST(coalesce(name, '') AS TEXT) AS name
                  FROM loki_effect WHERE effectFileId IS NOT NULL
                  ORDER BY 1, 2, 3, 4",
            )
            .output()?;
        if !data.status.success() {
            return Err(io::Error::other("Studio metadata query failed"));
        }
        let mut index = StudioIndex::new();
        if !data.stdout.is_empty() {
            for row in serde_json::from_slice::<Vec<Row>>(&data.stdout)? {
                index.entry(row.file_id).or_default().push(row.effect);
            }
        }
        Ok(index)
    }

    #[derive(Serialize)]
    struct Param {
        key: String,
        min: f64,
        max: f64,
        default: f64,
    }

    #[derive(Serialize)]
    struct Asset {
        name: String,
        kind: &'static str,
        width: u32,
        height: u32,
        fps: f64,
        frames: Vec<String>,
        preview: String,
    }

    fn parameters(config: &Value) -> Vec<Param> {
        let Some(extra) = config.pointer("/effect/AmazingScene/extra") else {
            return vec![];
        };
        let Some(params) = extra
            .get("composer_param")
            .or_else(|| extra.get("composero_param"))
            .and_then(Value::as_array)
        else {
            return vec![];
        };
        params
            .iter()
            .filter_map(|p| {
                let key = p["key"].as_str()?;
                let default = p["default_value"].as_f64().unwrap_or_default();
                // Deformation packages provide allow_negative but omit bounds.
                let max = p["max_value"]
                    .as_f64()
                    .or_else(|| p["max"].as_f64())
                    .unwrap_or(
                        if matches!(
                            key,
                            "Eye_ALL"
                                | "Face_ALL"
                                | "Nose_ALL"
                                | "JumpEyebrow_ALL"
                                | "LipEnhance_ALL"
                        ) {
                            100.
                        } else {
                            1.
                        },
                    );
                let min = p["min_value"]
                    .as_f64()
                    .or_else(|| p["min"].as_f64())
                    .unwrap_or(if p["allow_negative"] == true {
                        -max
                    } else {
                        0.
                    });
                if key.is_empty() || key.len() > 160 || min > max {
                    return None;
                }
                Some(Param {
                    key: key.to_owned(),
                    min,
                    max,
                    default: default.clamp(min, max),
                })
            })
            .collect()
    }

    fn leaf(p: &Path) -> &str {
        p.file_name().and_then(|s| s.to_str()).unwrap_or_default()
    }

    fn files(root: &Path, depth: usize, paths: &mut Vec<PathBuf>) -> io::Result<()> {
        for ent in fs::read_dir(root)? {
            let ent = ent?;
            let path = ent.path();
            if leaf(&path).starts_with('.') || leaf(&path) == "__MACOSX" {
                continue;
            }
            let kind = ent.file_type()?;
            if kind.is_dir() && depth > 0 {
                files(&path, depth - 1, paths)?
            } else if kind.is_file() {
                paths.push(path)
            }
        }
        Ok(())
    }

    fn discover(root: &Path, dirs: &mut BTreeSet<PathBuf>) -> io::Result<()> {
        let root = root.canonicalize()?;
        if root.join("config.json").is_file() || leaf(&root).eq_ignore_ascii_case("LUTs") {
            dirs.insert(root);
        } else {
            let is_dir = |p: &str| root.join(p).symlink_metadata().is_ok_and(|m| m.is_dir());
            if is_dir("LUTs") {
                dirs.insert(root.join("LUTs"));
            }
            let packages = if is_dir("effect") && is_dir("effect/effect") {
                root.join("effect/effect")
            } else {
                root
            };
            for child in fs::read_dir(packages)? {
                let child = child?;
                if child.file_type()?.is_dir() && child.path().join("config.json").is_file() {
                    dirs.insert(child.path());
                }
            }
        }
        Ok(())
    }

    // Read the optional title and first texture reference from a Studio sequence.
    // These are labels for already discovered numbered siblings. No path is followed.
    fn sequence_titles(paths: &[PathBuf]) -> BTreeMap<String, String> {
        let mut labels = BTreeMap::new();
        let mut atlas = BTreeMap::new();
        for path in paths {
            let ext = path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or_default();
            if !matches!(ext, "seq" | "imageatlas")
                || !path.metadata().is_ok_and(|m| m.len() < 2_000_000)
            {
                continue;
            }
            let Ok(data) = fs::read(path) else { continue };
            if !data.starts_with(b"%SerializedFormat%") {
                continue;
            }
            let text = String::from_utf8_lossy(&data);
            let artifact = text
                .split_once("Library/Artifact/")
                .and_then(|(_, s)| s.split_once('/'))
                .map(|(id, _)| id.to_owned());
            if ext == "imageatlas" {
                if let Some(id) = artifact {
                    atlas.insert(leaf(path).to_owned(), id);
                }
                continue;
            }
            let magic = b"\xdc\x9b\xee\xd1\0\0\0\0";
            let Some(pos) = data.windows(magic.len()).position(|w| w == magic) else {
                continue;
            };
            let rest = &data[pos + magic.len()..];
            let Some(len) = rest.first_chunk::<4>() else {
                continue;
            };
            let len = u32::from_le_bytes(*len) as usize;
            if !(1..=100).contains(&len) {
                continue;
            }
            let Some(title) = rest
                .get(4..4 + len)
                .and_then(|s| std::str::from_utf8(s).ok())
            else {
                continue;
            };
            if title.chars().any(char::is_control) {
                continue;
            }
            if let Some(id) = artifact.or_else(|| {
                text.split_once("seq/")?
                    .1
                    .split_once(".imageatlas")
                    .map(|(s, _)| format!("{s}.imageatlas"))
            }) {
                labels.insert(id, title.to_owned());
            }
        }
        labels
            .into_iter()
            .map(|(id, name)| (atlas.remove(&id).unwrap_or(id), name))
            .collect()
    }

    // Keep only image data, palette and transparency. Drop embedded text, profiles,
    // thumbnails, trailing bytes etc. Preserve indexed PNGs and avoid recompression.
    fn png(bytes: &[u8]) -> Option<Vec<u8>> {
        let mut out = bytes.get(..8)?.to_vec();
        let mut data = &bytes[8..];
        while !data.is_empty() {
            let len = u32::from_be_bytes(*data.first_chunk::<4>()?) as usize;
            let chunk = data.get(..len.checked_add(12)?)?;
            let kind = &chunk[4..8];
            if matches!(kind, b"IHDR" | b"PLTE" | b"IDAT" | b"tRNS" | b"IEND") {
                out.extend_from_slice(chunk)
            }
            if kind == b"IEND" {
                return Some(out);
            }
            data = &data[chunk.len()..];
        }
        None
    }

    fn publish(out: &Path, bytes: &[u8], ext: &str) -> io::Result<String> {
        let mut h = DefaultHasher::new();
        bytes.hash(&mut h);
        let name = format!("{:016x}.{ext}", h.finish());
        let path = out.join(&name);
        match fs::File::create_new(&path) {
            Ok(mut f) => f.write_all(bytes)?,
            Err(e)
                if e.kind() == io::ErrorKind::AlreadyExists
                    && path.symlink_metadata()?.is_file()
                    && fs::read(path)? == bytes => {}
            Err(e) => return Err(e),
        }
        Ok(name)
    }

    fn video_info(p: &Path) -> (u32, u32, f64) {
        // Local data only. Missing ffprobe leaves sizing to the HTML video element.
        let Ok(r) = Command::new("ffprobe")
            .args([
                "-v",
                "error",
                "-protocol_whitelist",
                "file",
                "-f",
                if leaf(p).to_lowercase().ends_with(".mp4") {
                    "mov"
                } else {
                    "matroska"
                },
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=width,height,avg_frame_rate",
                "-of",
                "json",
            ])
            .arg(p)
            .output()
        else {
            return (0, 0, 0.);
        };
        let info: Value = serde_json::from_slice(&r.stdout).unwrap_or_default();
        let v = &info["streams"][0];
        let fps = v["avg_frame_rate"]
            .as_str()
            .and_then(|s| s.split_once('/'))
            .and_then(|(num, den)| Some(num.parse::<f64>().ok()? / den.parse::<f64>().ok()?))
            .filter(|f| f.is_finite())
            .unwrap_or_default();
        (
            v["width"].as_u64().unwrap_or_default() as u32,
            v["height"].as_u64().unwrap_or_default() as u32,
            fps,
        )
    }

    struct Frame {
        index: u32,
        file: String,
        name: String,
        bytes: usize,
        lut: bool,
    }

    // Some scene LUTs have opaque numeric filenames. Check the axes of
    // several slices of the tiled 64³ RGB cube before treating one as a LUT.
    fn looks_like_lut(path: &Path) -> bool {
        let Ok(img) = image::open(path) else {
            return false;
        };
        let img = img.to_rgb8();
        let sample = |r: u32, g: u32, b: u32| img.get_pixel(r + 64 * (b % 8), g + 64 * (b / 8)).0;
        let rises = |a: u8, b: u8| a.saturating_sub(b) > 60;
        [0, 20, 40, 63].into_iter().all(|v| {
            rises(sample(63, v, v)[0], sample(0, v, v)[0])
                && rises(sample(v, 63, v)[1], sample(v, 0, v)[1])
                && rises(sample(v, v, 63)[2], sample(v, v, 0)[2])
        })
    }

    fn assets(root: &Path, out: &Path, luts: bool) -> io::Result<Vec<Asset>> {
        let mut paths = vec![];
        files(root, if luts { 0 } else { 16 }, &mut paths)?;
        paths.sort();
        let titles = sequence_titles(&paths);
        let mut assets = vec![];
        let mut groups: BTreeMap<_, Vec<Frame>> = BTreeMap::new();
        for path in &paths {
            let ext = path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase();
            let name = path.file_stem().unwrap().to_string_lossy().into_owned();
            let lower = name.to_ascii_lowercase();
            if !matches!(
                ext.as_str(),
                "png" | "jpg" | "jpeg" | "webp" | "mp4" | "webm"
            ) || lower.contains(".texture")
                || lower.contains("facemask")
                || lower.starts_with("mask")
                || lower.contains("lookup")
                || lower.starts_with("ibl_envmap")
                || lower.contains("facenormal")
                || lower.contains("_mrao_")
                || lower.contains("_nor_")
            {
                continue;
            }
            if path.metadata()?.len() > 128 * 1024 * 1024 {
                eprintln!("Skipping oversized {}", path.display());
                continue;
            }
            let data = fs::read(path)?;
            if matches!(ext.as_str(), "mp4" | "webm") {
                if luts
                    || !(ext == "mp4" && data.get(4..8) == Some(b"ftyp")
                        || ext == "webm" && data.starts_with(b"\x1a\x45\xdf\xa3"))
                {
                    continue;
                }
                let (width, height, fps) = video_info(path);
                let preview = publish(out, &data, &ext)?;
                assets.push(Asset {
                    name,
                    kind: "video",
                    width,
                    height,
                    fps,
                    frames: vec![preview.clone()],
                    preview,
                });
                continue;
            }
            let Ok((width, height)) = image::image_dimensions(path) else {
                continue;
            };
            if width.max(height) > 8192
                || u64::from(width) * u64::from(height) > 16_777_216
                || (width.max(height) < 64 && !luts)
            {
                continue;
            }
            let lut = (width, height) == (512, 512)
                && (luts
                    || lower.contains("lut")
                    || lower.contains("filter")
                    || lower == "brighten"
                    || (name.len() > 8 && looks_like_lut(path)));
            if luts && !lut {
                eprintln!("Skipping LUT {} (expected 512×512)", path.display());
                continue;
            }
            let bytes = if ext == "png" && data.starts_with(b"\x89PNG\r\n\x1a\n") {
                let Some(bytes) = png(&data) else { continue };
                bytes
            } else {
                let Ok(img) = image::load_from_memory(&data) else {
                    continue;
                };
                let mut buf = io::Cursor::new(Vec::new());
                img.write_to(&mut buf, image::ImageFormat::Png)
                    .map_err(io::Error::other)?;
                buf.into_inner()
            };
            let file = publish(out, &bytes, "png")?;
            let prefix = name.trim_end_matches(|c: char| c.is_ascii_digit());
            let digits = &name[prefix.len()..];
            let (prefix, index) = match digits.parse::<u32>() {
                Ok(i) if !lut && digits.len() <= 6 => (prefix, Some(i)),
                _ => (name.as_str(), None),
            };
            let key = (
                path.parent().unwrap(),
                prefix.to_owned(),
                width,
                height,
                index.is_some(),
            );
            groups.entry(key).or_default().push(Frame {
                index: index.unwrap_or_default(),
                name,
                file,
                bytes: bytes.len(),
                lut,
            });
        }
        for ((dir, prefix, width, height, numbered), mut frames) in groups {
            frames.sort_by_key(|f| f.index);
            let seq = numbered
                && frames.len() > 1
                && frames
                    .windows(2)
                    .all(|pair| pair[1].index == pair[0].index + 1);
            if seq {
                let name = titles.get(leaf(dir)).cloned().unwrap_or_else(|| {
                    if prefix.is_empty() {
                        leaf(dir).to_owned()
                    } else {
                        prefix
                    }
                });
                let preview = frames.iter().max_by_key(|f| f.bytes).unwrap().file.clone();
                assets.push(Asset {
                    name,
                    kind: "sequence",
                    width,
                    height,
                    fps: 30.,
                    frames: frames.into_iter().map(|f| f.file).collect(),
                    preview,
                });
            } else {
                for frame in frames {
                    assets.push(Asset {
                        name: frame.name,
                        kind: if frame.lut { "lut" } else { "image" },
                        width,
                        height,
                        fps: 0.,
                        frames: vec![frame.file.clone()],
                        preview: frame.file,
                    });
                }
            }
        }
        assets.sort_by_key(|a| {
            (
                a.kind == "image",
                std::cmp::Reverse(a.frames.len()),
                std::cmp::Reverse(u64::from(a.width) * u64::from(a.height)),
            )
        });
        Ok(assets)
    }

    fn import(roots: &[PathBuf], out: &Path, index: &StudioIndex) -> io::Result<Vec<Package>> {
        let mut dirs = BTreeSet::new();
        for root in roots {
            discover(root, &mut dirs)?
        }
        let mut packages = vec![];
        let mut ids = BTreeSet::new();
        fs::create_dir_all(out)?;
        for dir in dirs {
            let id = leaf(&dir).to_owned();
            let luts = id.eq_ignore_ascii_case("LUTs");
            let config = if luts {
                Value::Null
            } else {
                let path = dir.join("config.json");
                let md = path.symlink_metadata()?;
                if !md.is_file() || md.len() > 4 * 1024 * 1024 {
                    continue;
                }
                match serde_json::from_slice::<Value>(&fs::read(path)?) {
                    Ok(c) if c["effect"].is_object() => c,
                    _ => {
                        eprintln!("Skipping invalid config in {}", dir.display());
                        continue;
                    }
                }
            };
            let mut unique = id.clone();
            let mut n = 1;
            while !ids.insert(unique.clone()) {
                n += 1;
                unique = format!("{id}-{n}")
            }
            let name = config["name"]
                .as_str()
                .unwrap_or(&id)
                .chars()
                .take(160)
                .collect();
            let params = parameters(&config);
            let models = config["effect"]["model_names"]
                .as_object()
                .into_iter()
                .flat_map(|m| m.values())
                .filter_map(Value::as_array)
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect();
            let assets = assets(&dir, out, luts)?;
            let unsupported = params.is_empty() && assets.is_empty();
            packages.push(Package {
                id: unique,
                name,
                studio: index.get(&id).cloned().unwrap_or_default(),
                params,
                models,
                assets,
                unsupported,
            });
        }
        if packages.is_empty() {
            return Err(io::Error::other("No Studio packages or LUTs found"));
        }
        let data = serde_json::json!({"version":1,"packages":packages});
        let temp = out.join(format!(".catalog-{}.tmp", std::process::id()));
        fs::File::create_new(&temp)?.write_all(&serde_json::to_vec_pretty(&data)?)?;
        fs::rename(temp, out.join("catalog.json"))?;
        Ok(packages)
    }

    pub fn run() -> io::Result<()> {
        let mut args = env::args_os().skip(1);
        let mut roots = vec![];
        let mut studio_db: Option<PathBuf> = None;
        let mut out = PathBuf::from("web/library");
        while let Some(arg) = args.next() {
            if arg == "--help" || arg == "-h" {
                println!(
                    "import [--out web/library] [--studio-db data.db] [ROOT ...]\nROOT is an assets directory, LUTs directory, package folder or directory of unpacked packages. Defaults to LIVE Studio 1.42.0 in Wine. With custom roots pass --studio-db for optional read-only effect names and IDs (requires sqlite3)."
                );
                return Ok(());
            }
            if arg == "--studio-db" {
                studio_db = Some(
                    args.next()
                        .ok_or_else(|| io::Error::other("Missing --studio-db path"))?
                        .into(),
                );
            } else if arg == "--out" {
                out = args
                    .next()
                    .ok_or_else(|| io::Error::other("Missing --out directory"))?
                    .into()
            } else {
                roots.push(PathBuf::from(arg))
            }
        }
        if roots.is_empty() {
            let base = env::var_os("WINEPREFIX")
                .map(PathBuf::from)
                .or_else(|| env::var_os("HOME").map(|h| PathBuf::from(h).join(".wine")))
                .ok_or_else(|| io::Error::other("Specify a Studio assets directory"))?
                .join("drive_c");
            let assets = base.join("Program Files/TikTok LIVE Studio/1.42.0/resources/app/assets");
            if assets.is_dir() {
                roots.push(assets)
            }
            if let Some(user) = env::var_os("USER") {
                let studio = base
                    .join("users")
                    .join(user)
                    .join("AppData/Roaming/TikTok LIVE Studio");
                if studio_db.is_none() && studio.join("data.db").is_file() {
                    studio_db = Some(studio.join("data.db"));
                }
                let cache = studio.join("effect/effect");
                if cache.is_dir() {
                    roots.push(cache)
                }
            }
        }
        let index = if let Some(path) = studio_db {
            studio_index(&path).unwrap_or_else(|_| {
                eprintln!("Optional Studio metadata unavailable. Check the database path and sqlite3 installation.");
                StudioIndex::new()
            })
        } else {
            StudioIndex::new()
        };
        let packages = import(&roots, &out, &index)?;
        let assets = packages.iter().flat_map(|p| &p.assets);
        let count = |kind: &str| assets.clone().filter(|a| a.kind == kind).count();
        println!(
            "{} groups ({} metadata only), {} Studio entries, {} LUTs, {} sequences, {} images, {} videos → {}",
            packages.len(),
            packages.iter().filter(|p| p.unsupported).count(),
            packages.iter().map(|p| p.studio.len()).sum::<usize>(),
            count("lut"),
            count("sequence"),
            count("image"),
            count("video"),
            out.join("catalog.json").display()
        );
        Ok(())
    }
    #[cfg(test)]
    mod tests {
        use super::*;
        use image::{Rgb, RgbImage};
        use tempfile::tempdir;

        #[test]
        fn metadata_is_read_only_and_only_exports_matching_effects() -> io::Result<()> {
            let work = tempdir()?;
            let db = work.path().join("sample data.db");
            assert!(studio_index(&db).is_err());
            assert!(!db.exists());
            let result = Command::new("sqlite3")
                .args(["-init", EMPTY_INIT])
                .arg(&db)
                .arg(
                    "CREATE TABLE loki_effect(effectFileId, effectId, resourceId, name, private);
                      INSERT INTO loki_effect VALUES
                          ('abc',123,9223372036854775807,'Aurora','private1'),
                          ('abc',123,9223372036854775807,'Aurora','private2'),
                          ('abc',456,NULL,'Second','private3'),
                          ('xyz',12,45,'Excluded','private4');",
                )
                .status();
            if result
                .as_ref()
                .is_err_and(|e| e.kind() == io::ErrorKind::NotFound)
            {
                eprintln!("Skipping SQLite fixture. sqlite3 is optional.");
                return Ok(());
            }
            assert!(result?.success());
            let original = fs::read(&db)?;
            let index = studio_index(&db)?;
            assert_eq!(fs::read(&db)?, original);
            let root = work.path().join("abc");
            fs::create_dir(&root)?;
            fs::write(root.join("config.json"), r#"{"effect":{}}"#)?;
            let out = work.path().join("library");
            import(&[root], &out, &index)?;
            let raw = fs::read_to_string(out.join("catalog.json"))?;
            let parsed: Value = serde_json::from_str(&raw)?;
            assert_eq!(
                parsed["packages"][0]["studio"],
                serde_json::json!([
                    {"effectId":"123","resourceId":"9223372036854775807","name":"Aurora"},
                    {"effectId":"456","resourceId":"","name":"Second"}
                ])
            );
            assert!(!raw.contains("private") && !raw.contains("Excluded"));
            Ok(())
        }

        #[test]
        fn imports_unpacked_package_without_scripts_or_paths() -> io::Result<()> {
            let work = tempdir()?;
            let root = work.path().join("assets");
            let package = root.join("effect/effect/123");
            let images = package.join("AmazingFeature/Library/Artifact/stars");
            let out = work.path().join("library");
            fs::create_dir_all(&images)?;
            fs::write(
                package.join("config.json"),
                br#"{
            "name":"stars",
            "privateToken":"sensitive",
            "effect":{
                "model_names":{"alg_model":["tt_face"],"models":["tt_face","tt_hand"]},
                "AmazingScene":{"path":"../../private","extra":{"composer_param":[
                    {"key":"Eye_ALL","default_value":10,"allow_negative":true},
                    {"key":"other","default_value":0.2,"min":0.1,"max":0.9}
                ]}}
            }}"#,
            )?;
            fs::write(package.join("script.js"), "not imported")?;
            fs::write(images.join("corrupt.png"), "not an image")?;
            for i in 8..=11 {
                let path = images.join(format!("{i}.png"));
                RgbImage::from_pixel(128, 64, Rgb([i, 0, 0]))
                    .save(&path)
                    .unwrap();
                fs::OpenOptions::new()
                    .append(true)
                    .open(path)?
                    .write_all(b"sensitive")?;
            }
            #[cfg(unix)]
            std::os::unix::fs::symlink(images.join("8.png"), images.join("leak.png"))?;
            let mut metadata =
                b"%SerializedFormat%@\xdc\x9b\xee\xd1\0\0\0\0\x06\0\0\0Aurora".to_vec();
            metadata.extend_from_slice(b"Library/Artifact/stars/8.png");
            fs::write(package.join("stars.seq"), metadata)?;
            let packages = import(std::slice::from_ref(&root), &out, &StudioIndex::new())?;
            assert_eq!(packages.len(), 1);
            let p = &packages[0];
            assert_eq!(p.id, "123");
            assert!(p.studio.is_empty());
            assert_eq!(p.models.len(), 2);
            assert_eq!(
                (p.params[0].min, p.params[0].max, p.params[0].default),
                (-100., 100., 10.)
            );
            assert_eq!((p.params[1].min, p.params[1].max), (0.1, 0.9));
            assert_eq!(p.assets.len(), 1);
            let anim = &p.assets[0];
            assert_eq!(anim.name, "Aurora");
            assert_eq!(anim.kind, "sequence");
            assert_eq!(anim.frames.len(), 4);
            assert!(anim.frames.contains(&anim.preview));
            for (n, file) in anim.frames.iter().enumerate() {
                let path = out.join(file);
                assert!(!fs::read(&path)?.ends_with(b"sensitive"));
                assert_eq!(
                    image::open(path).unwrap().to_rgb8().get_pixel(0, 0)[0],
                    8 + n as u8
                );
            }
            let catalog = fs::read_to_string(out.join("catalog.json"))?;
            for key in ["sensitive", "private", "script.js", "AmazingFeature"] {
                assert!(!catalog.contains(key))
            }
            import(&[root], &out, &StudioIndex::new())?;
            assert_eq!(fs::read_to_string(out.join("catalog.json"))?, catalog);
            assert_eq!(fs::read_dir(out)?.count(), 5);
            Ok(())
        }

        #[test]
        fn identifies_luts_and_keeps_missing_scenes_visible() -> io::Result<()> {
            let work = tempdir()?;
            let root = work.path().join("data");
            for folder in ["LUTs", "shader", "photo"] {
                fs::create_dir_all(root.join(folder))?;
            }
            for folder in ["shader", "photo"] {
                fs::write(
                    root.join(folder).join("config.json"),
                    r#"{"effect":{"Link":[]}}"#,
                )?;
            }
            let cube = RgbImage::from_fn(512, 512, |x, y| {
                Rgb([
                    (x % 64 * 4) as u8,
                    (y % 64 * 4) as u8,
                    ((x / 64 + y / 64 * 8) * 4) as u8,
                ])
            });
            cube.save(root.join("LUTs/invert.png")).unwrap();
            cube.save(root.join("photo/34862983453.png")).unwrap();
            RgbImage::new(512, 512)
                .save(root.join("photo/not-a-cube.png"))
                .unwrap();
            let result = import(&[root], &work.path().join("library"), &StudioIndex::new())?;
            assert_eq!(result.len(), 3);
            assert!(result.iter().any(|p| p.id == "shader" && p.unsupported));
            assert_eq!(
                result
                    .iter()
                    .flat_map(|p| &p.assets)
                    .filter(|asset| asset.kind == "lut")
                    .count(),
                2
            );
            assert_eq!(
                result
                    .iter()
                    .flat_map(|p| &p.assets)
                    .filter(|asset| asset.kind == "image")
                    .count(),
                1
            );
            Ok(())
        }
    }
}
