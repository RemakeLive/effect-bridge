import { add, button, progress } from "./controls.js";

export { loadGifts, giftPlacement } from "./catalog.js";

// Placements for some flat sequences recovered from Studio. Leave generic
// textures in the library so they can be anchored manually.
export function studioPlacements(packages) {
  const choices = [];
  for (const [name, title, anchor, width, offsetY, prefix] of [
    ["lensV2_02", "Neon Visor", 3, 1.1, 0.36],
    ["stage_4", "Cake", 2, 1.39, -0.53],
    ["Top1_config", "Top 1", 2, 1.1, -0.65],
    ["Rank up", "Rank up", 2, 1.85, -0.4],
    ["a", "Confetti", 1, 3.25, 0, "afcd0ea18f1a88661f08fcd88e068c5b"],
    ["Petal shower", "Bloom Heart", 1, 2.8, 0, "4c813ceb04183579d1b5ab0bf3c7b02c"],
  ]) {
    const match = (a) => a.name === name && ["scene", "sequence"].includes(a.kind);
    const pkg = packages.find((p) => (!prefix || p.id.startsWith(prefix)) && p.assets.some(match));
    if (pkg)
      choices.push({
        ...pkg.assets.find(match),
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

export function giftGrid(parent, choices, current, select) {
  const grid = add(parent, "div", "", "gifts");
  for (const gift of choices) {
    const b = button(grid, "", () => select(gift));
    b.dataset.gift = gift.id;
    b.title = [gift.name, "ID " + gift.id, gift.coins + " coins"].join(" · ");
    b.setAttribute("aria-pressed", String(gift.ref === current?.ref));
    const img = add(b, "img");
    img.alt = "";
    img.src = "./live-gifts/" + gift.preview;
    add(b, "span", gift.name);
    const format = { image: "Static", sequence: "Animation", model: "3D face", video: "Video" }[
      gift.kind
    ];
    add(b, "small", format + " · " + gift.id);
  }
}

// The animation has its own transport so a user can inspect a frame while
// the person keeps moving. Play once always restarts the real gift clock.
export function animationPanel(parent, layer, timed, seek) {
  const gift = layer.asset;
  const info = {
    image: "Tray icon only. This gift has no animation.",
    sequence: "PNG sequence · follows the head or plays on screen",
    video: "Transparent video · plays across the screen",
    model: "3D face tracking · turn your head to move the model",
  };
  const summary = add(parent, "div", "", "giftSummary");
  add(summary, "strong", gift.name);
  add(
    summary,
    "span",
    gift.kind === "video"
      ? (gift.frameCount / gift.fps).toFixed(2) + " s"
      : gift.duration / 1000 + " s",
  );
  add(parent, "p", info[gift.kind], "hint");
  if (!timed && ["sequence", "video"].includes(gift.kind)) {
    const bar = add(parent, "div", "", "animationBar");
    const paused = () => layer.frozenFrame != null;
    const play = button(bar, paused() ? "Resume" : "Pause", () => {
      seek(paused() ? null : slider.valueAsNumber);
      play.textContent = paused() ? "Resume" : "Pause";
    });
    play.id = "animationPlay";
    const slider = add(bar, "input");
    slider.type = "range";
    slider.id = "animationFrame";
    slider.min = 0;
    slider.max = (gift.frameCount ?? gift.frames.length) - 1;
    slider.value = 0;
    slider.setAttribute("aria-label", "Gift animation frame");
    slider.oninput = () => {
      seek(slider.valueAsNumber);
      play.textContent = "Resume";
      progress(slider);
    };
    add(bar, "output").id = "animationCount";
  }
}

export function animationFiles(parent, gift) {
  const details = add(parent, "details", "", "giftFiles");
  add(details, "summary", "Source files & IDs");
  add(
    details,
    "p",
    "Gift " + gift.id + (gift.effectId ? " · Effect " + gift.effectId : " · No primary effect"),
  );
  const files =
    gift.kind === "model"
      ? gift.id === "6104"
        ? ["cap.bin", "cap-occluder.bin", "cap.jpg"]
        : ["hat.bin", "hat-occluder.bin", "hat.png", "mustache.bin", "mustache.png"]
      : gift.kind === "sequence"
        ? [gift.frames[0] + " … " + gift.frames.at(-1)]
        : gift.frames;
  for (const file of files) add(details, "code", "web/live-gifts/" + file);
  if (gift.effectId) add(details, "code", "target/probes/common/" + gift.effectId + ".zip");
  if (gift.kind === "video")
    add(details, "p", "The raw MP4 stores color on the left and transparency on the right.");
}

export function anchorControl(parent, params, update) {
  const label = add(parent, "label", "Anchor");
  const select = add(label, "select");
  select.dataset.key = "faceAnchor";
  ["Face center", "Forehead", "Eyes", "Nose", "Mouth", "Chin"].forEach((name, i) => {
    add(select, "option", name).value = i + 1;
  });
  select.value = params.faceAnchor ?? 1;
  select.onchange = () => update("faceAnchor", Number(select.value));
}

export function meshPreview(canvas) {
  const ctx = canvas.getContext("2d");
  let visible = false;
  return (output, points, mirror, enabled) => {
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
