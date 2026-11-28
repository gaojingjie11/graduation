<template>
  <button
    type="button"
    class="theme-switch"
    role="switch"
    aria-label="深色模式"
    :aria-checked="dark"
    :data-night="visualDark"
    :class="{ 'is-sliding': pendingTheme !== undefined, 'is-dragging': dragOffset !== undefined }"
    :style="sliderStyle"
    :title="dark ? '切换为浅色模式' : '切换为深色模式'"
    @click="handleClick"
    @pointerdown="beginDrag"
    @pointermove="moveDrag"
    @pointerup="endDrag($event)"
    @pointercancel="endDrag($event, true)"
    @lostpointercapture="endDrag($event, true)"
  >
    <span class="theme-stage" aria-hidden="true">
      <span class="theme-track">
        <span class="theme-guide moon-guide">·</span>
        <span class="theme-guide sun-guide">·</span>
        <span ref="thumb" class="theme-thumb">
          <span v-if="burst" :key="burst.id" class="theme-sparks" :class="{ 'toward-night': burst.dark }">
            <i v-for="(style, index) in sparkStyles" :key="index" class="theme-spark" :style="style" />
          </span>
          <svg class="moon" viewBox="0 0 24 24" fill="none">
            <path d="M16.9 16.6A7.1 7.1 0 0 1 8.3 7.1a7.6 7.6 0 1 0 8.6 9.5Z" fill="currentColor" />
            <path d="M16 5v4m-2-2h4m2 4v2m-1-1h2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
          </svg>
          <svg class="sun" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="3.3" fill="currentColor" />
            <path d="M12 3.5v2.1m0 12.8v2.1M3.5 12h2.1m12.8 0h2.1M6 6l1.5 1.5m9 9L18 18M6 18l1.5-1.5m9-9L18 6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
          </svg>
        </span>
      </span>
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from "vue";
import { setWorkbenchTheme, workbenchTheme } from "../../utils/workbenchTheme";

const dark = computed(() => workbenchTheme.value === "dark");
const thumb = ref<HTMLElement>();
const pendingTheme = ref<boolean>();
const visualDark = computed(() => pendingTheme.value ?? dark.value);
const thumbTravel = 26;
const dragOffset = ref<number>();
const sliderStyle = computed(() => ({
  "--thumb-distance": `${thumbTravel}px`,
  "--drag-offset": dragOffset.value === undefined ? undefined : `${dragOffset.value}px`,
  "--theme-night-progress": dragOffset.value === undefined ? undefined : 1 - dragOffset.value / thumbTravel,
}));
const burst = ref<{ id: number; dark: boolean }>();
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

// Distance, rise, diameter, and delay in order of emission.
const sparkStyles = [
  [42, -17, 3, 0], [57, -33, 2.5, 18], [26, -46, 2, 34],
  [69, -21, 3, 52], [24, -26, 3, 72], [45, 14, 2, 91],
  [55, -47, 2, 105], [36, 21, 2.5, 121], [18, -35, 2.5, 136],
  [46, -10, 3.5, 151], [37, -42, 2, 168], [61, -27, 2.5, 182],
  [33, -14, 2, 199], [49, -37, 2.5, 215], [31, 12, 2, 232],
  [58, -17, 3, 251], [23, -38, 2, 273], [46, 15, 2.5, 300],
].map(([distance, rise, size, delay]) => ({
  "--spark-x": `${distance}px`,
  "--spark-y": `${rise}px`,
  "--spark-size": `${size}px`,
  "--spark-delay": `${delay}ms`,
}));

let burstId = 0;
let burstTimer: number | undefined;
let drag: { id: number; x: number; offset: number; scale: number } | undefined;
let suppressClick = false;

function releaseSparks(towardDark: boolean) {
  if (reducedMotion.matches) return;
  burst.value = { id: ++burstId, dark: towardDark };
  window.clearTimeout(burstTimer);
  burstTimer = window.setTimeout(() => { burst.value = undefined; }, 740);
}

async function switchTo(next: boolean, button: HTMLButtonElement) {
  if (pendingTheme.value !== undefined || next === dark.value) return;
  pendingTheme.value = next;
  releaseSparks(next);
  try {
    await nextTick();
    // Give the glass and its first sparks a head start before the page follows.
    if (!reducedMotion.matches) await new Promise<void>((resolve) => window.setTimeout(resolve, 110));
    await setWorkbenchTheme(next ? "dark" : "light", thumb.value ?? button);
  } finally {
    pendingTheme.value = undefined;
  }
}

function handleClick(event: MouseEvent) {
  if (suppressClick && event.detail > 0) {
    suppressClick = false;
    return;
  }
  void switchTo(!dark.value, event.currentTarget as HTMLButtonElement);
}

function beginDrag(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return;
  suppressClick = false;
  if (pendingTheme.value !== undefined || !thumb.value?.contains(event.target as Node)) return;

  const button = event.currentTarget as HTMLButtonElement;
  drag = {
    id: event.pointerId,
    x: event.clientX,
    offset: dark.value ? 0 : thumbTravel,
    scale: thumb.value.getBoundingClientRect().width / thumb.value.offsetWidth,
  };
  button.setPointerCapture(event.pointerId);
}

function moveDrag(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return;
  const delta = (event.clientX - drag.x) / drag.scale;
  const offset = Math.max(0, Math.min(thumbTravel, drag.offset + delta));
  if (dragOffset.value === undefined) {
    if (Math.abs(offset - drag.offset) < 4) return;
    releaseSparks(offset < drag.offset);
  }
  dragOffset.value = offset;
}

function endDrag(event: PointerEvent, canceled = false) {
  if (drag?.id !== event.pointerId) return;
  const offset = dragOffset.value;
  drag = undefined;
  dragOffset.value = undefined;
  if (offset === undefined) return;
  suppressClick = true;
  if (!canceled) void switchTo(offset < thumbTravel / 2, event.currentTarget as HTMLButtonElement);
}

onBeforeUnmount(() => window.clearTimeout(burstTimer));
</script>

<style scoped>
@property --theme-night-progress {
  syntax: "<number>";
  inherits: true;
  initial-value: 0;
}

.theme-switch {
  --theme-night-progress: 0;
  --night-weight: calc(var(--theme-night-progress) * 100%);
  --switch-light: color-mix(in srgb, #b86232, #dcecff var(--night-weight));
  --switch-rail: color-mix(in srgb, #e4eaf0, #0b131f var(--night-weight));
  --switch-rim: color-mix(in srgb, #bdcbd9, #34475f var(--night-weight));
  --switch-halo: color-mix(in srgb, #e59a62, #9bb3ff var(--night-weight));
  --thumb-rest: var(--thumb-distance);
  --slide-duration: 470ms;
  --slide-ease: cubic-bezier(.45, .03, .24, 1);
  position: relative;
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 66px;
  min-height: 44px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--switch-light);
  cursor: pointer;
  touch-action: pan-y;
  user-select: none;
  transition: --theme-night-progress var(--slide-duration) var(--slide-ease);
}
.theme-switch[data-night="true"] {
  --theme-night-progress: 1;
  --thumb-rest: 0px;
}
.theme-stage {
  position: absolute;
  top: 50%;
  left: 50%;
  display: grid;
  place-items: center;
  width: 192px;
  height: 122px;
  transform: translate(-50%, -50%);
  pointer-events: none;
}
.is-sliding .theme-stage { view-transition-name: workbench-theme-switch; }
.theme-switch.is-dragging { transition: none; }
.theme-track {
  position: relative;
  width: 62px;
  height: 30px;
  border: 1px solid var(--switch-rim);
  border-radius: 10px;
  background: var(--switch-rail);
  box-shadow: inset 0 2px 4px #111b3125;
}
.theme-guide { position: absolute; inset-block: 0; display: grid; place-items: center; width: 29px; color: var(--muted); font-size: 17px; }
.moon-guide { left: 2px; }
.sun-guide { right: 2px; }
.theme-thumb {
  position: absolute;
  inset: 2px auto 2px 2px;
  isolation: isolate;
  display: grid;
  grid-template-areas: "icon";
  place-items: center;
  width: 30px;
  border: 1px solid #ffffffa8;
  border-radius: 8px;
  background: linear-gradient(155deg, #ffffff, #f5e9df 94%);
  box-shadow: 0 2px 6px #0e233e3f, 0 2px 7px color-mix(in srgb, var(--switch-halo) 65%, transparent);
  transform: translateX(var(--drag-offset, var(--thumb-rest)));
  transition: transform var(--slide-duration) var(--slide-ease);
  pointer-events: auto;
  cursor: grab;
}
.is-dragging .theme-thumb { cursor: grabbing; transition: none; }
.theme-thumb::before {
  content: "";
  position: absolute;
  inset: -28px -43px;
  z-index: -1;
  pointer-events: none;
  border-radius: 50%;
  background: radial-gradient(ellipse, color-mix(in srgb, var(--switch-halo) 78%, transparent), transparent 70%);
  opacity: .25;
  transition: opacity 130ms ease-out;
}
.theme-thumb::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  pointer-events: none;
  background: linear-gradient(155deg, #5a7698, #263952 57%, #4b6da3);
  box-shadow: inset 0 1px 3px #ffffff70, inset 0 -2px 4px #a2b7ff72;
  opacity: var(--theme-night-progress);
}
.theme-switch:is(.is-sliding, .is-dragging) .theme-thumb::before { opacity: 1; }
.theme-switch:is(:hover, .is-sliding, .is-dragging) .theme-thumb {
  box-shadow: 0 2px 7px #0e233e4a, 0 0 4px var(--switch-halo), 0 1px 16px color-mix(in srgb, var(--switch-halo) 78%, transparent);
}
.theme-thumb svg { width: 16px; height: 16px; grid-area: icon; }
.theme-thumb .moon {
  opacity: var(--theme-night-progress);
  transform: scale(calc(.75 + .25 * var(--theme-night-progress)));
}
.theme-thumb .sun {
  opacity: calc(1 - var(--theme-night-progress));
  transform: scale(calc(1 - .25 * var(--theme-night-progress)));
}

.theme-sparks {
  --spark-direction: -1;
  --spark-color: color-mix(in srgb, #c96529, #d7e3ff var(--night-weight));
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
}
.theme-sparks.toward-night { --spark-direction: 1; }
.theme-spark {
  position: absolute;
  top: 50%;
  left: 50%;
  width: var(--spark-size);
  height: var(--spark-size);
  border-radius: 50%;
  background: var(--spark-color);
  box-shadow: 0 0 5px 1px var(--switch-halo);
  opacity: 0;
  animation: theme-spark-drift 420ms var(--spark-delay) ease-out both;
}
.theme-spark:nth-child(3n + 1) {
  width: calc(var(--spark-size) * 2.25);
  height: calc(var(--spark-size) * .7);
  rotate: calc(-24deg * var(--spark-direction));
}
@keyframes theme-spark-drift {
  0% { opacity: 0; transform: translate(calc(11px * var(--spark-direction)), -6px) scale(.8); }
  18% { opacity: 1; transform: translate(calc(var(--spark-x) * var(--spark-direction) * .45), calc(var(--spark-y) * .55)); }
  56% { opacity: .88; }
  100% { opacity: 0; transform: translate(calc(var(--spark-x) * var(--spark-direction)), var(--spark-y)) scale(.36); }
}

@media (prefers-reduced-motion: reduce) {
  .theme-switch, .theme-thumb, .theme-thumb::before { transition: none; }
  .theme-sparks { display: none; }
}

@media (max-width: 560px) {
  .theme-switch { width: 56px; }
  .theme-track { transform: scale(.88); }
}
</style>
