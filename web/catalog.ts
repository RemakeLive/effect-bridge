import type { GiftInfo } from "./index.js";

// The installer and the hosted loader use the same file names. Playback
// only receives local keys, never remote URLs from catalog rows.
interface InstalledGift extends GiftInfo {
  coins: number;
  packageId?: string;
  wide?: never;
  parts?: never;
  studio?: never;
  preview: string;
  ref: string;
  frames: string[];
  width?: number;
  height?: number;
  anchor?: number;
  offsetY?: number;
  screenFallback?: boolean;
  packedAlpha?: boolean;
  frameCount?: number;
  fps?: number;
}

export type LiveGift = InstalledGift &
  (
    | { giftType: 1; kind: "image" }
    | {
        giftType: 2;
        kind: "video";
        width: number;
        height: number;
        frameCount: number;
        fps: number;
        packedAlpha: true;
      }
    | {
        giftType: 4;
        kind: "sequence";
        width: number;
        anchor: number;
        offsetY: number;
        fps: number;
        screenFallback: true;
      }
    | { giftType: 4; kind: "model"; width: number; anchor: number; offsetY: number }
  );

export interface GiftPlacement {
  overlayWidth: number;
  overlayX?: number;
  overlayY?: number;
  overlayOpacity?: number;
  followFace?: number;
  faceAnchor?: number;
  heartMeFallback?: number;
  rotation?: number;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function identifier(value: unknown): string {
  if ((typeof value !== "string" && !integer(value)) || !/^[1-9]\d{0,19}$/.test(String(value)))
    throw Error("Invalid ID in gift catalog");
  return String(value);
}

export function parseGift(row: unknown): LiveGift {
  if (
    !record(row) ||
    typeof row.name !== "string" ||
    !integer(row.duration) ||
    !integer(row.diamond_count)
  )
    throw Error("Invalid gift metadata in catalog");
  const id = identifier(row.id);
  const primary = row.primary_effect_id;
  const common = {
    id,
    name: row.name,
    coins: row.diamond_count,
    duration: row.duration,
    ...(typeof row.md5 === "string" ? { packageId: row.md5 } : {}),
    effectId: primary == null || primary === 0 || primary === "0" ? null : identifier(primary),
    ref: "gift/" + id,
    preview: id + ".webp",
    frames: [id + ".webp"],
  };
  const sequence = row.sequence;
  if (sequence != null) {
    if (
      row.type !== 4 ||
      !record(sequence) ||
      !integer(sequence.frames) ||
      sequence.frames < 1 ||
      sequence.frames > 1000 ||
      typeof sequence.fps !== "number" ||
      !Number.isFinite(sequence.fps) ||
      sequence.fps <= 0
    )
      throw Error("Invalid gift sequence in catalog");
    return {
      ...common,
      kind: "sequence",
      giftType: 4,
      frames: Array.from(
        { length: sequence.frames },
        (_, i) => id + "/" + String(i).padStart(3, "0") + ".png",
      ),
      anchor: 2,
      width: 0.92,
      offsetY: -0.42,
      fps: sequence.fps,
      screenFallback: true,
    };
  }
  switch (row.type) {
    case 1:
      return { ...common, kind: "image", giftType: 1 };
    case 2:
      return {
        ...common,
        kind: "video",
        giftType: 2,
        frames: [id + ".mp4"],
        width: 1440,
        height: 1280,
        packedAlpha: true,
        frameCount: 116,
        fps: 30,
      };
    case 4:
      return { ...common, kind: "model", giftType: 4, anchor: 4, width: 3.5, offsetY: 0 };
    default:
      throw Error("Unsupported gift type in catalog");
  }
}

const defaultDirectory = "./live-gifts/";
export async function loadGifts(
  root: string | URL = new URL(defaultDirectory, import.meta.url),
): Promise<LiveGift[]> {
  const response = await fetch(new URL("catalog.json", root));
  if (response.status === 404) return [];
  if (!response.ok) throw Error("Loading the gift catalog failed (HTTP " + response.status + ").");
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) throw Error("Expected an array of installed gifts");
  return rows.map(parseGift);
}

export function giftPlacement(item: {
  giftType?: number;
  anchor?: number;
  screenFallback?: boolean;
  width?: number;
  offsetY?: number;
}): GiftPlacement {
  if (item.giftType === 1) return { overlayX: 0.1, overlayY: 0.78, overlayWidth: 0.13 };
  if (item.giftType === 2) return { overlayWidth: 1 };
  return {
    followFace: 1,
    faceAnchor: item.anchor ?? 1,
    ...(item.screenFallback ? { heartMeFallback: 1 } : {}),
    overlayX: 0.5,
    overlayY: 0.5 + (item.offsetY ?? 0),
    overlayWidth: item.width ?? 1,
    rotation: 0,
    overlayOpacity: 1,
  };
}
