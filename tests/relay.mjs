import assert from "node:assert/strict";
import { once, EventEmitter } from "node:events";
import { test } from "node:test";
import { WebSocket } from "ws";
import { startEditor } from "../node/index.js";
import { giftMessage } from "../node/gifts.js";
import { resolveSignerGift } from "../web/signer.js";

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
  assert.equal(giftMessage({ ...heart, duration: "99999999999999999999" }).duration, 60000);
  const variant = giftMessage({ ...heart, colorEffectId: "9007199254740993" });
  assert.equal(variant.colorEffectId, "9007199254740993");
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
    { ...heart, giftEffect: { prefabAssetIdCount: 1 } },
    { ...heart, asset_bundle: { prefab_effect_ids: ["1"] } },
  ])
    assert.equal(giftMessage(sample), null);
});

function connect(url, protocol, origin) {
  const page = new URL(url);
  const token = new URLSearchParams(page.hash.slice(1)).get("gifts");
  return new WebSocket("ws://" + page.host + "/gifts", protocol ?? "gift." + token, {
    origin: origin ?? page.origin,
  });
}

async function rejected(socket) {
  try {
    await assert.rejects(
      once(socket, "open", { signal: AbortSignal.timeout(3000) }),
      (error) => error.code === "ECONNRESET" || error.code === "EPIPE",
    );
  } finally {
    socket.terminate();
  }
}

test(
  "relay is opt-in, restricted to the editor origin and session token, and read only",
  { timeout: 10000 },
  async (t) => {
    const plain = await startEditor();
    t.after(() => plain.close());
    assert.equal(new URL(plain.url).hash, "");
    await rejected(connect(plain.url, "gift." + "0".repeat(64)));

    const emitter = new EventEmitter();
    const editor = await startEditor({
      gifts: emitter,
      webRoot: new URL("../web/", import.meta.url),
    });
    t.after(() => editor.close());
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
      assert.deepEqual(JSON.parse(data), heart);
    }
    const closed = once(a, "close");
    a.send(JSON.stringify(heart));
    assert.equal((await closed)[0], 1008);

    const ended = once(b, "close");
    await Promise.all([editor.close(), editor.close(), ended]);
    assert.equal(emitter.listenerCount("gift"), 0);
    const second = await startEditor({ gifts: emitter });
    t.after(() => second.close());
    assert.notEqual(new URL(second.url).hash, new URL(editor.url).hash);
    await rejected(connect(second.url, "gift." + new URL(editor.url).hash.split("=")[1]));
  },
);

test("failed listener setup never leaks a subscription", async (t) => {
  await assert.rejects(startEditor({ gifts: {} }), TypeError);
  await assert.rejects(startEditor({ port: "invalid" }), RangeError);
  const first = await startEditor();
  t.after(() => first.close());
  const emitter = new EventEmitter();
  const port = Number(new URL(first.url).port);
  await assert.rejects(startEditor({ port, gifts: emitter }), { code: "EADDRINUSE" });
  assert.equal(emitter.listenerCount("gift"), 0);
});
