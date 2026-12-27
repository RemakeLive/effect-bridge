import type { GiftEmitter } from "./index.js";

export interface GiftChoice {
  id: string;
  giftType?: number;
  effectId?: string | null;
  duration?: number;
  packageId?: string;
  studio?: readonly { effectId: string }[];
}

export interface SignerSelection {
  type: number;
  id: string;
  duration: number;
}

// The signer input is external JSON. Narrow each nested value before using it.
function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function hasIds(value: unknown): boolean {
  return value != null && (!Array.isArray(value) || value.length > 0);
}

// RemakeLive/tiktok-signer exports snake_case in Rust and camelCase in JS.
// Resource links and sender fields are never loaded or copied into the editor.
function decimal(value: unknown): string | undefined {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return;
  if (!["string", "number"].includes(typeof value)) return;
  if (/^[1-9]\d{0,19}$/.test(String(value))) return String(value);
}

export function resolveSignerGift(
  payload: unknown,
  choices: readonly GiftChoice[],
  giftBindings: Readonly<Record<string, string>> = {},
): SignerSelection | null {
  const input = record(payload);
  const event = record(input.normalized ?? input);
  if (
    event?.type !== "gift" ||
    [input, event].some((item) => item.history || item.isHistory || item.is_history)
  )
    return null;
  const type = event.giftType ?? event.gift_type;
  const asset = record(event.giftAsset ?? event.gift_asset);
  const effect = record(event.giftEffect ?? event.gift_effect);
  // Invalid explicit IDs must not silently turn a variant into the base gift.
  for (const value of [
    event.giftId ?? event.gift_id,
    event.primaryEffectId ?? event.primary_effect_id,
    event.colorId ?? event.color_id,
    event.colorEffectId ?? event.color_effect_id,
    effect.prefabTemplateAssetId ?? effect.prefab_template_asset_id,
  ]) {
    if (value != null && value !== 0 && value !== "0" && !decimal(value)) return null;
  }
  const color = decimal(event.colorEffectId ?? event.color_effect_id);
  const base = decimal(event.primaryEffectId ?? event.primary_effect_id);
  // Both signer decoders fall back to the primary effect if a requested
  // color is missing. No installed gift verifies a same-ID color mapping.
  if (decimal(event.colorId ?? event.color_id) && (!color || color === base)) return null;
  const primary = color ?? base;
  const template = decimal(effect.prefabTemplateAssetId ?? effect.prefab_template_asset_id);
  const giftId = decimal(event.giftId ?? event.gift_id);
  const prefabIds = effect.prefabAssetIds ?? effect.prefab_asset_ids;
  const bundle = record(event.assetBundle ?? event.asset_bundle);
  const bundleIds = bundle.prefabEffectIds ?? bundle.prefab_effect_ids;
  // A personalized prefab is a different composition. The local Heart Me
  // package contains only the standard sequence, never its extra assets.
  if (
    hasIds(prefabIds) ||
    Number(effect.prefabAssetIdCount ?? effect.prefab_asset_id_count) > 0 ||
    hasIds(bundleIds) ||
    Number(bundle.prefabEffectIdCount ?? bundle.prefab_effect_id_count) > 0
  )
    return null;
  // Only records from the LIVE catalog have gift IDs. Camera package IDs,
  // prefabs and gift IDs are separate namespaces, even if the digits match.
  let found = giftId ? choices.find((g) => g.giftType && g.id === giftId) : undefined;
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
      const variants = asset.videoResources ?? asset.video_resources;
      const hashes = [
        asset.md5,
        ...(Array.isArray(variants) ? variants.slice(0, 8).map((v: unknown) => record(v).md5) : []),
      ]
        .filter((md5): md5 is string => typeof md5 === "string" && /^[a-f0-9]{32}$/i.test(md5))
        .map((md5) => md5.toLowerCase());
      found = choices.find((g) => g.packageId && hashes.includes(g.packageId.toLowerCase()));
    }
  }
  if (!found && !primary && !template && giftId && Object.hasOwn(giftBindings, giftId))
    found = choices.find((g) => g.id === giftBindings[giftId]);
  if (!found) return null;
  const expected = found.giftType ?? 4;
  if (type != null && decimal(type) !== String(expected)) return null;
  const ms =
    decimal(event.duration) ??
    decimal(asset.giftDuration ?? asset.gift_duration) ??
    decimal(event.displayDurationMs ?? event.display_duration_ms);
  const duration = ms && Number.isSafeInteger(Number(ms)) ? Number(ms) : (found.duration ?? 5000);
  return { type: expected, id: found.id, duration };
}

// Accept the event emitter owned by a host or a browser-side relay. This
// adapter never opens a LIVE connection and never fetches URLs from events.
export function bindSigner(
  emitter: GiftEmitter,
  play: (event: unknown) => unknown,
  report: (error: unknown) => void,
): () => void {
  if (typeof emitter?.on !== "function" || typeof emitter?.off !== "function")
    throw Error("Expected an emitter with on/off methods.");
  const handler = (event: unknown) =>
    Promise.resolve()
      .then(() => play(event))
      .catch(report);
  emitter.on("gift", handler);
  return () => {
    emitter.off("gift", handler);
  };
}
