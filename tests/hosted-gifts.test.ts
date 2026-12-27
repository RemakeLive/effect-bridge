import assert from "node:assert/strict";
import { spyOn, test } from "bun:test";
import { createHostedGifts } from "../web/ui/hosted-gifts.ts";
import entries from "../web/tiktok-gifts.json" with { type: "json" };

const network: { fetch(input: RequestInfo | URL, options?: RequestInit): Promise<Response> } =
  globalThis;

test("Pages preloads only the four pinned gifts and retries failed resources independently", async () => {
  const fetcher = spyOn(network, "fetch").mockImplementation(
    async () => new Response(null, { status: 503 }),
  );
  const hosted = createHostedGifts();
  try {
    const ids = ["7934", "6104", "7168", "5655"];
    assert.deepEqual(
      hosted.gifts.map((gift) => gift.id),
      ids,
    );
    assert.deepEqual(
      hosted.gifts.map((gift) => gift.kind),
      ["sequence", "model", "video", "image"],
    );
    const urls = ids.flatMap((id) => {
      const pin = entries.find((entry) => String(entry.id) === id)!;
      return pin.archive ? [pin.icon, pin.archive] : [pin.icon];
    });
    assert.deepEqual(
      fetcher.mock.calls.map(([url]) => url),
      urls,
    );
    for (const [, options] of fetcher.mock.calls) {
      assert.equal(options?.credentials, "omit");
      assert.equal(options?.referrerPolicy, "no-referrer");
      assert.equal(options?.redirect, "error");
    }
    const cap = hosted.prepare("6104");
    assert.equal(hosted.prepare("6104"), cap);
    await assert.rejects(cap, /503/);
    assert.equal(fetcher.mock.calls.length, 7);
    await assert.rejects(hosted.prepare("6104"), /503/);
    assert.equal(fetcher.mock.calls.length, 8);
    assert.equal(fetcher.mock.calls.at(-1)?.[0], urls[3]);
    await assert.rejects(hosted.icon("6427"), /Unknown hosted gift/);
    await assert.rejects(hosted.prepare("https://example.org/"), /Unknown hosted gift/);
    assert.equal(fetcher.mock.calls.length, 8);
    hosted.close();
    for (const [, options] of fetcher.mock.calls) assert.equal(options?.signal?.aborted, true);
    await assert.rejects(hosted.prepare("6104"), { name: "AbortError" });
    assert.equal(fetcher.mock.calls.length, 8);
  } finally {
    hosted.close();
    fetcher.mockRestore();
  }
});

test("Pages rejects oversized, truncated and modified downloads before decoding", async () => {
  const fetcher = spyOn(network, "fetch").mockImplementation(async (url) => {
    if (url === entries.find((entry) => entry.id === 5655)?.icon)
      return new Response(new Uint8Array(4905));
    if (url === entries.find((entry) => entry.id === 7168)?.archive)
      return new Response(new Uint8Array(509463));
    return new Response(new Uint8Array(1));
  });
  const hosted = createHostedGifts();
  try {
    await Promise.all([
      assert.rejects(hosted.prepare("5655"), /pinned size/),
      assert.rejects(hosted.prepare("7168"), /SHA-256/),
      assert.rejects(hosted.icon("7934"), /Incomplete/),
    ]);
    assert.equal(fetcher.mock.calls.length, 7);
  } finally {
    hosted.close();
    fetcher.mockRestore();
  }
});
