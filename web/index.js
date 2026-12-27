import { giftPlacement, loadGifts } from "./catalog.js";
import { createScene } from "./gift-model.js";
import { image, media, sequence } from "./media.js";
import { renderer } from "./renderer.js";
import { bindSigner, resolveSignerGift } from "./signer.js";

function directory(value, fallback) {
  const url = value == null ? new URL(fallback, import.meta.url) : new URL(value, document.baseURI);
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.href;
}

/** Create one renderer for a dedicated WebGL 2 canvas. The host owns input and timing. */
export async function createEffectBridge(canvas, options = {}) {
  const mode = options.giftMode ?? "replace";
  if (mode !== "replace" && mode !== "parallel") throw RangeError("Invalid giftMode");
  const parallel = mode === "parallel";
  const primary = { texture: "sticker", accepted: 0 };
  const screen = { texture: "screenGift", accepted: 0 };
  const slots = parallel ? [primary, screen] : [primary];
  const giftsRoot = directory(options.giftsBaseUrl, "./live-gifts/");
  const modelsRoot = directory(options.modelsBaseUrl, "./vendor/mediapipe/");
  const onError = options.onError ?? console.error;
  let disposed = false;
  const report = (error) => {
    if (!disposed) onError(error);
  };
  const host = await renderer(canvas, report, {
    modelsBaseUrl: modelsRoot,
    wasmUrl: options.wasmUrl,
  });
  let catalog, scene;
  let nodes = [];
  let lastTime = -Infinity;
  const subscriptions = new Set();

  function check() {
    if (disposed) throw Error("Effect Bridge has been disposed");
  }

  // Effects without gifts require neither the catalog nor the tracking runtime.
  function gifts() {
    check();
    catalog ??= loadGifts(giftsRoot).catch((error) => {
      catalog = undefined;
      throw error;
    });
    return catalog;
  }

  function configure(base) {
    const layer = primary.layer;
    if (!layer) return host.apply(base);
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

  async function apply(input) {
    check();
    if (!Array.isArray(input)) throw TypeError("Expected an array of composer nodes");
    const next = structuredClone(input);
    configure(next);
    nodes = next;
    await ready();
  }

  // A slow image decode must never resurrect a stopped or superseded event.
  let ticket = 0;
  function clearLayer(slot) {
    if (!slot.layer) return;
    slot.layer.close?.();
    slot.layer = undefined;
    host.upload(slot.texture, null);
    if (slot === primary) configure(nodes);
  }

  function cancel(slot) {
    slot.accepted = ++ticket;
    slot.pending?.(false);
    slot.pending = undefined;
  }

  function stopGift(name) {
    check();
    if (name != null && (!parallel || !["face", "screen"].includes(name)))
      throw RangeError("Stopping one slot requires parallel mode and a face or screen slot");
    for (const slot of name == null ? slots : [name === "face" ? primary : screen]) {
      cancel(slot);
      clearLayer(slot);
    }
  }

  async function play(resolve, loop = false) {
    const request = ++ticket;
    const choices = await gifts();
    if (disposed) return false;
    const selection = resolve(choices);
    const asset = selection && choices.find((g) => g.id === selection.id);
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
      const start = await new Promise((resolve) => (slot.pending = resolve));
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
    const next = {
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
      } else {
        const video = asset.kind === "video";
        Object.assign(next, await media(giftsRoot + asset.frames[0], video));
        if (video) {
          next.el.pause();
          next.el.currentTime = 0;
          next.el.loop = loop;
        }
      }
      if (!current()) {
        next.close?.();
        return false;
      }
      slot.layer?.close?.();
      slot.layer = next;
      host.upload(slot.texture, asset.kind === "image" ? next.el : null);
      if (slot === primary) {
        configure(nodes);
        if (next.timed && asset.giftType === 4)
          host.engine.gift(JSON.stringify({ type: 4, path: asset.ref, duration: ms }));
        await ready();
      }
      return slot.layer === next && current();
    } catch (error) {
      if (slot.layer === next) clearLayer(slot);
      if (!current()) return false;
      throw error;
    } finally {
      slot.busy = false;
      slot.pending?.(true);
      slot.pending = undefined;
    }
  }

  function playGift(id, { duration, loop } = {}) {
    return play(() => ({ id: String(id), duration }), loop);
  }

  function playSignerGift(event) {
    return play((choices) => resolveSignerGift(event, choices));
  }

  function subscribe(emitter) {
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

  function expired(layer, time) {
    if (!layer?.timed || layer.start == null) return false;
    if (layer.asset.giftType === 4) return host.engine.expired(time);
    if (layer.asset.kind === "video") return layer.el.ended;
    return time - layer.start >= layer.duration;
  }

  function update(slot, time) {
    const layer = slot.layer;
    if (expired(layer, time)) return clearLayer(slot);
    if (layer?.frame) {
      const frame = layer.frame((time - (layer.start ?? time)) / 1000, layer.asset.fps);
      if (frame && frame !== layer.last) {
        host.upload(slot.texture, frame);
        layer.last = frame;
      }
    } else if (layer?.asset.kind === "video") {
      if (layer.start == null)
        layer.el.play().catch((error) => {
          if (slot.layer === layer) report(error);
        });
      if (layer.el.readyState >= 2) host.upload(slot.texture, layer.el);
    }
  }

  function render(source, time = performance.now()) {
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
    const latest = !layer || top?.request > layer.request ? top : layer;
    const result = { status, landmarks, yaw: host.getYaw(), giftId: latest?.asset.id ?? null };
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
