import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import type { GiftEmitter } from "./index.js";

interface RelayGift {
  type: "gift";
  giftId: string;
  giftType?: number;
  primaryEffectId?: string;
  colorId?: string;
  colorEffectId?: string;
  duration?: number;
  giftEffect?: { prefabTemplateAssetId: string };
  giftAsset?: { md5?: string; videoResources: { md5: string }[] };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function hasItems(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

// Keep IDs as strings across the Node/browser boundary. The two signer
// SDKs use different casing and sometimes encode counters as strings too.
function decimal(value: unknown) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === "string" && /^[1-9]\d{0,19}$/.test(value)) return value;
}

function digest(value: unknown) {
  if (typeof value === "string" && /^[\da-f]{32}$/i.test(value)) return value.toLowerCase();
}

// Reconstruct a small payload from explicitly permitted primitives. Neither
// object spread nor serializing the original event would protect user data.
export function giftMessage(payload: unknown): RelayGift | null {
  const input = record(payload);
  const event = record(input.normalized ?? input);
  if (
    event?.type !== "gift" ||
    input.history ||
    input.isHistory ||
    input.is_history ||
    event.history ||
    event.isHistory ||
    event.is_history
  )
    return null;

  const giftId = decimal(event.giftId ?? event.gift_id);
  if (!giftId) return null;
  const out: RelayGift = { type: "gift", giftId };
  const effect = record(event.giftEffect ?? event.gift_effect);
  const bundle = record(event.assetBundle ?? event.asset_bundle);
  // Discard personalized compositions instead of playing the base gift.
  if (
    hasItems(effect.prefabAssetIds ?? effect.prefab_asset_ids) ||
    decimal(effect.prefabAssetIdCount ?? effect.prefab_asset_id_count) ||
    hasItems(bundle.prefabEffectIds ?? bundle.prefab_effect_ids) ||
    decimal(bundle.prefabEffectIdCount ?? bundle.prefab_effect_id_count)
  )
    return null;

  for (const [key, id] of [
    ["giftType", event.giftType ?? event.gift_type],
    ["primaryEffectId", event.primaryEffectId ?? event.primary_effect_id],
    ["colorId", event.colorId ?? event.color_id],
    ["colorEffectId", event.colorEffectId ?? event.color_effect_id],
    ["template", effect.prefabTemplateAssetId ?? effect.prefab_template_asset_id],
  ] as const) {
    if (id == null || id === "0" || id === 0) continue;
    const value = decimal(id);
    if (!value) return null;
    if (key === "template") out.giftEffect = { prefabTemplateAssetId: value };
    else if (key === "giftType") {
      if (!["1", "2", "4"].includes(value)) return null;
      out.giftType = Number(value);
    } else out[key] = value;
  }

  const asset = record(event.giftAsset ?? event.gift_asset);
  const duration =
    decimal(event.duration) ??
    decimal(asset.giftDuration ?? asset.gift_duration) ??
    decimal(event.displayDurationMs ?? event.display_duration_ms);
  if (duration) out.duration = Math.min(60000, Number(duration));

  const md5 = digest(asset.md5);
  const videos: unknown = asset.videoResources ?? asset.video_resources;
  const videoResources = Array.isArray(videos)
    ? videos
        .slice(0, 8)
        .map((v: unknown) => digest(record(v).md5))
        .filter((value) => value !== undefined)
        .map((md5) => ({ md5 }))
    : [];
  if (md5 || videoResources.length) out.giftAsset = { ...(md5 ? { md5 } : {}), videoResources };
  return out;
}

export function subscribe(gifts: GiftEmitter) {
  if (typeof gifts?.on !== "function" || typeof gifts?.off !== "function")
    throw new TypeError("gifts must support on('gift', handler) and off('gift', handler)");
  const token = randomBytes(32).toString("hex");
  const protocol = Buffer.from("gift." + token);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  function publish(input: unknown) {
    if (!sockets.clients.size) return;
    const event = giftMessage(input);
    if (!event) return;
    const message = JSON.stringify(event);
    for (const viewer of sockets.clients)
      if (viewer.readyState === 1 && !viewer.bufferedAmount) viewer.send(message);
  }
  gifts.on("gift", publish);
  return {
    token,
    get viewers() {
      return sockets.clients.size;
    },
    // The parent HTTP handler checks both Host and Origin before calling us.
    upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
      const offered = Buffer.from(req.headers["sec-websocket-protocol"] ?? "");
      if (offered.length !== protocol.length || !timingSafeEqual(offered, protocol))
        return socket.destroy();
      sockets.handleUpgrade(req, socket, head, (ws) => {
        ws.on("error", () => ws.terminate());
        ws.on("message", () => ws.close(1008, "Receive only"));
      });
    },
    close() {
      gifts.off("gift", publish);
      for (const viewer of sockets.clients) viewer.terminate();
      sockets.close();
    },
  };
}
