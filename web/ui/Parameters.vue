<script setup lang="ts">
import { progress, type Control, type Params } from "../controls.ts";
const props = defineProps<{ items: Control[]; params: Params }>();
const emit = defineEmits<{ change: [key: string, value: number] }>();
function update(key: string, e: Event) {
  const el = e.target as HTMLInputElement;
  emit("change", key, el.type === "checkbox" ? Number(el.checked) : el.valueAsNumber);
}
function current(row: Exclude<Control, string>) {
  return props.params[row[0]] ?? row[4] ?? 0;
}
</script>
<template>
  <template v-for="row in items" :key="typeof row === 'string' ? row : row[0]">
    <h3 v-if="typeof row === 'string'">{{ row }}</h3>
    <label v-else :title="row[0]"
      >{{ row[1] }}
      <input
        v-if="row[2] === true"
        :data-key="row[0]"
        type="checkbox"
        :aria-label="row[1]"
        :checked="!!params[row[0]]"
        @input="update(row[0], $event)"
      />
      <template v-else>
        <output>{{ Number(current(row).toFixed(2)) }}</output>
        <input
          type="range"
          :data-key="row[0]"
          :aria-label="row[1]"
          :min="row[2] ?? 0"
          :max="row[3] ?? 1"
          :step="(row[3] ?? 1) > 5 ? 1 : 0.01"
          :value="current(row)"
          :style="progress(current(row), row[2] ?? 0, row[3] ?? 1)"
          @input="update(row[0], $event)"
        />
      </template>
    </label>
  </template>
</template>
