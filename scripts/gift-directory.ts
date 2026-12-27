import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";

type Id = number | string;
type Color = { color_id: Id; color_name?: string; color_effect_id: Id; is_default?: boolean };
type Gift = {
  id: Id;
  name: string;
  type: number;
  diamond_count: number;
  duration: number;
  primary_effect_id: Id;
  color_infos?: Color[];
  color_picker_info?: { groups?: { color_infos?: Color[] }[] };
  random_effect_info?: { effect_ids?: Id[] };
  cross_screen_effect_info?: Record<string, Record<string, number>>;
};
type Asset = {
  id: Id;
  resource_type: number;
  face_recognition_archive_meta?: { requirement?: string[]; model_names?: string };
  video_resource_list?: { video_type_name: string }[];
};
type Envelope = {
  status_code: number;
  data: {
    gifts?: Gift[];
    pages?: { gifts?: Gift[]; match_game_gifts?: Gift[] }[];
    assets?: Asset[];
  };
};
const crossScreen = {
  single_action_effect_ids: "single",
  action_effect_ids: "action",
  reaction_effect_ids: "reaction",
} as const;

function numberText(value: Id, allowZero = false) {
  if (
    (typeof value !== "string" && !Number.isSafeInteger(value)) ||
    !(allowZero ? /^(0|[1-9]\d*)$/ : /^[1-9]\d*$/).test(String(value))
  )
    throw Error("Expected an exact decimal ID or count");
  return String(value);
}

// Keep the tabular files directly readable by GitHub, spreadsheets and the local editor.
// Reject values that would break a row, start a formula or leak a resource link.
function line(fields: string[]) {
  for (const field of fields)
    if (typeof field !== "string" || /\p{Cc}|^\s*[=@+-]|:\/\//u.test(field))
      throw Error("Unexpected directory field");
  return fields.join("\t");
}

function flag(value?: boolean) {
  if (value === undefined) return "";
  if (typeof value !== "boolean") throw Error("Expected a boolean default flag");
  return value ? "1" : "0";
}

type Choice = {
  kind: "color" | "random" | "single" | "action" | "reaction" | "page";
  effect: string;
  colorId?: string;
  name?: string;
  isDefault?: string;
  pickerDefault?: string;
};

function variants(gift: Gift) {
  const result: Choice[] = [];
  const colors = new Map<string, Choice>();
  function add(color: Color, field: "isDefault" | "pickerDefault") {
    const colorId = numberText(color.color_id, true);
    const effect = numberText(color.color_effect_id);
    const name = color.color_name ?? "";
    const option: Choice = colors.get(colorId) ?? { kind: "color", colorId, effect, name };
    if (option.effect !== effect || option.name !== name)
      throw Error("Conflicting colors for gift " + gift.id);
    option[field] = flag(color.is_default);
    colors.set(colorId, option);
  }
  // The compact regional list and the full picker can disagree about the default.
  for (const color of gift.color_infos ?? []) add(color, "isDefault");
  for (const group of gift.color_picker_info?.groups ?? [])
    for (const color of group.color_infos ?? []) add(color, "pickerDefault");
  result.push(...colors.values());
  for (const id of gift.random_effect_info?.effect_ids ?? [])
    result.push({ kind: "random", effect: numberText(id) });
  for (const [field, kind] of Object.entries(crossScreen))
    for (const id of Object.keys(gift.cross_screen_effect_info?.[field] ?? {}))
      result.push({ kind, effect: numberText(id) });
  return result;
}

type Entry = {
  id: string;
  name: string;
  type: string;
  coins: string;
  duration: string;
  effect: string;
  options: Choice[];
};

export function readCatalog(raw: Envelope) {
  if (raw.status_code !== 0 || !raw.data?.gifts?.length) throw Error("Missing TikTok gift list");
  const gifts = new Map<string, Entry>();
  const effects = new Set<string>();
  for (const gift of raw.data.gifts) {
    const id = numberText(gift.id);
    const effect = numberText(gift.primary_effect_id, true);
    const row: Entry = {
      id,
      name: gift.name,
      type: numberText(gift.type),
      coins: numberText(gift.diamond_count, true),
      duration: numberText(gift.duration, true),
      effect,
      options: variants(gift),
    };
    if (gifts.has(id) && JSON.stringify(gifts.get(id)) !== JSON.stringify(row))
      throw Error("Conflicting catalog rows for gift " + id);
    gifts.set(id, row);
    if (effect !== "0") effects.add(effect);
    for (const option of row.options) effects.add(option.effect);
  }
  // Panel entries sometimes select a different primary effect for the same gift.
  // Never replace the primary ID used by discovery or mark an alternate as playable.
  for (const page of raw.data.pages ?? []) {
    for (const item of [...(page.gifts ?? []), ...(page.match_game_gifts ?? [])]) {
      const row = gifts.get(numberText(item.id));
      if (!row) throw Error("Missing base catalog entry for gift " + item.id);
      const effect = numberText(item.primary_effect_id, true);
      if (
        effect !== "0" &&
        effect !== row.effect &&
        !row.options.some((v) => v.kind === "page" && v.effect === effect)
      ) {
        row.options.push({ kind: "page", effect });
        effects.add(effect);
      }
    }
  }
  return { gifts, effects };
}

function tokens(values: string[]) {
  if (
    !Array.isArray(values) ||
    values.some((value) => typeof value !== "string" || !/^[a-zA-Z0-9_.-]+$/.test(value))
  )
    throw Error("Invalid effect metadata");
  return [...new Set(values)].sort();
}

function describe(asset: Asset) {
  const meta = asset.face_recognition_archive_meta;
  const requirements = tokens(meta?.requirement ?? []);
  const models = tokens(meta?.model_names ? JSON.parse(meta.model_names).models : []);
  const formats = tokens((asset.video_resource_list ?? []).map((v) => v.video_type_name));
  const face = requirements.includes("faceDetect") || models.includes("tt_face");
  return [
    numberText(asset.resource_type, true),
    face ? "1" : "0",
    formats.join(" "),
    requirements.join(" "),
    models.join(" "),
  ];
}

export function buildDirectory(
  catalog: ReturnType<typeof readCatalog>,
  batches: Envelope[],
  supported: Pick<Gift, "id" | "primary_effect_id" | "type">[],
) {
  const details = new Map<string, string[]>([["0", ["", "0", "", "", ""]]]);
  for (const batch of batches) {
    if (batch.status_code !== 0 || !Array.isArray(batch.data?.assets))
      throw Error("Expected TikTok effect metadata");
    for (const asset of batch.data.assets) {
      const id = numberText(asset.id);
      if (!catalog.effects.has(id)) continue;
      const info = describe(asset);
      if (details.has(id) && line(details.get(id)!) !== line(info))
        throw Error("Conflicting metadata for effect " + id);
      details.set(id, info);
    }
  }
  for (const id of catalog.effects)
    if (!details.has(id)) throw Error("Missing effect metadata for " + id);
  const columns = ["effectId", "resourceType", "face", "videoFormats", "requirements", "models"];
  const primary = [
    line(["giftId", "name", "giftType", "coins", "durationMs", ...columns, "supported"]),
  ];
  const options = [
    line([
      "giftId",
      "name",
      "colorId",
      "colorName",
      "isDefault",
      "pickerDefault",
      ...columns,
      "kind",
    ]),
  ];
  for (const { id, name, type, coins, duration, effect, options: choices } of [
    ...catalog.gifts.values(),
  ].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))) {
    const playable = supported.some(
      (item) =>
        String(item.id) === id &&
        String(item.primary_effect_id) === effect &&
        String(item.type) === type,
    );
    primary.push(
      line([
        id,
        name,
        type,
        coins,
        duration,
        effect,
        ...details.get(effect)!,
        playable ? "1" : "0",
      ]),
    );
    for (const choice of choices)
      options.push(
        line([
          id,
          name,
          choice.colorId ?? "",
          choice.name ?? "",
          choice.isDefault ?? "",
          choice.pickerDefault ?? "",
          choice.effect,
          ...details.get(choice.effect)!,
          choice.kind,
        ]),
      );
  }
  return { primary: primary.join("\n") + "\n", variants: options.join("\n") + "\n" };
}

async function fetchMetadata(effects: Set<string>) {
  const ids = [...effects];
  const batches: Envelope[] = [];
  for (let i = 0; i < ids.length; i += 30) {
    if (i) await Bun.sleep(350);
    const url = new URL("https://webcast.tiktokv.com/webcast/assets/effects/");
    url.search = new URLSearchParams({
      aid: "8311",
      effect_ids: ids.slice(i, i + 30).join(","),
      effect_sdk_version: "21.7.0",
      video_types: "h264,webm_480p,webm_480p_lowfps",
    }).toString();
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(18000) });
    if (!response.ok) throw Error("Effect metadata HTTP " + response.status);
    const batch = await response.json();
    if (batch.status_code !== 0) throw Error("Effect batch failed at " + i);
    batches.push(batch);
  }
  return batches;
}

if (import.meta.main) {
  const [source, input, output = "target/gift-directory"] = Bun.argv.slice(2);
  if (!source || !input)
    throw Error(
      "Usage: bun run catalog <gift-list.json> <--fetch|effect-json-directory> [output-dir]",
    );
  const raw: Envelope = await Bun.file(source).json();
  const catalog = readCatalog(raw);
  const batches =
    input === "--fetch"
      ? await fetchMetadata(catalog.effects)
      : await Promise.all(
          (await readdir(input))
            .filter((name) => name.endsWith(".json"))
            .map((name) => Bun.file(join(input, name)).json()),
        );
  const result = buildDirectory(catalog, batches, await Bun.file("web/tiktok-gifts.json").json());
  await mkdir(output, { recursive: true });
  for (const [name, table] of Object.entries(result))
    await Bun.write(join(output, name + ".tsv"), table);
  console.log(
    raw.data.gifts!.length,
    "rows,",
    catalog.gifts.size,
    "unique gifts,",
    catalog.effects.size,
    "verified effects,",
    result.variants.split("\n").length - 2,
    "variant rows in",
    output,
  );
}
