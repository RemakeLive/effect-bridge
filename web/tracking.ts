import type {
  FaceLandmarker,
  FaceLandmarkerResult,
  ImageSegmenter,
  ImageSegmenterResult,
} from "@mediapipe/tasks-vision";
import type { FrameSource } from "./index.js";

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
}

export interface Tracker {
  detect(source: FrameSource, timestamp: number): Detection;
  close(): void;
  reset(): void;
}

export type ModelLoader = (kind: "face" | "segment") => Promise<Uint8Array>;

interface TrackerOptions {
  modelLoader?: ModelLoader | undefined;
  face?: boolean;
  segment?: boolean;
  modelsBaseUrl?: string | undefined;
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
}: TrackerOptions = {}): Promise<Tracker> {
  const tracker = initializing.then(() => initialize(face, segment, modelsBaseUrl, modelLoader));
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
): Promise<Tracker> {
  let landmarker: FaceLandmarker | undefined;
  let recovery: FaceLandmarker | undefined;
  let segmenter: ImageSegmenter | undefined;
  let lastFace: { points: Landmark[]; time: number } | null = null;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    landmarker?.close();
    recovery?.close();
    segmenter?.close();
  }

  if (face || segment) {
    try {
      const vision: typeof import("@mediapipe/tasks-vision") = await import(
        /* @vite-ignore */ `${root}vision_bundle.mjs`
      );
      const files = await vision.FilesetResolver.forVisionTasks(`${root}wasm`);
      if (face) {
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
  const crop = face ? surface() : null;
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
    let result = landmarker?.detectForVideo(frame.canvas, timestamp);
    const retry = face && !result?.faceLandmarks.length && !!lastFace;
    if (retry) result = recover(source, w, h, timestamp);
    const landmarks = result?.faceLandmarks[0] ?? null;
    if (landmarks) lastFace = { points: landmarks, time: timestamp };
    const pose = result?.facialTransformationMatrixes[0]?.data ?? null;
    segmenter?.segmentForVideo(frame.canvas, timestamp, copyMask);
    return {
      landmarks,
      pose,
      recovered: retry && !!landmarks,
      mask: pixels && output ? output.canvas : null,
    };
  }

  return {
    detect,
    close,
    reset() {
      lastFace = null;
    },
  };
}
