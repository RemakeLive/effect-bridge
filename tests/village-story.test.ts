import { expect, test } from "bun:test";
import { villageBeat, villageCaptions, villageDuration } from "../web/village-story.ts";

test("every chapter has a caption at its exact start", () => {
  for (const [index, seconds] of [0, 5, 10, 16, 21, 27].entries()) {
    expect(villageBeat(seconds)).toMatchObject({
      index,
      caption: villageCaptions[index],
      progress: 0,
    });
  }
});

test("the story loops and supports backwards scrubbing", () => {
  expect(villageBeat(villageDuration)).toEqual(villageBeat(0));
  expect(villageBeat(-1)).toEqual(villageBeat(villageDuration - 1));
  for (let t = 0; t < villageDuration; t += 1 / 30) {
    expect(villageBeat(t).progress).toBeGreaterThanOrEqual(0);
    expect(villageBeat(t).progress).toBeLessThan(1);
  }
});
