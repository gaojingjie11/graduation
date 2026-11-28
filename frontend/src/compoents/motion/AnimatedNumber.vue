<template>
  <span class="mono">{{ formatted }}</span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { formatValue } from "../../view/thesis/format";

const props = withDefaults(
  defineProps<{
    value: number;
    duration?: number;
    decimals?: number;
    format?: (n: number) => string;
  }>(),
  { duration: 700, decimals: 0 },
);

const display = ref(props.value);
let frame = 0;

const formatted = computed(() => {
  if (props.format) return props.format(display.value);
  return formatValue(display.value);
});

function animateTo(target: number) {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  if (!Number.isFinite(target)) {
    display.value = target;
    return;
  }
  const reduceMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduceMotion || props.duration <= 0) {
    display.value = target;
    return;
  }
  const startValue = Number.isFinite(display.value) ? display.value : 0;
  const delta = target - startValue;
  if (Math.abs(delta) < 1e-6) {
    display.value = target;
    return;
  }
  const duration = props.duration;
  const startTime = performance.now();
  const factor = 10 ** props.decimals;
  const tick = (now: number) => {
    const elapsed = Math.min((now - startTime) / duration, 1);
    const eased = elapsed * elapsed * (3 - 2 * elapsed);
    const raw = startValue + delta * eased;
    display.value = elapsed >= 1 ? target : Math.round(raw * factor) / factor;
    if (elapsed < 1) frame = requestAnimationFrame(tick);
    else frame = 0;
  };
  frame = requestAnimationFrame(tick);
}

watch(() => props.value, (next, prev) => {
  if (prev === undefined) display.value = 0;
  animateTo(next);
}, { immediate: true });

onBeforeUnmount(() => {
  if (frame) cancelAnimationFrame(frame);
});
</script>
