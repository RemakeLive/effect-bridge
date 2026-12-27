export type Control = string | [string, string, (number | true)?, number?, number?];
export type Params = Record<string, number>;
export type Tab = keyof typeof tabs | "Custom";
export function progress(value: number, min: number, max: number) {
  const pct = max === min ? 0 : (100 * (value - min)) / (max - min);
  return { "--progress": pct + "%" };
}
export const foundationKeys = Array.from(
  { length: 7 },
  (_, i) => "Foundation_ALL" + (i ? "_0" + (i + 1) : ""),
);
const adjust: Control[] = [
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
const face: Control[] = [
  ["trackFace", "Track face", true],
  ["showMesh", "Landmarks · preview only", true],
  "Skin",
  ["Smooth_ALL_High", "Smoothing"],
  ["Clear_ALL", "Clarity"],
  ["Facial_ALL", "Blush"],
  "Reshape",
  ...["Eye", "Face", "Nose", "LipEnhance", "JumpEyebrow"].map<Control>((k, i) => [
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
  ...foundationKeys.map<Control>((k, i) => [k, "Tone " + (i + 1)]),
];
const matte: Control[] = [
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
const layer: Control[] = [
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
// Thumbnail the actual cube, including changes in blue slice. Only used for the small filmstrip.
export function thumbnail(
  canvas: HTMLCanvasElement,
  source: HTMLCanvasElement,
  lut?: HTMLImageElement,
) {
  canvas.width = 160;
  canvas.height = 90;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(source, 0, 0, 160, 90);
  if (!lut) return;
  const tmp = document.createElement("canvas");
  tmp.width = tmp.height = 512;
  const c = tmp.getContext("2d")!;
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
