// Original block-built characters and scenery. No imported game assets.
export const villageDuration = 32;
export const villageCaptions = [
  "En este pueblo todos tenían un poder… menos yo.",
  "Cada noche encendían el cristal que protegía nuestras casas.",
  "Pero una noche el cristal se apagó. Nadie sabía qué hacer.",
  "Yo no tenía poderes. Solo sabía construir.",
  "Un bloque, otro bloque… llegué hasta el corazón del cristal.",
  "Y descubrí que no necesitaba magia para salvar mi pueblo.",
] as const;
const beats = [0, 5, 10, 16, 21, 27, villageDuration];
export function villageBeat(seconds: number) {
  const t = ((seconds % villageDuration) + villageDuration) % villageDuration;
  const index = beats.findIndex((end, i) => i > 0 && t < end) - 1;
  return {
    t,
    index,
    caption: villageCaptions[index]!,
    progress: (t - beats[index]) / (beats[index + 1] - beats[index]),
  };
}
type Vec = [number, number, number];
type Face = { vertices: Vec[]; color: string; shade: number };
const faces: Face[] = [];
const groundFaces: Face[] = [];
function box(
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  color: string,
  yaw = 0,
) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const v: Vec[] = [
    [-w / 2, 0, -d / 2],
    [w / 2, 0, -d / 2],
    [w / 2, 0, d / 2],
    [-w / 2, 0, d / 2],
    [-w / 2, h, -d / 2],
    [w / 2, h, -d / 2],
    [w / 2, h, d / 2],
    [-w / 2, h, d / 2],
  ].map(([a, b, e]) => [x + a * c + e * s, y + b, z - a * s + e * c]);
  for (const [indices, shade] of [
    [[0, 1, 5, 4], 0.72],
    [[1, 2, 6, 5], 0.85],
    [[2, 3, 7, 6], 1],
    [[3, 0, 4, 7], 0.63],
    [[4, 5, 6, 7], 1.17],
  ] as const)
    faces.push({ vertices: indices.map((i) => v[i]), color, shade });
}
function house(x: number, z: number, color: string) {
  box(x, 0, z, 3.5, 2.5, 3, color);
  box(x, 2.5, z, 3.9, 0.35, 3.4, "#76435c");
  for (let j = 0; j < 4; j++) box(x, 2.85 + j * 0.29, z, 3.6 - j * 0.85, 0.29, 3.2, "#aa5260");
  box(x, 0, z + 1.51, 0.7, 1.45, 0.06, "#573e4c");
  for (const dx of [-1.1, 1.1]) {
    box(x + dx, 1.08, z + 1.53, 0.62, 0.64, 0.08, "#563d52");
    box(x + dx, 1.16, z + 1.59, 0.43, 0.48, 0.03, "#ffd28a");
  }
  box(x + 1.25, 3, z - 0.6, 0.42, 1.1, 0.45, "#62424b");
}
function tree(x: number, z: number) {
  box(x, 0, z, 0.4, 1.9, 0.4, "#735145");
  box(x, 1.5, z, 1.65, 1.05, 1.65, "#39796a");
  box(x, 2.45, z, 1.2, 0.65, 1.2, "#56a37b");
  box(x, 3.05, z, 0.64, 0.4, 0.64, "#79bd85");
}
function character(
  x: number,
  z: number,
  y: number,
  shirt: string,
  skin: string,
  hair: string,
  phase: number,
  hero = false,
) {
  const step = Math.sin(phase) * 0.1;
  box(x - 0.21, y, z + step, 0.34, 0.62, 0.38, "#33465e");
  box(x + 0.21, y, z - step, 0.34, 0.62, 0.38, "#33465e");
  box(x, y + 0.62, z, 0.84, 0.75, 0.52, shirt);
  box(x - 0.6, y + 0.57, z - step, 0.27, 0.76, 0.29, shirt);
  box(x + 0.6, y + 0.57, z + step, 0.27, 0.76, 0.29, shirt);
  box(x - 0.6, y + 0.5, z - step, 0.26, 0.19, 0.28, skin);
  box(x + 0.6, y + 0.5, z + step, 0.26, 0.19, 0.28, skin);
  box(x, y + 1.37, z, 0.79, 0.72, 0.68, skin);
  box(x, y + 1.99, z, 0.85, 0.19, 0.73, hair);
  box(x, y + 1.67, z - 0.32, 0.84, 0.43, 0.11, hair);
  for (const eye of [-0.18, 0.18]) box(x + eye, y + 1.77, z + 0.346, 0.085, 0.1, 0.026, "#202b40");
  box(x, y + 1.56, z + 0.35, 0.2, 0.035, 0.026, "#a36666");
  if (hero) box(x, y + 0.83, z - 0.32, 0.55, 0.58, 0.15, "#c78653");
}
const smooth = (x: number) => x * x * (3 - 2 * x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
function color(hex: string, shade: number) {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${[n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.min(255, Math.round(v * shade))).join(",")})`;
}
export function createVillageStory() {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d")!;
  return (seconds: number) => {
    const { t, index, caption, progress } = villageBeat(seconds);
    faces.length = 0;
    groundFaces.length = 0;
    const dark = smooth(clamp((t - 9) / 3)) * (1 - smooth(clamp((t - 26) / 2.5)));
    const sky = ctx.createLinearGradient(0, 0, 0, 720);
    sky.addColorStop(0, color("#577eab", 1 - dark * 0.67));
    sky.addColorStop(1, color("#f4bf98", 1 - dark * 0.62));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 1280, 720);
    ctx.fillStyle = `rgba(255,238,182,${1 - dark * 0.7})`;
    ctx.beginPath();
    ctx.arc(1040, 128, 58, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 35; i++) {
      ctx.fillStyle = `rgba(255,245,209,${dark * 0.85})`;
      ctx.fillRect((i * 137 + 23) % 1270, (i * 71 + 15) % 330, 2 + (i % 3), 2 + (i % 3));
    }
    box(0, -0.65, 0, 23, 0.65, 26, "#66876a");
    box(0, 0.003, 0, 3.3, 0.025, 25, "#c4a585");
    box(0, 0.003, 5, 19, 0.025, 2.3, "#c4a585");
    groundFaces.push(...faces.splice(0));
    for (const x of [-7, 7])
      for (const z of [-7, -1, 6]) house(x, z, z === -1 ? "#c5ad85" : "#e0c7a0");
    for (let i = 0; i < 12; i++) tree((i % 2 ? 1 : -1) * (9.7 + (i % 3) * 0.3), -11 + (i % 6) * 4);
    for (let i = 0; i < 8; i++) {
      const x = i % 2 ? 2.5 : -2.5,
        z = -9 + Math.floor(i / 2) * 5;
      box(x, 0, z, 0.22, 2.1, 0.22, "#71534d");
      box(x, 2, z, 0.43, 0.4, 0.43, "#ffcb74");
    }
    // Tower and crystal. The scaffold grows in discrete steps as the hero builds.
    box(0, 0, -4, 2.7, 0.35, 2.7, "#806f87");
    box(0, 0.35, -4, 1.9, 2.5, 1.9, "#67637e");
    box(0, 2.85, -4, 2.4, 0.35, 2.4, "#a39bb0");
    const power = 1 - dark;
    for (let j = 0; j < 5; j++)
      box(
        0,
        3.2 + j * 0.27,
        -4,
        1.14 - Math.abs(j - 2) * 0.32,
        0.29,
        1.14 - Math.abs(j - 2) * 0.32,
        power > 0.5 ? "#77f7e5" : "#555b7a",
        t * 0.65,
      );
    const build = Math.floor(clamp((t - 16) / 6) * 8);
    for (let j = 0; j < build; j++)
      box(0.7 + j * 0.32, 0, -3.7 + j * 0.49, 0.52, 0.4 + j * 0.4, 0.52, "#bd956c");
    const climb = smooth(clamp((t - 21) / 5));
    const heroZ = lerp(lerp(5, -0.27, smooth(clamp((t - 12) / 7))), -3.7, climb);
    const heroX = lerp(lerp(-0.35, 2.94, smooth(clamp((t - 17) / 4))), 0.7, climb);
    const heroHeight = 3.4 * climb;
    character(heroX, heroZ, heroHeight, "#38b9ae", "#e3b48a", "#283246", t * 8, true);
    for (let i = 0; i < 5; i++) {
      const x = -2.7 + i * 1.35,
        z = 2.2 + Math.sin(i) * 0.55;
      character(
        x,
        z,
        0,
        ["#e0a74b", "#b66a87", "#6d90e0", "#a28acd", "#80b78c"][i],
        "#eac099",
        ["#523d46", "#65493d", "#33364f"][i % 3],
        t * 3 + i,
      );
      // Each resident has a distinct floating power; the builder has none.
      if (t < 10 || t > 27) {
        const tint = ["#ffc55f", "#ff99c1", "#9ec4ff", "#d2a5ff", "#a7ef9e"][i];
        for (let j = 0; j < 5; j++) {
          const angle = t * 1.8 + j * Math.PI * 0.4;
          box(
            x + Math.cos(angle) * 0.37,
            2.34 + 0.12 * Math.sin(angle * 2),
            z + Math.sin(angle) * 0.37,
            0.11,
            0.11,
            0.11,
            tint,
            angle,
          );
        }
      }
    }
    for (let i = 0; i < 22; i++) {
      const phase = t * 0.8 + i * 2.4;
      const radius = 1.2 + (i % 6) * 0.23;
      if (power > 0.2)
        box(
          Math.cos(phase) * radius,
          3.1 + (i % 7) * 0.25,
          -4 + Math.sin(phase) * radius,
          0.07,
          0.07,
          0.07,
          "#afffed",
        );
    }
    // Perspective camera continuously moves between wide and close-up keyframes.
    const cameras: Vec[] = [
      [12, 9, 16],
      [7, 6, 13],
      [4, 5, 10],
      [7, 5, 11],
      [6, 6, 7],
      [8, 7, 9],
      [12, 9, 16],
    ];
    const aim: Vec[] = [
      [0, 1, 0],
      [0, 1.4, 2],
      [0, 2, -3],
      [1, 1.5, 0],
      [1, 2.4, -2],
      [0, 2, -3],
      [0, 1, 0],
    ];
    const u = smooth(progress);
    const mix = (a: Vec, b: Vec): Vec => [
      lerp(a[0], b[0], u),
      lerp(a[1], b[1], u),
      lerp(a[2], b[2], u),
    ];
    const eye = mix(cameras[index], cameras[index + 1]),
      target = mix(aim[index], aim[index + 1]);
    const norm = (v: Vec): Vec => {
      const d = Math.hypot(...v);
      return [v[0] / d, v[1] / d, v[2] / d];
    };
    const cross = (a: Vec, b: Vec): Vec => [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
    const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const f = norm([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]),
      r = norm(cross(f, [0, 1, 0])),
      up = cross(r, f);
    function project(v: Vec): Vec {
      const d: Vec = [v[0] - eye[0], v[1] - eye[1], v[2] - eye[2]],
        depth = dot(d, f);
      return [640 + (dot(d, r) * 880) / depth, 350 - (dot(d, up) * 880) / depth, depth];
    }
    const visible = groundFaces
      .concat(faces)
      .map((face, i) => ({
        ...face,
        ground: i < groundFaces.length,
        order: i,
        p: face.vertices.map(project),
      }))
      .filter((face) => face.p.every((v) => v[2] > 0.15))
      .map((face) => ({ ...face, depth: face.p.reduce((s, v) => s + v[2], 0) / 4 }))
      .sort((a, b) => {
        return (
          Number(b.ground) - Number(a.ground) ||
          (a.ground && b.ground ? a.order - b.order : b.depth - a.depth)
        );
      });
    for (const face of visible) {
      ctx.beginPath();
      ctx.moveTo(face.p[0][0], face.p[0][1]);
      for (const p of face.p.slice(1)) ctx.lineTo(p[0], p[1]);
      ctx.closePath();
      ctx.fillStyle = color(face.color, face.shade * (1 - dark * 0.47));
      ctx.fill();
    }
    const fade = ctx.createLinearGradient(0, 515, 0, 720);
    fade.addColorStop(0, "#0e172000");
    fade.addColorStop(1, "#0b1322ee");
    ctx.fillStyle = fade;
    ctx.fillRect(0, 515, 1280, 205);
    ctx.textAlign = "center";
    ctx.font = "600 20px sans-serif";
    ctx.fillStyle = "#a9ded6";
    ctx.fillText("EL PUEBLO SIN MAGIA", 640, 604);
    ctx.font = "bold 34px sans-serif";
    ctx.fillStyle = "#fff8ee";
    ctx.fillText(caption, 640, 655, 1120);
    ctx.fillStyle = "#ffffff40";
    ctx.fillRect(440, 682, 400, 3);
    ctx.fillStyle = "#85e4d2";
    ctx.fillRect(440, 682, (400 * t) / villageDuration, 3);
    return canvas;
  };
}
