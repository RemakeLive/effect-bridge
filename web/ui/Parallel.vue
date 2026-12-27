<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, reactive, ref, useTemplateRef } from "vue";
import { createEffectBridge, type EffectBridge, type GiftInfo, type GiftSlot } from "../index.ts";

// Resolve beside the served HTML so the editor and demo share one sample.
const sampleUrl = "./head-turns.mp4";
const video = useTemplateRef<HTMLVideoElement>("video");
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const gifts = ref<GiftInfo[]>([]);
const selected = reactive<Record<GiftSlot, string | null>>({ face: null, screen: null });
const rows = computed(
  () =>
    [
      { slot: "face", title: "Face", choices: gifts.value.filter((g) => g.giftType === 4) },
      { slot: "screen", title: "Screen", choices: gifts.value.filter((g) => g.giftType !== 4) },
    ] as const,
);
const status = ref("Loading example…");
const notice = ref("");
const paused = ref(false);
const ready = ref(false);
let fx: EffectBridge | undefined;
let frame = 0;
let stopped = false;

function report(error: unknown) {
  if (stopped) return;
  notice.value = error instanceof Error ? error.message : String(error);
  if (!ready.value) status.value = "Example unavailable";
}

function select(slot: GiftSlot, id?: string) {
  if (!fx || !ready.value) return;
  notice.value = "";
  if (id) fx.playGift(id, { loop: true }).catch(report);
  else fx.stopGift(slot);
}

function toggleVideo() {
  const source = video.value;
  if (!source) return;
  if (source.paused) source.play().catch(report);
  else source.pause();
}

function draw(time: number) {
  if (!fx || !video.value) return;
  try {
    const result = fx.render(video.value, time);
    status.value = result.status;
    selected.face = result.giftIds?.face ?? null;
    selected.screen = result.giftIds?.screen ?? null;
    frame = requestAnimationFrame(draw);
  } catch (error) {
    report(error);
    stop();
  }
}

async function start() {
  const source = video.value;
  const output = canvas.value;
  if (!output || !source) return;
  const bridge = await createEffectBridge(output, { giftMode: "parallel", onError: report });
  if (stopped) {
    bridge.dispose();
    return;
  }
  fx = bridge;
  gifts.value = await bridge.listGifts();
  if (stopped) return;
  if (!gifts.value.length) throw Error("Run bun run models and bun run gifts, then reload.");
  await source.play();
  if (stopped) return;
  await Promise.all(["6104", "7168"].map((id) => bridge.playGift(id, { loop: true })));
  if (stopped) return;
  ready.value = true;
  frame = requestAnimationFrame(draw);
}

function stop() {
  stopped = true;
  ready.value = false;
  cancelAnimationFrame(frame);
  video.value?.pause();
  fx?.dispose();
  fx = undefined;
}

function restore(event: PageTransitionEvent) {
  if (event.persisted) location.reload();
}

onMounted(() => {
  window.addEventListener("pagehide", stop, { once: true });
  window.addEventListener("pageshow", restore);
  start().catch((error) => {
    report(error);
    stop();
  });
});
onBeforeUnmount(() => {
  window.removeEventListener("pagehide", stop);
  window.removeEventListener("pageshow", restore);
  stop();
});
</script>

<template>
  <article>
    <div class="row flex items-center flex-wrap gap-2">
      <h1>Parallel gifts</h1>
      <a href="./?gifts">Open editor</a>
    </div>
    <p>Pick a gift in each row. Each layer loops until you replace or clear it.</p>
    <video
      ref="video"
      hidden
      :src="sampleUrl"
      muted
      playsinline
      loop
      @play="paused = false"
      @pause="paused = true"
    ></video>
    <canvas
      ref="canvas"
      class="block w-full"
      width="768"
      height="432"
      aria-label="Video with face and screen gifts"
    ></canvas>
    <div class="row flex items-center flex-wrap gap-2">
      <button id="pause" :disabled="!ready" @click="toggleVideo">
        {{ paused ? "Resume video" : "Pause video" }}
      </button>
      <span id="info" role="status">{{ status }}</span>
    </div>
    <section
      v-for="row in rows"
      :id="row.slot"
      :key="row.slot"
      class="row flex items-center flex-wrap gap-2"
      :aria-label="row.title"
    >
      <h2>{{ row.title }}</h2>
      <button
        v-for="gift in row.choices"
        :key="gift.id"
        :data-id="gift.id"
        :aria-pressed="selected[row.slot] === gift.id"
        :disabled="!ready"
        @click="select(row.slot, gift.id)"
      >
        <img :src="'./live-gifts/' + gift.id + '.webp'" alt="" />{{ gift.name }}
      </button>
      <button
        data-id=""
        :aria-pressed="selected[row.slot] === null"
        :disabled="!ready"
        @click="select(row.slot)"
      >
        Clear
      </button>
    </section>
    <p v-if="notice" id="error" role="alert">{{ notice }}</p>
    <footer>
      <a
        href="https://github.com/intel-iot-devkit/sample-videos/blob/57978890822836f2b4743852f04f62fc511757e4/head-pose-face-detection-female.mp4"
        >Intel IoT DevKit · Head pose</a
      >
      · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>
      · Resized silent excerpt, 00:40–00:48.5. Gift overlays rendered locally.
    </footer>
  </article>
</template>

<style scoped>
article {
  width: min(92%, 880px);
  margin: 4vh auto;
}
h1 {
  width: auto;
  margin-bottom: 0;
  font-size: 24px;
}
h2 {
  width: 78px;
  font-size: 14px;
}
.row {
  margin: 14px 0;
}
.row > span {
  margin-left: auto;
  color: var(--mint);
}
a {
  color: var(--mint);
}
canvas {
  background: #16171a;
  height: auto;
  border-radius: 12px;
}
button[aria-pressed="true"] {
  border-color: var(--mint);
  background: #213531;
}
img {
  width: 26px;
  height: 26px;
  object-fit: contain;
}
p,
footer {
  color: var(--dim);
  line-height: 1.6;
  margin: 12px 0;
}
footer {
  font-size: 12px;
  border-top: 1px solid var(--line);
  padding-top: 16px;
}
#error {
  color: #f3c586;
}
@media (max-width: 540px) {
  h2 {
    width: 100%;
  }
  button {
    padding: 5px 8px;
  }
  .row {
    gap: 5px;
  }
}
</style>
