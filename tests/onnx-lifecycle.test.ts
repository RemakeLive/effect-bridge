import { expect, test } from "bun:test";
import { createFaceEngine } from "../web/onnx-tracking.ts";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

async function fakeRuntime(failAt: number) {
  const directory = await mkdtemp(join(tmpdir(), "effect-ort-"));
  const module = join(directory, "runtime.mjs");
  await writeFile(
    module,
    `
    export const env = { wasm: {} };
    export const counts = { creates: 0, releases: 0 };
    export const InferenceSession = {
      async create() {
        if (++counts.creates === ${failAt}) throw new Error("create failed");
        return { async release() { counts.releases++; } };
      }
    };
  `,
  );
  const ortUrl = pathToFileURL(module).href;
  const runtime = (await import(ortUrl)) as { counts: { creates: number; releases: number } };
  return {
    options: {
      detector: new Uint8Array(),
      mesh: new Uint8Array(),
      canonical: new Float32Array(),
      ortUrl,
      wasmUrl: "",
    },
    counts: runtime.counts,
    close: () => rm(directory, { recursive: true }),
  };
}

test("partial ONNX initialization releases the detector", async () => {
  const mock = await fakeRuntime(2);
  try {
    await expect(createFaceEngine(mock.options)).rejects.toThrow("create failed");
    expect(mock.counts).toEqual({ creates: 2, releases: 1 });
  } finally {
    await mock.close();
  }
});

test("first-session failure has nothing to release", async () => {
  const mock = await fakeRuntime(1);
  try {
    await expect(createFaceEngine(mock.options)).rejects.toThrow("create failed");
    expect(mock.counts).toEqual({ creates: 1, releases: 0 });
  } finally {
    await mock.close();
  }
});

test("closing the engine twice releases each session only once", async () => {
  const mock = await fakeRuntime(0);
  try {
    const engine = await createFaceEngine(mock.options);
    engine.close();
    engine.close();
    expect(mock.counts).toEqual({ creates: 2, releases: 2 });
  } finally {
    await mock.close();
  }
});
