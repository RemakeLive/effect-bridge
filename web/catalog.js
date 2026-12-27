// Only verified gift records get gift IDs. Camera presets live in the Studio library.
export async function loadGifts(root = new URL("./live-gifts/", import.meta.url)) {
  const response = await fetch(new URL("catalog.json", root));
  if (response.status === 404) return [];
  if (!response.ok) throw Error("Loading the gift catalog failed (HTTP " + response.status + ").");
  return (await response.json()).map((row) => {
    const id = String(row.id);
    if (!/^[1-9]\d{0,19}$/.test(id)) throw Error("Invalid gift ID in catalog");
    if (
      row.sequence &&
      (!Number.isSafeInteger(row.sequence.frames) ||
        row.sequence.frames < 1 ||
        row.sequence.frames > 1000 ||
        !Number.isFinite(row.sequence.fps) ||
        row.sequence.fps <= 0)
    )
      throw Error("Invalid gift sequence in catalog");
    const video = row.type === 2;
    return {
      id,
      name: row.name,
      giftType: row.type,
      coins: row.diamond_count,
      duration: row.duration,
      packageId: row.md5,
      effectId: row.primary_effect_id ? String(row.primary_effect_id) : null,
      kind: row.sequence ? "sequence" : video ? "video" : row.type === 4 ? "model" : "image",
      ref: "gift/" + id,
      frames: row.sequence
        ? Array.from(
            { length: row.sequence.frames },
            (_, i) => id + "/" + String(i).padStart(3, "0") + ".png",
          )
        : [id + (video ? ".mp4" : ".webp")],
      preview: id + ".webp",
      ...(video ? { width: 1440, height: 1280, packedAlpha: true, frameCount: 116, fps: 30 } : {}),
      ...(row.sequence
        ? { anchor: 2, width: 0.92, offsetY: -0.42, fps: row.sequence.fps, screenFallback: true }
        : row.type === 4
          ? { anchor: 4, width: 3.5, offsetY: 0 }
          : {}),
    };
  });
}

export function giftPlacement(item) {
  if (item.giftType === 1) return { overlayX: 0.1, overlayY: 0.78, overlayWidth: 0.13 };
  if (item.giftType === 2) return { overlayWidth: 1 };
  return {
    followFace: 1,
    faceAnchor: item.anchor,
    ...(item.screenFallback ? { heartMeFallback: 1 } : {}),
    overlayX: 0.5,
    overlayY: 0.5 + item.offsetY,
    overlayWidth: item.width,
    rotation: 0,
    overlayOpacity: 1,
  };
}
