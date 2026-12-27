// Explicit 2D arrangements for sets of related sequences. These placements
// are local approximations, not coordinates decoded from main.scene.
export function withScenes(packages) {
  return packages.map((pkg) => {
    const seq = new Map(pkg.assets.filter((a) => a.kind === "sequence").map((a) => [a.name, a]));
    const scenes = [];
    function scene(name, layers, wide = false) {
      const parts = layers.map(([key, x = 0.5, y = 0.5, width = 1]) => ({
        asset: seq.get(key),
        x,
        y,
        width,
      }));
      if (parts.some((p) => !p.asset)) return;
      scenes.push({
        name,
        parts,
        kind: "scene",
        width: 512,
        height: wide ? 288 : 512,
        fps: 30,
        frames: ["scene/" + pkg.id + "/" + name],
        preview: parts[0].asset.preview,
        wide,
      });
    }
    for (const type of ["Global", "Talent", "Fandom", "Power"]) {
      for (let i = 1; i <= 10; i++) {
        scene(type + " top " + i, [
          [type + "_BG"],
          [type + "_KV", 0.5, 0.35, 0.68],
          [type + "_Top", 0.42, 0.67, 0.72],
          [type + "_NUM" + i, 0.66, 0.68, 0.36],
        ]);
      }
    }
    for (let i = 2; i <= 10; i++) scene("Top " + i, [["Top2-10_config"], ["Rank" + i + "_config"]]);
    scene("Rank up", [
      ["Rank_Up_C"],
      ["Rank_Up_A"],
      ["Rank_Up_B", 0.24, 0.36, 0.4],
      ["Rank_Up_D", 0.74, 0.23, 0.3],
      ["Rank_cele_Star_blue", 0.83, 0.6, 0.25],
      ["Rank_cele_Star_pink", 0.2, 0.65, 0.2],
    ]);
    scene("Petal shower", [["a"], ["b_"], ["shine_", 0.5, 0.5, 0.7]]);
    scene(
      "Pool party",
      [["Floaty", 0.77, 0.67, 0.28], ["water", 0.5, 0.9], ["top", 0.5, 0.17], ["sunshine"]],
      true,
    );
    // Numbered sets often have an identical transparent first frame.
    const assets = pkg.assets.map((a) =>
      a.kind === "sequence"
        ? { ...a, ref: ["sequence", pkg.id, a.name, a.frames.length, a.preview].join("/") }
        : a,
    );
    return { ...pkg, assets: [...scenes, ...assets] };
  });
}

export function painter(scene) {
  const canvas = document.createElement("canvas");
  canvas.width = scene.width;
  canvas.height = scene.height;
  const ctx = canvas.getContext("2d");
  return (images) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    images.forEach((image, i) => {
      if (!image) return;
      const part = scene.parts[i];
      const w = part.width * canvas.width;
      const h = (w * image.height) / image.width;
      ctx.drawImage(image, part.x * canvas.width - w / 2, part.y * canvas.height - h / 2, w, h);
    });
    return canvas;
  };
}
