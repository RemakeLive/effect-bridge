<script setup lang="ts">
import { computed } from "vue";
import { hosted } from "./pages.ts";
import Icon from "./Icon.vue";
import Parameters from "./Parameters.vue";
import Library from "./Library.vue";
import GiftPanel from "./GiftPanel.vue";
import { useEditor } from "./useEditor.ts";
import { tabs, progress, thumbnail } from "../controls.ts";
import { demo } from "../demo.ts";

const {
  state,
  params,
  controls,
  show,
  openPreset,
  save,
  connect,
  record,
  changeSource,
  drop,
  play,
  seek,
  compare,
  endCompare,
  full,
  openLut,
  selectFilter,
  reset,
  replay,
  preview,
  seekAnimation,
  toggleTimer,
  removeLayer,
  openLayer,
  openBackground,
  clearBackground,
  setParam,
  openLibrary,
  choose,
  useParams,
  closeDialog,
  copy,
  stopOutput,
} = useEditor();
const sources = [
  { id: "demo", title: "Demo" },
  { id: "portrait", title: "Portrait" },
  { id: "motion", title: "Head turns" },
  { id: "file", title: "Open media" },
  { id: "camera", title: "Camera" },
] as const;
const tabNames = (Object.keys(tabs) as Array<keyof typeof tabs>).filter(
  (name) => !hosted || name !== "Gifts",
);
const anchors = ["Face center", "Forehead", "Eyes", "Nose", "Mouth", "Chin"];
const packageCount = computed(() => state.packages.filter((p) => p.id !== "LUTs").length);
const playLabel = computed(() => (state.paused ? "Play" : "Pause"));
function scrub(e: Event) {
  seek((e.target as HTMLInputElement).valueAsNumber);
}
function changeAnchor(e: Event) {
  setParam("faceAnchor", Number((e.target as HTMLSelectElement).value));
}
const sample = demo(0);
const vThumbnail = {
  mounted(el: HTMLCanvasElement, binding: { value?: HTMLImageElement }) {
    thumbnail(el, sample, binding.value);
  },
};
</script>
<template>
  <header>
    <h1>
      <svg
        width="30"
        height="30"
        viewBox="0 0 32 32"
        fill="none"
        stroke="currentColor"
        stroke-width="3.5"
      >
        <path d="M3 21 16 4l13 17M3 29 16 12l13 17" />
      </svg>
      Effect Bridge
    </h1>
    <button id="save" :disabled="!state.ready" @click="save">Save preset</button
    ><button id="load" :disabled="!state.ready" @click="openPreset">Load preset</button>
    <a
      v-if="hosted"
      class="siteLink"
      href="https://github.com/RemakeLive/effect-bridge"
      target="_blank"
      rel="noreferrer"
      >GitHub ↗</a
    >
    <button
      v-else
      id="obs"
      :disabled="!state.ready"
      :class="{ on: !!state.outputUrl }"
      @click="connect"
    >
      <Icon name="cast" />OBS output
    </button>
    <button
      id="record"
      class="primary"
      :disabled="!state.ready"
      :class="{ on: state.recording }"
      @click="record"
    >
      <b></b>{{ state.recording ? "Stop" : "Record" }}
    </button>
  </header>
  <main>
    <section id="monitor">
      <div class="bar">
        <button
          v-for="input in sources"
          :id="input.id"
          :key="input.id"
          :class="{ active: state.source === input.id }"
          :title="input.id === 'motion' ? 'Play a real head turn with face tracking' : undefined"
          :disabled="!state.ready"
          @click="changeSource(input.id)"
        >
          <Icon v-if="input.id === 'file'" name="folder" /><Icon
            v-if="input.id === 'camera'"
            name="camera"
          />{{ input.title }}
        </button>
        <span class="flex-1"></span><span id="status" role="status">{{ state.status }}</span>
      </div>
      <div class="stage">
        <canvas
          id="out"
          ref="output"
          width="1280"
          height="720"
          @dragover.prevent
          @drop.prevent="drop"
        ></canvas>
        <canvas id="mesh" ref="landmarks" aria-hidden="true"></canvas>
      </div>
      <div class="bar transport">
        <button
          id="play"
          :title="playLabel"
          :aria-label="playLabel"
          :disabled="!state.canPlay"
          @click="play"
        >
          <Icon :name="state.paused ? 'play' : 'pause'" />
        </button>
        <span id="time">{{ state.time }}</span>
        <input
          id="seek"
          type="range"
          aria-label="Seek"
          :value="state.seek"
          step=".01"
          :max="state.duration"
          :disabled="!state.canSeek"
          :style="progress(state.seek, 0, state.duration)"
          @input="scrub"
        />
        <span id="yaw" :hidden="state.yaw === null">Yaw {{ state.yaw }}°</span>
        <span id="size">{{ state.size }}</span>
        <button
          id="compare"
          title="Hold to see the original"
          :disabled="!state.ready || !!state.outputUrl || state.recording"
          @pointerdown="compare"
          @lostpointercapture="endCompare"
        >
          <Icon name="split" />Original
        </button>
        <button id="full" title="Full screen" aria-label="Full screen" @click="full">
          <Icon name="full" />
        </button>
      </div>
      <div class="bar stripTitle">
        <h2>Color filters</h2>
        <span id="filterName">{{ state.grade?.name.replaceAll("_", " ") }}</span> <span
          class="flex-1"
        ></span>
        <button v-if="hosted && state.grade" @click="selectFilter({ asset: null })">
          Clear LUT
        </button>
        <button id="lutFile" :disabled="!state.ready" @click="openLut">+ Load LUT</button>
      </div>
      <div v-if="!hosted" id="strip">
        <button
          v-for="item in state.filters"
          :key="item.asset?.frames[0] ?? ''"
          :data-path="item.asset?.frames[0] ?? ''"
          :class="{ active: item.asset?.frames[0] === state.grade?.frames?.[0] }"
          @click="selectFilter(item)"
        >
          <canvas v-thumbnail="item.img"></canvas>
          <span>{{ item.asset?.name.replaceAll("_", " ") ?? "Original" }}</span>
        </button>
      </div>
      <section v-if="hosted" class="webDemo">
        <div>
          <strong>Try face tracking</strong>
          <p>
            Play the head turns clip to see the face mesh, or open your own video. Face and Matte
            tools download models from Google on demand. Your video stays in this browser.
          </p>
        </div>
        <button
          class="primary"
          :disabled="!state.ready || state.recording"
          @click="changeSource('motion')"
        >
          <Icon name="play" />Track head turns
        </button>
      </section>
      <p id="credit" :hidden="state.source !== 'motion'">
        <a
          href="https://github.com/intel-iot-devkit/sample-videos/blob/57978890822836f2b4743852f04f62fc511757e4/head-pose-face-detection-female.mp4"
          target="_blank"
          rel="noreferrer"
          >Intel IoT DevKit · Head pose</a
        >
        ·
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer"
          >CC BY 4.0</a
        >
        · Silent excerpt, 00:40–00:48.5. Effects applied locally.
      </p>
      <p id="notice" role="alert">{{ state.notice }}</p>
    </section>
    <aside>
      <div class="bar">
        <h2>Effects</h2>
        <small id="liveStatus" role="status" :hidden="!state.liveStatus">{{
          state.liveStatus
        }}</small><span class="flex-1"></span
        ><button id="reset" :disabled="!state.ready" @click="reset">Reset all</button>
      </div>
      <nav>
        <button
          v-for="name in tabNames"
          :key="name"
          :class="{ active: name === state.tab }"
          :disabled="!state.ready"
          @click="show(name)"
        >
          {{ name }}
        </button>
      </nav>
      <div id="panel" ref="panel">
        <template v-if="state.ready">
          <template v-if="state.tab === 'Layer'">
            <div class="bar"><button @click="openLayer">Open overlay</button></div>
            <p>
              {{
                state.layerName ||
                "Choose a local image, a rendered video or an animation from the Studio library."
              }}
            </p>
          </template>
          <GiftPanel
            v-if="state.tab === 'Gifts'"
            :gifts="state.gifts"
            :current="state.gift"
            :timed="state.timed"
            :frame="state.frame"
            :frozen="state.frozen"
            @preview="preview"
            @seek="seekAnimation"
            @replay="replay"
          >
            <p v-if="state.layerName && !state.gift" class="hint">
              Camera layer · {{ state.layerName }}
            </p>
          </GiftPanel>
          <template v-if="(state.tab === 'Layer' || state.tab === 'Gifts') && state.layerName">
            <div class="bar giftActions">
              <button class="primary" @click="toggleTimer">
                {{ state.timed ? "Keep preview" : "Play once" }}
              </button>
              <button @click="removeLayer">Remove</button>
            </div>
            <p v-if="state.timed" id="timerStatus" class="hint">{{ state.timerStatus }}</p>
            <label v-if="params.followFace && !state.gift"
              >Anchor<select
                data-key="faceAnchor"
                :value="params.faceAnchor ?? 1"
                @change="changeAnchor"
              >
                <option v-for="(name, i) in anchors" :key="name" :value="i + 1">{{ name }}</option>
              </select></label
            >
          </template>
          <template v-if="state.tab === 'Matte'">
            <div class="bar">
              <button @click="openBackground">Open background</button
              ><button v-if="state.background" @click="clearBackground">Remove</button>
            </div>
            <p>For a transparent background, enable Remove background and set blur to zero.</p>
          </template>
          <p v-if="state.tab === 'Face'" class="hint">
            Track a face in Portrait, a video or your camera. Beauty controls and gifts enable
            tracking automatically.
          </p>
          <p v-if="state.tab === 'Custom'">{{ state.custom?.name }} · portable controls</p>
          <Parameters :items="controls" :params="params" @change="setParam" />
        </template>
      </div>
      <a
        v-if="hosted"
        class="siteLink localGuide"
        href="https://github.com/RemakeLive/effect-bridge#try-the-editor"
        target="_blank"
        rel="noreferrer"
        ><Icon name="cast" />Use gifts and OBS locally ↗</a
      >
      <button v-else id="browse" @click="openLibrary">
        <Icon name="grid" />Studio library<span class="flex-1"></span
        ><span id="count">{{ packageCount }} packages</span>
      </button>
    </aside>
  </main>
  <Library
    v-if="!hosted"
    ref="library"
    :packages="state.packages"
    @select="choose"
    @controls="useParams"
  />
  <footer v-if="hosted" class="demoLinks">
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
    <a href="./notices.txt" target="_blank" rel="noreferrer">Licenses &amp; credits</a>
  </footer>
  <dialog v-if="!hosted" id="connect" ref="connectDialog">
    <div class="bar">
      <h2>OBS Browser Source</h2>
      <span class="flex-1"></span><button class="close" @click="closeDialog">Close</button>
    </div>
    <p>
      Add a Browser Source on this computer. Use the URL below, match the source size to
      <strong id="dimensions">{{ state.size }}</strong> and keep this tab open. Video only, with
      transparency.
    </p>
    <input type="text" readonly id="link" :value="state.outputUrl" aria-label="OBS URL" />
    <div class="bar">
      <button id="copy" class="primary" @click="copy">
        {{ state.copied ? "Copied" : "Copy URL" }}</button
      ><button id="stop" @click="stopOutput">Stop output</button
      ><span id="clients">{{ state.clients }} connected</span>
    </div>
  </dialog>
</template>
