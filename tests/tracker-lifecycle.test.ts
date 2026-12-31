import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createTracker } from "../web/tracking.ts";

const resources = `
  export const created = [], closed = [];
  export const plan = { attempts: 0, failAt: 0 };
  export function open(name) {
    if (++plan.attempts === plan.failAt) throw new Error(name + " failed");
    created.push(name);
    return () => void closed.push(name);
  }
`;
const runtime = `
  import { open } from "../resources.mjs";
  export const env = { wasm: {} };
  export const InferenceSession = {
    async create() {
      const close = open("session");
      return { release: async () => close() };
    },
  };
`;
const vision = `
  import { open } from "../resources.mjs";
  const task = (name) => ({
    createFromOptions: async (files, { runningMode }) => ({ close: open(name + runningMode) }),
  });
  export const FilesetResolver = { forVisionTasks: async () => ({}) };
  export const FaceLandmarker = task("face");
  export const ImageSegmenter = task("segmenter");
`;
interface Resources {
  created: string[];
  closed: string[];
  plan: { failAt: number };
}

const engines = [
  { provider: "onnx", segment: false, tasks: ["session", "session"] },
  { provider: "onnx", segment: true, tasks: ["session", "session", "segmenterVIDEO"] },
  { provider: "mediapipe", segment: false, tasks: ["faceVIDEO", "faceIMAGE"] },
  { provider: "mediapipe", segment: true, tasks: ["faceVIDEO", "faceIMAGE", "segmenterVIDEO"] },
] as const;

let directory: string;
let warnings: ReturnType<typeof spyOn>;
const browserDocument = globalThis.document;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "effect-tracker-"));
  warnings = spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  globalThis.document = browserDocument;
  warnings.mockRestore();
  await rm(directory, { recursive: true });
});

async function fixture(
  { provider, segment }: (typeof engines)[number],
  { surfaces = Infinity, failAt = 0 },
) {
  const root = await mkdtemp(join(directory, "run-"));
  await mkdir(join(root, "onnxruntime"));
  await mkdir(join(root, "mediapipe"));
  await writeFile(join(root, "resources.mjs"), resources);
  await writeFile(join(root, "onnxruntime/ort.wasm.min.mjs"), runtime);
  await writeFile(join(root, "mediapipe/vision_bundle.mjs"), vision);
  const url = (path: string) => pathToFileURL(join(root, path)).href;
  const opened = (await import(url("resources.mjs"))) as Resources;
  opened.plan.failAt = failAt;
  globalThis.document = {
    createElement() {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => (surfaces-- > 0 ? { canvas } : null),
      };
      return canvas;
    },
  } as unknown as Document;
  const tracker = createTracker({
    face: true,
    segment,
    provider,
    modelsBaseUrl: url("mediapipe") + "/",
    modelLoader: async (kind) =>
      new TextEncoder().encode(kind === "canonical" ? "v 0 0 0\n".repeat(468) : ""),
  });
  return { tracker, ...opened };
}

for (const engine of engines) {
  const name = engine.provider + (engine.segment ? " with segmentation" : "");

  test(`${name} leaves no session open without a 2D canvas`, async () => {
    for (const surfaces of [0, 1, 2]) {
      const { tracker, created, closed } = await fixture(engine, { surfaces });
      const failure = await tracker.then((ready) => ready.close()).catch((error: Error) => error);
      if (!surfaces) expect(String(failure)).toContain("Canvas 2D is required for tracking");
      expect(closed.toSorted()).toEqual(created.toSorted());
    }
  });

  test(`${name} releases every session once after a partial failure or a close`, async () => {
    for (let failAt = 0; failAt <= engine.tasks.length; failAt++) {
      const { tracker, created, closed } = await fixture(engine, { failAt });
      const ready = await tracker.catch(() => null);
      if (!failAt) expect(created).toEqual([...engine.tasks]);
      ready?.close();
      ready?.close();
      expect(closed.toSorted()).toEqual(created.toSorted());
    }
  });
}
