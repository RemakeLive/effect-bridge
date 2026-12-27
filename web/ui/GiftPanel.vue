<script setup lang="ts">
import { computed } from "vue";
import { giftFiles } from "../gifts.ts";
import { progress } from "../controls.ts";
import { hosted } from "./pages.ts";
import type { LiveGift } from "../catalog.ts";

const props = defineProps<{
  gifts: LiveGift[];
  current: LiveGift | null;
  timed: boolean;
  frozen: boolean;
  frame: number;
}>();
const emit = defineEmits<{ replay: []; preview: [id: string]; seek: [frame: number | null] }>();
const format = { image: "Static", sequence: "Animation", model: "3D face", video: "Video" };
const info = {
  image: "Tray icon only. This gift has no animation.",
  sequence: "PNG sequence · follows the head or plays on screen",
  video: "Transparent video · plays across the screen",
  model: "3D face tracking · turn your head to move the model",
};
const count = computed(() => {
  const gift = props.current;
  if (!gift || props.timed) return 0;
  if (gift.kind === "video") return gift.frameCount;
  return gift.kind === "sequence" ? gift.frames.length : 0;
});
function seek(e: Event) {
  emit("seek", (e.target as HTMLInputElement).valueAsNumber);
}
</script>
<template>
  <p v-if="!gifts.length" class="hint">Run bun run gifts to install the TikTok LIVE gift assets.</p>
  <div class="bar giftTitle justify-between">
    <h3>Gift animations</h3>
    <a v-if="!hosted" href="./directory.html">Directory</a>
    <button @click="emit('replay')">Replay signer JSON</button>
  </div>
  <div class="gifts grid grid-cols-2">
    <button
      v-for="gift in gifts"
      :key="gift.id"
      :data-gift="gift.id"
      :aria-pressed="gift.ref === current?.ref"
      :title="[gift.name, 'ID ' + gift.id, gift.coins + ' coins'].join(' · ')"
      @click="emit('preview', gift.id)"
    >
      <img alt="" :src="'./live-gifts/' + gift.preview" />
      <span>{{ gift.name }}</span><small>{{ format[gift.kind] }} · {{ gift.id }}</small>
    </button>
  </div>
  <template v-if="current">
    <div class="giftSummary flex items-center justify-between">
      <strong>{{ current.name }}</strong
      ><span
        >{{
          current.kind === "video"
            ? (current.frameCount / current.fps).toFixed(2)
            : current.duration / 1000
        }}
        s</span
      >
    </div>
    <p class="hint">{{ info[current.kind] }}</p>
    <div v-if="count" class="animationBar">
      <button id="animationPlay" @click="emit('seek', frozen ? null : frame)">
        {{ frozen ? "Resume" : "Pause" }}
      </button>
      <input
        id="animationFrame"
        type="range"
        min="0"
        :max="count - 1"
        :value="frame"
        :style="progress(frame, 0, count - 1)"
        aria-label="Gift animation frame"
        @input="seek"
      />
      <output id="animationCount">{{ frame + 1 }} / {{ count }}</output>
    </div>
  </template>
  <slot />
  <details v-if="current" :key="current.id" class="giftFiles">
    <summary>Source files &amp; IDs</summary>
    <p>
      Gift {{ current.id }} ·
      {{ current.effectId ? "Effect " + current.effectId : "No primary effect" }}
    </p>
    <code v-for="file in giftFiles(current)" :key="file">web/live-gifts/{{ file }}</code>
    <code v-if="current.effectId">target/probes/common/{{ current.effectId }}.zip</code>
    <p v-if="current.kind === 'video'">
      The raw MP4 stores color on the left and transparency on the right.
    </p>
  </details>
</template>

<style scoped>
.giftTitle {
  flex-wrap: wrap;
}
.giftTitle a {
  color: var(--mint);
  font-size: 12px;
}
</style>
