import { test } from "bun:test";
import assert from "node:assert/strict";
import { readCatalog, buildDirectory } from "../scripts/gift-directory.ts";
import { rows } from "../web/ui/directory-rows.ts";
import { resolveSignerGift } from "../web/signer.ts";
import supported from "../web/tiktok-gifts.json" with { type: "json" };

const heart = supported.find((g) => g.id === 7934)!;
const alternate = { ...heart, primary_effect_id: 20019 };
const catalog = readCatalog({
  status_code: 0,
  data: { gifts: [heart, heart], pages: [{ gifts: [alternate] }] },
});
const assets = {
  status_code: 0,
  data: {
    assets: [
      {
        id: 2996,
        resource_type: 5,
        face_recognition_archive_meta: { requirement: ["faceDetect"] },
      },
      {
        id: 20019,
        resource_type: 5,
        face_recognition_archive_meta: { model_names: '{"models":["tt_face","tt_face_extra"]}' },
      },
    ],
  },
};

test("panel alternates stay distinct from supported discovery rows", () => {
  const { primary, variants } = buildDirectory(catalog, [assets], supported);
  assert.equal(rows(primary).length, 1);
  assert.equal(rows(primary)[0].effectId, "2996");
  assert.equal(rows(primary)[0].supported, "1");
  assert.equal(rows(primary)[0].face, "1");
  assert.deepEqual(
    rows(variants).map((v) => [v.kind, v.effectId, v.face]),
    [["page", "20019", "1"]],
  );
  assert.doesNotMatch(primary + variants, /https?:|sha256|url_list/);
  assert.throws(() => buildDirectory(catalog, [], supported), /Missing effect/);
  assert.throws(
    () => readCatalog({ status_code: 0, data: { gifts: [heart, alternate] } }),
    /Conflicting/,
  );
  for (const name of ["=cmd", "foo\tbar", "foo\nbar", "https://example.org"]) {
    const invalid = readCatalog({ status_code: 0, data: { gifts: [{ ...heart, name }] } });
    assert.throws(() => buildDirectory(invalid, [assets], supported), /Unexpected/);
  }
});

test("picker groups extend the regional colors without changing their defaults", () => {
  const peru = { color_id: 31, color_name: "Peru", color_effect_id: 24513, is_default: true };
  const universal = {
    color_id: 1,
    color_name: "Universal",
    color_effect_id: 24530,
    is_default: false,
  };
  const gift = {
    id: 130787,
    name: "Come On!",
    type: 4,
    diamond_count: 299,
    duration: 5000,
    primary_effect_id: 24530,
    color_infos: [peru],
    color_picker_info: {
      groups: [
        {
          color_infos: [
            { ...peru, is_default: false },
            { ...universal, is_default: true },
          ],
        },
      ],
    },
  };
  const data = readCatalog({ status_code: 0, data: { gifts: [gift] } });
  const { variants } = buildDirectory(
    data,
    [{ status_code: 0, data: { assets: [24513, 24530].map((id) => ({ id, resource_type: 5 })) } }],
    [],
  );
  assert.deepEqual(
    rows(variants).map((v) => [v.colorId, v.effectId, v.isDefault, v.pickerDefault]),
    [
      ["31", "24513", "1", "0"],
      ["1", "24530", "", "1"],
    ],
  );
});

test("snapshot includes only verified local previews and keeps unknown variants out of playback", async () => {
  const gifts = rows(await Bun.file("docs/gifts/primary.tsv").text());
  const options = rows(await Bun.file("docs/gifts/variants.tsv").text());
  const index = new Map(gifts.map((row) => [row.giftId, row]));
  assert.equal(index.size, 893);
  assert.equal(options.length, 109);
  assert.equal(
    new Set([...gifts, ...options].map((row) => row.effectId).filter((id) => id !== "0")).size,
    825,
  );
  const choices = supported.map((g) => ({
    id: String(g.id),
    giftType: g.type,
    effectId: g.primary_effect_id ? String(g.primary_effect_id) : null,
  }));
  const previews = gifts.filter((g) => g.supported === "1").map((g) => g.giftId);
  assert.deepEqual(previews, choices.map((c) => c.id).sort());
  for (const row of [...gifts, ...options]) {
    const gift = index.get(row.giftId)!;
    const expected = row.supported === "1" ? row.giftId : undefined;
    const primary = row.kind === "color" ? gift.effectId : row.effectId;
    const color = row.kind === "color" ? row.effectId : undefined;
    const sdk = {
      type: "gift",
      giftId: row.giftId,
      giftType: Number(gift.giftType),
      primaryEffectId: primary,
      colorEffectId: color,
      colorId: row.colorId || undefined,
    };
    const rust = {
      type: "gift",
      gift_id: row.giftId,
      gift_type: gift.giftType,
      primary_effect_id: primary,
      color_effect_id: color,
      color_id: row.colorId || undefined,
    };
    for (const event of [sdk, rust])
      assert.equal(resolveSignerGift(event, choices)?.id, expected, row.name);
  }
});
