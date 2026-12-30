<script setup lang="ts">
import { computed, nextTick, ref, reactive, useTemplateRef, watch } from "vue";
import { createHostedGifts } from "./hosted-gifts.ts";
import { useEditor } from "./useEditor.ts";
import { progress, type Control } from "../controls.ts";
import Icon from "./Icon.vue";
import Parameters from "./Parameters.vue";

const preloads = createHostedGifts();
const {
  state,
  params,
  controls,
  show,
  openPreset,
  save,
  record,
  changeSource,
  drop,
  play,
  seek,
  compare,
  startCompare,
  endCompare,
  full,
  openLut,
  selectFilter,
  reset,
  preview,
  seekAnimation,
  toggleTimer,
  removeLayer,
  clearLayer,
  openLayer,
  openBackground,
  clearBackground,
  setParam,
} = useEditor(preloads);
const tabs = [
  { name: "Adjust", icon: "adjust" },
  { name: "Face", icon: "face" },
  { name: "Matte", icon: "matte" },
  { name: "Layer", icon: "layer" },
] as const;
const examples = [
  { id: "motion", title: "Head turns", icon: "video" },
  { id: "portrait", title: "Portrait", icon: "cameraStill" },
  { id: "demo", title: "Landscape", icon: "picture" },
  { id: "village", title: "Voxel village", icon: "video" },
] as const;
const description = {
  model: "3D face",
  sequence: "Face animation",
  video: "Screen video",
  image: "Tray icon",
};
const thumbnails = reactive<Record<string, string>>({});
const pending = reactive(new Set<string>());
const failed = reactive(new Set<string>());
async function preload(id: string) {
  pending.add(id);
  failed.delete(id);
  const [thumb, media] = await Promise.allSettled([preloads.icon(id), preloads.prepare(id)]);
  if (thumb.status === "fulfilled") thumbnails[id] = thumb.value;
  if (thumb.status === "rejected" || media.status === "rejected") failed.add(id);
  pending.delete(id);
}
for (const gift of preloads.gifts) void preload(gift.id);
const unavailable = computed(() => preloads.gifts.filter((g) => failed.has(g.id)));
const frames = computed(() => {
  const gift = state.gift;
  if (!gift || state.timed) return 0;
  return gift.kind === "video"
    ? gift.frameCount
    : gift.kind === "sequence"
      ? gift.frames.length
      : 0;
});
const sliderLabels: Record<string, "sun" | "matte" | "saturation" | "gamma"> = {
  brightness: "sun",
  contrast: "matte",
  saturation: "saturation",
  gamma: "gamma",
};
const color = computed(() =>
  controls.value.filter(
    (item): item is Exclude<Control, string> => typeof item !== "string" && item[0] in sliderLabels,
  ),
);
const motion = computed(() =>
  controls.value.slice(controls.value.indexOf("Motion") + 1).filter((item) => item[0] !== "mirror"),
);
const active = computed(() => (state.tab === "Gifts" ? "Layer" : state.tab));
const time = (s: number) =>
  [Math.floor(s / 60), Math.floor(s % 60)].map((x) => String(x).padStart(2, "0")).join(":");
const presets = useTemplateRef<HTMLDetailsElement>("presets");
const openEffects = ref(false);
const selectedExample = computed(() => examples.find((example) => example.id === state.source));
const inputMenu = useTemplateRef<HTMLDetailsElement>("inputMenu");
function closeMenus(restore = false) {
  for (const menu of [inputMenu.value, presets.value])
    if (menu?.open) {
      menu.open = false;
      if (restore) menu.querySelector("summary")?.focus();
    }
}
function selectExample(id: (typeof examples)[number]["id"]) {
  closeMenus(true);
  changeSource(id);
}
function outside(event: Event) {
  for (const menu of [inputMenu.value, presets.value])
    if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
}
// The preview updates every frame. Keep numeric edits intact until blur or Enter.
const drafts = reactive<Record<string, string>>({});
function setNumber(key: string, value: number, min: number, max: number, event: Event) {
  const el = event.target as HTMLInputElement;
  delete drafts[key];
  if (!Number.isFinite(el.valueAsNumber)) {
    el.value = String(value);
    return;
  }
  const next = Math.min(max, Math.max(min, Math.round(el.valueAsNumber)));
  el.value = String(next);
  setParam(key, next);
}
async function toggleEffects(event: Event) {
  const toggle = event.currentTarget as HTMLButtonElement;
  openEffects.value = !openEffects.value;
  await nextTick();
  if (openEffects.value) toggle.nextElementSibling?.scrollIntoView({ block: "nearest" });
}
watch(
  () => state.tab,
  () => {
    openEffects.value = false;
  },
);
</script>
<template>
  <div class="studio" @keydown.esc="closeMenus(true)" @pointerdown="outside" @focusin="outside">
    <header>
      <div class="mast flex items-center">
        <h1 class="ts-title flex items-center">
          <svg
            aria-hidden="true"
            width="32"
            height="32"
            viewBox="0 0 32 32"
            stroke="currentColor"
            stroke-width="3.5"
            fill="none"
          >
            <path d="M3 21 16 4l13 17M3 29 16 12l13 17" />
          </svg>
          Effect Bridge
        </h1>
        <a
          class="repo flex items-center"
          href="https://github.com/RemakeLive/effect-bridge"
          target="_blank"
          rel="noreferrer"
          aria-label="GitHub repository"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path
              d="M9 22v-3.4C5 20 5 17 3 16m12 6v-4c0-1.2-.2-2-.7-2.5C20 15 21 12 21 9a6 6 0 0 0-1.7-4.2c.3-.9.3-2.1-.1-3.3-1.6 0-3.1.8-4.1 1.5-2-.6-4.2-.6-6.2 0-1-.7-2.5-1.5-4.1-1.5-.4 1.2-.4 2.4-.1 3.3A6 6 0 0 0 3 9c0 3 1 6 6.7 6.5-.5.5-.7 1.3-.7 2.5v4"
            />
          </svg>
          <span>GitHub</span>
        </a>
        <details ref="presets" class="menu">
          <summary aria-label="Presets">
            <Icon name="folder" /><span>Presets</span><Icon name="chevron" />
          </summary>
          <div class="options">
            <button
              id="save"
              :disabled="!state.ready"
              @click="
                closeMenus(true);
                save();
              "
            >
              <Icon name="download" />Save preset
            </button>
            <button
              id="load"
              :disabled="!state.ready"
              @click="
                closeMenus(true);
                openPreset();
              "
            >
              <Icon name="upload" />Load preset
            </button>
          </div>
        </details>
        <button
          id="record"
          :class="{ recording: state.recording }"
          :disabled="!state.ready"
          @click="record"
        >
          <b></b>{{ state.recording ? "Stop" : "Record" }}
        </button>
      </div>
    </header>
    <main>
      <section id="monitor" aria-label="Video preview">
        <div class="sources flex items-center">
          <details ref="inputMenu" class="menu sample">
            <summary aria-label="Choose a sample">
              <Icon :name="selectedExample?.icon ?? 'video'" />{{
                selectedExample?.title ?? "Samples"
              }}<Icon name="chevron" />
            </summary>
            <div class="options">
              <button
                v-for="example in examples"
                :key="example.id"
                :id="example.id"
                :class="{ active: state.source === example.id }"
                :aria-pressed="state.source === example.id"
                :disabled="!state.ready || state.recording"
                @click="selectExample(example.id)"
              >
                <Icon :name="example.icon" />{{ example.title
                }}<Icon v-if="state.source === example.id" name="check" />
              </button>
            </div>
          </details>
          <button
            id="file"
            :aria-pressed="state.source === 'file'"
            :disabled="!state.ready || state.recording"
            @click="changeSource('file')"
          >
            <Icon name="upload" />Open media
          </button>
          <button
            id="camera"
            :aria-pressed="state.source === 'camera'"
            :disabled="!state.ready || state.recording"
            @click="changeSource('camera')"
          >
            <Icon name="camera" />Camera
          </button>
        </div>
        <div class="stage">
          <canvas
            ref="output"
            id="out"
            width="768"
            height="432"
            aria-label="Video with effects"
            @dragover.prevent
            @drop.prevent="drop"
          ></canvas>
          <canvas ref="landmarks" id="mesh" aria-hidden="true"></canvas>
          <div v-if="!state.ready && !state.notice" class="loading">Opening preview…</div>
        </div>
        <div class="transport flex items-center">
          <button
            id="play"
            :aria-label="state.paused ? 'Play' : 'Pause'"
            :title="state.paused ? 'Play' : 'Pause'"
            :disabled="!state.canPlay || !state.ready"
            @click="play"
          >
            <Icon :name="state.paused ? 'play' : 'pause'" />
          </button>
          <span class="clock" id="time"
            >{{ state.time }} <span v-if="state.canSeek">/ {{ time(state.duration) }}</span></span
          >
          <input
            id="seek"
            type="range"
            aria-label="Seek"
            min="0"
            :max="state.duration"
            step="0.01"
            :style="progress(state.seek, 0, state.duration)"
            :value="state.seek"
            :disabled="!state.canSeek"
            @input="seek(($event.target as HTMLInputElement).valueAsNumber)"
          />
          <span id="status" role="status" :class="{ waiting: state.status === 'Loading models' }">{{
            state.status
          }}</span>
          <span v-if="state.yaw !== null" id="yaw">Yaw {{ state.yaw }}°</span
          ><span v-else id="size">{{ state.size }}</span>
          <button
            id="compare"
            title="Hold to see original"
            aria-label="Hold to see original"
            :disabled="!state.ready || state.recording"
            @pointerdown="compare"
            @lostpointercapture="endCompare"
            @keydown.space.prevent="startCompare"
            @keydown.enter.prevent="startCompare"
            @keyup="endCompare"
            @blur="endCompare"
          >
            <Icon name="split" /><span>Original</span>
          </button>
          <button id="full" title="Full screen" aria-label="Full screen" @click="full">
            <Icon name="full" />
          </button>
        </div>
        <p v-if="state.notice" id="notice" role="alert">
          {{ state.notice
          }}<button @click="state.notice = ''" aria-label="Dismiss"><Icon name="close" /></button>
        </p>
        <section class="rack" aria-label="Gift previews">
          <div class="giftbar flex items-center">
            <h2><Icon name="gift" />Gifts</h2>
            <template v-if="state.gift">
              <button
                id="giftSettings"
                title="Gift settings"
                aria-label="Gift settings"
                @click="show('Gifts')"
              >
                <Icon name="gear" /><span>Settings</span>
              </button>
              <button id="once" @click="toggleTimer">
                <Icon name="play" />{{ state.timed ? "Loop" : "Play once" }}
              </button>
              <button id="remove" @click="clearLayer"><Icon name="close" />Clear</button>
            </template>
            <span v-else class="subtle">Select a gift to preview</span>
          </div>
          <div class="giftList">
            <button
              v-for="g in preloads.gifts"
              :key="g.id"
              :data-gift="g.id"
              :aria-pressed="state.gift?.id === g.id"
              :aria-busy="pending.has(g.id)"
              :disabled="!state.ready || pending.has(g.id)"
              @click="preview(g.id)"
            >
              <img v-if="thumbnails[g.id]" :src="thumbnails[g.id]" alt="" />
              <Icon v-else name="gift" />
              <span
                >{{ g.name
                }}<small>{{ pending.has(g.id) ? "Loading…" : description[g.kind] }}</small></span
              >
              <Icon v-if="state.gift?.id === g.id" name="check" />
            </button>
          </div>
          <p v-if="unavailable.length" id="giftError" role="status">
            Could not preload {{ unavailable.map((g) => g.name).join(", ") }}.
            <button @click="unavailable.forEach((g) => preload(g.id))">Retry</button>
          </p>
        </section>
      </section>
      <aside aria-label="Effects" :inert="!state.ready">
        <div class="asideTop flex items-center justify-between">
          <h2>Effects</h2>
          <button id="reset" :disabled="!state.ready" @click="reset">
            <Icon name="reset" />Reset all
          </button>
        </div>
        <nav aria-label="Effect tools">
          <button
            v-for="tab in tabs"
            :key="tab.name"
            :aria-pressed="active === tab.name"
            @click="show(tab.name === 'Layer' && state.gift ? 'Gifts' : tab.name)"
          >
            <Icon :name="tab.icon" />{{ tab.name }}
          </button>
        </nav>
        <div id="panel" ref="panel">
          <template v-if="state.tab === 'Adjust'">
            <h3>Color</h3>
            <div v-for="row in color" :key="row[0]" class="colorField">
              <label :for="'field-' + row[0]"
                ><Icon :name="sliderLabels[row[0]]" />{{ row[1] }}</label
              >
              <input
                type="number"
                :id="'field-' + row[0]"
                :value="drafts[row[0]] ?? params[row[0]] ?? row[4] ?? 0"
                :min="Number(row[2])"
                :max="row[3]"
                @input="drafts[row[0]] = ($event.target as HTMLInputElement).value"
                @blur="
                  setNumber(
                    row[0],
                    params[row[0]] ?? row[4] ?? 0,
                    Number(row[2]),
                    row[3] ?? 100,
                    $event,
                  )
                "
                @keydown.enter="($event.target as HTMLInputElement).blur()"
              />
              <input
                :data-key="row[0]"
                type="range"
                :min="Number(row[2])"
                :max="row[3]"
                :aria-label="row[1]"
                :value="params[row[0]] ?? row[4] ?? 0"
                :style="progress(params[row[0]] ?? row[4] ?? 0, Number(row[2]), row[3] ?? 100)"
                @input="setParam(row[0], ($event.target as HTMLInputElement).valueAsNumber)"
              />
            </div>
            <div class="lutGroup">
              <div class="flex items-center justify-between">
                <h3>Color filter</h3>
                <button id="lutFile" :disabled="!state.ready" @click="openLut">
                  <Icon name="plus" />Load LUT
                </button>
              </div>
              <p v-if="state.grade">
                {{ state.grade.name }} <button @click="selectFilter({ asset: null })">Clear</button>
              </p>
              <Parameters
                v-if="state.grade"
                :items="[['lut', 'Filter intensity', 0, 1, 1]]"
                :params="params"
                @change="setParam"
              />
            </div>
            <button class="expand" :aria-expanded="openEffects" @click="toggleEffects">
              Motion effects<Icon name="chevron" />
            </button>
            <Parameters v-if="openEffects" :items="motion" :params="params" @change="setParam" />
            <label class="mirror"
              ><Icon name="flip" />Mirror video<input
                type="checkbox"
                data-key="mirror"
                :checked="!!params.mirror"
                @input="setParam('mirror', Number(($event.target as HTMLInputElement).checked))"
            /></label>
          </template>
          <template v-else>
            <template v-if="state.tab === 'Gifts' && state.gift">
              <div class="selection flex items-center">
                <img
                  v-if="thumbnails[state.gift.id]"
                  :src="thumbnails[state.gift.id]"
                  alt=""
                  width="44"
                  height="44"
                />
                <div>
                  <h3>{{ state.gift.name }}</h3>
                  <small>{{
                    state.timed ? state.timerStatus : description[state.gift.kind]
                  }}</small>
                </div>
                <button @click="clearLayer" aria-label="Remove gift" title="Remove gift">
                  <Icon name="close" />
                </button>
              </div>
              <div class="frames flex items-center" v-if="frames">
                <button
                  :aria-label="state.frozen ? 'Resume animation' : 'Pause animation'"
                  @click="seekAnimation(state.frozen ? null : state.frame)"
                >
                  <Icon :name="state.frozen ? 'play' : 'pause'" />
                </button>
                <input
                  :value="state.frame"
                  :style="progress(state.frame, 0, frames - 1)"
                  type="range"
                  :max="frames - 1"
                  aria-label="Animation frame"
                  @input="seekAnimation(($event.target as HTMLInputElement).valueAsNumber)"
                />
                <output>{{ state.frame + 1 }} / {{ frames }}</output>
              </div>
            </template>
            <template v-if="state.tab === 'Layer' || state.tab === 'Gifts'">
              <div class="layerTool">
                <button @click="openLayer"><Icon name="folder" />Open overlay</button>
                <button v-if="state.layerName && !state.gift" @click="clearLayer">Remove</button>
                <p v-if="state.tab === 'Layer'">
                  {{ state.layerName || "Choose an image or video to place over your source." }}
                </p>
              </div>
              <label v-if="state.layerName && params.followFace && !state.gift"
                >Anchor<select
                  data-key="faceAnchor"
                  :value="params.faceAnchor ?? 1"
                  @change="
                    setParam('faceAnchor', Number(($event.target as HTMLSelectElement).value))
                  "
                >
                  <option
                    v-for="(label, i) in [
                      'Face center',
                      'Forehead',
                      'Eyes',
                      'Nose',
                      'Mouth',
                      'Chin',
                    ]"
                    :key="label"
                    :value="i + 1"
                  >
                    {{ label }}
                  </option>
                </select></label
              >
            </template>
            <div v-if="state.tab === 'Matte'" class="layerTool">
              <button @click="openBackground"><Icon name="picture" />Open background</button
              ><button v-if="state.background" @click="clearBackground">Remove</button>
            </div>
            <Parameters :items="controls" :params="params" @change="setParam" />
          </template>
        </div>
      </aside>
    </main>
    <footer>
      <div class="flex items-center">
        <span>Video stays in your browser.</span
        ><a href="./notices.txt" target="_blank" rel="noreferrer">Credits &amp; licenses</a>
      </div>
      <div class="flex items-center">
        <a
          href="https://github.com/RemakeLive/effect-bridge/blob/main/docs/web-sdk.md"
          target="_blank"
          rel="noreferrer"
          >Browser SDK</a
        >
        <a
          href="https://github.com/RemakeLive/effect-bridge/blob/main/REGALOS.md"
          target="_blank"
          rel="noreferrer"
          >Guía en español</a
        >
        <a
          href="https://github.com/RemakeLive/effect-bridge#try-the-editor"
          target="_blank"
          rel="noreferrer"
          >Local editor</a
        >
      </div>
    </footer>
  </div>
</template>
