import assert from "node:assert/strict";
import { once, EventEmitter } from "node:events";
import { test } from "bun:test";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { startEditor } from "../node/index.ts";
import { giftMessage } from "../node/gifts.ts";
import { resolveSignerGift } from "../web/signer.ts";

const heart = {
  type: "gift",
  giftId: "7934",
  giftType: 4,
  primaryEffectId: "2996",
  duration: 3000,
};
const gifts = [{ id: "7934", giftType: 4, effectId: "2996" }];
const digest = "1234567890abcdef1234567890abcdef";

test("camelCase and snake_case events preserve only routing metadata", () => {
  const source = {
    ...heart,
    user: { nickname: "private" },
    role: "publish",
    payload: 100n,
    giftEffect: { prefabTemplateAssetId: "2996", assets: [{}] },
    giftAsset: {
      resourceUrl: "https://example.com/asset.zip",
      md5: digest.toUpperCase(),
      videoResources: Array.from({ length: 11 }, () => ({
        url: "https://example.com",
        md5: digest,
      })),
    },
  };
  const event = giftMessage(source);
  assert.deepEqual(event, {
    ...heart,
    giftEffect: { prefabTemplateAssetId: "2996" },
    giftAsset: { md5: digest, videoResources: Array.from({ length: 8 }, () => ({ md5: digest })) },
  });
  assert.deepEqual(resolveSignerGift(event, gifts), { type: 4, id: "7934", duration: 3000 });
  assert.deepEqual(
    giftMessage({
      history: false,
      normalized: {
        type: "gift",
        gift_type: "4",
        gift_id: 7934,
        primary_effect_id: 2996,
        gift_asset: { gift_duration: "3000", resource_uri: "media" },
      },
    }),
    heart,
  );
  assert.equal(giftMessage({ ...heart, duration: "99999999999999999999" })?.duration, 60000);
  const unresolved = giftMessage({ ...heart, color_id: "1", color_effect_id: "2996" });
  assert.equal(unresolved?.colorId, "1");
  assert.equal(resolveSignerGift(unresolved, gifts), null);
  const variant = giftMessage({ ...heart, colorEffectId: "9007199254740993" });
  assert.equal(variant?.colorEffectId, "9007199254740993");
  assert.equal(resolveSignerGift(variant, gifts), null);
  assert.deepEqual(giftMessage({ type: "gift", gift_id: "5655", primary_effect_id: "0" }), {
    type: "gift",
    giftId: "5655",
  });
});

test("invalid identifiers, history and unsupported compositions never reach viewers", () => {
  for (const sample of [
    null,
    {},
    { type: "chat" },
    { type: "gift" },
    { history: true, normalized: heart },
    { ...heart, isHistory: true },
    { ...heart, giftId: Number.MAX_SAFE_INTEGER + 1 },
    { ...heart, giftType: "22" },
    { ...heart, primaryEffectId: "https://example.com/" },
    { ...heart, colorEffectId: {} },
    { ...heart, colorId: {} },
    { ...heart, giftEffect: { prefabAssetIdCount: 1 } },
    { ...heart, asset_bundle: { prefab_effect_ids: ["1"] } },
  ])
    assert.equal(giftMessage(sample), null);
});

function connect(url: string, protocol?: string | string[], origin?: string) {
  const page = new URL(url);
  const token = new URLSearchParams(page.hash.slice(1)).get("gifts");
  return new WebSocket("ws://" + page.host + "/gifts", protocol ?? "gift." + token, {
    origin: origin ?? page.origin,
  });
}

async function rejected(socket: WebSocket) {
  try {
    await assert.rejects(
      once(socket, "open", { signal: AbortSignal.timeout(3000) }),
      (error: unknown) => {
        if (!(error instanceof Error)) return false;
        const code = "code" in error ? error.code : undefined;
        return code === "ECONNRESET" || code === "EPIPE";
      },
    );
  } finally {
    socket.terminate();
  }
}

test("relay is opt-in, restricted to the editor origin and session token, and read only", async () => {
  const webRoot = new URL("../web/", import.meta.url);
  const plain = await startEditor({ webRoot });
  try {
    assert.equal(new URL(plain.url).hash, "");
    await rejected(connect(plain.url, "gift." + "0".repeat(64)));
  } finally {
    await plain.close();
  }
  const emitter = new EventEmitter();
  const editor = await startEditor({
    gifts: emitter,
    webRoot,
  });
  try {
    assert.equal(emitter.listenerCount("gift"), 1);
    assert.equal(editor.viewers, 0);
    assert.equal(new URL(editor.url).hostname, "127.0.0.1");
    await rejected(connect(editor.url, "gift." + "0".repeat(64)));
    await rejected(connect(editor.url, undefined, "http://example.com"));
    await rejected(connect(editor.url, []));
    assert.equal(editor.viewers, 0);

    const a = connect(editor.url);
    const b = connect(editor.url);
    await Promise.all([once(a, "open"), once(b, "open")]);
    assert.equal(editor.viewers, 2);
    const sent = Promise.all([once(a, "message"), once(b, "message")]);
    emitter.emit("gift", { history: true, normalized: heart });
    emitter.emit("gift", { ...heart, user: { nickname: "private" }, token: "private" });
    for (const [data, binary] of await sent) {
      assert.equal(binary, false);
      assert.ok(Buffer.isBuffer(data));
      assert.deepEqual(JSON.parse(data.toString("utf8")), heart);
    }
    const closed = once(a, "close");
    a.send(JSON.stringify(heart));
    assert.equal((await closed)[0], 1008);

    const ended = once(b, "close");
    await Promise.all([editor.close(), editor.close(), ended]);
    assert.equal(emitter.listenerCount("gift"), 0);
    const second = await startEditor({ gifts: emitter, webRoot });
    try {
      assert.notEqual(new URL(second.url).hash, new URL(editor.url).hash);
      await rejected(connect(second.url, "gift." + new URL(editor.url).hash.split("=")[1]));
    } finally {
      await second.close();
    }
  } finally {
    await editor.close();
  }
}, 10000);

test("failed listener setup never leaks a subscription", async () => {
  const webRoot = new URL("../web/", import.meta.url);
  // Mirror malformed options arriving from an untyped JavaScript host.
  const fromHost = (options: Record<string, unknown>) => startEditor({ webRoot, ...options });
  await assert.rejects(fromHost({ gifts: {} }), TypeError);
  await assert.rejects(fromHost({ port: "invalid" }), RangeError);
  const first = await startEditor({ webRoot });
  try {
    const emitter = new EventEmitter();
    const port = Number(new URL(first.url).port);
    await assert.rejects(startEditor({ port, gifts: emitter, webRoot }), { code: "EADDRINUSE" });
    assert.equal(emitter.listenerCount("gift"), 0);
  } finally {
    await first.close();
  }
});

test("the editor mounts optional asset directories without serving the TypeScript source", async () => {
  const root = await mkdtemp(join(tmpdir(), "effect-bridge-mount-"));
  const webRoot = join(root, "build");
  const assetsRoot = join(root, "web");
  try {
    await mkdir(webRoot);
    await writeFile(join(webRoot, "index.html"), "<!doctype html>");
    await writeFile(join(webRoot, "index.js"), "export {};");
    await mkdir(assetsRoot);
    await writeFile(join(assetsRoot, "index.ts"), "private source");
    for (const mount of ["library", "live-gifts", "vendor"]) {
      await mkdir(join(assetsRoot, mount));
      await writeFile(join(assetsRoot, mount, "fixture.txt"), mount);
    }
    const editor = await startEditor({ webRoot, assetsRoot });
    try {
      const read = (name: string) => fetch(new URL(name, editor.url));
      assert.equal(await (await read("index.js")).text(), "export {};");
      assert.equal((await read("index.ts")).status, 404);
      for (const mount of ["library", "live-gifts", "vendor"])
        assert.equal(await (await read(mount + "/fixture.txt")).text(), mount);
    } finally {
      await editor.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a partial asset directory overrides packaged files without hiding the rest", async () => {
  const root = await mkdtemp(join(tmpdir(), "effect-bridge-partial-"));
  const webRoot = join(root, "build");
  const assetsRoot = join(root, "custom");
  const outside = join(root, "outside");
  try {
    for (const path of [
      join(webRoot, "vendor/onnx"),
      join(webRoot, "live-gifts/linked"),
      join(assetsRoot, "live-gifts"),
      outside,
    ])
      await mkdir(path, { recursive: true });
    await writeFile(join(webRoot, "index.html"), "<!doctype html>");
    await writeFile(join(webRoot, "vendor/onnx/mesh.onnx"), "packaged model");
    await writeFile(join(webRoot, "live-gifts/catalog.json"), "packaged catalog");
    await writeFile(join(webRoot, "live-gifts/linked/gift.png"), "packaged gift");
    await writeFile(join(assetsRoot, "live-gifts/catalog.json"), "custom catalog");
    await writeFile(join(assetsRoot, "index.ts"), "private source");
    await writeFile(join(outside, "gift.png"), "private file");
    await symlink(outside, join(assetsRoot, "live-gifts/linked"), "junction");
    const editor = await startEditor({ webRoot, assetsRoot });
    try {
      const read = (name: string) => fetch(new URL(name, editor.url));
      assert.equal(await (await read("vendor/onnx/mesh.onnx")).text(), "packaged model");
      assert.equal(await (await read("live-gifts/catalog.json")).text(), "custom catalog");
      for (const name of [
        "vendor/onnx/missing.onnx",
        "live-gifts/missing.png",
        "library/missing.png",
        "index.ts",
        "live-gifts/..%2findex.ts",
        "live-gifts/linked/gift.png",
      ])
        assert.equal((await read(name)).status, 404, name);
    } finally {
      await editor.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
