<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue";
import type { StudioPackage, StudioAsset, Parameters } from "../scenes.ts";
const props = defineProps<{ packages: StudioPackage[] }>();
const emit = defineEmits<{ select: [asset: StudioAsset]; controls: [pkg: Parameters] }>();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const query = ref(""),
  kind = ref(""),
  open = ref(false);
defineExpose({
  show() {
    open.value = true;
    dialog.value?.showModal();
  },
  close() {
    dialog.value?.close();
  },
});
const results = computed(() => {
  if (!open.value) return [];
  const q = query.value.toLowerCase().trim(),
    filter = kind.value;
  return props.packages.flatMap((pkg) => {
    const studio = pkg.studio ?? [];
    const matches = [
      pkg.id,
      pkg.name,
      ...studio.flatMap((x) => [x.effectId, x.resourceId, x.name]),
      ...pkg.params.map((x) => x.key),
    ]
      .join(" ")
      .toLowerCase()
      .includes(q);
    const assets = pkg.assets.filter(
      (a) => (matches || a.name.toLowerCase().includes(q)) && (!filter || filter === a.kind),
    );
    const showParams = pkg.params.length > 0 && matches && (!filter || filter === "params");
    const unsupported = pkg.unsupported && matches && (!filter || filter === "unsupported");
    return assets.length || showParams || unsupported
      ? [
          {
            pkg,
            assets,
            showParams,
            unsupported,
            studio,
            title:
              pkg.id === "LUTs"
                ? "Studio filters"
                : studio.map((s) => s.name).join(", ") || pkg.name,
          },
        ]
      : [];
  });
});
</script>
<template>
  <dialog id="library" ref="dialog" @close="open = false">
    <div class="bar">
      <h2>Studio library</h2>
      <span class="flex-1"></span><button class="close" @click="dialog?.close()">Close</button>
    </div>
    <p>
      Local media and adjustable parameters. Scene scripts, 3D models and tracking graphs stay in
      Studio.
    </p>
    <div class="bar">
      <input
        id="query"
        v-model="query"
        type="search"
        placeholder="Find by name, key or ID"
        aria-label="Find an effect"
      />
      <select id="kind" v-model="kind" aria-label="Asset type">
        <option value="">All assets</option>
        <option value="scene">Rebuilt scenes</option>
        <option value="sequence">Sequences</option>
        <option value="image">Images</option>
        <option value="video">Video</option>
        <option value="lut">Color LUTs</option>
        <option value="params">Controls</option>
        <option value="unsupported">No portable media</option>
      </select>
    </div>
    <div id="results">
      <section v-for="group in results" :key="group.pkg.id">
        <div class="bar">
          <strong :title="group.pkg.id">{{ group.title }}</strong
          ><small>{{ group.pkg.id.slice(0, 8) }}</small>
          <button v-if="group.showParams" @click="emit('controls', group.pkg)">
            Controls ({{ group.pkg.params.length }})
          </button>
        </div>
        <p v-if="group.studio.length">
          {{ group.studio.map((s) => s.name + " · " + s.effectId).join(" / ") }}
        </p>
        <template v-if="group.unsupported">
          <p>No portable media or parameters. Use a rendered overlay.</p>
          <button
            v-if="group.pkg.name.includes('bokeh')"
            @click="
              emit('controls', {
                name: 'Blur',
                params: [{ key: 'blur', min: 0, max: 1, default: 0.65 }],
              })
            "
          >
            Use background blur
          </button>
        </template>
        <small v-if="group.pkg.models.length">{{ group.pkg.models.join(", ") }}</small>
        <div class="grid">
          <button
            v-for="(asset, i) in group.assets"
            :key="i"
            :title="asset.name + ' · ' + asset.width + ' × ' + asset.height"
            @click="emit('select', asset)"
          >
            <video
              v-if="asset.kind === 'video'"
              class="preview"
              :src="'./library/' + asset.preview"
              muted
              preload="metadata"
            ></video>
            <img v-else class="preview" loading="lazy" alt="" :src="'./library/' + asset.preview" />
            <span>{{ asset.name }}</span>
            <small>{{
              asset.kind === "scene"
                ? "Rebuilt · " + asset.parts?.length + " layers"
                : asset.kind + (asset.kind === "sequence" ? " · " + asset.frames.length : "")
            }}</small>
          </button>
        </div>
      </section>
      <p v-if="!results.length">
        {{
          packages.length
            ? "No matching assets."
            : "Run bun run import from the project folder, then refresh."
        }}
      </p>
    </div>
  </dialog>
</template>
