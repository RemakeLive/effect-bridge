// An animated test source with skin-adjacent warm tones, dark foliage and water.
const canvas = document.createElement("canvas");
canvas.width = 1280;
canvas.height = 720;
const ctx = canvas.getContext("2d")!;
function gradient(y: number, end: number, ...colors: string[]) {
  const g = ctx.createLinearGradient(0, y, 0, end);
  colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
  return g;
}
function fill(c: string | CanvasGradient, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = c;
  ctx.fillRect(x, y, w, h);
}
function disc(x: number, y: number, r: number, c: string | CanvasGradient) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 2 * Math.PI);
  ctx.fillStyle = c;
  ctx.fill();
}
function ridge(base: number, slope: number, color: string, phase: number, amp: number) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, 720);
  for (let x = 0; x <= 1280; x += 2) {
    let y = base + x * slope;
    for (let n = 1; n <= 128; n *= 2) y += (amp * Math.sin(x * 0.009 * n + phase * n * n)) / n;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(1280, 720);
  ctx.fill();
}
let seed = 255;
function random() {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}
fill(gradient(0, 455, "#5167ae", "#de869b", "#ff9162", "#ffcd76"), 0, 0, 1280, 720);
disc(815, 277, 152, gradient(125, 410, "#fff6b0", "#ffb65a", "#ff573b"));
for (let i = 0; i < 44; i++)
  fill("#ffc49440", random() * 1280, 150 + random() * 260, 30 + random() * 300, random() * 5);
ridge(300, 0.075, "#cd505e", 2, 28);
ridge(469, -0.139, "#ac4058", 6, 31);
ridge(250, 0.25, "#743b64", 1, 42);
ridge(615, -0.257, "#482952", 7, 27);
ridge(342, 0.222, "#31274a", 3, 23);
fill(gradient(453, 720, "#ff9c61", "#be5268", "#4b366d"), 0, 453, 1280, 267);
for (let i = 0; i < 1400; i++) {
  const y = random() * 267;
  fill(
    random() < 0.5 ? "#542f613d" : "#ffdba82b",
    random() * 1280,
    453 + y,
    random() * 80,
    random() * 3,
  );
}
for (let i = 0; i < 450; i++) {
  const y = random() * 265;
  fill("#ffe39380", 815 + (random() - 0.54) * (76 + y * 0.8), 453 + y, random() * 54, random() * 3);
}
ridge(806, -0.27, "#241d40", 5, 16);
ridge(440, 0.43, "#141530", 11, 18);
function pine(x: number, y: number, h: number) {
  ctx.fillStyle = "#141530";
  ctx.fillRect(x - h * 0.007, y - h * 0.93, h * 0.014, h * 0.93);
  for (let n = 0; n < 80; n++) {
    const v = n / 80,
      w = h * (0.015 + random() * 0.13) * v;
    ctx.beginPath();
    ctx.moveTo(x, y - h + h * v * 0.85);
    ctx.lineTo(x - w, y - h + h * v * 0.85 + 0.08 * h);
    ctx.lineTo(x + w, y - h + h * v * 0.85 + 0.094 * h);
    ctx.fill();
  }
}
for (let i = 0; i < 56; i++) {
  const x = random() * 600;
  pine(x, 480 + x * 0.44, random() * (300 - x * 0.4) + 75);
}
pine(42, 565, 485);
pine(123, 576, 405);
pine(213, 592, 335);
for (let i = 0; i < 52; i++) {
  const x = random() * 420;
  pine(1280 - x, 500 + x * 0.32, random() * 115 + 62);
}
for (let i = 0; i < 43000; i++)
  fill(random() < 0.5 ? "#ffffff10" : "#0000000e", random() * 1280, random() * 720, 1.3, 1.3);
const still = document.createElement("canvas");
still.width = 1280;
still.height = 720;
still.getContext("2d")!.drawImage(canvas, 0, 0);
export function demo(seconds: number) {
  ctx.drawImage(still, 0, 0);
  for (let i = 0; i < 8; i++) {
    const x = ((seconds * 36 + i * 48 + 439) % 1500) - 100,
      y = 178 + Math.sin(i * 17) * 41 + i * 4;
    const a = Math.sin(seconds * 4 + i) * 9;
    ctx.beginPath();
    ctx.moveTo(x - 16, y - a);
    ctx.quadraticCurveTo(x - 6, y - a, x, y + 3);
    ctx.quadraticCurveTo(x + 7, y - a, x + 16, y - a);
    ctx.quadraticCurveTo(x + 4, y - a + 5, x, y + 7);
    ctx.quadraticCurveTo(x - 7, y - a + 4, x - 16, y - a);
    ctx.fillStyle = "#321d39";
    ctx.fill();
  }
  for (let i = 0; i < 68; i++) {
    const y = 460 + i * 1.5,
      x = 810 + Math.sin(i * 194 + seconds) * 0.46 * (y - 370);
    fill("#fff29588", x, y, 5 + 14 * (1 + Math.cos(i + seconds * 2)), 2);
  }
  return canvas;
}
