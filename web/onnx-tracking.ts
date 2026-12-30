// ONNX face tracker: YuNet detector (MIT, OpenCV Zoo 2026may dynamic
// variant) + FaceMesh 468 landmarks (Apache-2.0 weights exported to ONNX
// by yakhyo/mediapipe-face-mesh-onnx from Google's MediaPipe releases).
// YuNet decoding follows the upstream head layout (score = sqrt(cls*obj),
// box/landmark offsets in cells, greedy NMS); the ROI recipe is adapted
// from the yakhyo post-processing (also Apache-2.0). Runtime is
// onnxruntime-web (MIT), loaded as an external vendor bundle like the
// MediaPipe runtime, so the editor bundle stays lean and nothing loads
// until tracking is requested. Detection runs at 320px and only escalates
// to 640px when no face is found there, for small/distant faces.
//
// The ONNX graphs are bare networks (no MediaPipe graph post-processing):
// detector boxes/keypoints are decoded here, the mesh sees a square ROI
// rotated to the eye line, and the head pose that the gift renderer expects
// is recovered by fitting the canonical face model to the measured 3D
// landmarks (Horn/Kabsch; the network depth is scaled by 0.65, calibrated
// against MediaPipe's facial transformation matrices to ~1° yaw error).
import type { Landmark } from "./tracking.js";

interface OrtTensorLike {
  data: Float32Array;
  dims: readonly number[];
}
interface OrtSessionLike {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensorLike>>;
  release?: () => Promise<void>;
}
interface OrtModuleLike {
  Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown;
  InferenceSession: {
    create(model: Uint8Array, options?: unknown): Promise<OrtSessionLike>;
  };
  env: { wasm: Record<string, unknown> };
}

export interface FaceEngine {
  detect(image: ImageData): Promise<{ landmarks: Landmark[]; pose: number[] } | null>;
  close(): void;
}

const DETECTOR_SIZES = [320, 640] as const;
const MESH_SIZE = 192;
const NUM_LANDMARKS = 468;
const DEPTH_SCALE = 0.65;

// Bilinear sampling of an affine-warped square. `map` sends destination
// pixel coordinates to source pixel coordinates [a, b, tx, c, d, ty].
function sample(
  image: ImageData,
  map: readonly number[],
  size: number,
  mode: "01" | "pm1" | "raw",
  order: "rgb" | "bgr" = "rgb",
): Float32Array {
  const { data, width, height } = image;
  const out = new Float32Array(3 * size * size);
  const [a, b, tx, c, d, ty] = map;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = a * x + b * y + tx;
      const sy = c * x + d * y + ty;
      const x0 = Math.floor(sx),
        y0 = Math.floor(sy);
      const fx = sx - x0,
        fy = sy - y0;
      for (let ch = 0; ch < 3; ch++) {
        let v = 0;
        for (const [xx, yy, wgt] of [
          [x0, y0, (1 - fx) * (1 - fy)],
          [x0 + 1, y0, fx * (1 - fy)],
          [x0, y0 + 1, (1 - fx) * fy],
          [x0 + 1, y0 + 1, fx * fy],
        ] as const) {
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          v += (data[(yy * width + xx) * 4 + (order === "bgr" ? 2 - ch : ch)] / 255) * wgt;
        }
        out[ch * size * size + y * size + x] =
          mode === "pm1" ? v * 2 - 1 : mode === "raw" ? v * 255 : v;
      }
    }
  }
  return out;
}

// OpenCV getRotationMatrix2D(center, angleDeg, scale) with the usual
// translation recentring, returned with its affine inverse. Warping dst->src
// uses the inverse, exactly as cv2.warpAffine does by default; landmarks in
// crop pixels map back to image pixels through the same inverse.
function roiMaps(cx: number, cy: number, side: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  const scale = MESH_SIZE / side;
  const alpha = scale * Math.cos(rad),
    beta = scale * Math.sin(rad);
  const m = [
    alpha,
    beta,
    (1 - alpha) * cx - beta * cy + (MESH_SIZE / 2 - cx),
    -beta,
    alpha,
    beta * cx + (1 - alpha) * cy + (MESH_SIZE / 2 - cy),
  ];
  const det = m[0] * m[4] - m[1] * m[3];
  const inv = [
    m[4] / det,
    -m[1] / det,
    (m[1] * m[5] - m[4] * m[2]) / det,
    -m[3] / det,
    m[0] / det,
    (m[3] * m[2] - m[0] * m[5]) / det,
  ];
  return inv;
}

interface YunetFace {
  score: number;
  box: [number, number, number, number]; // x1, y1, x2, y2 in source pixels
  keypoints: [number, number][]; // 5 points in source pixels
}

// YuNet decode (OpenCV Zoo layout): per stride in {8, 16, 32} the heads are
// cls/obj scores, bbox (center offsets in cells, log size in strides) and
// 5-landmark offsets in cells from each cell's corner. Score is
// sqrt(cls * obj) clamped to [0, 1], then greedy NMS at IoU 0.3.
function decodeYuNet(
  outputs: Record<string, OrtTensorLike>,
  size: number,
  width: number,
  height: number,
): YunetFace[] {
  const faces: YunetFace[] = [];
  const sx = width / size;
  const sy = height / size;
  for (const stride of [8, 16, 32]) {
    const cls = outputs[`cls_${stride}`]?.data;
    const obj = outputs[`obj_${stride}`]?.data;
    const bbox = outputs[`bbox_${stride}`]?.data;
    const kps = outputs[`kps_${stride}`]?.data;
    if (!cls || !obj || !bbox || !kps) continue;
    const cols = size / stride;
    for (let index = 0; index < cls.length; index++) {
      const score = Math.sqrt(
        Math.min(1, Math.max(0, cls[index])) * Math.min(1, Math.max(0, obj[index])),
      );
      if (score < 0.5) continue;
      const col = index % cols;
      const row = Math.floor(index / cols);
      const cx = (col + bbox[index * 4]) * stride;
      const cy = (row + bbox[index * 4 + 1]) * stride;
      const w = Math.exp(bbox[index * 4 + 2]) * stride;
      const h = Math.exp(bbox[index * 4 + 3]) * stride;
      faces.push({
        score,
        box: [(cx - w / 2) * sx, (cy - h / 2) * sy, (cx + w / 2) * sx, (cy + h / 2) * sy],
        keypoints: Array.from({ length: 5 }, (_, k) => [
          (kps[index * 10 + 2 * k] + col) * stride * sx,
          (kps[index * 10 + 2 * k + 1] + row) * stride * sy,
        ]) as [number, number][],
      });
    }
  }
  faces.sort((a, b) => b.score - a.score);
  const kept: YunetFace[] = [];
  for (const face of faces) {
    const [x1, y1, x2, y2] = face.box;
    const suppressed = kept.some((other) => {
      const [ox1, oy1, ox2, oy2] = other.box;
      const iw = Math.max(0, Math.min(x2, ox2) - Math.max(x1, ox1));
      const ih = Math.max(0, Math.min(y2, oy2) - Math.max(y1, oy1));
      const inter = iw * ih;
      const union = (x2 - x1) * (y2 - y1) + (ox2 - ox1) * (oy2 - oy1) - inter;
      return inter / Math.max(union, 1e-9) > 0.3;
    });
    if (!suppressed) kept.push(face);
  }
  return kept;
}

export function parseCanonical(text: string): Float32Array {
  const points = new Float32Array(NUM_LANDMARKS * 3);
  let found = 0;
  for (const line of text.split("\n")) {
    if (!line.startsWith("v ") || found >= NUM_LANDMARKS) continue;
    const [, x, y, z] = line.split(/\s+/);
    points[found * 3] = Number(x);
    points[found * 3 + 1] = Number(y);
    points[found * 3 + 2] = Number(z);
    found++;
  }
  if (found !== NUM_LANDMARKS) throw Error("Canonical face model has " + found + " points");
  return points;
}

// Horn's quaternion Kabsch: rotation mapping centered canonical points to
// centered measured points, via the largest eigenvector of the 4x4 profile
// matrix (cyclic Jacobi eigensolver for the symmetric matrix).
function kabschRotation(canonical: Float32Array, measured: ArrayLike<number>): number[] {
  const n = NUM_LANDMARKS;
  const cc = [0, 0, 0];
  const mc = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < 3; a++) {
      cc[a] += canonical[i * 3 + a] / n;
      mc[a] += measured[i * 3 + a] / n;
    }
  }
  const h = new Array(9).fill(0);
  for (let i = 0; i < n; i++) {
    const c = [
      canonical[i * 3] - cc[0],
      canonical[i * 3 + 1] - cc[1],
      canonical[i * 3 + 2] - cc[2],
    ];
    const m = [measured[i * 3] - mc[0], measured[i * 3 + 1] - mc[1], measured[i * 3 + 2] - mc[2]];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) h[a * 3 + b] += c[a] * m[b];
  }
  const [sxx, sxy, sxz, syx, syy, syz, szx, szy, szz] = h;
  const N = [
    [sxx + syy + szz, syz - szy, szx - sxz, sxy - syx],
    [syz - szy, sxx - syy - szz, sxy + syx, szx + sxz],
    [szx - sxz, sxy + syx, -sxx + syy - szz, syz + szy],
    [sxy - syx, szx + sxz, syz + szy, -sxx - syy + szz],
  ].map((row) => [...row]);
  const V = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += N[p][q] * N[p][q];
    if (off < 1e-18) break;
    for (let p = 0; p < 3; p++) {
      for (let q = p + 1; q < 4; q++) {
        if (Math.abs(N[p][q]) < 1e-15) continue;
        const theta = 0.5 * Math.atan2(2 * N[p][q], N[q][q] - N[p][p]);
        const c = Math.cos(theta),
          s = Math.sin(theta);
        for (let k = 0; k < 4; k++) {
          const nkp = c * N[k][p] - s * N[k][q];
          const nkq = s * N[k][p] + c * N[k][q];
          N[k][p] = nkp;
          N[k][q] = nkq;
        }
        for (let k = 0; k < 4; k++) {
          const npk = c * N[p][k] - s * N[q][k];
          const nqk = s * N[p][k] + c * N[q][k];
          N[p][k] = npk;
          N[q][k] = nqk;
        }
        for (let k = 0; k < 4; k++) {
          const vkp = c * V[k][p] - s * V[k][q];
          const vkq = s * V[k][p] + c * V[k][q];
          V[k][p] = vkp;
          V[k][q] = vkq;
        }
      }
    }
  }
  let best = 0;
  for (let i = 1; i < 4; i++) if (N[i][i] > N[best][best]) best = i;
  const [w, x, y, z] = [V[0][best], V[1][best], V[2][best], V[3][best]];
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - w * z),
    2 * (x * z + w * y),
    2 * (x * y + w * z),
    1 - 2 * (x * x + z * z),
    2 * (y * z - w * x),
    2 * (x * z - w * y),
    2 * (y * z + w * x),
    1 - 2 * (x * x + y * y),
  ];
}

// MediaPipe's pose rows are the transpose of the canonical->camera rotation
// with y/z flipped (canonical y-up/z-toward-viewer vs image y-down/z-away).
// Calibrated against MediaPipe matrices: pose = R^T * diag(1, -1, -1).
export function poseFromMeasured(canonical: Float32Array, measuredPx: ArrayLike<number>): number[] {
  const r = kabschRotation(canonical, measuredPx);
  const d = [r[0], -r[3], -r[6], r[1], -r[4], -r[7], r[2], -r[5], -r[8]];
  return [...d.slice(0, 3), 0, ...d.slice(3, 6), 0, ...d.slice(6), 0, 0, 0, 0, 1];
}

export interface FaceEngineOptions {
  detector: Uint8Array;
  mesh: Uint8Array;
  canonical: Float32Array;
  /** URL of the onnxruntime-web module (vendor bundle, loaded on demand). */
  ortUrl: string;
  /** Directory holding the ort-wasm-*.wasm binaries. */
  wasmUrl: string;
}

export async function createFaceEngine(options: FaceEngineOptions): Promise<FaceEngine> {
  const ort = (await import(/* @vite-ignore */ options.ortUrl)) as OrtModuleLike;
  ort.env.wasm.wasmPaths = options.wasmUrl;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const tensor = (data: Float32Array, size: number) =>
    new ort.Tensor("float32", data, [1, 3, size, size]);
  const detectorSession = await ort.InferenceSession.create(options.detector, {
    executionProviders: ["wasm"],
  });
  let meshSession: OrtSessionLike;
  try {
    meshSession = await ort.InferenceSession.create(options.mesh, {
      executionProviders: ["wasm"],
    });
  } catch (error) {
    // The engine never owns a close handle if initialization fails halfway.
    await detectorSession.release?.().catch(() => {});
    throw error;
  }
  let closed = false;
  async function detect(image: ImageData) {
    if (closed) throw Error("Face engine already closed");
    const { width, height } = image;
    // YuNet: BGR stretch to a square input, no normalization. The dynamic
    // graph accepts 320 (normal close-ups) and 640 (small/distant faces);
    // only escalate when the smaller size finds nothing.
    let face: YunetFace | undefined;
    for (const size of DETECTOR_SIZES) {
      const detectorData = sample(
        image,
        [width / size, 0, 0, 0, height / size, 0],
        size,
        "raw",
        "bgr",
      );
      const detOut = await detectorSession.run({
        [detectorSession.inputNames[0]]: tensor(detectorData, size),
      });
      face = decodeYuNet(detOut, size, width, height)[0];
      if (face) break;
    }
    if (!face) return null;
    // ROI: square crop at 1.5x the box long side, rotated to the eye line.
    const [x1, y1, x2, y2] = face.box;
    const side = 1.5 * Math.max(x2 - x1, y2 - y1);
    if (!(side > 0)) return null;
    const [ex1, ey1] = face.keypoints[0];
    const [ex2, ey2] = face.keypoints[1];
    const angle = (Math.atan2(ey2 - ey1, ex2 - ex1) * 180) / Math.PI;
    const inv = roiMaps((x1 + x2) / 2, (y1 + y2) / 2, side, angle);
    const meshData = sample(image, inv, MESH_SIZE, "01");
    const meshOut = await meshSession.run({
      [meshSession.inputNames[0]]: tensor(meshData, MESH_SIZE),
    });
    const presence = meshOut[meshSession.outputNames[1]]?.data[0] ?? 0;
    if (1 / (1 + Math.exp(-presence)) < 0.5) return null;
    const raw = meshOut[meshSession.outputNames[0]].data;
    const landmarks: Landmark[] = new Array(NUM_LANDMARKS);
    const measuredPx = new Float32Array(NUM_LANDMARKS * 3);
    for (let i = 0; i < NUM_LANDMARKS; i++) {
      const cx = raw[i * 3],
        cy = raw[i * 3 + 1];
      const px = inv[0] * cx + inv[1] * cy + inv[2];
      const py = inv[3] * cx + inv[4] * cy + inv[5];
      const pz = raw[i * 3 + 2] * (side / MESH_SIZE);
      landmarks[i] = { x: px / width, y: py / height, z: pz / width };
      measuredPx[i * 3] = px;
      measuredPx[i * 3 + 1] = py;
      measuredPx[i * 3 + 2] = pz * DEPTH_SCALE;
    }
    return { landmarks, pose: poseFromMeasured(options.canonical, measuredPx) };
  }
  return {
    detect,
    close() {
      if (closed) return;
      closed = true;
      void detectorSession.release?.().catch(console.error);
      void meshSession.release?.().catch(console.error);
    },
  };
}
