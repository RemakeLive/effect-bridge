import { bindSigner, resolveSignerGift } from "./signer.js";
import {
  loadGifts,
  studioPlacements,
  giftGrid,
  animationPanel,
  animationFiles,
  giftPlacement,
  meshPreview,
  anchorControl,
} from "./gifts.js";
import { giftModel } from "./gift-model.js";
import { withScenes, painter } from "./scenes.js";
import { renderer } from "./renderer.js";
import { demo } from "./demo.js";
import { assetUrl, media, image, pick, sequence, publish, recording, download } from "./media.js";
import {
  $,
  progress,
  add,
  button,
  icon,
  controls,
  tabs,
  library,
  thumbnail,
  foundationKeys,
} from "./controls.js";

const canvas = $("out"),
  panel = $("panel");
const selectMedia = "image/*,video/*";
const report = (e) => {
  $("notice").textContent = String(e.message || e);
};
const run =
  (fn) =>
  (...args) =>
    Promise.resolve()
      .then(() => fn(...args))
      .catch(report);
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
function warnUnknown(keys) {
  const missing = keys.filter((key) => !supported.has(key));
  if (missing.length) report("Unsupported composer keys: " + missing.join(", "));
}
const tabButtons = {};
const mesh = meshPreview($("mesh"));
let choices = [],
  gifts = [],
  layerVersion = 0,
  timerStarted = false;

let rendererHost,
  packages = [],
  assets = [],
  params = Object.create(null),
  tab = "Adjust",
  custom;
let layer,
  grade,
  background,
  source,
  recorder,
  relay,
  paused = false,
  timed = false;
let elapsed = 0,
  last = 0,
  layerStart = 0,
  previousFrame,
  previousFoundation,
  sourceVersion = 0;
const url = assetUrl;
const label = (a) => a.name.replaceAll("_", " ");
const video = () => (source?.el instanceof HTMLVideoElement ? source.el : null);
function active(id, value) {
  $(id).classList.toggle("active", value);
}
function formatTime(s) {
  return [Math.floor(s / 60), Math.floor(s % 60)].map((x) => String(x).padStart(2, "0")).join(":");
}
function uploadLut(name, img) {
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
            if (previousFoundation === index) uploadLut("foundation", img);
          })
          .catch(report);
      else report("Import the Studio foundation filters to use these tones.");
    }
  }
}
function setParam(key, n) {
  params[key] = n;
  if (key === "showMesh" && n) params.trackFace = 1;
  if (key === "trackFace" && !n) params.showMesh = 0;
  if (key === "followFace" && !n) timed = false;
  if (["showMesh", "trackFace", "followFace"].includes(key)) show();
  if (foundationKeys.includes(key) && n > 0) {
    for (const other of foundationKeys)
      if (other !== key) {
        params[other] = 0;
        const input = panel.querySelector('[data-key="' + other + '"]');
        if (input) {
          input.value = 0;
          progress(input);
          input.previousElementSibling.value = 0;
        }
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
function startTimer(duration) {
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

async function playSignerGift(input, bindings) {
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
  const status = $("liveStatus");
  status.hidden = false;
  status.textContent = "Connecting gifts…";
  socket.onopen = () => {
    status.textContent = "Gifts connected";
    if (!gifts.length) report("No installed gifts. Run npm run gifts and reload this page.");
  };
  socket.onmessage = run(async ({ data }) => {
    if (!(await playSignerGift(JSON.parse(data))))
      report("Skipped a gift with no compatible local effect.");
  });
  socket.onclose = () => {
    status.textContent = "Gifts disconnected";
    report("The local gift relay closed. Reopen the editor link from the host to reconnect.");
  };
  window.addEventListener(
    "pagehide",
    () => {
      socket.onclose = null;
      socket.close();
    },
    { once: true },
  );
}
async function playGift(input, preview = false) {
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
  if (!Number.isFinite(duration) || duration < 0) throw Error("Invalid gift duration in ms");
  if (preview && !source && !recorder && !relay) {
    const selected = new URLSearchParams(location.search).get("source");
    await change(selected === "portrait" ? "portrait" : "motion");
  }
  if (!(await setLayer(gift, null, false, "Gifts"))) return false;
  if (!gift.anchor && !gift.giftType) {
    params.followFace = 1;
    params.faceAnchor = 2;
    params.overlayWidth = 1;
    params.overlayY = 0.05;
  }
  if (!preview) startTimer(duration);
  return true;
}

function seekAnimation(frame) {
  const fps = layer.asset.fps;
  if (layer.el instanceof HTMLVideoElement) {
    if (frame === null) layer.el.play().catch(report);
    else {
      layer.el.pause();
      layer.el.currentTime = (frame + 0.5) / fps;
    }
  } else if (frame === null) layerStart = performance.now() - (1000 * layer.frozenFrame) / fps;
  layer.frozenFrame = frame;
}

function giftActions() {
  const bar = add(panel, "div", "", "bar giftActions");
  button(bar, timed ? "Keep preview" : "Play once", () => {
    if (timed) {
      timed = false;
      if (layer.el instanceof HTMLVideoElement) layer.el.loop = true;
      show();
    } else startTimer((params.seconds ?? 5) * 1000);
  }).className = "primary";
  button(bar, "Remove", removeLayer);
  if (timed) add(panel, "p", "", "hint").id = "timerStatus";
  if (params.followFace && !layer.asset?.giftType) anchorControl(panel, params, setParam);
}

function show(name = tab) {
  tab = name;
  for (const [t, b] of Object.entries(tabButtons)) b.classList.toggle("active", t === tab);
  panel.replaceChildren();
  panel.scrollTop = 0;
  if (tab === "Gifts") {
    if (!gifts.length)
      add(panel, "p", "Run npm run gifts to install the TikTok LIVE gift assets.", "hint");
    const title = add(panel, "div", "", "bar giftTitle");
    add(title, "h3", "Gift animations");
    button(title, "Replay signer JSON", () =>
      pick(
        ".json",
        run(async (file) => {
          if (file.size > 4194304)
            throw Error("Select a single normalized gift event (up to 4 MiB).");
          const input = JSON.parse(await file.text());
          if (!(await playSignerGift(input)))
            throw Error(
              "No matching local gift. Check the ID, type and variant. Custom prefab bundles are unsupported.",
            );
          $("notice").textContent = "";
        }),
      ),
    );
    giftGrid(
      panel,
      gifts,
      layer?.asset,
      run((gift) => playGift({ id: gift.id }, true)),
    );
    if (layer) {
      const gift = layer.asset;
      if (gift?.giftType) animationPanel(panel, layer, timed, seekAnimation);
      else add(panel, "p", "Camera layer · " + layer.name, "hint");
      giftActions();
      if (gift?.giftType) animationFiles(panel, gift);
      controls(
        panel,
        [
          ...(gift?.giftType === 2
            ? []
            : [["seconds", "Gift duration (s)", gift?.giftType === 1 ? 1 : 3, 60, 5]]),
          ["overlayWidth", "Width", 0.01, 5, 1],
          ["overlayY", "Vertical", -1, 2, 0.5],
          ["overlayOnly", "Transparent layer only", true],
        ],
        params,
        setParam,
      );
    }
    controls(panel, [["showMesh", "Landmarks · preview only", true]], params, setParam);
    return;
  }
  if (tab === "Layer") {
    const bar = add(panel, "div", "", "bar");
    button(bar, "Open overlay", () =>
      pick(
        selectMedia,
        run((f) => setLayer(null, f)),
      ),
    );
    if (layer) {
      add(panel, "p", layer.name);
      giftActions();
    } else
      add(
        panel,
        "p",
        "Choose a local image, a rendered video or an animation from the Studio library.",
      );
  }
  if (tab === "Matte") {
    const bar = add(panel, "div", "", "bar");
    button(bar, "Open background", () =>
      pick(
        selectMedia,
        run(async (file) => {
          const bg = await media(file, file.type.startsWith("video"));
          background?.close();
          background = bg;
          rendererHost.upload("background", bg.el);
          setParam("virtual_background", 1);
          show();
        }),
      ),
    );
    if (background)
      button(bar, "Remove", () => {
        removeBackground();
        apply();
        show();
      });
    add(panel, "p", "For a transparent background, enable Remove background and set blur to zero.");
  }
  if (tab === "Face") {
    add(
      panel,
      "p",
      "Track a face in Portrait, a video or your camera. Beauty controls and gifts enable tracking automatically.",
      "hint",
    );
  }
  if (tab === "Custom") {
    add(panel, "p", custom.name + " · portable controls");
    controls(
      panel,
      custom.params.map((p) => [p.key, p.key, p.min, p.max, p.default]),
      params,
      setParam,
    );
  } else if (tab === "Layer" && layer?.asset?.giftType) {
    controls(
      panel,
      tabs.Layer.filter((row) => !["followFace", "seconds", "fps"].includes(row[0])),
      params,
      setParam,
    );
  } else controls(panel, tabs[tab], params, setParam);
}
function useParams(pkg) {
  custom = pkg;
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
  $("library").close();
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
  apply();
  show();
}
function removeBackground() {
  background?.close();
  background = null;
  rendererHost.upload("background", null);
  delete params.virtual_background;
}
async function setLayer(asset, file, restore = false, panelName = "Layer") {
  let next;
  const version = ++layerVersion;
  if (asset?.kind === "model") next = { model: await giftModel(asset.id) };
  else if (asset?.kind === "scene") {
    const parts = asset.parts.map((part) => sequence(part.asset, report));
    const paint = painter(asset);
    next = {
      frame: (seconds, fps) => {
        const images = parts.map((part) => part(seconds, fps));
        return images.every(Boolean) ? paint(images) : null;
      },
    };
  } else if (asset?.kind === "sequence") next = { frame: sequence(asset, report) };
  else
    next = await media(
      file || url(asset),
      file ? file.type.startsWith("video") : asset.kind === "video",
    );
  if (version !== layerVersion) {
    next.close?.();
    return false;
  }
  layer?.close?.();
  layer = { ...next, asset, name: asset?.name || file.name };
  previousFrame = null;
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
function setGrade(asset, img, restore = false) {
  uploadLut("grade", img);
  grade = asset;
  if (!restore) params.lut = asset ? 1 : 0;
  $("filterName").textContent = asset ? label(asset) : "";
  for (const b of $("strip").children)
    b.classList.toggle("active", b.dataset.path === (asset?.frames?.[0] || ""));
  apply();
  show();
}
async function choose(asset) {
  if (asset.kind === "lut") {
    setGrade(asset, await image(url(asset)));
    show("Adjust");
  } else await setLayer(asset);
  $("library").close();
}
async function buildStrip() {
  const scene = demo(0);
  const filters =
    packages
      .find((p) => p.id === "LUTs")
      ?.assets.filter((a) => a.kind === "lut" && a.name !== "original") || [];
  const thumbs = await Promise.all(filters.map((a) => image(url(a)).catch(() => null)));
  for (const [i, asset] of [null, ...filters].entries()) {
    const img = thumbs[i - 1];
    if (asset && !img) continue;
    const b = button($("strip"), "", () => {
      setGrade(asset, img);
      show("Adjust");
    });
    b.dataset.path = asset?.frames[0] || "";
    b.classList.toggle("active", !asset);
    thumbnail(b, scene, img);
    add(b, "span", asset ? label(asset) : "Original");
  }
}
function reset() {
  params = Object.create(null);
  removeBackground();
  removeLayer();
  setGrade(null, null, true);
  show("Adjust");
  $("notice").textContent = "";
}

function save() {
  const list = Object.entries(params).map(([key, value]) => ({ key, value }));
  for (const [kind, asset] of [
    ["grade", grade],
    ["sticker", layer?.asset],
  ]) {
    if (asset?.frames) list.push({ effectPath: asset.ref ?? asset.frames[0], asset: kind });
  }
  if (background || (layer && !layer.asset) || (grade && !grade.frames))
    report("Preset saves settings and library references. Reopen external media after loading.");
  download(
    new Blob([JSON.stringify(list, null, 2)], { type: "application/json" }),
    "effect-bridge.json",
  );
}
async function load(file) {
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
  params = next;
  warnUnknown(Object.keys(params));
  for (const a of refs)
    if (a.kind === "lut") setGrade(a, await image(url(a)), true);
    else await setLayer(a, null, true);
  apply();
  show("Adjust");
}

function playback() {
  if (video()) {
    if (paused) video().pause();
    else video().play().catch(report);
  }
  const name = paused ? "Play" : "Pause";
  $("play").title = name;
  $("play").setAttribute("aria-label", name);
  icon($("play").firstElementChild, name.toLowerCase());
}
async function change(kind, file) {
  if (recorder) throw Error("Stop recording before switching inputs.");
  const version = ++sourceVersion;
  let next;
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
  if (kind === "file") next = await media(file, file.type.startsWith("video"));
  if (version !== sourceVersion || recorder) {
    next?.close();
    return;
  }
  source?.close();
  source = next;
  rendererHost.clear();
  paused = false;
  elapsed = 0;
  const w = next?.el.videoWidth || next?.el.naturalWidth || 1280;
  const h = next?.el.videoHeight || next?.el.naturalHeight || 720;
  const scale = Math.min(1, 1920 / Math.max(w, h));
  canvas.width = Math.max(2, Math.round((w * scale) / 2) * 2);
  canvas.height = Math.max(2, Math.round((h * scale) / 2) * 2);
  $("size").textContent = canvas.width + " × " + canvas.height;
  $("play").disabled = kind === "camera" || (next && !video());
  $("seek").disabled = !video() || !!video().srcObject;
  if (!$("seek").disabled) $("seek").max = video().duration;
  $("seek").value = 0;
  progress($("seek"));
  $("credit").hidden = kind !== "motion";
  for (const id of ["demo", "portrait", "motion", "file", "camera"]) active(id, kind === id);
  playback();
}
function draw(now) {
  if (now - last < 1000 / 31) return;
  if (!paused) elapsed += (now - last) / 1000;
  last = now;
  if (video() && video().readyState < 2) return;
  const layerTime = timed && !timerStarted ? 0 : Math.max(0, now - layerStart) / 1000;
  if (layer?.frame) {
    const fps = layer.asset.giftType ? layer.asset.fps : (params.fps ?? 30);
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
  const status = rendererHost.draw(
    source?.el ?? demo(elapsed),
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
  $("yaw").hidden = yaw === null;
  if (yaw !== null) $("yaw").textContent = "Yaw " + Math.round(yaw) + "°";
  const slider = $("animationFrame");
  if (slider && layer) {
    const n = Number(slider.max) + 1;
    const index =
      layer.frozenFrame ?? Math.floor((layer.el?.currentTime ?? layerTime) * layer.asset.fps) % n;
    slider.value = index;
    progress(slider);
    $("animationCount").value = index + 1 + " / " + n;
  }
  const points = rendererHost.getLandmarks();
  mesh(canvas, points, params.mirror, params.showMesh);
  if (timed) {
    if (
      !timerStarted &&
      (points.length || (layer.asset?.screenFallback && status !== "Loading models")) &&
      (layer.el || previousFrame || layer.model)
    ) {
      timerStarted = true;
      layerStart = now;
      if (layer.el instanceof HTMLVideoElement) layer.el.currentTime = 0;
    }
    const timer = $("timerStatus");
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
    if (timer && timer.textContent !== message) timer.textContent = message;
    if (
      timerStarted &&
      (type === 2
        ? layer.el.ended
        : type === 1
          ? now - layerStart >= layer.duration
          : rendererHost.engine.expired(now))
    )
      removeLayer();
  }
  if ($("status").textContent !== status) $("status").textContent = status;
  $("time").textContent = formatTime(video()?.currentTime ?? elapsed);
  if (!$("seek").disabled) {
    $("seek").value = video().currentTime;
    progress($("seek"));
  }
  relay?.send();
}

function updateCompare() {
  $("compare").disabled = !!(relay || recorder);
  rendererHost.compare(false);
}
function connect() {
  if (!relay) {
    relay = publish(
      canvas,
      (n) => {
        $("clients").textContent = n + " connected";
      },
      () => {
        relay = null;
        updateCompare();
        $("obs").classList.remove("on");
        $("connect").close();
      },
    );
    updateCompare();
    $("link").value = relay.url;
    $("obs").classList.add("on");
  }
  $("dimensions").textContent = $("size").textContent;
  $("copy").textContent = "Copy URL";
  $("connect").showModal();
}
function record() {
  if (recorder) {
    if (recorder.state === "recording") recorder.stop();
    return;
  }
  recorder = recording(canvas, video(), () => {
    recorder = null;
    updateCompare();
    $("record").classList.remove("on");
    $("record").lastChild.textContent = "Record";
  });
  updateCompare();
  $("record").lastChild.textContent = "Stop";
  $("record").classList.add("on");
}
async function start() {
  rendererHost = await renderer(canvas, report);
  const catalog = await fetch("./library/catalog.json")
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  packages = withScenes(catalog?.packages || []);
  gifts = await loadGifts();
  assets = [...gifts, ...packages.flatMap((p) => p.assets)];
  choices = [...gifts, ...studioPlacements(packages)];
  if (!catalog) report("No local library. Run npm run import or load your own media and LUTs.");
  const clear = assets.find((a) => a.name === "clear_filter");
  if (clear)
    image(url(clear))
      .then((img) => uploadLut("clearSkin", img))
      .catch(report);
  for (const name of Object.keys(tabs))
    tabButtons[name] = button(document.querySelector("nav"), name, () => show(name));
  document
    .querySelectorAll(".close")
    .forEach((b) => (b.onclick = () => b.closest("dialog").close()));
  library(packages, run(choose), useParams);
  $("demo").onclick = run(() => change("demo"));
  $("portrait").onclick = run(() => change("portrait"));
  $("motion").onclick = run(() => change("motion"));
  window.effectBridge = Object.freeze({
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
  $("camera").onclick = run(() => change("camera"));
  $("file").onclick = () =>
    pick(
      selectMedia,
      run((f) => change("file", f)),
    );
  canvas.ondragover = (e) => e.preventDefault();
  canvas.ondrop = (e) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f) change("file", f).catch(report);
  };
  $("lutFile").onclick = () =>
    pick(
      "image/png",
      run(async (file) => {
        const src = await media(file);
        try {
          setGrade({ name: file.name }, src.el);
          show("Adjust");
        } finally {
          src.close();
        }
      }),
    );
  $("reset").onclick = reset;
  $("save").onclick = save;
  $("load").onclick = () => pick(".json", run(load));
  $("play").onclick = () => {
    paused = !paused;
    playback();
  };
  $("seek").oninput = () => {
    video().currentTime = $("seek").valueAsNumber;
  };
  $("full").onclick = run(() => canvas.requestFullscreen());
  $("compare").onpointerdown = (e) => {
    $("compare").setPointerCapture(e.pointerId);
    rendererHost.compare(true);
  };
  $("compare").onlostpointercapture = () => rendererHost.compare(false);
  $("record").onclick = run(record);
  $("obs").onclick = connect;
  $("copy").onclick = run(async () => {
    await navigator.clipboard.writeText($("link").value);
    $("copy").textContent = "Copied";
  });
  $("stop").onclick = () => relay?.stop();
  window.addEventListener("pagehide", () => {
    source?.close();
    layer?.close?.();
    background?.close();
    relay?.stop();
    rendererHost.close();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
  apply();
  show();
  await buildStrip();
  const previewId = new URLSearchParams(location.search).get("gifts");
  if (previewId !== null) {
    const item = choices.find(
      (g) =>
        g.id === (previewId || "6104") ||
        g.effectId === previewId ||
        g.studio?.some((row) => row.effectId === previewId),
    );
    show("Gifts");
    if (!item) report("This effect is not in the local gift library.");
    else await playGift({ id: item.id }, true);
  }
  listenForGifts();
  last = performance.now();
  function tick(time) {
    requestAnimationFrame(tick);
    if (!document.hidden) draw(time);
  }
  requestAnimationFrame(tick);
  // RAF is normally suspended when a tab is hidden. Browsers may still
  // throttle this fallback, so keep the editor visible for live production.
  setInterval(() => {
    if (document.hidden && (relay || recorder)) draw(performance.now());
  }, 34);
}
start().catch(report);
