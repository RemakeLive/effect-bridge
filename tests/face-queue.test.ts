import { expect, test } from "bun:test";
import { createFaceQueue } from "../web/face-queue.ts";
import type { FaceEngine } from "../web/onnx-tracking.ts";

type Result = Awaited<ReturnType<FaceEngine["detect"]>>;
const face: Result = { landmarks: [{ x: 1, y: 0, z: 0 }], pose: [] };
const image = (marker: number) =>
  ({ width: marker, height: 1, data: new Uint8ClampedArray(marker * 4) }) as ImageData;

function fixture() {
  const jobs: {
    frame: ImageData;
    resolve: (result: Result) => void;
    reject: (error: Error) => void;
  }[] = [];
  let releases = 0;
  const queue = createFaceQueue({
    detect: (frame) =>
      new Promise<Result>((resolve, reject) => jobs.push({ frame, resolve, reject })),
    close: () => {
      releases++;
    },
  });
  return { queue, jobs, releases: () => releases };
}

test("still transitions settle independently, including a blank frame", async () => {
  const { queue, jobs } = fixture();
  expect(queue.poll(() => image(1), true)).toEqual({ result: null, pending: true });
  await Promise.resolve();
  jobs[0].resolve(face);
  await queue.settle();
  expect(queue.poll(() => image(1), true)).toEqual({ result: face, pending: false });
  expect(jobs).toHaveLength(1);
  queue.reset();
  expect(queue.poll(() => image(2), true)).toEqual({ result: null, pending: true });
  await Promise.resolve();
  jobs[1].resolve(null);
  await queue.settle();
  expect(queue.poll(() => image(2), true)).toEqual({ result: null, pending: false });
  expect(jobs).toHaveLength(2);
  queue.reset();
  expect(queue.poll(() => image(3), true).pending).toBe(true);
  await Promise.resolve();
  jobs[2].resolve(face);
  expect(await queue.settle()).toEqual({ result: face, pending: false });
  queue.close();
});

test("a completion crossing reset cannot contaminate the new source", async () => {
  const { queue, jobs } = fixture();
  queue.poll(() => image(1), true);
  await Promise.resolve();
  queue.reset();
  queue.poll(() => image(2), true);
  await Promise.resolve();
  jobs[0].resolve(face);
  await Promise.resolve();
  expect(jobs[1].frame.width).toBe(2);
  expect(queue.poll(() => image(2), true)).toEqual({ result: null, pending: true });
  jobs[1].resolve(null);
  expect(await queue.settle()).toEqual({ result: null, pending: false });
});

test("continuous frames keep the last completed result and drop older queued snapshots", async () => {
  const { queue, jobs } = fixture();
  queue.poll(() => image(1), false);
  await Promise.resolve();
  queue.poll(() => image(2), false);
  queue.poll(() => image(3), false);
  await Promise.resolve();
  jobs[0].resolve(face);
  await Promise.resolve();
  expect(jobs.map(({ frame }) => frame.width)).toEqual([1, 3]);
  expect(queue.poll(() => image(4), false)).toEqual({ result: face, pending: false });
  jobs[1].resolve(null);
  await Promise.resolve();
  jobs[2].resolve(null);
  expect(await queue.settle()).toEqual({ result: null, pending: false });
});

test("inference failures surface instead of scheduling the failing engine again", async () => {
  const { queue, jobs, releases } = fixture();
  queue.poll(() => image(1), true);
  await Promise.resolve();
  const error = new Error("inference rejected");
  jobs[0].reject(error);
  await expect(queue.settle()).rejects.toThrow("inference rejected");
  expect(() => queue.poll(() => image(2), false)).toThrow("inference rejected");
  expect(jobs).toHaveLength(1);
  queue.close();
  queue.close();
  expect(releases()).toBe(1);
});

test("close waits for an in-flight session and discards queued work", async () => {
  const { queue, jobs, releases } = fixture();
  queue.poll(() => image(1), false);
  await Promise.resolve();
  queue.poll(() => image(2), false);
  queue.close();
  queue.close();
  expect(releases()).toBe(0);
  await Promise.resolve();
  jobs[0].resolve(face);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(jobs).toHaveLength(1);
  expect(releases()).toBe(1);
});
