<script setup lang="ts">
const icons = {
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
