import type { StudioAsset, StudioPackage } from "./scenes.js";
import type { LiveGift } from "./catalog.js";
export { loadGifts, giftPlacement } from "./catalog.js";

// Placements for some flat sequences recovered from Studio. Leave generic
// textures in the library so they can be anchored manually.
export function studioPlacements(packages: StudioPackage[]) {
  const choices = [];
  for (const [name, title, anchor, width, offsetY, prefix] of [
    ["lensV2_02", "Neon Visor", 3, 1.1, 0.36],
    ["stage_4", "Cake", 2, 1.39, -0.53],
    ["Top1_config", "Top 1", 2, 1.1, -0.65],
    ["Rank up", "Rank up", 2, 1.85, -0.4],
    ["a", "Confetti", 1, 3.25, 0, "afcd0ea18f1a88661f08fcd88e068c5b"],
    ["Petal shower", "Bloom Heart", 1, 2.8, 0, "4c813ceb04183579d1b5ab0bf3c7b02c"],
  ] as const) {
    const match = (a: StudioAsset) => a.name === name && ["scene", "sequence"].includes(a.kind);
    const pkg = packages.find((p) => (!prefix || p.id.startsWith(prefix)) && p.assets.some(match));
    if (pkg)
      choices.push({
        ...pkg.assets.find(match)!,
        id: prefix ? title : name,
        name: title,
        anchor,
        width,
        offsetY,
        packageId: pkg.id,
        studio: pkg.studio ?? [],
      });
  }
  return choices;
}

export function giftFiles(gift: LiveGift) {
  const files =
    gift.kind === "model"
      ? gift.id === "6104"
        ? ["cap.bin", "cap-occluder.bin", "cap.jpg"]
        : ["hat.bin", "hat-occluder.bin", "hat.png", "mustache.bin", "mustache.png"]
      : gift.kind === "sequence"
        ? [gift.frames[0] + " … " + gift.frames.at(-1)]
        : gift.frames;
  return files;
}
export function meshPreview(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!;
  let visible = false;
  return (
    output: HTMLCanvasElement,
    points: readonly { x: number; y: number }[],
    mirror: number,
    enabled: number,
  ) => {
    if (!enabled || !points.length) {
      if (visible) ctx.clearRect(0, 0, canvas.width, canvas.height);
      visible = false;
      return;
    }
    if (canvas.width !== output.width || canvas.height !== output.height) {
      canvas.width = output.width;
      canvas.height = output.height;
    }
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    visible = true;
    const r = Math.max(1.2, width / 740);
    ctx.beginPath();
    for (const p of points) {
      const x = (mirror ? 1 - p.x : p.x) * width,
        y = p.y * height;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#073d47a8";
    ctx.stroke();
    ctx.fillStyle = "#7effde";
    ctx.fill();
  };
}
