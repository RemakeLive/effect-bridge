const icons = {
  folder: "M2 6h8l2 2h10v12H2z M2 12h20",
  camera: "M2 6h13v12H2z M15 10l7-4v12l-7-4",
  pause: "M8 5v14M16 5v14",
  play: "M6 4v16l14-8z",
  split: "M12 3v18M9 5H3v14h6m6 0h6V5h-6",
  full: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
  cast: "M3 10V4h18v16h-6M3 14a6 6 0 0 1 6 6M3 18a2 2 0 0 1 2 2",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
};
export const $ = (id) => document.getElementById(id);
export function icon(node, key) {
  node.innerHTML =
    '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    icons[key] +
    '"/></svg>';
}
document.querySelectorAll("[data-icon]").forEach((i) => icon(i, i.dataset.icon));
export function add(parent, tag, text, cls) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (cls) el.className = cls;
  parent.append(el);
  return el;
}
export function button(parent, text, fn) {
  const b = add(parent, "button", text);
  b.onclick = fn;
  return b;
}
export const foundationKeys = Array.from(
  { length: 7 },
  (_, i) => "Foundation_ALL" + (i ? "_0" + (i + 1) : ""),
);
const adjust = [
  "Color",
  ["lut", "Filter intensity", 0, 1, 1],
  ["brightness", "Brightness", -100, 100],
  ["contrast", "Contrast", 0, 200, 100],
  ["saturation", "Saturation", 0, 200, 100],
  ["gamma", "Gamma", 5, 300, 100],
  "Motion",
  ["effects_adjust_horizontal_chromatic", "RGB split · X"],
  ["effects_adjust_vertical_chromatic", "RGB split · Y"],
  ["effects_adjust_speed", "Split speed"],
  ["effects_adjust_range", "Split falloff"],
  ["strength", "Wave"],
  ["velocity", "Wave speed"],
  ["mirror", "Mirror", true],
];
const face = [
  ["trackFace", "Track face", true],
  ["showMesh", "Landmarks · preview only", true],
  "Skin",
  ["Smooth_ALL_High", "Smoothing"],
  ["Clear_ALL", "Clarity"],
  ["Facial_ALL", "Blush"],
  "Reshape",
  ...["Eye", "Face", "Nose", "LipEnhance", "JumpEyebrow"].map((k, i) => [
    k + "_ALL",
    ["Eyes", "Face", "Nose", "Lips", "Brows"][i],
    -100,
    100,
  ]),
  "Makeup",
  ["Lips_Female", "Rose tint"],
  ["Lips_Male", "Natural tint"],
  ["Eyepart_Female", "Eye shadow"],
  ["Eyepart_Male", "Eye definition"],
  ["Teeth_ALL", "Teeth whitening"],
  "Foundation",
  ...foundationKeys.map((k, i) => [k, "Tone " + (i + 1)]),
];
const matte = [
  "Person",
  ["cutout", "Remove background", true],
  ["blur", "Background blur"],
  ["portrait_opacity", "Portrait opacity", 0, 1, 1],
  ["outline", "Outline"],
  ["extrude", "Expand mask", 0, 100],
  "Background",
  ["virtual_background", "Replace", true],
  ["virtual_background_opacity", "Background opacity", 0, 100, 100],
  "Chroma key",
  ["enable_chroma_key", "Enable key", true],
  ["chroma_key_r", "Red", 0, 255],
  ["chroma_key_g", "Green", 0, 255, 255],
  ["chroma_key_b", "Blue", 0, 255],
  ["similarity", "Similarity", 0, 100, 40],
  ["smoothness", "Edge softness", 0, 100, 8],
  ["spill", "Spill reduction", 0, 100, 10],
  ["opacity", "Retain key color", 0, 100],
];
const layer = [
  "Placement",
  ["followFace", "Attach to face", true],
  ["overlayOnly", "Transparent layer only", true],
  ["overlayOpacity", "Opacity", 0, 1, 1],
  ["overlayWidth", "Width", 0.01, 5, 1],
  ["overlayX", "Horizontal", -1, 2, 0.5],
  ["overlayY", "Vertical", -1, 2, 0.5],
  ["rotation", "Rotation", -180, 180],
  ["fps", "Sequence fps", 1, 60, 30],
  ["seconds", "Gift duration (s)", 3, 60, 5],
];
export const tabs = { Adjust: adjust, Face: face, Gifts: [], Matte: matte, Layer: layer };
export function progress(input) {
  const pct =
    ((input.valueAsNumber - Number(input.min)) / (Number(input.max) - Number(input.min))) * 100;
  input.style.setProperty("--progress", pct + "%");
}
export function controls(parent, items, params, update) {
  for (const row of items) {
    if (typeof row === "string") {
      add(parent, "h3", row);
      continue;
    }
    const [key, title, min = 0, max = 1, def = 0] = row;
    const label = add(parent, "label", title);
    label.title = key;
    const toggle = min === true;
    const value = toggle ? null : add(label, "output");
    const input = add(label, "input");
    input.setAttribute("aria-label", title);
    input.dataset.key = key;
    input.type = toggle ? "checkbox" : "range";
    if (toggle) input.checked = !!params[key];
    else {
      input.min = min;
      input.max = max;
      input.step = max > 5 ? 1 : 0.01;
      input.value = params[key] ?? def;
      value.value = input.value;
      progress(input);
    }
    input.oninput = () => {
      const n = toggle ? Number(input.checked) : input.valueAsNumber;
      if (value) {
        value.value = n;
        progress(input);
      }
      update(key, n);
    };
  }
}

export function library(packages, useAsset, useParams) {
  const results = $("results");
  const render = () => {
    const query = $("query").value.toLowerCase().trim();
    const kind = $("kind").value;
    results.replaceChildren();
    for (const p of packages) {
      const studio = p.studio ?? [];
      const matches = [
        p.id,
        p.name,
        ...studio.flatMap((x) => [x.effectId, x.resourceId, x.name]),
        ...p.params.map((x) => x.key),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query);
      const assets = p.assets.filter(
        (a) => (matches || a.name.toLowerCase().includes(query)) && (!kind || kind === a.kind),
      );
      const showParams = p.params.length && matches && (!kind || kind === "params");
      const unsupported = p.unsupported && matches && (!kind || kind === "unsupported");
      if (!assets.length && !showParams && !unsupported) continue;
      const item = add(results, "section");
      const bar = add(item, "div", "", "bar");
      add(
        bar,
        "strong",
        p.id === "LUTs" ? "Studio filters" : studio.map((s) => s.name).join(", ") || p.name,
      ).title = p.id;
      if (studio.length) add(item, "p", studio.map((s) => s.name + " · " + s.effectId).join("  /  "));
      add(bar, "small", p.id.slice(0, 8));
      if (showParams) button(bar, "Controls (" + p.params.length + ")", () => useParams(p));
      if (unsupported) {
        add(item, "p", "No portable media or parameters. Use a rendered overlay.");
        if (p.name.includes("bokeh"))
          button(item, "Use background blur", () =>
            useParams({ name: "Blur", params: [{ key: "blur", min: 0, max: 1, default: 0.65 }] }),
          );
      }
      if (p.models.length) add(item, "small", p.models.join(", "));
      const grid = add(item, "div", "", "grid");
      for (const asset of assets) {
        const b = button(grid, "", () => useAsset(asset));
        b.title = asset.name + " · " + asset.width + " × " + asset.height;
        const preview = add(b, asset.kind === "video" ? "video" : "img", "", "preview");
        preview.loading = "lazy";
        preview.src = "./library/" + asset.preview;
        add(b, "span", asset.name);
        add(
          b,
          "small",
          asset.kind === "scene"
            ? "Rebuilt · " + asset.parts.length + " layers"
            : asset.kind + (asset.kind === "sequence" ? " · " + asset.frames.length : ""),
        );
      }
    }
    if (!results.children.length)
      add(
        results,
        "p",
        packages.length
          ? "No matching assets."
          : "Run npm run import from the project folder, then refresh.",
      );
  };
  $("browse").onclick = () => {
    $("library").showModal();
    render();
  };
  $("query").oninput = $("kind").onchange = render;
  $("count").textContent = packages.filter((p) => p.id !== "LUTs").length + " packages";
}

// Thumbnail the actual cube, including changes in blue slice. Only used for the small filmstrip.
export function thumbnail(parent, source, lut) {
  const canvas = add(parent, "canvas");
  canvas.width = 160;
  canvas.height = 90;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(source, 0, 0, 160, 90);
  if (!lut) return;
  const tmp = document.createElement("canvas");
  tmp.width = tmp.height = 512;
  const c = tmp.getContext("2d");
  c.drawImage(lut, 0, 0);
  const map = c.getImageData(0, 0, 512, 512).data;
  const pixels = ctx.getImageData(0, 0, 160, 90),
    d = pixels.data;
  for (let i = 0; i < d.length; i += 4) {
    const z = d[i + 2] >> 2;
    const idx = 4 * ((z % 8) * 64 + (d[i] >> 2) + 512 * ((z >> 3) * 64 + (d[i + 1] >> 2)));
    d[i] = map[idx];
    d[i + 1] = map[idx + 1];
    d[i + 2] = map[idx + 2];
  }
  ctx.putImageData(pixels, 0, 0);
}
