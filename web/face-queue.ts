import type { FaceEngine } from "./onnx-tracking.js";

type Result = Awaited<ReturnType<FaceEngine["detect"]>>;

/** One in-flight snapshot and one replaceable queued snapshot, scoped to a source. */
export function createFaceQueue(engine: FaceEngine) {
  let generation = 0;
  let completed: Result | undefined;
  let failure: { error: unknown } | undefined;
  let queued: { frame: ImageData; generation: number } | undefined;
  let running: Promise<void> | undefined;
  let requested = false;
  let closed = false;

  function reset() {
    generation++;
    completed = undefined;
    failure = undefined;
    queued = undefined;
    requested = false;
  }

  function read() {
    if (failure) throw failure.error;
    return { result: completed ?? null, pending: completed === undefined };
  }

  function poll(snapshot: () => ImageData, still: boolean, fresh = false) {
    if (closed) throw new Error("Face queue already closed");
    if (failure) throw failure.error;
    if (!still || fresh || !requested) {
      requested = true;
      queued = { frame: snapshot(), generation };
      if (!running) {
        running = Promise.resolve().then(async () => {
          while (queued && !closed) {
            const current = queued;
            queued = undefined;
            try {
              const result = await engine.detect(current.frame);
              if (!closed && current.generation === generation) completed = result;
            } catch (error) {
              if (!closed && current.generation === generation) {
                failure = { error };
                queued = undefined;
              }
            }
          }
          running = undefined;
        });
      }
    }
    return read();
  }

  async function settle() {
    const current = generation;
    await running;
    if (closed || current !== generation) throw new Error("Tracking source changed");
    return read();
  }

  return {
    poll,
    settle,
    reset,
    close() {
      if (closed) return;
      closed = true;
      reset();
      if (running) void running.then(() => engine.close());
      else engine.close();
    },
  };
}
