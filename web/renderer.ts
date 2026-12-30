import init, { Engine } from "./pkg/effect_bridge.js";
import {
  createTracker,
  type Tracker,
  type Landmark,
  type ModelLoader,
  type TrackerProvider,
} from "./tracking.js";
import type { ComposerNode, FrameSource, FrameResult } from "./index.js";
import type { GiftModel } from "./gift-model.js";

export interface Layer {
  asset?: { packedAlpha?: boolean; screenFallback?: boolean; kind?: string } | null | undefined;
  model?: GiftModel | null | undefined;
  timed?: boolean;
  start?: number | null;
  duration?: number | undefined;
}
export interface ScreenLayer {
  asset: { packedAlpha?: boolean };
  placement: { overlayX: number; overlayY: number; overlayWidth: number };
}
interface RendererOptions {
  modelLoader?: ModelLoader;
  modelsBaseUrl?: string | undefined;
  wasmUrl?: string | URL | undefined;
  trackerProvider?: TrackerProvider | undefined;
}
export type Renderer = Awaited<ReturnType<typeof renderer>>;
type ComposerInput =
  | readonly ComposerNode[]
  | { op: string; nodes: readonly ComposerNode[]; old?: readonly ComposerNode[] };
const units = [
  "source",
  "mask",
  "grade",
  "sticker",
  "background",
  "foundation",
  "clearSkin",
  "screenGift",
] as const;
export type TextureSlot = (typeof units)[number];

const quad = `#version 300 es
out vec2 uv;
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  uv=vec2(p.x,1.-p.y);
  gl_Position=vec4(p*2.-1.,0.,1.);
}`;

// wasm-bindgen stores a single module per import. Share its in-flight
// initialization when a host creates several renderers in parallel.
let wasm: ReturnType<typeof init> | undefined;
export async function renderer(
  canvas: HTMLCanvasElement,
  report: (error: unknown) => void,
  { modelsBaseUrl, wasmUrl, modelLoader, trackerProvider }: RendererOptions = {},
) {
  wasm ??= init(wasmUrl ? { module_or_path: wasmUrl } : undefined).catch((error: unknown) => {
    wasm = undefined;
    throw error;
  });
  await wasm;
  const context = canvas.getContext("webgl2", {
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
    antialias: false,
  });
  if (!context) throw Error("Enable WebGL 2 in the browser to render effects.");
  const gl = context;
  const engine = new Engine();
  const program = gl.createProgram();
  function attach(type: number, text: string) {
    const shader = gl.createShader(type);
    if (!shader) throw Error("Could not allocate renderer shader");
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader) ?? "Renderer shader compilation failed");
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, quad);
  attach(gl.FRAGMENT_SHADER, engine.shader());
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) ?? "Renderer shader linking failed");
  gl.useProgram(program);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  const loc = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = loc("u[0]");
  const compare = loc("compare");
  const packed = loc("packedAlpha");
  const screenLayout = loc("screenLayout");
  const flags: Partial<Record<TextureSlot, string>> = {
    mask: "hasMask",
    background: "hasBackground",
    foundation: "hasFoundation",
    clearSkin: "hasClear",
  };
  const loaded: Partial<Record<TextureSlot, boolean>> = {};
  const textures = units.map((name, i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
    gl.uniform1i(loc(name), i);
    return texture;
  });
  function upload(name: TextureSlot, src: TexImageSource | null | undefined) {
    gl.activeTexture(gl.TEXTURE0 + units.indexOf(name));
    if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    else
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array(4),
      );
    loaded[name] = !!src;
    const flag = flags[name];
    if (flag) gl.uniform1i(loc(flag), Number(!!src));
  }
  units.forEach((name) => upload(name, null));
  let ready: Promise<Error | void> = Promise.resolve();
  let tracker: Tracker | null = null;
  let mode = 0,
    generation = 0,
    last = -Infinity,
    headSize = 0,
    checking = false;
  let stillSrc: string | null | undefined;
  let trackingPending = false;
  let inputSource: FrameSource | undefined;
  let inputStill: string | null | undefined;
  let pose: number[] | null = null;
  let lastModel: GiftModel | null | undefined;
  let landmarks: Landmark[] = [];
  let points = new Float32Array(0);
  function clear() {
    tracker?.reset();
    trackingPending = false;
    stillSrc = undefined;
    landmarks = [];
    headSize = 0;
    pose = null;
    points = new Float32Array(0);
    last = -Infinity;
    upload("mask", null);
  }
  function apply(nodes: ComposerInput) {
    const state = engine.apply(JSON.stringify(nodes));
    const next = state & 3;
    if (next !== mode) {
      mode = next;
      const current = ++generation;
      tracker?.close();
      tracker = null;
      clear();
      ready = Promise.resolve();
      if (mode)
        ready = createTracker({
          face: !!(mode & 1),
          segment: !!(mode & 2),
          modelsBaseUrl,
          modelLoader,
          provider: trackerProvider,
        })
          .then((task) => {
            if (current === generation) tracker = task;
            else task.close();
          })
          .catch((error: unknown) => {
            if (current === generation) {
              mode = 0;
              report(error);
              return error instanceof Error ? error : Error(String(error));
            }
          });
    }
    return state >> 2;
  }
  function draw(
    src: FrameSource,
    time: number,
    layer?: Layer | null,
    screen?: ScreenLayer,
  ): FrameResult["status"] {
    const still = src instanceof HTMLImageElement ? src.currentSrc : null;
    if (src !== inputSource || still !== inputStill) {
      clear();
      inputSource = src;
      inputStill = still;
    }
    // A still is only unchanged once async tracking has settled: the first
    // synchronous detect() may return before ONNX inference completes.
    const unchanged = still && still === stillSrc && !trackingPending;
    if (tracker && !unchanged && time - last >= (mode & 1 ? 30 : 50)) {
      last = time;
      try {
        const detection = tracker.detect(src, Math.floor(time));
        trackingPending = detection.pending ?? false;
        const mask = detection.mask;
        landmarks = detection.landmarks ?? [];
        pose = detection.pose;
        const a = landmarks[234],
          b = landmarks[454];
        if (a && b) {
          // Projected cheek distance shrinks in profile. Include landmark
          // depth, which MediaPipe reports in units of the input width.
          const measured = Math.hypot(
            a.x - b.x,
            ((a.y - b.y) * canvas.height) / canvas.width,
            a.z - b.z,
          );
          // Keep the scale stable when switching the detector to a crop.
          headSize = headSize && detection.recovered ? headSize * 0.85 + measured * 0.15 : measured;
        } else headSize = 0;
        if (points.length !== landmarks.length * 2) points = new Float32Array(landmarks.length * 2);
        landmarks.forEach((point, i) => {
          points[i * 2] = point.x;
          points[i * 2 + 1] = point.y;
        });
        if (mask) upload("mask", mask);
      } catch (error) {
        tracker.close();
        tracker = null;
        mode = 0;
        clear();
        report(error);
      }
    }
    if (!unchanged) upload("source", src);
    // A still has fixed landmarks. Wait until the model is ready before
    // caching the frame and invalidate on a source or mode change.
    if (!mode || (tracker && time === last)) stillSrc = still;
    const frame = engine.frame(canvas.width, canvas.height, time / 1000, points);
    // A wide brim rotates out of the texture when the head turns. Enlarge
    // the offscreen field of view and compensate its scale in the compositor.
    const padding = layer?.model && pose ? 1 + 1.55 * Math.min(1, Math.abs(pose[8] ?? 0)) : 1;
    const faceWidth = frame[6] ?? 0;
    if ((layer?.model || layer?.asset?.screenFallback) && faceWidth > 0 && headSize > 0) {
      const scale = (headSize * canvas.width) / faceWidth;
      frame[13 * 4 + 2] = (frame[13 * 4 + 2] ?? 0) * padding * scale;
      if (layer.asset?.screenFallback)
        frame[13 * 4 + 1] = 0.5 + ((frame[13 * 4 + 1] ?? 0.5) - 0.5) * scale;
    }
    if (
      layer?.model &&
      landmarks.length &&
      (!unchanged || lastModel !== layer.model || layer.timed)
    ) {
      const elapsed = layer.timed ? Math.max(0, time - (layer.start ?? time)) : null;
      upload("sticker", layer.model(pose, frame[3] ?? 0, elapsed, layer.duration ?? 3000, padding));
    }
    lastModel = layer?.timed ? null : layer?.model;
    gl.uniform1i(packed, layer?.asset?.packedAlpha ? 1 : 0);
    if (screen && loaded.screenGift) {
      const { overlayX, overlayY, overlayWidth } = screen.placement;
      gl.uniform4f(
        screenLayout,
        overlayX,
        overlayY,
        overlayWidth,
        screen.asset.packedAlpha ? 1 : 0,
      );
    } else gl.uniform4f(screenLayout, 0, 0, 0, 0);
    if (!loaded.grade) frame[7 * 4 + 1] = 0;
    if (!loaded.sticker) frame[13 * 4 + 3] = 0;
    gl.uniform4fv(uniforms, frame);
    gl.uniform1i(compare, Number(checking));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return mode && !tracker
      ? "Loading models"
      : mode & 1
        ? points.length
          ? "Face tracked"
          : "No face"
        : mode & 2
          ? "Person mask"
          : "WebGL 2";
  }
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    generation++;
    tracker?.close();
    textures.forEach((texture) => gl.deleteTexture(texture));
    gl.useProgram(null);
    gl.deleteProgram(program);
    engine.free();
  }
  return {
    engine,
    getLandmarks: () => landmarks,
    // The forward axis of the MediaPipe face transform, projected onto X/Z.
    getYaw: () =>
      pose && landmarks.length ? (Math.atan2(pose[8] ?? 0, pose[10] ?? 1) * 180) / Math.PI : null,
    apply,
    upload,
    draw,
    clear,
    close,
    ready: () => ready,
    compare(value: boolean) {
      checking = value;
    },
  };
}
