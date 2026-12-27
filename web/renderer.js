import init, { Engine } from "./pkg/effect_bridge.js";
import { createTracker } from "./tracking.js";

const quad = `#version 300 es
out vec2 uv;
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  uv=vec2(p.x,1.-p.y);
  gl_Position=vec4(p*2.-1.,0.,1.);
}`;

// wasm-bindgen stores a single module per import. Share its in-flight
// initialization when a host creates several renderers in parallel.
let wasm;
export async function renderer(canvas, report, { modelsBaseUrl, wasmUrl } = {}) {
  wasm ??= init(wasmUrl ? { module_or_path: wasmUrl } : undefined).catch((error) => {
    wasm = undefined;
    throw error;
  });
  await wasm;
  const gl = canvas.getContext("webgl2", {
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
    antialias: false,
  });
  if (!gl) throw Error("Enable WebGL 2 in the browser to render effects.");
  const engine = new Engine();
  const program = gl.createProgram();
  function attach(type, text) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, quad);
  attach(gl.FRAGMENT_SHADER, engine.shader());
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  const loc = (name) => gl.getUniformLocation(program, name);
  const uniforms = loc("u[0]");
  const compare = loc("compare");
  const packed = loc("packedAlpha");
  const screenLayout = loc("screenLayout");
  const units = [
    "source",
    "mask",
    "grade",
    "sticker",
    "background",
    "foundation",
    "clearSkin",
    "screenGift",
  ];
  const flags = {
    mask: "hasMask",
    background: "hasBackground",
    foundation: "hasFoundation",
    clearSkin: "hasClear",
  };
  const loaded = {};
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
  function upload(name, src) {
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
    if (flags[name]) gl.uniform1i(loc(flags[name]), !!src);
  }
  units.forEach((name) => upload(name, null));
  let ready = Promise.resolve(),
    tracker,
    mode = 0,
    generation = 0,
    last = -Infinity,
    stillSrc,
    pose,
    lastModel,
    headSize = 0,
    landmarks = [],
    points = [],
    checking = false;
  function clear() {
    tracker?.reset();
    stillSrc = undefined;
    landmarks = [];
    headSize = 0;
    pose = null;
    points = [];
    last = -Infinity;
    upload("mask", null);
  }
  function apply(nodes) {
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
        ready = createTracker({ face: !!(mode & 1), segment: !!(mode & 2), modelsBaseUrl })
          .then((task) => {
            if (current === generation) tracker = task;
            else task.close();
          })
          .catch((error) => {
            if (current === generation) {
              mode = 0;
              report(error);
              return error;
            }
          });
    }
    return state >> 2;
  }
  function draw(src, time, layer, screen) {
    const still = src instanceof HTMLImageElement ? src.currentSrc : null;
    const unchanged = still && still === stillSrc;
    if (tracker && !unchanged && time - last >= (mode & 1 ? 30 : 50)) {
      last = time;
      try {
        const detection = tracker.detect(src, Math.floor(time));
        const mask = detection.mask;
        landmarks = detection.landmarks ?? [];
        pose = detection.pose;
        if (landmarks.length) {
          // Projected cheek distance shrinks in profile. Include landmark
          // depth, which MediaPipe reports in units of the input width.
          const a = landmarks[234],
            b = landmarks[454];
          const measured = Math.hypot(
            a.x - b.x,
            ((a.y - b.y) * canvas.height) / canvas.width,
            a.z - b.z,
          );
          // Keep the scale stable when switching the detector to a crop.
          headSize = headSize && detection.recovered ? headSize * 0.85 + measured * 0.15 : measured;
        } else headSize = 0;
        points = landmarks.flatMap((p) => [p.x, p.y]);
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
    const padding = layer?.model && pose ? 1 + 1.55 * Math.min(1, Math.abs(pose[8])) : 1;
    if ((layer?.model || layer?.asset?.screenFallback) && frame[6] > 0 && headSize > 0) {
      const scale = (headSize * canvas.width) / frame[6];
      frame[13 * 4 + 2] *= padding * scale;
      if (layer.asset?.screenFallback) frame[13 * 4 + 1] = 0.5 + (frame[13 * 4 + 1] - 0.5) * scale;
    }
    if (
      layer?.model &&
      landmarks.length &&
      (!unchanged || lastModel !== layer.model || layer.timed)
    ) {
      const elapsed = layer.timed ? Math.max(0, time - (layer.start ?? time)) : null;
      upload("sticker", layer.model(pose, frame[3], elapsed, layer.duration, padding));
    }
    lastModel = layer?.timed ? null : layer?.model;
    gl.uniform1i(packed, !!layer?.asset?.packedAlpha);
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
    gl.uniform1i(compare, checking);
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
      pose && landmarks.length ? (Math.atan2(pose[8], pose[10]) * 180) / Math.PI : null,
    apply,
    upload,
    draw,
    clear,
    close,
    ready: () => ready,
    compare(value) {
      checking = value;
    },
  };
}
