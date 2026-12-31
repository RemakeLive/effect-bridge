import { afterAll, beforeAll, expect, test } from "bun:test";
import { sequence } from "../web/media.ts";

class PendingImage {
  static requests: PendingImage[] = [];
  complete = false;
  naturalWidth = 0;
  src = "";
  onerror?: () => void;
  constructor() {
    PendingImage.requests.push(this);
  }
}

const browserImage = globalThis.Image;
beforeAll(() => {
  globalThis.Image = PendingImage as unknown as typeof Image;
});
afterAll(() => {
  globalThis.Image = browserImage;
});

function fixture(length: number, first?: HTMLImageElement) {
  PendingImage.requests = [];
  const errors: Error[] = [];
  const frames = Array.from({ length }, (_, index) => index + ".png");
  const frame = sequence(
    { name: "test", frames },
    (error) => errors.push(error),
    "https://example.test/",
    first,
  );
  function requested(index: number) {
    const image = PendingImage.requests.findLast(({ src }) => src.endsWith(`/${index}.png`));
    if (!image) throw Error(`Frame ${index} was never requested`);
    return image;
  }
  return {
    errors,
    requests: () => PendingImage.requests.length,
    show: (index: number) => frame(index, 1)?.src.split("/").at(-1),
    decode: (index: number) => Object.assign(requested(index), { complete: true, naturalWidth: 1 }),
    fail(index: number) {
      const image = requested(index);
      image.complete = true;
      image.onerror?.();
    },
  };
}

test("a prefetched frame that decodes early does not replace the displayed one", () => {
  const { show, decode } = fixture(30);
  for (const index of [0, 4, 6]) {
    show(index);
    decode(index);
    expect(show(index)).toBe(index + ".png");
  }
  expect(show(7)).toBe("6.png");
  expect(show(8)).toBe("6.png");
  decode(13);
  expect(show(8)).toBe("6.png");
  decode(8);
  expect(show(8)).toBe("8.png");
});

test("looping and restarting hold the last frame until the first one decodes again", () => {
  for (const [length, last] of [
    [12, 11],
    [40, 20],
  ] as const) {
    const { show, decode } = fixture(length);
    show(last);
    decode(last);
    expect(show(last)).toBe(last + ".png");
    show(0);
    decode(3);
    expect(show(0)).toBe(last + ".png");
    decode(0);
    expect(show(0)).toBe("0.png");
  }
});

test("playback starts on the requested frame or on the one the caller decoded", () => {
  const pending = fixture(30);
  pending.show(0);
  pending.decode(3);
  expect(pending.show(0)).toBeUndefined();
  pending.decode(0);
  expect(pending.show(0)).toBe("0.png");

  const first = Object.assign(new PendingImage(), {
    complete: true,
    naturalWidth: 1,
    src: "https://example.test/0.png",
  }) as unknown as HTMLImageElement;
  const ready = fixture(30, first);
  expect(ready.show(2)).toBe("0.png");
  ready.decode(5);
  expect(ready.show(2)).toBe("0.png");
  ready.decode(2);
  expect(ready.show(2)).toBe("2.png");
});

test("a broken frame gives way to the next one so a timed gift can still start", () => {
  const { show, decode, fail, errors } = fixture(30);
  show(0);
  fail(0);
  fail(1);
  decode(3);
  expect(show(0)).toBeUndefined();
  decode(2);
  expect(show(0)).toBe("2.png");
  expect(errors.map(({ message }) => message)).toEqual(["Could not load sequence test"]);
});

test("frames outside the ten-frame window are released and decoded again on demand", () => {
  const { show, requests } = fixture(40);
  show(0);
  expect(requests()).toBe(10);
  show(1);
  expect(requests()).toBe(11);
  show(20);
  expect(requests()).toBe(21);
  show(0);
  expect(requests()).toBe(31);
});
