<script setup lang="ts">
import { computed, ref } from "vue";
import primary from "../../docs/gifts/primary.tsv?raw";
import variants from "../../docs/gifts/variants.tsv?raw";
import Icon from "./Icon.vue";

import { rows, type Row } from "./directory-rows.ts";

const groups = new Map<string, Row[]>();
for (const row of rows(variants)) {
  const group = groups.get(row.giftId) ?? [];
  group.push(row);
  groups.set(row.giftId, group);
}
const gifts = rows(primary).map((gift) => {
  const options = groups.get(gift.giftId) ?? [];
  const resources = [gift, ...options];
  const filters = {
    all: true,
    face: gift.face === "1",
    video: !!gift.videoFormats,
    colors: options.some((row) => row.kind === "color"),
    random: options.some((row) => row.kind === "random"),
    page: options.some((row) => row.kind === "page"),
    "cross-screen": options.some((row) => ["single", "action", "reaction"].includes(row.kind)),
    supported: gift.supported === "1",
  };
  const ids = resources.flatMap((row) => [row.giftId, row.effectId, row.colorId]);
  const text = resources
    .flatMap((row) => [
      row.name,
      row.colorName,
      row.kind,
      row.models,
      row.requirements,
      row.videoFormats,
    ])
    .join(" ")
    .toLowerCase();
  return { gift, options, filters, ids, text };
});

const labels = {
  all: "All",
  face: "Face",
  video: "Video",
  colors: "Colors",
  random: "Random",
  page: "Panel alternatives",
  "cross-screen": "Cross-screen",
  supported: "Supported",
};

type Filter = keyof typeof labels;
const filters = (Object.keys(labels) as Filter[]).map((key) => ({
  key,
  label: labels[key],
  count: gifts.filter((item) => item.filters[key]).length,
}));
const params = new URLSearchParams(location.search);
const query = ref(params.get("q") ?? "");
const active = ref<Filter>(filters.find((f) => f.key === params.get("filter"))?.key ?? "all");
const results = computed(() => {
  const terms = query.value.trim().toLowerCase().split(/\s+/);
  return gifts.filter(
    (item) =>
      item.filters[active.value] &&
      terms.every((term) =>
        /^#?\d+$/.test(term) ? item.ids.includes(term.replace(/^#/, "")) : item.text.includes(term),
      ),
  );
});

function describe(row: Row) {
  return [
    row.resourceType && "Resource " + row.resourceType,
    row.face === "1" && "Face",
    row.videoFormats && "Video " + row.videoFormats,
    row.requirements && "Requires " + row.requirements,
    row.models && "Models " + row.models,
  ]
    .filter(Boolean)
    .join(" · ");
}
</script>

<template>
  <article>
    <div class="flex items-center justify-between flex-wrap gap-2">
      <h1><Icon name="grid" />Gift directory</h1>
      <a href="./?gifts">Back to editor</a>
    </div>
    <p>
      Peru · 27 Dec 2026 · Partial catalog. Face and Video refer to primary effect metadata. Only
      supported primary gifts can open in the editor. Previews require local assets from
      <code>bun run gifts</code>.
    </p>
    <section aria-label="Search and filters">
      <input
        id="giftSearch"
        v-model="query"
        type="search"
        aria-label="Search gifts"
        placeholder="Search by name, gift ID, effect ID, color or variant"
      />
      <div class="flex items-center flex-wrap gap-2">
        <button
          v-for="filter in filters"
          :key="filter.key"
          :data-filter="filter.key"
          :aria-pressed="filter.key === active"
          @click="active = filter.key"
        >
          {{ filter.label }} <small>{{ filter.count }}</small>
        </button>
      </div>
    </section>
    <p role="status">
      <strong id="resultCount">{{ results.length }}</strong>
      {{ results.length === 1 ? "gift" : "gifts" }} · Select a row for details
    </p>
    <button
      v-if="!results.length"
      @click="
        query = '';
        active = 'all';
      "
    >
      Clear search and filters
    </button>
    <details v-for="item in results" :key="item.gift.giftId" :data-gift-id="item.gift.giftId">
      <summary>
        <strong>{{ item.gift.name || "Unknown gift" }}</strong>
        <small>Gift {{ item.gift.giftId }}</small>
        <small>{{
          item.gift.effectId && item.gift.effectId !== "0"
            ? "Effect " + item.gift.effectId
            : "No primary effect"
        }}</small>
        <small>{{
          [
            item.filters.face && "Face",
            item.filters.video && "Video",
            item.options.length &&
              item.options.length + (item.options.length === 1 ? " variant" : " variants"),
          ]
            .filter(Boolean)
            .join(" · ")
        }}</small>
        <small :class="{ active: item.filters.supported }">{{
          item.filters.supported ? "Supported" : "Metadata only"
        }}</small>
      </summary>
      <div class="info">
        <span
          >Gift type {{ item.gift.giftType }} · {{ item.gift.coins }} coins ·
          {{ item.gift.durationMs }} ms</span
        >
        <div>{{ describe(item.gift) }}</div>
        <a
          v-if="item.filters.supported"
          :data-preview="item.gift.giftId"
          :href="'./?gifts=' + item.gift.giftId"
          >Preview
          {{ item.gift.effectId === "0" ? "icon" : "primary effect " + item.gift.effectId }} in
          editor</a
        >
        <div
          v-for="(variant, index) in item.options"
          :key="index"
          :data-variant="variant.kind"
          class="variant"
        >
          <strong>{{ variant.kind === "page" ? "Panel alternative" : variant.kind }}</strong>
          <span v-if="variant.kind === 'color'">
            · {{ variant.colorName || "Unknown color" }} · ID {{ variant.colorId }}</span
          >
          <span v-if="variant.isDefault === '1'" class="active"> · Default</span>
          <span v-if="variant.pickerDefault === '1'" class="active"> · Picker default</span>
          <span> · Effect {{ variant.effectId || "unknown" }} · Metadata only</span>
          <div>{{ describe(variant) }}</div>
        </div>
      </div>
    </details>
  </article>
</template>

<style scoped>
article {
  margin: auto;
  max-width: 1024px;
  padding: 32px 20px 64px;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
h1 {
  width: auto;
}
p,
.info {
  color: var(--dim);
  font-size: 13px;
  line-height: 1.6;
}
p {
  margin: 12px 0;
}
a {
  color: var(--mint);
  font-size: 13px;
}
section {
  position: sticky;
  top: 0;
  padding: 10px 0;
  background: var(--base);
}
input[type="search"] {
  width: 100%;
  margin-bottom: 12px;
  padding: 12px;
  background: var(--panel);
  cursor: text;
  border-color: var(--line);
}
button {
  padding: 6px 10px;
  gap: 6px;
}
button[aria-pressed="true"] {
  border-color: var(--mint);
  background: #203330;
  color: var(--mint);
}
button[aria-pressed="true"] small {
  color: inherit;
}
details {
  border-top: 1px solid var(--line);
  scroll-margin-top: 140px;
}
details[open],
summary:hover {
  background: var(--panel);
}
summary {
  display: grid;
  grid-template-columns: 14px 2fr 1fr 1.35fr 1.65fr 1fr;
  gap: 10px;
  align-items: center;
  padding: 14px 12px;
  cursor: pointer;
}
summary::before {
  content: "+";
  color: var(--mint);
}
details[open] summary::before {
  content: "−";
}
summary::-webkit-details-marker {
  display: none;
}
.info {
  padding: 0 24px 16px 36px;
}
.variant,
.info a {
  display: block;
  border-top: 1px solid var(--line);
  margin-top: 10px;
  padding-top: 10px;
}
.variant strong {
  text-transform: capitalize;
  color: white;
}
@media (max-width: 800px) {
  article {
    padding: 18px 12px;
  }
  summary {
    grid-template-columns: 14px 1fr 1fr;
    gap: 4px 8px;
  }
  summary strong {
    grid-column: span 2;
  }
  summary small:nth-of-type(odd) {
    grid-column: 2;
  }
  .info {
    padding: 0 12px 14px 34px;
  }
  section {
    position: static;
  }
}
</style>
