// RemakeLive/tiktok-signer exports snake_case in Rust and camelCase in JS.
// Resource links and sender fields are never loaded or copied into the editor.
function decimal(value) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return;
  if (!["string", "number"].includes(typeof value)) return;
  if (/^[1-9]\d{0,19}$/.test(String(value))) return String(value);
}

export function resolveSignerGift(input, choices, giftBindings = {}) {
  const event = input?.normalized ?? input;
  if (
    event?.type !== "gift" ||
    [input, event].some((item) => item.history || item.isHistory || item.is_history)
  )
    return null;
  const type = event.giftType ?? event.gift_type;
  const asset = event.giftAsset ?? event.gift_asset;
  const effect = event.giftEffect ?? event.gift_effect;
  // Invalid explicit IDs must not silently turn a variant into the base gift.
  for (const value of [
    event.giftId ?? event.gift_id,
    event.primaryEffectId ?? event.primary_effect_id,
    event.colorEffectId ?? event.color_effect_id,
    effect?.prefabTemplateAssetId ?? effect?.prefab_template_asset_id,
  ]) {
    if (value != null && value !== 0 && value !== "0" && !decimal(value)) return null;
  }
  const color = decimal(event.colorEffectId ?? event.color_effect_id);
  const primary = color ?? decimal(event.primaryEffectId ?? event.primary_effect_id);
  const template = decimal(effect?.prefabTemplateAssetId ?? effect?.prefab_template_asset_id);
  const giftId = decimal(event.giftId ?? event.gift_id);
  const prefabIds = effect?.prefabAssetIds ?? effect?.prefab_asset_ids;
  const bundle = event.assetBundle ?? event.asset_bundle;
  const bundleIds = bundle?.prefabEffectIds ?? bundle?.prefab_effect_ids;
  // A personalized prefab is a different composition. The local Heart Me
  // package contains only the standard sequence, never its extra assets.
  if (
    prefabIds?.length ||
    Number(effect?.prefabAssetIdCount ?? effect?.prefab_asset_id_count) > 0 ||
    bundleIds?.length ||
    Number(bundle?.prefabEffectIdCount ?? bundle?.prefab_effect_id_count) > 0
  )
    return null;
  // Only records from the LIVE catalog have gift IDs. Camera package IDs,
  // prefabs and gift IDs are separate namespaces, even if the digits match.
  let found = giftId && choices.find((g) => g.giftType && g.id === giftId);
  if (
    found &&
    ((primary && primary !== found.effectId) || (template && template !== found.effectId))
  )
    return null;
  if (!found && type != null) {
    const id = template ?? primary;
    if (id)
      found = choices.find(
        (g) => g.effectId === id || g.studio?.some((row) => row.effectId === id),
      );
    if (!found && !primary && !template) {
      const variants = asset?.videoResources ?? asset?.video_resources;
      const hashes = [
        asset?.md5,
        ...(Array.isArray(variants) ? variants.slice(0, 8).map((v) => v?.md5) : []),
      ]
        .filter((md5) => typeof md5 === "string" && /^[a-f0-9]{32}$/i.test(md5))
        .map((md5) => md5.toLowerCase());
      found = choices.find((g) => hashes.includes(g.packageId?.toLowerCase()));
    }
  }
  if (!found && !primary && !template && giftId && Object.hasOwn(giftBindings, giftId))
    found = choices.find((g) => g.id === giftBindings[giftId]);
  if (!found) return null;
  const expected = found.giftType ?? 4;
  if (type != null && decimal(type) !== String(expected)) return null;
  const ms =
    decimal(event.duration) ??
    decimal(asset?.giftDuration ?? asset?.gift_duration) ??
    decimal(event.displayDurationMs ?? event.display_duration_ms);
  const duration = ms && Number.isSafeInteger(Number(ms)) ? Number(ms) : (found.duration ?? 5000);
  return { type: expected, id: found.id, duration };
}

// Accept the event emitter owned by a host or a browser-side relay. This
// adapter never opens a LIVE connection and never fetches URLs from events.
export function bindSigner(emitter, play, report) {
  if (typeof emitter?.on !== "function" || typeof emitter?.off !== "function")
    throw Error("Expected an emitter with on/off methods.");
  const handler = (event) =>
    Promise.resolve()
      .then(() => play(event))
      .catch(report);
  emitter.on("gift", handler);
  return () => emitter.off("gift", handler);
}
