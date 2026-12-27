//! Offline adapter for Studio camera effects.
//! Identifiers and paths are opaque. The host owns all storage, clocks, model
//! resolution and graphics, and supplies already accessible media for gifts.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};

/// Studio InitEffectPlatform request. Deliberately no Debug or Serialize to
/// avoid including credentials in logs or exported presets.
#[derive(Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    /// Version of the Studio-compatible host.
    pub app_version: String,
    /// Platform tag accepted by the Studio contract, `windows` or `mac`.
    pub device_type: String,
    /// Application identifier supplied to the host model loader.
    pub app_id: String,
    /// Optional credential owned by the host. Keep it out of logs.
    pub access_key: String,
    /// Distribution channel label.
    pub channel: String,
    /// Host-managed directory of cached effects.
    pub effect_cache_dir: String,
    /// Host-managed directory of cached models.
    pub model_cache_dir: String,
    /// Host-managed directory of bundled models.
    pub built_in_model_dir: String,
    /// Effect service hostname supplied to the loader.
    pub loki_host: String,
    /// Cloud service hostname supplied to the loader.
    pub ve_cloud_host: String,
    /// Model status tag, `"0"` or `"1"`.
    pub model_status: String,
    /// Region label supplied by the host.
    pub region: String,
    /// Opaque device identifier.
    pub device_id: String,
    /// Opaque user identifier.
    pub user_id: String,
    /// Hardware classification supplied by the host.
    pub ttls_hardware_level: String,
    /// Seconds. The host's asynchronous loader enforces both timeouts.
    pub time_out: i32,
    /// Connection timeout in seconds for the host loader.
    pub connect_timeout: i32,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            app_version: String::new(),
            device_type: "windows".into(),
            app_id: "8311".into(),
            access_key: String::new(),
            channel: "online".into(),
            effect_cache_dir: String::new(),
            model_cache_dir: String::new(),
            built_in_model_dir: String::new(),
            loki_host: "api.tiktokv.com".into(),
            ve_cloud_host: "api.tiktokv.com".into(),
            model_status: "1".into(),
            region: String::new(),
            device_id: String::new(),
            user_id: String::new(),
            ttls_hardware_level: String::new(),
            time_out: 30,
            connect_timeout: 5,
        }
    }
}

/// Model requirements for one request to [`Platform::load_effect_models`].
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRequest {
    /// Correlation key echoed by [`DownloadModel`].
    pub request_id: String,
    /// Optional JSON string mapping group names to arrays of model names.
    #[serde(default)]
    pub model_name: String,
    /// Requirement labels resolved using [`Platform::requirements`].
    #[serde(default)]
    pub requirement: Vec<String>,
}

/// Payload of the download_model event. Returned once per request.
#[derive(Serialize)]
pub struct DownloadModel {
    /// Identifier from the originating [`ModelRequest`].
    pub request_id: String,
    /// Whether every required model is available.
    pub success: bool,
    /// Last error message, empty on success.
    pub error: String,
}

/// Host configuration, model name mappings and mutable composer state.
///
/// Start with [`Platform::default`] and call [`Platform::init`] before loading
/// models. The composer is also usable independently.
#[derive(Default)]
pub struct Platform {
    config: Option<Config>,
    /// Active preset and package parameters.
    pub composer: Composer,
    /// The original requirement-to-model table is private. Hosts register
    /// their mapping here. Unmapped requirements pass through unchanged.
    pub requirements: BTreeMap<String, Vec<String>>,
    /// Names already provided by the host, equivalent to use_local_models.
    pub use_local_models: BTreeSet<String>,
}

impl Platform {
    /// Validate and store the configuration. On error the old one stays in effect.
    pub fn init(&mut self, config: Config) -> Result<(), &'static str> {
        if !matches!(config.device_type.as_str(), "windows" | "mac")
            || !matches!(config.model_status.as_str(), "0" | "1")
            || config.time_out <= 0
            || config.connect_timeout <= 0
        {
            return Err("invalid Studio deviceType, modelStatus or timeout");
        }
        self.config = Some(config);
        Ok(())
    }

    /// Whether this adapter is initialized. Does not probe or load any DLL.
    pub fn is_effect_lib_loaded(&self) -> bool {
        self.config.is_some()
    }

    /// Update the active user and hardware class. Requires [`Self::init`].
    pub fn update_effect_config(
        &mut self,
        user_id: String,
        ttls_hardware_level: String,
    ) -> Result<(), &'static str> {
        let config = self.config.as_mut().ok_or("platform not initialized")?;
        config.user_id = user_id;
        config.ttls_hardware_level = ttls_hardware_level;
        Ok(())
    }

    /// Clear configuration, composer nodes and host model mappings.
    pub fn uninit(&mut self) {
        *self = Self::default();
    }

    /// Expand requirements and deduplicate model names in first-seen order.
    pub fn build_request_model_names(&self, requirement: &[String]) -> Vec<String> {
        let mut names = Vec::new();
        for item in requirement {
            let resolved = self
                .requirements
                .get(item)
                .map(Vec::as_slice)
                .unwrap_or(std::slice::from_ref(item));
            for name in resolved {
                if !names.contains(name) {
                    names.push(name.clone());
                }
            }
        }
        names
    }

    /// The callback can resolve asynchronously, e.g. against a local model
    /// cache. Like Studio, try at most three times, preserving the last error.
    pub async fn load_effect_models(
        &self,
        request: ModelRequest,
        mut load: impl AsyncFnMut(&Config, &[String]) -> Result<(), String>,
    ) -> DownloadModel {
        let result = async {
            let config = self.config.as_ref().ok_or("platform not initialized")?;
            let mut names = self.build_request_model_names(&request.requirement);
            if !request.model_name.is_empty() {
                // Includes alg_model, models and e.g. faceDetect.
                let groups: BTreeMap<String, Vec<String>> =
                    serde_json::from_str(&request.model_name).map_err(|e| e.to_string())?;
                for name in groups.into_values().flatten() {
                    if !names.contains(&name) {
                        names.push(name);
                    }
                }
            }
            names.retain(|n| !self.use_local_models.contains(n));
            if names.iter().any(|n| n.trim().is_empty()) {
                return Err("empty model name".to_string());
            }
            if names.is_empty() {
                return Ok(());
            }
            for _ in 0..2 {
                if load(config, &names).await.is_ok() {
                    return Ok(());
                }
            }
            load(config, &names).await
        }
        .await;
        DownloadModel {
            request_id: request.request_id,
            success: result.is_ok(),
            error: result.err().unwrap_or_default(),
        }
    }
}

/// Accept either a Studio UI node or its effectPath/keyVal wire form.
/// Keep Studio's extra metadata, including category, positions and resource IDs.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(try_from = "Map<String, Value>", rename_all = "camelCase")]
pub struct Node {
    /// Package identifier or resolved path, empty for a global control.
    pub effect_path: String,
    /// Parameter name, empty for a package-level node.
    pub key: String,
    /// Parameter value in its original JSON representation.
    pub value: Value,
    /// Other fields retained when exporting or editing the preset.
    #[serde(flatten)]
    pub metadata: Map<String, Value>,
}

fn identifier(value: &Value) -> Option<String> {
    match value {
        Value::String(s) if !s.is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

impl TryFrom<Map<String, Value>> for Node {
    type Error = &'static str;
    fn try_from(mut metadata: Map<String, Value>) -> Result<Self, Self::Error> {
        let effect_path = ["effectPath", "path", "effectId", "id", "resourceId"]
            .iter()
            .find_map(|k| metadata.get(*k).and_then(identifier))
            .unwrap_or_default();
        metadata.remove("effectPath");
        let mut key = metadata.remove("key");
        let mut value = metadata.remove("value");
        if let Some(pair) = metadata.remove("keyVal").filter(|v| !v.is_null()) {
            key = Some(pair.get("key").ok_or("missing keyVal.key")?.clone());
            value = pair.get("val").cloned();
        }
        let key = match key {
            Some(Value::String(s)) => s,
            None | Some(Value::Null) => String::new(),
            _ => return Err("invalid composer key"),
        };
        if effect_path.is_empty() && key.is_empty() {
            return Err("a node requires an effect identifier or key");
        }
        Ok(Node {
            effect_path,
            key,
            value: value.unwrap_or_default(),
            metadata,
        })
    }
}

impl Node {
    /// Interpret a number, numeric string or boolean as a finite value.
    pub fn number(&self) -> Option<f32> {
        let n = match &self.value {
            Value::String(s) => s.parse().ok()?,
            Value::Bool(b) => u8::from(*b) as f32,
            v => v.as_f64()? as f32,
        };
        n.is_finite().then_some(n)
    }

    /// Pass the host-resolved effect path if the UI only provided an ID.
    pub fn wire(&self, resolved_path: &str) -> Value {
        let mut out = json!({"effectPath": resolved_path});
        if !self.key.is_empty() {
            let val = match &self.value {
                Value::String(s) => s.clone(),
                value => value.to_string(),
            };
            out["keyVal"] = json!({"key": self.key, "val": val});
        }
        out
    }

    fn selected_by(&self, selector: &Node) -> bool {
        (selector.effect_path.is_empty() || self.effect_path == selector.effect_path)
            && (selector.key.is_empty() || self.key == selector.key)
    }
}

/// An ordered collection of camera controls and package references.
///
/// Build a fresh [`crate::Plan`] or [`crate::CpuFilter`] after changing the
/// composer. Existing plans and filters keep their previous settings.
#[derive(Clone, Debug, Default)]
pub struct Composer {
    nodes: Vec<Node>,
}

impl Composer {
    /// Apply a preset or edit to an initially empty composer.
    ///
    /// Accepts the same messages and reports the same parse and validation
    /// errors as [`Self::apply_json`].
    pub fn from_json(input: &str) -> Result<Self, String> {
        let mut composer = Self::default();
        composer.apply_json(input)?;
        Ok(composer)
    }

    /// Return the ordered nodes included in the current preset.
    pub fn nodes(&self) -> &[Node] {
        &self.nodes
    }

    /// Interpret the last matching key as a number, regardless of package.
    pub fn number(&self, key: &str) -> Option<f32> {
        self.nodes.iter().rev().find(|n| n.key == key)?.number()
    }

    /// Replace the entire preset. Deduplication follows [`Self::add`].
    pub fn set(&mut self, nodes: Vec<Node>) {
        self.nodes.clear();
        self.add(nodes);
    }

    /// Insert nodes in order, updating a matching path and key in place.
    pub fn add(&mut self, nodes: Vec<Node>) {
        for node in nodes {
            if let Some(existing) = self
                .nodes
                .iter_mut()
                .find(|n| n.effect_path == node.effect_path && n.key == node.key)
            {
                *existing = node;
            } else {
                self.nodes.push(node);
            }
        }
    }

    /// Remove matching nodes. An empty selector path or key matches any value.
    pub fn remove(&mut self, selectors: &[Node]) {
        self.nodes
            .retain(|n| !selectors.iter().any(|selector| n.selected_by(selector)));
    }

    /// Rebind every parameter of an imported package to a host-resolved path.
    pub fn set_amazing_path(&mut self, from: &str, to: &str) -> Result<(), String> {
        if from.is_empty() || to.is_empty() || !self.nodes.iter().any(|n| n.effect_path == from) {
            return Err("empty path or unknown package".into());
        }
        if from != to && self.nodes.iter().any(|n| n.effect_path == to) {
            return Err("destination already has nodes".into());
        }
        for node in self.nodes.iter_mut().filter(|n| n.effect_path == from) {
            to.clone_into(&mut node.effect_path);
        }
        Ok(())
    }

    /// Replace all nodes with an array or apply a single composer operation.
    ///
    /// Invalid messages and edits return an error without changing the preset.
    ///
    /// ```
    /// use effect_bridge::Composer;
    ///
    /// let mut c = Composer::from_json(r#"[{"key":"brightness","value":10}]"#)?;
    /// c.apply_json(r#"{"op":"update_composer","nodes":[{"key":"brightness","value":20}]}"#)?;
    /// assert_eq!(c.number("brightness"), Some(20.0));
    /// # Ok::<(), String>(())
    /// ```
    pub fn apply_json(&mut self, input: &str) -> Result<(), String> {
        #[derive(Deserialize)]
        struct Edit {
            op: String,
            nodes: Vec<Node>,
            old: Option<Vec<Node>>,
        }
        if input.trim_start().starts_with('[') {
            self.set(serde_json::from_str(input).map_err(|e| e.to_string())?);
            return Ok(());
        }
        let edit: Edit = serde_json::from_str(input).map_err(|e| e.to_string())?;
        match edit.op.as_str() {
            "set_composer" => self.set(edit.nodes),
            "add_composer" => self.add(edit.nodes),
            "remove_composer" => self.remove(&edit.nodes),
            "set_amazing_path" => {
                let old = edit.old.ok_or("missing old path")?;
                let ([from], [to]) = (old.as_slice(), edit.nodes.as_slice()) else {
                    return Err("expected one source and one destination".into());
                };
                self.set_amazing_path(&from.effect_path, &to.effect_path)?;
            }
            "replace_composer" => {
                self.remove(&edit.old.ok_or("missing old selectors")?);
                self.add(edit.nodes);
            }
            "update_composer" | "set_text_composer" | "set_background_composer" => {
                if edit
                    .nodes
                    .iter()
                    .any(|s| !self.nodes.iter().any(|n| n.selected_by(s)))
                {
                    return Err("composer node missing".into());
                }
                for patch in edit.nodes {
                    for node in self.nodes.iter_mut().filter(|n| n.selected_by(&patch)) {
                        node.value = patch.value.clone();
                        node.metadata.extend(patch.metadata.clone());
                    }
                }
            }
            _ => return Err(format!("unknown composer operation: {}", edit.op)),
        }
        Ok(())
    }

    /// Advisory local interpretation of exclusiveScene. Match scene keys
    /// (including trailing '*') across packages, prefer higher priority, and
    /// on ties prefer the later node. Returns indices to suppress. Studio's
    /// proprietary tagName/coexistScene policy is not emulated.
    pub fn get_composer_exclusion(
        &self,
        rules: &BTreeMap<String, Vec<ExclusiveScene>>,
    ) -> BTreeSet<usize> {
        let mut candidates = Vec::new();
        for (i, node) in self.nodes.iter().enumerate() {
            if let Some(scenes) = rules.get(&node.effect_path) {
                for scene in scenes {
                    if scene.composer_key.is_empty() || scene.composer_key.contains(&node.key) {
                        candidates.push((scene.priority, i, &scene.scene_key));
                    }
                }
            }
        }
        candidates.sort_unstable_by(|a, b| b.cmp(a));
        let mut suppressed = BTreeSet::new();
        for (pos, &(_, i, key)) in candidates.iter().enumerate() {
            if suppressed.contains(&i) {
                continue;
            }
            for &(_, j, other) in &candidates[pos + 1..] {
                if self.nodes[i].effect_path != self.nodes[j].effect_path
                    && (key == other
                        || key.strip_suffix('*').is_some_and(|s| other.starts_with(s))
                        || other.strip_suffix('*').is_some_and(|s| key.starts_with(s)))
                {
                    suppressed.insert(j);
                }
            }
        }
        suppressed
    }
}

/// One cross-package rule for [`Composer::get_composer_exclusion`].
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExclusiveScene {
    /// Name or prefix ending in `*` to match across packages.
    pub scene_key: String,
    /// Parameter names to consider. An empty list matches every node.
    #[serde(default)]
    pub composer_key: Vec<String>,
    /// Larger values win when matching different packages.
    pub priority: i32,
}

/// Camera gift. The host preloads assets, adds this node and calls on_frame
/// beginning with the first *rendered* frame. No network acknowledgements.
pub struct Gift {
    /// Composer node to install while the gift is active.
    pub node: Node,
    started: Option<u64>,
    duration_ms: u64,
}

impl Gift {
    /// Parse a camera gift with a numeric type and duration in milliseconds.
    /// Type 4 requires a resolvable path or ID and runs for at least three
    /// seconds. Type 22 requires a template. Other types return `Ok(None)`.
    /// Invalid messages for supported types return an error.
    pub fn from_json(input: &str) -> Result<Option<Self>, String> {
        let mut gift: Value = serde_json::from_str(input).map_err(|e| e.to_string())?;
        let duration = gift["duration"]
            .as_u64()
            .or_else(|| gift["giftInfo"]["gift_duration"].as_u64())
            .unwrap_or(0);
        let (panel, duration_ms) = match gift["type"].as_u64().ok_or("missing gift type")? {
            4 => ("effect_gift", duration.max(3000)),
            22 => {
                let template = identifier(&gift["primaryEffectId"])
                    .or_else(|| {
                        identifier(&gift["assetBundle"]["streamEffectSpec"]["basicAssetId"])
                    })
                    .ok_or("missing music gift template")?;
                gift["effectId"] = template.into();
                ("effect_gift_music", duration)
            }
            _ => return Ok(None),
        };
        gift["stickerPanel"] = panel.into();
        gift["category"] = "gift".into();
        gift["giftInfo"] = json!({
            "gift_duration": duration_ms,
            "prefabs": gift.get("prefabs").or_else(||gift["giftInfo"].get("prefabs"))
                .unwrap_or(&gift["giftEffect"]["specs"]["prefab"]),
        });
        let node = serde_json::from_value(gift).map_err(|e| e.to_string())?;
        Ok(Some(Self {
            node,
            duration_ms,
            started: None,
        }))
    }

    /// True when the host should stop the filter (Studio msgId 57).
    /// Music gifts without a declared duration end on the host's media event.
    pub fn on_frame(&mut self, now_ms: u64) -> bool {
        let start = self.started.get_or_insert(now_ms);
        self.duration_ms != 0 && now_ms.saturating_sub(*start) >= self.duration_ms
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::task::{Context, Poll, Waker};

    fn ready<T>(future: impl Future<Output = T>) -> T {
        let mut future = std::pin::pin!(future);
        match future
            .as_mut()
            .poll(&mut Context::from_waker(Waker::noop()))
        {
            Poll::Ready(event) => event,
            Poll::Pending => panic!("test loaders should finish immediately"),
        }
    }

    #[test]
    fn model_request_filters_local_deduplicates_and_retries() {
        let mut p = Platform::default();
        assert!(!p.is_effect_lib_loaded());
        p.init(serde_json::from_str(r#"{"deviceType":"mac","appVersion":"1.42.0"}"#).unwrap())
            .unwrap();
        p.update_effect_config("user".into(), "high".into())
            .unwrap();
        p.use_local_models.insert("tt_matting".into());
        p.requirements.insert("face".into(), vec!["tt_face".into()]);
        let req = serde_json::from_value(json!({
            "requestId":"1","requirement":["face","face"],
            "modelName":json!({"alg_model":["tt_face","tt_matting"],"models":["tt_face_extra"]}).to_string()
        })).unwrap();
        let mut attempts = 0;
        let event = ready(p.load_effect_models(req, async |config, names| {
            assert_eq!((config.time_out, config.connect_timeout), (30, 5));
            assert_eq!(config.app_id, "8311");
            assert_eq!(config.ttls_hardware_level, "high");
            assert_eq!(names, ["tt_face", "tt_face_extra"]);
            attempts += 1;
            if attempts == 3 {
                Ok(())
            } else {
                Err("busy".into())
            }
        }));
        assert_eq!(attempts, 3);
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            json!({"request_id":"1","success":true,"error":""})
        );
        p.uninit();
        assert!(!p.is_effect_lib_loaded());
    }

    #[test]
    fn model_failure_reports_last_error_and_invalid_json_skips_loader() {
        let mut p = Platform::default();
        p.init(Config::default()).unwrap();
        let request =
            || serde_json::from_str(r#"{"requestId":"x","requirement":["face"]}"#).unwrap();
        let mut attempts = 0;
        let event = ready(p.load_effect_models(request(), async |_, _| {
            attempts += 1;
            Err(format!("error {attempts}"))
        }));
        assert!(!event.success);
        assert_eq!(event.error, "error 3");
        let mut invalid = request();
        invalid.model_name = "{".into();
        assert!(!ready(p.load_effect_models(invalid, async |_, _| panic!())).success);
    }

    #[test]
    fn convert_nodes_and_apply_edits_atomically() {
        let mut c = Composer::default();
        c.apply_json(r#"[{"category":"beauty","effectId":"1625514485","key":"Smooth_ALL_High","value":0.6}]"#).unwrap();
        let wire = c.nodes()[0].wire("smooth");
        assert_eq!(
            wire,
            json!({"effectPath":"smooth","keyVal":{"key":"Smooth_ALL_High","val":"0.6"}})
        );
        c.apply_json(&json!([wire]).to_string()).unwrap();
        c.apply_json(
            r#"{"op":"add_composer","nodes":[{"effectPath":"eye","key":"Eye_ALL","value":1}]}"#,
        )
        .unwrap();
        assert_eq!(c.number("Smooth_ALL_High"), Some(0.6));
        assert!(
            c.apply_json(
                r#"{"op":"update_composer","nodes":[{"key":"Eye_ALL","value":0},{"id":"missing"}]}"#
            )
            .is_err()
        );
        assert_eq!(c.number("Eye_ALL"), Some(1.));
        c.apply_json(
            r#"{"op":"replace_composer","old":[{"path":"eye"}],"nodes":[{"path":"nose"}]}"#,
        )
        .unwrap();
        c.apply_json(r#"{"op":"remove_composer","nodes":[{"id":"smooth"}]}"#)
            .unwrap();
        assert_eq!(c.nodes().len(), 1);
        c.set_amazing_path("nose", "new").unwrap();
        assert_eq!(c.nodes()[0].effect_path, "new");
    }

    #[test]
    fn exclusions_only_match_named_parameters() {
        let mut c = Composer::default();
        c.apply_json(r#"[{"path":"beauty","key":"Lips"},{"path":"beauty","key":"Clear"},{"path":"sticker"}]"#).unwrap();
        let rules = serde_json::from_value(json!({
            "beauty":[{"sceneKey":"FaceMakeup/Lips","priority":1000,"composerKey":["Lips"]}],
            "sticker":[{"sceneKey":"FaceMakeup*","priority":9999}]
        }))
        .unwrap();
        assert_eq!(c.get_composer_exclusion(&rules), BTreeSet::from([0]));
    }

    #[test]
    fn gift_dispatch_uses_first_frame_and_template_fallback() {
        for t in [1, 2] {
            assert!(
                Gift::from_json(&json!({"type":t}).to_string())
                    .unwrap()
                    .is_none()
            );
        }
        let mut face = Gift::from_json(
            r#"{"type":4,"path":"hat","duration":300,"giftEffect":{"specs":{"prefab":["rim"]}}}"#,
        )
        .unwrap()
        .unwrap();
        assert_eq!(face.node.metadata["giftInfo"]["prefabs"], json!(["rim"]));
        assert!(!face.on_frame(8000));
        assert!(!face.on_frame(10999));
        assert!(face.on_frame(11000));
        let music = Gift::from_json(
            r#"{"type":22,"assetBundle":{"streamEffectSpec":{"basicAssetId":"song"}}}"#,
        )
        .unwrap()
        .unwrap();
        assert_eq!(music.node.effect_path, "song");
        assert_eq!(music.node.metadata["stickerPanel"], "effect_gift_music");
    }
}
