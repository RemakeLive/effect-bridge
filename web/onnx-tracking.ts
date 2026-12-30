// ONNX face tracker: BlazeFace detector + FaceMesh 468 landmarks, both
// Apache-2.0 weights exported to ONNX by yakhyo/mediapipe-face-mesh-onnx
// from Google's MediaPipe releases. Anchor decoding, weighted NMS and the
// ROI recipe are adapted from that project's Python post-processing (also
// Apache-2.0). Runtime is onnxruntime-web (MIT), loaded as an external
// vendor bundle like the MediaPipe runtime, so the editor bundle stays lean
// and nothing loads until tracking is requested.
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

const DETECTOR_SIZE = 128;
const MESH_SIZE = 192;
const NUM_LANDMARKS = 468;
const DEPTH_SCALE = 0.65;

// Bilinear sampling of an affine-warped square. `map` sends destination
// pixel coordinates to source pixel coordinates [a, b, tx, c, d, ty].
function sample(
  image: ImageData,
  map: readonly number[],
  size: number,
  mode: "01" | "pm1",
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
          v += (data[(yy * width + xx) * 4 + ch] / 255) * wgt;
        }
        out[ch * size * size + y * size + x] = mode === "pm1" ? v * 2 - 1 : v;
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

// SSD anchors for BlazeFace short-range at 128x128: strides [8, 16, 16, 16]
// with per-layer aspect interpolation, grouped while strides stay equal.
const anchors: Float32Array = (() => {
  const values: number[] = [];
  const strides = [8, 16, 16, 16];
  let idx = 0;
  while (idx < strides.length) {
    let last = idx;
    while (last < strides.length && strides[last] === strides[idx]) last++;
    const repeats = 2 * (last - idx);
    const cells = DETECTOR_SIZE / strides[idx];
    for (let y = 0; y < cells; y++)
      for (let x = 0; x < cells; x++)
        for (let r = 0; r < repeats; r++) values.push((x + 0.5) / cells, (y + 0.5) / cells);
    idx = last;
  }
  return Float32Array.from(values);
})();

interface Detection {
  score: number;
  box: [number, number, number, number]; // x1, y1, x2, y2 in pixels
  keypoints: [number, number][]; // 6 points in pixels
}

// Weighted NMS (MediaPipe DetectionToRoi/SSD style): candidates overlapping
// the top detection are score-averaged instead of discarded.
function weightedNms(rows: number[][]): number[][] {
  const remaining = rows.sort((a, b) => b[0] - a[0]);
  const out: number[][] = [];
  while (remaining.length) {
    const top = remaining[0];
    const [tx1, ty1, tx2, ty2] = [
      top[1] - top[3] / 2,
      top[2] - top[4] / 2,
      top[1] + top[3] / 2,
      top[2] + top[4] / 2,
    ];
    const group: number[][] = [];
    const rest: number[][] = [];
    for (const row of remaining) {
      const x1 = row[1] - row[3] / 2,
        y1 = row[2] - row[4] / 2,
        x2 = row[1] + row[3] / 2,
        y2 = row[2] + row[4] / 2;
      const inter =
        Math.max(0, Math.min(x2, tx2) - Math.max(x1, tx1)) *
        Math.max(0, Math.min(y2, ty2) - Math.max(y1, ty1));
      const union = (x2 - x1) * (y2 - y1) + (tx2 - tx1) * (ty2 - ty1) - inter;
      (inter / Math.max(union, 1e-9) > 0.3 ? group : rest).push(row);
    }
    const sum = group.reduce((s, row) => s + row[0], 0);
    const blended = [...top];
    for (let i = 1; i < top.length; i++)
      blended[i] = group.reduce((s, row) => s + row[i] * row[0], 0) / sum;
    out.push(blended);
    remaining.length = 0;
    remaining.push(...rest);
  }
  return out;
}

function decodeDetections(
  regressors: Float32Array,
  logits: Float32Array,
  width: number,
  height: number,
): Detection[] {
  const scale = DETECTOR_SIZE / Math.max(width, height);
  const padX = (DETECTOR_SIZE - width * scale) / 2;
  const padY = (DETECTOR_SIZE - height * scale) / 2;
  const rows: number[][] = [];
  for (let i = 0; i < 896; i++) {
    const score = 1 / (1 + Math.exp(-logits[i]));
    if (score < 0.5) continue;
    const ax = anchors[i * 2],
      ay = anchors[i * 2 + 1];
    const reg = regressors.subarray(i * 16, i * 16 + 16);
    const row = [
      score,
      reg[0] / DETECTOR_SIZE + ax,
      reg[1] / DETECTOR_SIZE + ay,
      reg[2] / DETECTOR_SIZE,
      reg[3] / DETECTOR_SIZE,
    ];
    for (let k = 0; k < 6; k++)
      row.push(reg[4 + 2 * k] / DETECTOR_SIZE + ax, reg[5 + 2 * k] / DETECTOR_SIZE + ay);
    rows.push(row);
  }
  const unletterbox = (nx: number, ny: number): [number, number] => [
    (nx * DETECTOR_SIZE - padX) / scale,
    (ny * DETECTOR_SIZE - padY) / scale,
  ];
  return weightedNms(rows).map((row) => {
    const [cx, cy] = unletterbox(row[1], row[2]);
    const hw = (row[3] * DETECTOR_SIZE) / scale / 2;
    const hh = (row[4] * DETECTOR_SIZE) / scale / 2;
    return {
      score: row[0],
      box: [cx - hw, cy - hh, cx + hw, cy + hh] as [number, number, number, number],
      keypoints: Array.from({ length: 6 }, (_, k) =>
        unletterbox(row[5 + 2 * k], row[6 + 2 * k]),
      ) as [number, number][],
    };
  });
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
  const meshSession = await ort.InferenceSession.create(options.mesh, {
    executionProviders: ["wasm"],
  });
  let closed = false;
  async function detect(image: ImageData) {
    if (closed) throw Error("Face engine already closed");
    const { width, height } = image;
    // Detector letterbox: longest side to 128, centered, normalized [-1, 1].
    const scale = DETECTOR_SIZE / Math.max(width, height);
    const padX = (DETECTOR_SIZE - width * scale) / 2;
    const padY = (DETECTOR_SIZE - height * scale) / 2;
    const detectorData = sample(
      image,
      [1 / scale, 0, -padX / scale, 0, 1 / scale, -padY / scale],
      DETECTOR_SIZE,
      "pm1",
    );
    const detOut = await detectorSession.run({
      [detectorSession.inputNames[0]]: tensor(detectorData, DETECTOR_SIZE),
    });
    const regressors = detOut[detectorSession.outputNames[0]].data;
    const logits = detOut[detectorSession.outputNames[1]].data;
    const detections = decodeDetections(regressors, logits, width, height);
    const face = detections[0];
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
      closed = true;
      void detectorSession.release?.();
      void meshSession.release?.();
    },
  };
}
