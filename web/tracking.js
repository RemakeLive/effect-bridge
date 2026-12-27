const defaultRoot = new URL("./vendor/mediapipe/", import.meta.url).href;

// The MediaPipe loader installs a global WASM factory while initializing a task.
// Serialize startup when the user rapidly changes effects.
let initializing = Promise.resolve();

export function createTracker({ face = false, segment = false, modelsBaseUrl = defaultRoot } = {}) {
  const tracker = initializing.then(() => initialize(face, segment, modelsBaseUrl));
  initializing = tracker.then(
    () => {},
    () => {},
  );
  return tracker;
}

async function initialize(face, segment, root) {
  let landmarker, recovery, segmenter, lastFace;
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
      const vision = await import(`${root}vision_bundle.mjs`);
      const files = await vision.FilesetResolver.forVisionTasks(`${root}wasm`);
      if (face) {
        const options = {
          baseOptions: { modelAssetPath: `${root}face_landmarker.task` },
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
          baseOptions: { modelAssetPath: `${root}selfie_segmenter.tflite` },
          runningMode: "VIDEO",
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        });
      }
    } catch (error) {
      close();
      throw new Error(`Tracking failed. Check WebGL 2 and run npm run models. ${error.message}`, {
        cause: error,
      });
    }
  }

  // Keep inference resolution independent of capture/recording resolution.
  // Mask generation always uses the entire input.
  const crop = face && document.createElement("canvas").getContext("2d");
  if (crop) crop.canvas.width = crop.canvas.height = 256;
  const frame = document.createElement("canvas").getContext("2d");
  const output = segment && document.createElement("canvas").getContext("2d");
  let pixels;

  function copyMask({ confidenceMasks }) {
    // SelfieSegmenter outputs just one channel, the probability of a person.
    // This borrowed buffer is valid only for the duration of the callback.
    const mask = confidenceMasks[0];
    if (!pixels || pixels.width !== mask.width || pixels.height !== mask.height) {
      output.canvas.width = mask.width;
      output.canvas.height = mask.height;
      pixels = output.createImageData(mask.width, mask.height);
      pixels.data.fill(255);
    }
    const probability = mask.getAsFloat32Array();
    const data = pixels.data;
    for (let i = 0, j = 0; i < probability.length; i++, j += 4) {
      data[j] = data[j + 1] = data[j + 2] = probability[i] * 255;
    }
    output.putImageData(pixels, 0, 0);
  }

  function recover(source, w, h, timestamp) {
    if (!lastFace || timestamp - lastFace.time > 500) return null;
    const { points } = lastFace;
    const size = Math.min(
      w,
      h,
      2.6 * Math.hypot((points[10].x - points[152].x) * w, (points[10].y - points[152].y) * h),
    );
    if (size < 32) return null;
    const x = Math.max(0, Math.min(w - size, ((points[234].x + points[454].x) * w) / 2 - size / 2));
    const y = Math.max(0, Math.min(h - size, ((points[10].y + points[152].y) * h) / 2 - size / 2));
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

  function detect(source, timestamp) {
    if (closed) throw new Error("Tracker already closed");
    const w = source.videoWidth ?? source.width;
    const h = source.videoHeight ?? source.height;
    if (!w || !h || (!face && !segment)) return { landmarks: null, mask: null };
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
    const retry = face && !result.faceLandmarks.length && !!lastFace;
    if (retry) result = recover(source, w, h, timestamp);
    const landmarks = result?.faceLandmarks[0] ?? null;
    if (landmarks) lastFace = { points: landmarks, time: timestamp };
    const pose = result?.facialTransformationMatrixes[0]?.data;
    segmenter?.segmentForVideo(frame.canvas, timestamp, copyMask);
    return {
      landmarks,
      pose,
      recovered: retry && !!landmarks,
      mask: pixels ? output.canvas : null,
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
