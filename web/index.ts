import { giftPlacement, loadGifts, type LiveGift, type GiftPlacement } from "./catalog.js";
import { createScene, type GiftModel, type GiftScene } from "./gift-model.js";
import { image, media, sequence } from "./media.js";
import { renderer } from "./renderer.js";
import { bindSigner, resolveSignerGift } from "./signer.js";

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
  /** Face tracker provider. Defaults to ONNX with MediaPipe fallback. */
  trackerProvider?: "onnx" | "mediapipe";
  /** Optional model loader for hosts that do not serve the vendor directory. */
  modelLoader?: (
    kind: "face" | "segment" | "detector" | "mesh" | "canonical",
  ) => Promise<Uint8Array>;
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

interface Playback {
  asset: LiveGift;
  placement: GiftPlacement & { overlayX: number; overlayY: number };
  request: number;
  start: number | null;
  duration: number;
  timed: boolean;
  frame?: ReturnType<typeof sequence>;
  last?: HTMLImageElement;
  model?: GiftModel;
  image?: HTMLImageElement;
  video?: HTMLVideoElement;
  close?: () => void;
}

interface Slot {
  texture: "sticker" | "screenGift";
  accepted: number;
  layer?: Playback | undefined;
  pending?: ((start: boolean) => void) | undefined;
  busy?: boolean;
}

type SelectGift = (
  choices: readonly LiveGift[],
) => { id: string; duration?: number | undefined } | null;

function directory(value: string | URL | undefined, fallback: string) {
  const url = value == null ? new URL(fallback, import.meta.url) : new URL(value, document.baseURI);
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.href;
}

/** Create one renderer for a dedicated WebGL 2 canvas. The host owns input and timing. */
export async function createEffectBridge(
  canvas: HTMLCanvasElement,
  options: EffectBridgeOptions = {},
): Promise<EffectBridge> {
  const mode = options.giftMode ?? "replace";
  if (mode !== "replace" && mode !== "parallel") throw RangeError("Invalid giftMode");
  const parallel = mode === "parallel";
  const primary: Slot = { texture: "sticker", accepted: 0 };
  const screen: Slot = { texture: "screenGift", accepted: 0 };
  const slots = parallel ? [primary, screen] : [primary];
  const giftsRoot = directory(options.giftsBaseUrl, "./live-gifts/");
  const modelsRoot = directory(options.modelsBaseUrl, "./vendor/mediapipe/");
  const onError = options.onError ?? console.error;
  let disposed = false;
  const report = (error: unknown) => {
    if (!disposed) onError(error);
  };
  const host = await renderer(canvas, report, {
    modelsBaseUrl: modelsRoot,
    wasmUrl: options.wasmUrl,
    trackerProvider: options.trackerProvider,
    modelLoader: options.modelLoader,
  });
  let catalog: Promise<LiveGift[]> | undefined;
  let scene: GiftScene | undefined;
  let nodes: readonly ComposerNode[] = [];
  let lastTime = -Infinity;
  const subscriptions = new Set<() => void>();

  function check() {
    if (disposed) throw Error("Effect Bridge has been disposed");
  }

  // Effects without gifts require neither the catalog nor the tracking runtime.
  function gifts() {
    check();
    catalog ??= loadGifts(giftsRoot).catch((error: unknown) => {
      catalog = undefined;
      throw error;
    });
    return catalog;
  }

  function configure(base: readonly ComposerNode[]) {
    const layer = primary.layer;
    if (!layer) {
      host.apply(base);
      return;
    }
    const controls = Object.entries(layer.placement).map(([key, value]) => ({
      effectPath: layer.asset.ref,
      key,
      value,
    }));
    host.apply([...base, ...controls]);
  }

  async function ready() {
    const error = await host.ready();
    if (error) throw error;
  }

  async function apply(input: readonly ComposerNode[]) {
    check();
    if (!Array.isArray(input)) throw TypeError("Expected an array of composer nodes");
    const next: readonly ComposerNode[] = structuredClone(input);
    configure(next);
    nodes = next;
    await ready();
  }

  // A slow image decode must never resurrect a stopped or superseded event.
  let ticket = 0;
  function clearLayer(slot: Slot) {
    if (!slot.layer) return;
    slot.layer.close?.();
    slot.layer = undefined;
    host.upload(slot.texture, null);
    if (slot === primary) configure(nodes);
  }

  function cancel(slot: Slot) {
    slot.accepted = ++ticket;
    slot.pending?.(false);
    slot.pending = undefined;
  }

  function stopGift(name?: GiftSlot) {
    check();
    if (name != null && (!parallel || !["face", "screen"].includes(name)))
      throw RangeError("Stopping one slot requires parallel mode and a face or screen slot");
    for (const slot of name == null ? slots : [name === "face" ? primary : screen]) {
      cancel(slot);
      clearLayer(slot);
    }
  }

  async function play(resolve: SelectGift, loop = false) {
    const request = ++ticket;
    const choices = await gifts();
    if (disposed) return false;
    const selection = resolve(choices);
    if (!selection) return false;
    const asset = choices.find((g) => g.id === selection.id);
    if (!asset) return false;
    const slot = parallel && asset.giftType !== 4 ? screen : primary;
    if (request < slot.accepted) return false;
    const ms = selection.duration ?? asset.duration;
    if (!Number.isSafeInteger(ms) || ms < 0) throw RangeError("Invalid gift duration in ms");
    slot.accepted = request;
    const current = () => !disposed && request === slot.accepted;
    const duration = asset.giftType === 4 ? Math.max(3000, ms) : ms;
    // In parallel mode, keep one decode and at most one waiting selection
    // per slot. Ignore a timed request that spent its lifetime in the queue.
    if (parallel && slot.busy) {
      const queuedAt = lastTime;
      slot.pending?.(false);
      const start = await new Promise<boolean>((resume) => {
        slot.pending = resume;
      });
      const ttl = asset.kind === "video" ? (asset.frameCount * 1000) / asset.fps : duration;
      if (
        !start ||
        !current() ||
        (!loop && Number.isFinite(queuedAt) && lastTime - queuedAt >= ttl)
      )
        return false;
    }
    slot.busy = parallel;
    const placement = {
      followFace: 0,
      heartMeFallback: 0,
      rotation: 0,
      overlayX: 0.5,
      overlayY: 0.5,
      overlayOpacity: 1,
      ...giftPlacement(asset),
    };
    const next: Playback = {
      asset,
      timed: !loop,
      start: null,
      request,
      duration,
      placement,
    };
    try {
      if (asset.kind === "model") {
        scene ??= createScene(giftsRoot);
        next.model = await scene.model(asset.id);
      } else if (asset.kind === "sequence") {
        // Resolve playback only after at least one usable frame was decoded.
        const first = await image(giftsRoot + asset.frames[0]);
        if (!current()) return false;
        next.frame = sequence(
          asset,
          (error) => {
            if (slot.layer === next) report(error);
          },
          giftsRoot,
          first,
        );
        next.frame(0, asset.fps);
      } else if (asset.kind === "video") {
        const { el, close } = await media(giftsRoot + asset.frames[0], true);
        next.video = el;
        next.close = close;
        el.pause();
        el.currentTime = 0;
        el.loop = loop;
      } else {
        next.image = await image(giftsRoot + asset.frames[0]);
      }
      if (!current()) {
        next.close?.();
        return false;
      }
      slot.layer?.close?.();
      slot.layer = next;
      host.upload(slot.texture, next.image);
      if (slot === primary) {
        configure(nodes);
        if (next.timed && asset.giftType === 4)
          host.engine.gift(JSON.stringify({ type: 4, path: asset.ref, duration: ms }));
        await ready();
      }
      return slot.layer === next && current();
    } catch (error) {
      if (slot.layer === next) clearLayer(slot);
      else next.close?.();
      if (!current()) return false;
      throw error;
    } finally {
      slot.busy = false;
      slot.pending?.(true);
      slot.pending = undefined;
    }
  }

  function playGift(id: string | number, { duration, loop }: GiftOptions = {}) {
    return play(() => ({ id: String(id), duration }), loop);
  }

  function playSignerGift(event: unknown) {
    return play((choices) => resolveSignerGift(event, choices));
  }

  function subscribe(emitter: GiftEmitter) {
    check();
    const off = bindSigner(
      emitter,
      (event) => subscriptions.has(unbind) && playSignerGift(event),
      report,
    );
    function unbind() {
      if (subscriptions.delete(unbind)) off();
    }
    subscriptions.add(unbind);
    return unbind;
  }

  function expired(layer: Playback | undefined, time: number) {
    if (!layer?.timed || layer.start == null) return false;
    if (layer.asset.giftType === 4) return host.engine.expired(time);
    if (layer.video) return layer.video.ended;
    return time - layer.start >= layer.duration;
  }

  function update(slot: Slot, time: number) {
    const layer = slot.layer;
    if (expired(layer, time)) return clearLayer(slot);
    if (layer?.frame && layer.asset.kind === "sequence") {
      const frame = layer.frame((time - (layer.start ?? time)) / 1000, layer.asset.fps);
      if (frame && frame !== layer.last) {
        host.upload(slot.texture, frame);
        layer.last = frame;
      }
    } else if (layer?.video) {
      if (layer.start == null)
        layer.video.play().catch((error: unknown) => {
          if (slot.layer === layer) report(error);
        });
      if (layer.video.readyState >= 2) host.upload(slot.texture, layer.video);
    }
  }

  function render(source: FrameSource, time = performance.now()): FrameResult {
    check();
    if (!Number.isFinite(time) || time < 0 || time < lastTime)
      throw RangeError("Expected a monotonic timestamp in milliseconds");
    lastTime = time;
    for (const slot of slots) update(slot, time);
    const layer = primary.layer;
    const top = screen.layer;
    const status = host.draw(source, time, layer, top);
    const landmarks = host.getLandmarks().length;
    if (
      layer &&
      layer.start == null &&
      status !== "Loading models" &&
      (!layer.model || landmarks) &&
      (!layer.frame || layer.last)
    ) {
      layer.start = time;
      if (layer.timed && layer.asset.giftType === 4) host.engine.expired(time);
    }
    if (top) top.start ??= time;
    const latest = !layer || (top && top.request > layer.request) ? top : layer;
    const result: FrameResult = {
      status,
      landmarks,
      yaw: host.getYaw(),
      giftId: latest?.asset.id ?? null,
    };
    if (parallel)
      result.giftIds = {
        face: layer?.asset.id ?? null,
        screen: top?.asset.id ?? null,
      };
    return result;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const unbind of subscriptions) unbind();
    for (const slot of slots) {
      cancel(slot);
      slot.layer?.close?.();
      slot.layer = undefined;
    }
    scene?.close();
    host.close();
  }

  return {
    apply,
    render,
    setTexture(name, source) {
      check();
      if (!["background", "grade", "foundation", "clearSkin"].includes(name))
        throw TypeError("Unsupported texture slot");
      host.upload(name, source);
    },
    async listGifts() {
      return (await gifts()).map(({ id, effectId, giftType, name, duration, kind }) => ({
        id,
        effectId,
        giftType,
        name,
        duration,
        kind,
      }));
    },
    playGift,
    playSignerGift,
    bindSigner: subscribe,
    stopGift,
    dispose,
  };
}
