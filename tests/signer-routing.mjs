import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { resolveSignerGift, bindSigner } from "../web/signer.js";

const choices = [
  {
    id: "visor",
    studio: [{ effectId: "287385320" }],
    packageId: "e1a05435f944a6a4e957b2076a7bffe1",
  },
];
const input = { type: "gift", giftType: 4, primaryEffectId: "287385320", duration: 4000 };
const resolve = (evt, bindings) => resolveSignerGift(evt, choices, bindings);
assert.deepEqual(resolve(input), { type: 4, id: "visor", duration: 4000 });
assert.equal(resolve({ ...input, isHistory: true }), null);
assert.equal(resolve({ normalized: input, history: true }), null);
assert.equal(resolve({ normalized: input }).id, "visor");
assert.equal(
  resolve({ type: "gift", gift_type: "4", gift_effect: { prefab_template_asset_id: "287385320" } })
    .id,
  "visor",
);
assert.equal(
  resolve({
    type: "gift",
    giftType: 4,
    giftAsset: { md5: choices[0].packageId, giftDuration: "4500" },
  }).duration,
  4500,
);
for (const giftType of [1, 2, 22, undefined]) {
  assert.equal(resolve({ ...input, giftType }), null);
}
const missing = { type: "gift", gift_id: "287385320" };
assert.equal(resolve(missing), null);
assert.equal(resolve({ ...missing, gift_type: "4" }), null);
const bindings = { 287385320: "visor" };
assert.equal(resolve(missing, bindings).id, "visor");
assert.equal(resolve({ ...missing, gift_type: "2" }, bindings), null);
assert.equal(resolve({ ...input, primaryEffectId: 9007199254740993 }), null);

choices.push(
  { id: "7934", giftType: 4, effectId: "2996", duration: 3000 },
  { id: "5655", giftType: 1, duration: 1000 },
  { id: "6104", giftType: 4, effectId: "24243", duration: 3000 },
  { id: "6427", giftType: 4, effectId: "90250", duration: 3000 },
  { id: "7168", giftType: 2, effectId: "7839", duration: 1000 },
);
assert.deepEqual(resolve({ type: "gift", gift_id: "5655" }), {
  type: 1,
  id: "5655",
  duration: 1000,
});
assert.equal(resolve({ type: "gift", giftType: 2, primaryEffectId: 7839 }).id, "7168");
assert.equal(
  resolve({ type: "gift", giftId: 6104, giftType: 4, primaryEffectId: "24243" }).id,
  "6104",
);
assert.equal(resolve({ type: "gift", giftType: 4, primaryEffectId: 90250 }).id, "6427");
assert.equal(resolve({ type: "gift", giftType: 4, giftId: 5655 }), null);
assert.equal(resolve({ type: "gift", giftType: 4, giftId: 6104, primaryEffectId: 90250 }), null);
assert.equal(resolve({ type: "gift", giftId: 24243 }), null);
const heart = { type: "gift", gift_id: "7934", gift_type: 4, primary_effect_id: "2996" };
assert.deepEqual(resolve(heart), { type: 4, id: "7934", duration: 3000 });
assert.equal(resolve({ ...heart, color_effect_id: "999" }), null);
assert.equal(
  resolve({ ...heart, gift_effect: { prefab_template_asset_id: "2996", prefab_asset_ids: ["1"] } }),
  null,
);
assert.equal(resolve({ ...heart, assetBundle: { prefabEffectIds: ["1"] } }), null);
assert.equal(resolve({ ...heart, giftEffect: { prefabTemplateAssetId: "1" } }), null);
for (const invalid of [
  { normalized: heart, isHistory: true },
  { normalized: { ...heart, history: true } },
  { ...heart, color_effect_id: 9007199254740992 },
  { ...heart, primary_effect_id: "not a number" },
  { ...heart, gift_effect: { prefab_asset_ids: ["1"] } },
  { ...heart, giftEffect: { prefabAssetIdCount: 1 } },
])
  assert.equal(resolve(invalid), null);
assert.equal(resolve({ ...missing, color_effect_id: "999" }, bindings), null);
const sdk = new EventEmitter(),
  received = [];
const off = bindSigner(sdk, (e) => received.push(resolve(e)), assert.fail);
sdk.emit("gift", heart);
off();
sdk.emit("gift", heart);
await new Promise((resolve) => setImmediate(resolve));
assert.deepEqual(received, [{ type: 4, id: "7934", duration: 3000 }]);
console.log("Signer routing passed");
