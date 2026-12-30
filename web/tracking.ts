import type {
  FaceLandmarker,
  FaceLandmarkerResult,
  ImageSegmenter,
  ImageSegmenterResult,
} from "@mediapipe/tasks-vision";
import type { FrameSource } from "./index.js";
import { modelFiles } from "./model-files.js";
import { createFaceEngine, parseCanonical, type FaceEngine } from "./onnx-tracking.js";

export interface Landmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface Detection {
  landmarks: Landmark[] | null;
  pose: number[] | null;
  recovered: boolean;
  mask: HTMLCanvasElement | null;
  /** True while an async (ONNX) inference for the latest frame is in flight. */
  pending?: boolean;
}

export interface Tracker {
  detect(source: FrameSource, timestamp: number): Detection;
  /** Await a fresh detection for this frame (used by tests; renderers poll detect()). */
  detectAsync(source: FrameSource, timestamp: number): Promise<Detection>;
  close(): void;
  reset(): void;
}

export type TrackerProvider = "onnx" | "mediapipe";

export type ModelLoader = (
  kind: "face" | "segment" | "detector" | "mesh" | "canonical",
) => Promise<Uint8Array>;

interface TrackerOptions {
  modelLoader?: ModelLoader | undefined;
  face?: boolean;
  segment?: boolean;
  modelsBaseUrl?: string | undefined;
  /** Face provider: ONNX (default, Apache-2.0/MIT) with MediaPipe fallback. */
  provider?: TrackerProvider | undefined;
  onnxBaseUrl?: string | undefined;
  ortBaseUrl?: string | undefined;
}

function surface(): CanvasRenderingContext2D {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) throw Error("Canvas 2D is required for tracking");
  return context;
}

const defaultDirectory = "./vendor/mediapipe/";
const defaultRoot = new URL(defaultDirectory, import.meta.url).href;

// The MediaPipe loader installs a global WASM factory while initializing a task.
// Serialize startup when the user rapidly changes effects.
let initializing = Promise.resolve();

export function createTracker({
  face = false,
  segment = false,
  modelsBaseUrl = defaultRoot,
  modelLoader,
  provider,
  onnxBaseUrl,
  ortBaseUrl,
}: TrackerOptions = {}): Promise<Tracker> {
  const tracker = initializing.then(() =>
    initialize(face, segment, modelsBaseUrl, modelLoader, provider, onnxBaseUrl, ortBaseUrl),
  );
  initializing = tracker.then(
    () => {},
    () => {},
  );
  return tracker;
}

async function initialize(
  face: boolean,
  segment: boolean,
  root: string,
  modelLoader?: ModelLoader,
  provider?: TrackerProvider,
  onnxBaseUrl?: string,
  ortBaseUrl?: string,
): Promise<Tracker> {
  let landmarker: FaceLandmarker | undefined;
  let recovery: FaceLandmarker | undefined;
  let segmenter: ImageSegmenter | undefined;
  let faceEngine: FaceEngine | undefined;
  let lastFace: { points: Landmark[]; time: number } | null = null;
  let lastOnnx: Awaited<ReturnType<FaceEngine["detect"]>> = null;
  let pendingFrame: ImageData | null = null;
  let running: Promise<void> | null = null;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    faceEngine?.close();
    landmarker?.close();
    recovery?.close();
    segmenter?.close();
  }
  function schedule(frameData: ImageData) {
    if (!faceEngine || closed) return;
    pendingFrame = frameData;
    if (running) return;
    running = (async () => {
      while (pendingFrame && faceEngine && !closed) {
        const current = pendingFrame;
        pendingFrame = null;
        try {
          lastOnnx = await faceEngine.detect(current);
        } catch {
          lastOnnx = null;
        }
      }
      running = null;
    })();
  }
  // Default face path is ONNX (BlazeFace + FaceMesh 468). Any failure to
  // load its models or runtime falls back to the MediaPipe landmarker below.
  if (face && provider !== "mediapipe") {
    try {
      const onnxBase = onnxBaseUrl ?? new URL("../onnx/", root).href;
      const ortBase = ortBaseUrl ?? new URL("../onnxruntime/", root).href;
      const load = async (kind: "detector" | "mesh" | "canonical") => {
        if (modelLoader) return modelLoader(kind);
        const response = await fetch(new URL(modelFiles[kind].file, onnxBase));
        if (!response.ok) throw Error(modelFiles[kind].file + " download failed");
        return new Uint8Array(await response.arrayBuffer());
      };
      const [detector, mesh, canonicalBytes] = await Promise.all([
        load("detector"),
        load("mesh"),
        load("canonical"),
      ]);
      faceEngine = await createFaceEngine({
        detector,
        mesh,
        canonical: parseCanonical(new TextDecoder().decode(canonicalBytes)),
        ortUrl: ortBase + "ort.wasm.min.mjs",
        wasmUrl: ortBase,
      });
    } catch (error) {
      faceEngine = undefined;
      console.warn("ONNX face tracker unavailable, falling back to MediaPipe", error);
    }
  }

  if (segment || (face && !faceEngine)) {
    try {
      const vision: typeof import("@mediapipe/tasks-vision") = await import(
        /* @vite-ignore */ `${root}vision_bundle.mjs`
      );
      const files = await vision.FilesetResolver.forVisionTasks(`${root}wasm`);
      if (face && !faceEngine) {
        const options = {
          baseOptions: modelLoader
            ? { modelAssetBuffer: await modelLoader("face") }
            : { modelAssetPath: `${root}face_landmarker.task` },
          numFaces: 1,
          outputFacialTransformationMatrixes: true,
        };
        landmarker = await vision.FaceLandmarker.createFromOptions(files, {
          ...options,
          runningMode: "VIDEO",
        });
        // A second, stateless detector can retry close profiles without
        // replacing the full-frame VIDEO tracker's coordinate system.
        recovery = await vision.FaceLandmarker.createFromOptions(files, {
          ...options,
          runningMode: "IMAGE",
          minFaceDetectionConfidence: 0.35,
          minFacePresenceConfidence: 0.35,
        });
      }
      if (segment) {
        segmenter = await vision.ImageSegmenter.createFromOptions(files, {
          baseOptions: modelLoader
            ? { modelAssetBuffer: await modelLoader("segment") }
            : { modelAssetPath: `${root}selfie_segmenter.tflite` },
          runningMode: "VIDEO",
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        });
      }
    } catch (error) {
      close();
      if (modelLoader)
        throw new Error(
          `Tracking failed. Check WebGL 2 and access to the Google model files. ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      throw new Error(
        `Tracking failed. Check WebGL 2 and prepare models with bun run models. ${error instanceof Error ? error.message : String(error)}`,
        {
          cause: error,
        },
      );
    }
  }

  // Keep inference resolution independent of capture/recording resolution.
  // Mask generation always uses the entire input.
  const crop = landmarker ? surface() : null;
  if (crop) crop.canvas.width = crop.canvas.height = 256;
  const frame = surface();
  const output = segment ? surface() : null;
  let pixels: ImageData | undefined;

  function copyMask({ confidenceMasks }: ImageSegmenterResult) {
    // SelfieSegmenter outputs just one channel, the probability of a person.
    // This borrowed buffer is valid only for the duration of the callback.
    const mask = confidenceMasks?.[0];
    if (!output || !mask) return;
    if (!pixels || pixels.width !== mask.width || pixels.height !== mask.height) {
      output.canvas.width = mask.width;
      output.canvas.height = mask.height;
      pixels = output.createImageData(mask.width, mask.height);
      pixels.data.fill(255);
    }
    const probability = mask.getAsFloat32Array();
    const data = pixels.data;
    for (let i = 0, j = 0; i < probability.length; i++, j += 4) {
      data[j] = data[j + 1] = data[j + 2] = (probability[i] ?? 0) * 255;
    }
    output.putImageData(pixels, 0, 0);
  }

  function recover(
    source: FrameSource,
    w: number,
    h: number,
    timestamp: number,
  ): FaceLandmarkerResult | undefined {
    if (!recovery || !crop || !lastFace || timestamp - lastFace.time > 500) return;
    const { points } = lastFace;
    const forehead = points[10],
      chin = points[152],
      left = points[234],
      right = points[454];
    if (!forehead || !chin || !left || !right) return;
    const size = Math.min(
      w,
      h,
      2.6 * Math.hypot((forehead.x - chin.x) * w, (forehead.y - chin.y) * h),
    );
    if (size < 32) return;
    const x = Math.max(0, Math.min(w - size, ((left.x + right.x) * w) / 2 - size / 2));
    const y = Math.max(0, Math.min(h - size, ((forehead.y + chin.y) * h) / 2 - size / 2));
    crop.clearRect(0, 0, 256, 256);
    crop.drawImage(source, x, y, size, size, 0, 0, 256, 256);
    const result = recovery.detect(crop.canvas);
    // A failed retry stays untracked. Never extrapolate the previous pose.
    for (const p of result.faceLandmarks[0] ?? []) {
      p.x = (x + p.x * size) / w;
      p.y = (y + p.y * size) / h;
      p.z *= size / w;
    }
    return result;
  }

  function detect(source: FrameSource, timestamp: number): Detection {
    if (closed) throw new Error("Tracker already closed");
    const w = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
    const h = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
    if (!w || !h || (!face && !segment))
      return { landmarks: null, pose: null, mask: null, recovered: false };
    const scale = Math.min(1, (face ? 512 : 320) / Math.max(w, h));
    const width = Math.max(1, Math.round(w * scale));
    const height = Math.max(1, Math.round(h * scale));
    if (frame.canvas.width !== width || frame.canvas.height !== height) {
      frame.canvas.width = width;
      frame.canvas.height = height;
    }
    frame.clearRect(0, 0, width, height);
    frame.drawImage(source, 0, 0, width, height);
    segmenter?.segmentForVideo(frame.canvas, timestamp, copyMask);
    if (faceEngine) {
      // ONNX inference is async; return the latest completed result and run
      // the newest snapshot in the background (at most one frame queued).
      schedule(frame.getImageData(0, 0, width, height));
      return {
        landmarks: lastOnnx?.landmarks ?? null,
        pose: lastOnnx?.pose ?? null,
        mask: pixels && output ? output.canvas : null,
        recovered: false,
        pending: !lastOnnx && (running !== null || pendingFrame !== null),
      };
    }
    let result = landmarker?.detectForVideo(frame.canvas, timestamp);
    const retry = face && !result?.faceLandmarks.length && !!lastFace;
    if (retry) result = recover(source, w, h, timestamp);
    const landmarks = result?.faceLandmarks[0] ?? null;
    if (landmarks) lastFace = { points: landmarks, time: timestamp };
    const pose = result?.facialTransformationMatrixes[0]?.data ?? null;
    return {
      landmarks,
      pose,
      recovered: retry && !!landmarks,
      mask: pixels && output ? output.canvas : null,
    };
  }

  async function detectAsync(source: FrameSource, timestamp: number): Promise<Detection> {
    const current = detect(source, timestamp);
    if (!faceEngine || !running) return current;
    await running;
    return {
      landmarks: lastOnnx?.landmarks ?? null,
      pose: lastOnnx?.pose ?? null,
      mask: current.mask,
      recovered: false,
      pending: false,
    };
  }
  return {
    detect,
    detectAsync,
    close,
    reset() {
      lastFace = null;
      lastOnnx = null;
      pendingFrame = null;
    },
  };
}
