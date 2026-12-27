<script setup lang="ts">
const icons = {
  video: "M4 3h16v18H4z M4 8h16M4 16h16M9 3v5M15 3v5M9 16v5M15 16v5",
  picture: "M3 4h18v16H3z M3 17l5-5 4 4 4-6 5 6 M10 8a1 1 0 1 0-2 0a1 1 0 1 0 2 0",
  cameraStill: "M3 7h4l2-3h6l2 3h4v13H3z M8 13a4 4 0 1 1 8 0a4 4 0 1 1-8 0",
  chevron: "m6 9 6 6 6-6",
  reset: "M4 10a8 8 0 1 1 2 8M4 4v6h6",
  adjust: "M3 6h8m4 0h6M3 12h2m4 0h12M3 18h11m4 0h3M11 4v4h4V4zM5 10v4h4v-4zM14 16v4h4v-4z",
  face: "M3 8V4h5m8 0h5v4M3 16v4h5m8 0h5v-4M9 9v1m6-1v1m-6 4q3 4 6 0",
  matte: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 3v18M12 9l5-4m-5 9 8-6m-8 11 9-7",
  layer: "m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5",
  gift: "M3 8h18v4H3z M5 12v9h14v-9M12 21V8M12 8C11 0 2 2 6 7q1 1 6 1C13 0 22 2 18 7q-1 1-6 1",
  upload: "M4 14v6h16v-6M12 15V3m-5 5 5-5 5 5",
  close: "m6 6 12 12M18 6 6 18",
  download: "M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5",
  check: "M4 12l5 5L20 6",
  sun: "M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4M18 18l1.4 1.4M5 19l1.4-1.4M18 6l1.4-1.4",
  saturation: "M12 3s-7 8-7 12a7 7 0 0 0 14 0c0-4-7-12-7-12zM9 15c0 2 1 3 3 3",
  gamma: "M3 20h18M4 20C4 7 9 4 20 4M4 20 20 4",
  flip: "M12 3v18M3 19 8 5v14zm18 0L16 5v14z",
  plus: "M4 12h16M12 4v16",
  gear: "M10 3h4l.7 2.4 2.3 1 2.2-1.2 2 3.5-1.9 1.8v3l1.9 1.8-2 3.5-2.2-1.2-2.3 1L14 21h-4l-.7-2.4-2.3-1-2.2 1.2-2-3.5 1.9-1.8v-3L2.8 8.7l2-3.5L7 6.4l2.3-1zM9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  folder: "M2 6h8l2 2h10v12H2z M2 12h20",
  camera: "M2 6h13v12H2z M15 10l7-4v12l-7-4",
  pause: "M8 5v14M16 5v14",
  play: "M6 4v16l14-8z",
  split: "M12 3v18M9 5H3v14h6m6 0h6V5h-6",
  full: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
  cast: "M3 10V4h18v16h-6M3 14a6 6 0 0 1 6 6M3 18a2 2 0 0 1 2 2",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
};
defineProps<{ name: keyof typeof icons }>();
</script>
<template>
  <i aria-hidden="true"
    ><svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.85"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path :d="icons[name]" /></svg
  ></i>
</template>
