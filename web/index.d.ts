/** A video, image or canvas ready for drawing. The caller owns its lifetime. */
export type FrameSource = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

export type GiftSlot = "face" | "screen";

export interface EffectBridgeOptions {
  /** Defaults to replace. Parallel mode gives face and screen gifts independent lifetimes. */
  giftMode?: "replace" | "parallel";
  /** Trusted directory containing catalog.json and prepared gift media. */
  giftsBaseUrl?: string | URL;
  /** Trusted directory containing the MediaPipe JS runtime, wasm/ and models. */
  modelsBaseUrl?: string | URL;
  /** Optional initial location for effect_bridge_bg.wasm. Shared across instances. */
  wasmUrl?: string | URL;
  /** Background errors, e.g. a failed frame decode or emitter callback. */
  onError?: (error: unknown) => void;
}

export interface ComposerNode {
  key?: string;
  value?: string | number | boolean;
  effectPath?: string;
  effectId?: string | number;
  keyVal?: { key: string; val: string | number | boolean };
  [metadata: string]: unknown;
}

export interface FrameResult {
  status: "WebGL 2" | "Loading models" | "No face" | "Face tracked" | "Person mask";
  /** Number of landmarks detected for the current face. */
  landmarks: number;
  /** Estimated horizontal rotation in degrees. */
  yaw: number | null;
  /** Most recently selected active gift, including a gift waiting for a face. */
  giftId: string | null;
  /** Present in parallel mode. */
  giftIds?: Record<GiftSlot, string | null>;
}

export interface GiftInfo {
  id: string;
  effectId: string | null;
  giftType: number;
  name: string;
  /** Catalog duration in milliseconds. Video gifts end at their natural duration. */
  duration: number;
  kind: "image" | "sequence" | "video" | "model";
}

export interface GiftOptions {
  /** Override the catalog duration, in milliseconds. Face gifts run for at least 3 s. */
  duration?: number;
  /** Keep the preview until stopped or replaced. */
  loop?: boolean;
}

export interface GiftEmitter {
  on(event: "gift", handler: (payload: unknown) => void): unknown;
  off(event: "gift", handler: (payload: unknown) => void): unknown;
}

export interface EffectBridge {
  /** Replace all base composer controls and await any required tracking models. */
  apply(nodes: readonly ComposerNode[]): Promise<void>;
  /** Render one frame with a monotonic timestamp, in milliseconds. */
  render(source: FrameSource, time?: number): FrameResult;
  /** Upload a host-controlled texture, or clear its slot with null. */
  setTexture(
    name: "background" | "grade" | "foundation" | "clearSkin",
    source: TexImageSource | null,
  ): void;
  listGifts(): Promise<GiftInfo[]>;
  /** Returns false for unknown, superseded or cancelled selections. */
  playGift(id: number | string, options?: GiftOptions): Promise<boolean>;
  /** Accepts normalized tiktok-signer JSON or an envelope containing normalized. */
  playSignerGift(event: unknown): Promise<boolean>;
  /** Attach an existing emitter. Call the returned function to detach it. */
  bindSigner(emitter: GiftEmitter): () => void;
  /** Cancel all active and pending gifts, or one slot in parallel mode. */
  stopGift(slot?: GiftSlot): void;
  dispose(): void;
}

export function createEffectBridge(
  canvas: HTMLCanvasElement,
  options?: EffectBridgeOptions,
): Promise<EffectBridge>;
