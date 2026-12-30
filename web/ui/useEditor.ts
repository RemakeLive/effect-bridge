import {
  computed,
  onMounted,
  onBeforeUnmount,
  reactive,
  shallowReactive,
  useTemplateRef,
} from "vue";
import { bindSigner, resolveSignerGift } from "../signer.ts";
import { loadGifts, studioPlacements, giftPlacement, meshPreview } from "../gifts.ts";
import type { LiveGift } from "../catalog.ts";
import type { createHostedGifts } from "./hosted-gifts.ts";
import { createScene, giftModel, type GiftModel } from "../gift-model.ts";
import {
  withScenes,
  painter,
  type Parameters,
  type StudioPackage,
  type StudioAsset,
  type Asset,
} from "../scenes.ts";
import { renderer, type Renderer, type TextureSlot } from "../renderer.ts";
import { hosted, loadHostedModel } from "./pages.ts";
import { demo } from "../demo.ts";
import { createVillageStory, villageDuration } from "../village-story.ts";
import {
  assetUrl as url,
  media,
  image,
  pick,
  sequence,
  publish,
  recording,
  download,
  type Media,
} from "../media.ts";
import { tabs, foundationKeys, type Params, type Tab, type Control } from "../controls.ts";

type Source = "village" | "demo" | "portrait" | "motion" | "file" | "camera";
type Frame = HTMLImageElement | HTMLCanvasElement;
interface EditorLayer {
  name: string;
  asset: Asset | null;
  el?: Media["el"];
  close?(): void;
  model?: GiftModel;
  frame?: (seconds: number, fps: number) => Frame | null | undefined;
  frozenFrame?: number | null;
  duration?: number;
}
interface Grade {
  name: string;
  frames?: string[];
  ref?: string;
}
interface Filter {
  asset: StudioAsset | null;
  img?: HTMLImageElement;
}

const selectMedia = "image/*,video/*";
const supported = new Set([
  ...Object.values(tabs)
    .flat()
    .filter(Array.isArray)
    .map((row) => row[0]),
  "faceAnchor",
  "heartMeFallback",
  "chroma_key_u",
  "chroma_key_v",
]);
function formatTime(s: number) {
  return [Math.floor(s / 60), Math.floor(s % 60)].map((x) => String(x).padStart(2, "0")).join(":");
}

export function useEditor(preloads?: ReturnType<typeof createHostedGifts>) {
  let village: ReturnType<typeof createVillageStory> | undefined;
  let capScene: ReturnType<typeof createScene> | undefined;
  const output = useTemplateRef<HTMLCanvasElement>("output");
  const landmarks = useTemplateRef<HTMLCanvasElement>("landmarks");
  const library = useTemplateRef<{ show(): void; close(): void }>("library");
  const connectDialog = useTemplateRef<HTMLDialogElement>("connectDialog");
  const panel = useTemplateRef<HTMLElement>("panel");
  const params = reactive<Params>(Object.create(null));
  // Keep WebGL, image caches and decoded media outside Vue's reactive graph.
  const state = shallowReactive({
    ready: false,
    tab: "Adjust" as Tab,
    source: "demo" as Source,
    status: "Starting…",
    notice: "",
    size: "1280 × 720",
    paused: false,
    canSeek: false,
    canPlay: true,
    duration: 1,
    seek: 0,
    time: "00:00",
    yaw: null as number | null,
    liveStatus: "",
    gifts: [] as LiveGift[],
    packages: [] as StudioPackage[],
    custom: null as Parameters | null,
    layerName: "",
    gift: null as LiveGift | null,
    timed: false,
    timerStatus: "",
    frame: 0,
    frozen: false,
    grade: null as Grade | null,
    filters: [] as Filter[],
    background: false,
    recording: false,
    outputUrl: "",
    clients: 0,
    copied: false,
  });
  const controls = computed<Control[]>(() => {
    const { tab, custom, gift } = state;
    if (tab === "Custom")
      return custom?.params.map((p) => [p.key, p.key, p.min, p.max, p.default] as Control) ?? [];
    if (tab === "Gifts") {
      const items: Control[] = [];
      if (state.layerName) {
        if (gift?.giftType !== 2)
          items.push(["seconds", "Gift duration (s)", gift?.giftType === 1 ? 1 : 3, 60, 5]);
        items.push(
          ["overlayWidth", "Width", 0.01, 5, 1],
          ["overlayY", "Vertical", -1, 2, 0.5],
          ["overlayOnly", "Transparent layer only", true],
        );
      }
      items.push(["showMesh", "Landmarks · preview only", true]);
      return items;
    }
    if (hosted && tab === "Adjust" && !state.grade)
      return tabs.Adjust.filter((row) => typeof row === "string" || row[0] !== "lut");
    if (hosted && tab === "Face")
      return tabs.Face.filter((row) =>
        typeof row === "string" ? row !== "Foundation" : !foundationKeys.includes(row[0]),
      );
    if (tab === "Layer" && gift)
      return tabs.Layer.filter((row) => !["followFace", "seconds", "fps"].includes(row[0]));
    return tabs[tab];
  });
  let canvas: HTMLCanvasElement, mesh: ReturnType<typeof meshPreview>, rendererHost: Renderer;
  let choices: (LiveGift | ReturnType<typeof studioPlacements>[number])[] = [],
    assets: Asset[] = [],
    layer: EditorLayer | null = null,
    background: Media | null = null,
    source: Media | undefined,
    recorder: MediaRecorder | null = null,
    relay: ReturnType<typeof publish> | null = null;
  let layerVersion = 0,
    backgroundVersion = 0,
    sourceVersion = 0,
    timerStarted = false,
    timed = false,
    elapsed = 0,
    last = 0,
    layerStart = 0,
    previousFrame: Frame | null = null,
    previousFoundation: number | undefined;
  let disposed = false,
    raf = 0,
    interval = 0,
    disconnectGifts: (() => void) | undefined;
  const report = (e: unknown) => {
    state.notice = e instanceof Error ? e.message : String(e);
  };
  function run<T extends unknown[]>(fn: (...args: T) => unknown) {
    return (...args: T) =>
      Promise.resolve()
        .then(() => fn(...args))
        .catch(report);
  }
  // Remember the last explicitly previewed gift so reopening the editor (or
  // enabling face tracking) never falls back to the bare original video.
  // Timed LIVE/API events do not overwrite it, and expiry does not clear it;
  // only the explicit Remove/Clear buttons forget it (clearLayer).
  const giftStorageKey = "effect-bridge:selected-gift";
  function savedGiftId(): string | null {
    try {
      return localStorage.getItem(giftStorageKey);
    } catch {
      return null;
    }
  }
  function saveGiftId(id?: string) {
    try {
      if (id) localStorage.setItem(giftStorageKey, id);
      else localStorage.removeItem(giftStorageKey);
    } catch {
      return;
    }
  }
  function ensureGift() {
    if (disposed || layer) return;
    const item =
      choices.find((c) => c.id === savedGiftId()) ??
      choices.find((c) => c.id === "6104") ??
      choices.find((c) => c.giftType === 4);
    if (item?.id) void playGift({ id: item.id }, true).catch(report);
  }
  function show(name: Tab = state.tab) {
    if (state.tab !== name) panel.value?.scrollTo(0, 0);
    state.tab = name;
    state.layerName = layer?.name ?? "";
    state.gift = layer?.asset?.giftType ? layer.asset : null;
    state.timed = timed;
    state.frozen = layer?.frozenFrame != null;
    state.background = !!background;
  }
  function warnUnknown(keys: string[]) {
    const missing = keys.filter((key) => !supported.has(key));
    if (missing.length) report("Unsupported composer keys: " + missing.join(", "));
  }
  const video = () => (source?.el instanceof HTMLVideoElement ? source.el : null);
  function uploadLut(name: TextureSlot, img: HTMLImageElement | null) {
    if (
      img &&
      (img.naturalWidth !== img.naturalHeight ||
        Math.round(Math.cbrt(img.naturalWidth)) ** 3 !== img.naturalWidth ||
        img.naturalWidth < 8)
    )
      throw Error("Use a square tiled PNG LUT, for example 512 × 512.");
    rendererHost.upload(name, img);
  }
  function apply() {
    const nodes = Object.entries(params).map(([key, value]) => ({ key, value }));

    const index = rendererHost.apply(nodes);
    if (index !== previousFoundation) {
      previousFoundation = index;
      uploadLut("foundation", null);
      if (index) {
        const asset = assets.find((a) => a.name === "foundation0" + index + "_filter");
        if (asset)
          image(url(asset))
            .then((img) => {
              if (!disposed && previousFoundation === index) uploadLut("foundation", img);
            })
            .catch(report);
        else report("Import the Studio foundation filters to use these tones.");
      }
    }
  }
  function setParam(key: string, n: number) {
    params[key] = n;
    if (key === "showMesh" && n) params.trackFace = 1;
    if (key === "trackFace" && !n) params.showMesh = 0;
    if (n && (key === "trackFace" || key === "showMesh")) ensureGift();
    if (key === "followFace" && !n) timed = false;
    if (["showMesh", "trackFace", "followFace"].includes(key)) show();
    if (foundationKeys.includes(key) && n > 0) {
      for (const other of foundationKeys)
        if (other !== key) {
          params[other] = 0;
        }
    }
    if (key.startsWith("chroma_key_") && "rgb".includes(key.slice(-1))) {
      delete params.chroma_key_u;
      delete params.chroma_key_v;
    }
    apply();
  }

  // Camera gifts start on detection, tray gifts on display, and the packed
  // AlphaPlayer clip ends on the last video frame regardless of event duration.
  function startTimer(duration: number) {
    if (!layer) throw Error("Select a layer first.");
    const type = layer.asset?.giftType ?? 4;
    params.followFace = Number(type === 4);
    if (type === 4)
      rendererHost.engine.gift(
        JSON.stringify({ type, path: layer.name, duration: Math.round(duration) }),
      );
    layer.frozenFrame = null;
    timerStarted = type !== 4;
    timed = true;
    layer.duration = type === 4 ? Math.max(3000, duration) : duration;
    layerStart = performance.now();
    if (layer.el instanceof HTMLVideoElement) {
      layer.el.loop = type !== 2;
      layer.el.currentTime = 0;
      layer.el.play().catch(report);
    }
    apply();
    show();
  }

  async function playSignerGift(
    input: unknown,
    bindings?: Readonly<Record<string, string>>,
  ): Promise<boolean> {
    const gift = resolveSignerGift(input, choices, bindings);
    return gift ? playGift(gift) : false;
  }

  // Only an explicit host session receives LIVE events. The OBS URL has its own
  // separate capability and never receives the gift channel's token or payload.
  function listenForGifts() {
    const token = new URLSearchParams(location.hash.slice(1)).get("gifts");
    if (
      !/^[a-f0-9]{64}$/.test(token ?? "") ||
      location.hostname !== "127.0.0.1" ||
      location.protocol !== "http:"
    )
      return;
    const socket = new WebSocket("ws://" + location.host + "/gifts", "gift." + token);
    state.liveStatus = "Connecting gifts…";
    socket.onopen = () => {
      state.liveStatus = "Gifts connected";
      if (!state.gifts.length)
        report("No installed gifts. Run bun run gifts and reload this page.");
    };
    socket.onmessage = run(async ({ data }: MessageEvent<string>) => {
      if (!(await playSignerGift(JSON.parse(data))))
        report("Skipped a gift with no compatible local effect.");
    });
    socket.onclose = () => {
      state.liveStatus = "Gifts disconnected";
      report("The local gift relay closed. Reopen the editor link from the host to reconnect.");
    };

    disconnectGifts = () => {
      socket.onclose = null;
      socket.close();
    };
  }
  async function playGift(event: unknown, preview = false): Promise<boolean> {
    if (disposed || typeof event !== "object" || event === null) return false;
    const input = event as Record<string, unknown>;
    if (input?.type === "gift" || input?.normalized) return playSignerGift(input);
    const { type, id, effectId, path } = input;
    const key = String(path ?? effectId ?? id);
    const gift =
      choices.find(
        (a) =>
          (effectId == null && a.id === key) ||
          a.effectId === key ||
          a.studio?.some((x) => x.effectId === key) ||
          (a.ref ?? a.frames[0]) === key,
      ) ?? assets.find((a) => a.kind !== "lut" && (a.ref ?? a.frames[0]) === key);
    if (!gift) throw Error("Unknown gift or camera effect: " + key);
    if (type != null && Number(type) !== (gift.giftType ?? 4)) return false;
    const duration = input.duration ?? gift.duration ?? 5000;
    if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0)
      throw Error("Invalid gift duration in ms");
    if (preview && !hosted && !source && !recorder && !relay) {
      const selected = new URLSearchParams(location.search).get("source");
      await change(selected === "portrait" ? "portrait" : "motion");
    }
    if (disposed || !(await setLayer(gift, null, false, "Gifts"))) return false;
    if (preview) saveGiftId(gift.id);
    if (!gift.anchor && !gift.giftType) {
      params.followFace = 1;
      params.faceAnchor = 2;
      params.overlayWidth = 1;
      params.overlayY = 0.05;
    }
    if (!preview) startTimer(duration);
    return true;
  }

  function seekAnimation(frame: number | null) {
    if (!layer?.asset?.fps || timed) return;
    state.frozen = frame !== null;
    if (frame !== null) state.frame = frame;
    const fps = layer.asset.fps;
    if (layer.el instanceof HTMLVideoElement) {
      if (frame === null) layer.el.play().catch(report);
      else {
        layer.el.pause();
        layer.el.currentTime = (frame + 0.5) / fps;
      }
    } else if (frame === null)
      layerStart = performance.now() - (1000 * (layer.frozenFrame ?? 0)) / fps;
    layer.frozenFrame = frame;
  }

  function toggleTimer() {
    if (!layer) return;
    if (timed) {
      timed = false;
      if (layer.el instanceof HTMLVideoElement) layer.el.loop = true;
      show();
    } else startTimer((params.seconds ?? 5) * 1000);
  }
  function replay() {
    pick(
      ".json",
      run(async (file: File) => {
        if (file.size > 4194304)
          throw Error("Select a single normalized gift event (up to 4 MiB).");
        const input = JSON.parse(await file.text());
        if (!(await playSignerGift(input)))
          throw Error(
            "No matching local gift. Check the ID, type and variant. Custom prefab bundles are unsupported.",
          );
        state.notice = "";
      }),
    );
  }
  function openBackground() {
    pick(
      selectMedia,
      run(async (file: File) => {
        const version = ++backgroundVersion;
        const bg = await media(file, file.type.startsWith("video"));
        if (disposed || version !== backgroundVersion) {
          bg.close();
          return;
        }
        background?.close();
        background = bg;
        rendererHost.upload("background", bg.el);
        setParam("virtual_background", 1);
        show();
      }),
    );
  }
  function clearBackground() {
    removeBackground();
    apply();
    show();
  }
  function useParams(pkg: Parameters) {
    state.custom = pkg;
    for (const { key, default: value } of pkg.params) {
      if (key === "chroma_key_u" || key === "chroma_key_v") {
        delete params[key];
        continue;
      }
      if (key === "chroma_key_g" && value === 0) {
        params[key] = 255;
        continue;
      }
      params[key] = value;
    }
    warnUnknown(pkg.params.map((x) => x.key));
    apply();
    show("Custom");
    library.value?.close();
  }

  function clearLayer() {
    saveGiftId();
    removeLayer();
  }
  function removeLayer() {
    ++layerVersion;
    layer?.close?.();
    layer = null;
    timed = false;
    previousFrame = null;
    rendererHost.upload("sticker", null);
    delete params.followFace;
    delete params.faceAnchor;
    delete params.heartMeFallback;
    if (hosted) delete params.overlayOnly;
    apply();
    show(hosted && state.tab === "Gifts" ? "Adjust" : state.tab);
  }
  function removeBackground() {
    ++backgroundVersion;
    background?.close();
    background = null;
    rendererHost.upload("background", null);
    delete params.virtual_background;
  }
  async function setLayer(
    asset: Asset | null,
    file?: File | null,
    restore = false,
    panelName: Tab = "Layer",
  ) {
    let next: Omit<EditorLayer, "asset" | "name">;
    const version = ++layerVersion;
    const files = preloads && asset?.giftType ? await preloads.prepare(asset.id) : null;
    if (disposed || version !== layerVersion) return false;
    if (asset?.kind === "model") {
      if (files) {
        capScene ??= createScene(undefined, (name) => files[name]);
        next = { model: await capScene.model(asset.id) };
      } else next = { model: await giftModel(asset.id) };
    } else if (asset?.kind === "scene") {
      const parts = asset.parts!.map((part) => sequence(part.asset, report));
      const paint = painter(asset);
      next = {
        frame: (seconds, fps) => {
          const images = parts.map((part) => part(seconds, fps));
          return images.every((x) => !!x) ? paint(images) : null;
        },
      };
    } else if (asset?.kind === "sequence") {
      // A verified Blob URL is absolute. Keep the preset reference on the source asset.
      const frames = files ? asset.frames.map((path) => files[path]) : asset.frames;
      next = { frame: sequence({ ...asset, frames }, report, files ? location.href : undefined) };
    } else
      next = await media(
        file || (files ? files[asset!.frames[0]] : url(asset!)),
        file ? file.type.startsWith("video") : asset!.kind === "video",
      );
    if (disposed || version !== layerVersion) {
      next.close?.();
      return false;
    }
    layer?.close?.();
    layer = { ...next, asset, name: asset?.name ?? file!.name };
    previousFrame = null;
    state.frame = 0;
    timed = false;
    layerStart = performance.now();
    rendererHost.upload("sticker", layer.el);
    if (!restore) {
      delete params.heartMeFallback;
      const hat = asset?.name === "hat";
      Object.assign(params, {
        faceAnchor: 1,
        followFace: Number(hat),
        overlayWidth: hat ? 1.55 : asset?.wide ? 1 : 0.5,
        overlayX: 0.5,
        overlayY: hat ? -0.03 : 0.5,
        rotation: 0,
        overlayOpacity: 1,
        fps: asset?.fps || 30,
      });
      if (asset?.anchor || asset?.giftType) Object.assign(params, giftPlacement(asset));
      if (asset?.giftType) params.seconds = asset.duration / 1000;
      else if (params.seconds < 3) delete params.seconds;
    }
    apply();
    show(panelName);
    return true;
  }
  function setGrade(asset: Grade | null, img: HTMLImageElement | null, restore = false) {
    if (disposed) return;
    uploadLut("grade", img);
    state.grade = asset;
    if (!restore) params.lut = asset ? 1 : 0;

    apply();
    show();
  }
  async function choose(asset: StudioAsset) {
    if (asset.kind === "lut") {
      setGrade(asset, await image(url(asset)));
      show("Adjust");
    } else await setLayer(asset);
    library.value?.close();
  }
  async function buildStrip() {
    const filters =
      state.packages
        .find((p) => p.id === "LUTs")
        ?.assets.filter((a) => a.kind === "lut" && a.name !== "original") || [];
    const thumbs = await Promise.all(filters.map((a) => image(url(a)).catch(() => null)));

    state.filters = [
      { asset: null },
      ...filters.flatMap((asset, i) => (thumbs[i] ? [{ asset, img: thumbs[i] }] : [])),
    ];
  }
  function selectFilter({ asset, img }: Filter) {
    setGrade(asset, img ?? null);
    show("Adjust");
  }
  function reset() {
    for (const key of Object.keys(params)) delete params[key];
    removeBackground();
    removeLayer();
    setGrade(null, null, true);
    show("Adjust");
    state.notice = "";
  }

  function save() {
    const grade = state.grade;
    const list: ({ key: string; value: number } | { effectPath: string; asset: string })[] =
      Object.entries(params).map(([key, value]) => ({ key, value }));
    for (const [kind, asset] of [
      ["grade", grade],
      ["sticker", layer?.asset],
    ] as const) {
      if (asset?.frames) list.push({ effectPath: asset.ref ?? asset.frames[0], asset: kind });
    }
    if (background || (layer && !layer.asset) || (grade && !grade.frames))
      report("Preset saves settings and library references. Reopen external media after loading.");
    download(
      new Blob([JSON.stringify(list, null, 2)], { type: "application/json" }),
      "effect-bridge.json",
    );
  }
  async function load(file: File) {
    const list = JSON.parse(await file.text());
    if (!Array.isArray(list)) throw Error("Expected a JSON array of Studio composer nodes.");
    const next = Object.create(null),
      refs = [];
    for (const node of list) {
      if (node.asset) {
        const asset = assets.find(
          (a) =>
            (a.ref ?? a.frames[0]) === node.effectPath &&
            node.asset === (a.kind === "lut" ? "grade" : "sticker"),
        );
        if (!asset) throw Error("Preset asset is missing. Reimport this Studio library.");
        refs.push(asset);
      } else {
        const key = node.keyVal?.key ?? node.key,
          val = Number(node.keyVal?.val ?? node.value);
        if (typeof key !== "string" || !Number.isFinite(val))
          throw Error("Expected numeric composer parameters.");
        next[key] = val;
      }
    }
    reset();
    Object.assign(params, next);
    warnUnknown(Object.keys(params));
    for (const a of refs)
      if (a.kind === "lut") setGrade(a, await image(url(a)), true);
      else await setLayer(a, null, true);
    apply();
    show("Adjust");
  }

  function playback() {
    const current = video();
    if (!current) return;
    if (state.paused) current.pause();
    else current.play().catch(report);
  }
  async function change(kind: Source, file?: File) {
    if (recorder) throw Error("Stop recording before switching inputs.");
    const version = ++sourceVersion;
    let next: Media | undefined;
    if (kind === "portrait") next = await media("./portrait.jpg");
    if (kind === "motion") next = await media("./head-turns.mp4", true);
    if (kind === "camera")
      next = await media(
        await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        }),
        true,
      );
    if (kind === "file" && file) next = await media(file, file.type.startsWith("video"));
    if (disposed || version !== sourceVersion || recorder) {
      next?.close();
      return;
    }
    source?.close();
    source = next;
    rendererHost.clear();
    state.paused = false;
    elapsed = 0;

    const el = next?.el;
    const w = (el instanceof HTMLVideoElement ? el.videoWidth : el?.naturalWidth) || 1280;
    const h = (el instanceof HTMLVideoElement ? el.videoHeight : el?.naturalHeight) || 720;
    const scale = Math.min(1, 1920 / Math.max(w, h));
    canvas.width = Math.max(2, Math.round((w * scale) / 2) * 2);
    canvas.height = Math.max(2, Math.round((h * scale) / 2) * 2);

    state.size = canvas.width + " × " + canvas.height;
    state.canPlay = kind !== "camera" && (!next || !!video());
    const current = video();
    state.canSeek = kind === "village" || (!!current && !current.srcObject);
    state.duration =
      kind === "village" ? villageDuration : state.canSeek && current ? current.duration : 1;
    state.seek = 0;
    state.source = kind;
    playback();
  }
  function draw(now: number) {
    if (now - last < 1000 / 31) return;
    if (!state.paused) elapsed += (now - last) / 1000;
    last = now;
    if ((video()?.readyState ?? 2) < 2) return;
    const layerTime = timed && !timerStarted ? 0 : Math.max(0, now - layerStart) / 1000;
    if (layer?.frame && layer.asset) {
      const fps = layer.asset.giftType ? (layer.asset.fps ?? 30) : (params.fps ?? 30);
      const frame = layer.frame(
        layer.frozenFrame != null ? (layer.frozenFrame + 0.5) / fps : layerTime,
        fps,
      );
      if (frame && (layer.asset.kind !== "sequence" || previousFrame !== frame)) {
        rendererHost.upload("sticker", frame);
        previousFrame = frame;
      }
    }
    if (layer?.el instanceof HTMLVideoElement && layer.el.readyState >= 2)
      rendererHost.upload("sticker", layer.el);
    if (background?.el instanceof HTMLVideoElement && background.el.readyState >= 2)
      rendererHost.upload("background", background.el);
    if (state.source === "village") elapsed %= villageDuration;
    const status = rendererHost.draw(
      source?.el ??
        (state.source === "village" ? (village ??= createVillageStory())(elapsed) : demo(elapsed)),
      now,
      layer && {
        asset: layer.asset,
        model: layer.model,
        timed,
        start: timerStarted ? layerStart : now,
        duration: layer.duration,
      },
    );
    const yaw = rendererHost.getYaw();

    state.yaw = yaw === null ? null : Math.round(yaw);
    if (state.tab === "Gifts" && !timed && layer?.asset?.giftType && layer.asset.fps) {
      const n = layer.asset.frameCount ?? layer.asset.frames.length;
      const seconds = layer.el instanceof HTMLVideoElement ? layer.el.currentTime : layerTime;
      state.frame = layer.frozenFrame ?? Math.floor(seconds * layer.asset.fps) % n;
    }
    const points = rendererHost.getLandmarks();
    mesh(canvas, points, params.mirror, params.showMesh);
    if (timed && layer) {
      if (
        !timerStarted &&
        (points.length || (layer.asset?.screenFallback && status !== "Loading models")) &&
        (layer.el || previousFrame || layer.model)
      ) {
        timerStarted = true;
        layerStart = now;
        if (layer.el instanceof HTMLVideoElement) layer.el.currentTime = 0;
      }
      const type = layer.asset?.giftType ?? 4;
      const message =
        type === 1
          ? "Showing tray icon"
          : type === 2
            ? "Playing video"
            : timerStarted
              ? points.length
                ? "Playing on face"
                : layer.asset?.screenFallback
                  ? "Playing on screen"
                  : "Face lost"
              : "Waiting for a face…";

      state.timerStatus = message;
      if (
        timerStarted &&
        (type === 2
          ? layer.el instanceof HTMLVideoElement && layer.el.ended
          : type === 1
            ? now - layerStart >= (layer.duration ?? 0)
            : rendererHost.engine.expired(now))
      )
        removeLayer();
    }

    state.status = status;
    state.time = formatTime(video()?.currentTime ?? elapsed);
    if (state.canSeek) state.seek = video()?.currentTime ?? elapsed;
    relay?.send();
  }

  function connect() {
    if (!relay) {
      relay = publish(
        canvas,

        (n) => {
          state.clients = n;
        },
        () => {
          relay = null;
          state.outputUrl = "";
          connectDialog.value?.close();
        },
      );
      rendererHost.compare(false);
      state.outputUrl = relay.url;
    }
    state.copied = false;
    connectDialog.value?.showModal();
  }
  function record() {
    if (recorder) {
      if (recorder.state === "recording") recorder.stop();
      return;
    }
    recorder = recording(canvas, video(), () => {
      recorder = null;

      state.recording = false;
    });
    rendererHost.compare(false);
    state.recording = true;
  }
  async function start() {
    canvas = output.value!;
    mesh = meshPreview(landmarks.value!);
    rendererHost = await renderer(canvas, report, hosted ? { modelLoader: loadHostedModel } : {});
    if (disposed) {
      rendererHost.close();
      return;
    }
    const catalog = hosted
      ? null
      : await fetch("./library/catalog.json")
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);

    const packages = withScenes(catalog?.packages || []);
    const gifts = preloads?.gifts ?? (await loadGifts());
    if (disposed) return;
    state.packages = packages;
    state.gifts = gifts;
    assets = [...gifts, ...packages.flatMap((p) => p.assets)];
    choices = [...gifts, ...studioPlacements(packages)];
    if (!hosted && !catalog)
      report("No local library. Run bun run import or load your own media and LUTs.");
    const clear = assets.find((a) => a.name === "clear_filter");
    if (clear)
      image(url(clear))
        .then((img) => {
          if (!disposed) uploadLut("clearSkin", img);
        })
        .catch(report);
    window.effectBridge = Object.freeze<Window["effectBridge"]>({
      gifts: gifts.map(({ id, name, giftType, effectId, coins }) => ({
        id,
        name,
        giftType,
        coins,
        effectIds: effectId ? [effectId] : [],
      })),
      playSignerGift,
      bindSigner: (emitter) => bindSigner(emitter, playSignerGift, report),
      getHeadYaw: rendererHost.getYaw,
      playGift: (event) => playGift(event),
      stopGift: removeLayer,
    });

    const query = new URLSearchParams(location.search);
    if (hosted) {
      try {
        const requested = query.get("source");
        await change(requested === "portrait" || requested === "village" ? requested : "motion");
        if (disposed) return;
        if (state.canSeek && matchMedia("(prefers-reduced-motion: reduce)").matches) {
          state.paused = true;
          playback();
        }
      } catch {
        await change("portrait");
        report("The sample clip could not play. Showing the portrait instead.");
      }
    }
    if (disposed) return;
    state.ready = true;
    apply();
    show();
    await buildStrip();
    if (disposed) return;
    const previewId = query.get("gifts");
    const savedId = previewId === null ? savedGiftId() : null;
    if (previewId !== null || savedId) {
      const item = choices.find(
        (g) =>
          g.id === (previewId || savedId || "6104") ||
          (previewId !== null &&
            (g.effectId === previewId || g.studio?.some((row) => row.effectId === previewId))),
      );
      if (!hosted) show("Gifts");
      if (!item) {
        if (previewId !== null)
          report(
            hosted
              ? "This gift is unavailable in the browser demo."
              : "This effect is not in the local gift library.",
          );
      } else if (hosted) void playGift({ id: item.id }, true).catch(report);
      else await playGift({ id: item.id }, true);
    }
    if (disposed) return;
    if (!hosted) listenForGifts();
    last = performance.now();
    function tick(time: number) {
      raf = requestAnimationFrame(tick);
      if (!document.hidden) draw(time);
    }
    raf = requestAnimationFrame(tick);
    // RAF is normally suspended when a tab is hidden. Browsers may still
    // throttle this fallback, so keep the editor visible for live production.
    interval = window.setInterval(() => {
      if (document.hidden && (relay || recorder)) draw(performance.now());
    }, 34);
  }
  function stop() {
    if (disposed) return;
    disposed = true;
    ++layerVersion;
    ++sourceVersion;
    cancelAnimationFrame(raf);
    clearInterval(interval);
    disconnectGifts?.();
    if (recorder?.state === "recording") recorder.stop();
    source?.close();
    layer?.close?.();
    background?.close();
    capScene?.close();
    preloads?.close();
    relay?.stop();
    rendererHost?.close();
  }
  function restore(e: PageTransitionEvent) {
    if (e.persisted) location.reload();
  }
  onMounted(() => {
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", restore);
    start().catch(report);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("pagehide", stop);
    window.removeEventListener("pageshow", restore);
    stop();
  });
  function openLut() {
    pick(
      "image/png",
      run(async (file: File) => {
        const src = await media(file);
        try {
          setGrade({ name: file.name }, src.el);
          show("Adjust");
        } finally {
          src.close();
        }
      }),
    );
  }
  function changeSource(kind: Source) {
    if (kind === "file")
      pick(
        selectMedia,
        run((file: File) => change(kind, file)),
      );
    else change(kind).catch(report);
  }
  function drop(e: DragEvent) {
    const file = e.dataTransfer?.files[0];
    if (file) change("file", file).catch(report);
  }
  function seek(value: number) {
    const el = video();
    if (el) el.currentTime = value;
    else if (state.source === "village" && Number.isFinite(value))
      elapsed = Math.max(0, Math.min(villageDuration - 0.001, value));
  }
  function compare(e: PointerEvent) {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    rendererHost.compare(true);
  }
  return {
    state,
    params,
    controls,
    show,
    useParams,
    setParam,
    choose: run(choose),
    removeLayer,
    clearLayer,
    reset,
    save,
    openLut,
    selectFilter,
    seekAnimation,
    toggleTimer,
    openBackground,
    clearBackground,
    changeSource,
    drop,
    seek,
    compare,
    openLibrary: () => library.value?.show(),
    openPreset: () => pick(".json", run(load)),
    openLayer: () =>
      pick(
        selectMedia,
        run((file: File) => setLayer(null, file)),
      ),
    preview: run((id: string) => playGift({ id }, true)),
    replay,
    play() {
      state.paused = !state.paused;
      playback();
    },
    startCompare: () => rendererHost.compare(true),
    endCompare: () => rendererHost.compare(false),
    full: run(() => canvas.requestFullscreen()),
    connect: run(connect),
    record: run(record),
    stopOutput: () => relay?.stop(),
    closeDialog: () => connectDialog.value?.close(),
    copy: run(async () => {
      await navigator.clipboard.writeText(state.outputUrl);
      state.copied = true;
    }),
  };
}
