<template>
  <div class="industrial-flow" :class="'focus-' + active" :style="tiltStyle">
    <svg viewBox="0 0 880 470" fill="none" role="group" aria-label="工艺图功能节点">
      <defs>
        <linearGradient id="flow-base" x1="120" y1="170" x2="670" y2="450" gradientUnits="userSpaceOnUse">
          <stop class="ground-start" stop-color="#F8FAFE" /><stop class="ground-end" offset="1" stop-color="#CAD6E8" />
        </linearGradient>
        <linearGradient id="flow-sheet" x1="0" y1="-55" x2="80" y2="100" gradientUnits="userSpaceOnUse">
          <stop class="sheet-start" stop-color="#FFFFFF" /><stop class="sheet-middle" offset=".6" stop-color="#E7EEF8" /><stop class="sheet-end" offset="1" stop-color="#BAC9E0" />
        </linearGradient>
        <linearGradient id="flow-metal" x1="-20" y1="-70" x2="60" y2="35" gradientUnits="userSpaceOnUse">
          <stop stop-color="#EDF2F8" /><stop offset=".3" stop-color="#6F82A6" /><stop offset=".6" stop-color="#E6EEF8" /><stop offset="1" stop-color="#96A5C2" />
        </linearGradient>
        <linearGradient id="flow-core" x1="-70" y1="-50" x2="70" y2="60" gradientUnits="userSpaceOnUse">
          <stop stop-color="#4B7AE0" /><stop offset="1" stop-color="#1E469C" />
        </linearGradient>
        <linearGradient id="flow-copper" x1="-30" y1="-50" x2="30" y2="50" gradientUnits="userSpaceOnUse">
          <stop stop-color="#FCE0C9" /><stop offset=".5" stop-color="#DF7C46" /><stop offset="1" stop-color="#BA4F1F" />
        </linearGradient>
        <filter id="flow-shadow" x="-60%" y="-80%" width="240%" height="280%">
          <feGaussianBlur stdDeviation="12" />
        </filter>
        <filter id="pulse-glow" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="3" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>

      <g class="ground">
        <path d="m25 270 362-209 464 268-361 209L25 270Z" fill="url(#flow-base)" fill-opacity=".42" />
        <g stroke="#C6D2E3" stroke-width=".8" opacity=".52">
          <path d="m45 282 362-209m-307 241L462 105M155 346l361-209M210 378l362-209m-307 241 362-209m-307 241 362-209m-307 241 362-209M65 247l464 268M120 216l464 268M175 184l464 268M230 152l464 268M285 120l464 268M340 88l464 268" />
        </g>
      </g>

      <path id="flow-signal-path" class="flow-track" d="m146 260 135 78 164-95 125 72 158-91" stroke="#B7C4DB" stroke-width="15" stroke-linejoin="round" />
      <path class="flow-trace" d="m146 255 135 78 164-95 125 72 158-91" stroke="#366AE0" stroke-width="3" stroke-linejoin="round" />
      <path class="flow-stream" d="m146 255 135 78 164-95 125 72 158-91" stroke="#EA7A3E" stroke-width="2.5" stroke-dasharray="10 26" stroke-linecap="round" stroke-linejoin="round" filter="url(#pulse-glow)" />
      <path d="m146 271 135 78 164-95 125 72 158-91" stroke="#F9FBFF" stroke-width="2" />
      <g fill="#F9FBFF" stroke="#7A94C8" stroke-width="2">
        <ellipse cx="281" cy="332" rx="7" ry="4" />
        <ellipse cx="570" cy="309" rx="7" ry="4" />
      </g>

      <g transform="translate(173 211)" class="flow-station station-devices">
        <ellipse cy="75" rx="115" ry="24" fill="#5D749D" opacity=".2" filter="url(#flow-shadow)" />
        <path d="m-114 12 114-66 114 66v24L0 102-114 36V12Z" fill="#B6C4DA" />
        <path d="m0 78 114-66v24L0 102V78Z" fill="#9CB0CE" />
        <path d="m-114 12 114-66 114 66L0 78-114 12Z" fill="url(#flow-sheet)" stroke="#F9FBFF" stroke-width="1.5" />
        <path d="m-95 12 95-55 95 55L0 67-95 12Z" stroke="#C4CFE3" />
        <path d="m-49 1 52-30 46 27-52 30L-49 1Z" fill="#8197B8" />
        <path d="M-49 1v16l46 27V28L-49 1Z" fill="#9EB0CB" />
        <path d="m-3 28 52-30v16L-3 44V28Z" fill="#63799C" />
        <g transform="translate(4 -22)">
          <path d="m-35-10 20-12C1-32 30-12 30 9L10 21" fill="url(#flow-metal)" stroke="#A5B3CA" />
          <ellipse cx="-12" cy="5" rx="23" ry="31" transform="rotate(-31 -12 5)" fill="#9DAEC8" stroke="#F7F9FE" stroke-width="2" />
          <ellipse cx="-12" cy="5" rx="14" ry="21" transform="rotate(-31 -12 5)" fill="#E6ECF5" stroke="#6E82A6" stroke-width="5" />
          <path d="m4 33 29 17 34-20-29-17" fill="url(#flow-copper)" stroke="#E3A580" />
        </g>
        <circle class="beacon-dot" cx="-80" cy="12" r="3.2" fill="#D95F24" />
        <path d="m-20 88 22 12" stroke="#E7EEF8" stroke-width="2" />
      </g>

      <g transform="translate(435 161)" class="flow-station station-data">
        <ellipse cy="98" rx="119" ry="25" fill="#5D749D" opacity=".22" filter="url(#flow-shadow)" />
        <g fill="#C4D0E3" stroke="#EDF2FA">
          <path d="m-119 40 119-69 119 69L0 109-119 40Z" />
          <path d="m-119 27 119-69 119 69L0 96-119 27Z" />
        </g>
        <path d="m-119 8 119-69 119 69v12L0 89-119 20V8Z" fill="#A6B7D4" />
        <path d="m-119 8 119-69 119 69L0 77-119 8Z" fill="url(#flow-sheet)" stroke="white" stroke-width="1.5" />
        <g stroke="#C6D1E3">
          <path d="m-88 8 88-51 88 51M-66 21l88-51M-44 34l88-51M-22 47l88-51" />
        </g>
        <g transform="matrix(.866 .5 -.866 .5 -15 -41)">
          <path d="M8 62h78M8 47h78M8 32h78" stroke="#B7C4DC" stroke-width="1.2" />
          <path class="chart-pulse" d="m8 54 17-5 11 9 13-39 12 13 11-10 14 6" stroke="#2254B8" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />
          <circle cx="49" cy="19" r="4.2" fill="#D95F24" stroke="#FFF" stroke-width="2" />
        </g>
        <path d="m-60 65 26 15m8 4 12 7" stroke="#F9FCFF" stroke-width="2" />
      </g>

      <g transform="translate(696 211)" class="flow-station station-ai">
        <ellipse cy="77" rx="115" ry="24" fill="#5D749D" opacity=".24" filter="url(#flow-shadow)" />
        <path d="m-114 12 114-66 114 66v24L0 102-114 36V12Z" fill="#AEBEDB" />
        <path d="m0 78 114-66v24L0 102V78Z" fill="#8EA2C9" />
        <path d="m-114 12 114-66 114 66L0 78-114 12Z" fill="url(#flow-sheet)" stroke="#F9FBFF" stroke-width="1.5" />
        <g stroke="#9EAFD3" stroke-width="1.5">
          <path d="m-89 13 26-15m-4 28 27-16m-5 29 27-15m38 28 27-16m-5-67 27 15m-50-1 27 15m-72-1 27 15" />
        </g>
        <path d="m-62-23 62-36 62 36v31L0 44-62 8v-31Z" fill="#2254B8" />
        <path d="M0 13 62-23V8L0 44V13Z" fill="#183D8C" />
        <path d="m-62-23 62-36 62 36L0 13-62-23Z" fill="url(#flow-core)" stroke="#9AB8FA" stroke-width="1.5" />
        <g transform="translate(0 -23)" class="ai-core-ring" stroke="#DCE6FF" stroke-width="2" stroke-linecap="round">
          <path d="M0-16v32M-28 0h56m-47-11 38 22m-38 0 38-22" />
          <path d="m0-16 28 16L0 16-28 0 28-16Z" />
          <circle r="6" fill="#F3F7FF" stroke="#F3F7FF" />
        </g>
        <path d="m-20 88 22 12" stroke="#E4EBFC" stroke-width="2" />
      </g>

      <g
        v-for="node in nodes"
        :key="node.key"
        class="flow-hotspot"
        :class="['hotspot-' + node.key, { active: active === node.key }]"
        :transform="`translate(${node.x} ${node.y})`"
        role="button"
        tabindex="0"
        :aria-label="`在工艺图查看${node.label}`"
        :aria-pressed="active === node.key"
        @click="emit('select', node.key)"
        @keydown.enter.prevent="emit('select', node.key)"
        @keydown.space.prevent="emit('select', node.key)"
      >
        <rect x="-115" y="-4" width="230" height="218" class="hotspot-target" />
        <path d="M0 32v18" class="hotspot-leader" />
        <circle cx="0" cy="50" r="3" class="hotspot-point" />
        <rect x="-56" width="112" height="32" rx="8" class="hotspot-label" />
        <text x="-16" y="17" dominant-baseline="middle" text-anchor="middle">{{ node.label }}</text>
        <path d="m34 13 4 3-4 3" class="hotspot-arrow" />
      </g>
    </svg>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";

type FlowStage = "devices" | "data" | "ai";

const props = withDefaults(
  defineProps<{ active: FlowStage; parallaxX?: number; parallaxY?: number }>(),
  { parallaxX: 0, parallaxY: 0 },
);
const emit = defineEmits<{ select: [stage: FlowStage] }>();
const nodes = [
  { key: "devices", label: "设备", x: 173, y: 103 },
  { key: "data", label: "采样", x: 435, y: 53 },
  { key: "ai", label: "分析", x: 696, y: 103 },
] as const;

const tiltStyle = computed(() => ({
  transform: `translate3d(${props.parallaxX}px, ${props.parallaxY}px, 0)`,
}));
</script>

<style scoped>
.industrial-flow {
  width: 100%;
  pointer-events: none;
  transition: transform 240ms var(--ease-out);
  will-change: transform;
}
svg { display: block; width: 100%; overflow: visible; }
.flow-station {
  opacity: 0.6;
  transition: opacity 380ms var(--ease-out), filter 380ms var(--ease-out), translate 380ms var(--ease-out);
}
.focus-devices .station-devices { opacity: 1; translate: 0 -8px; filter: drop-shadow(0 8px 18px #2254b81f); }
.focus-data .station-data { opacity: 1; translate: 0 -8px; filter: drop-shadow(0 8px 18px #2254b81f); }
.focus-ai .station-ai { opacity: 1; translate: 0 -8px; filter: drop-shadow(0 8px 18px #2254b824); }
.industrial-flow:has(.hotspot-devices:hover) .station-devices,
.industrial-flow:has(.hotspot-data:hover) .station-data,
.industrial-flow:has(.hotspot-ai:hover) .station-ai { opacity: 1; }
.flow-hotspot {
  pointer-events: auto;
  cursor: pointer;
  outline: none;
  color: #37556e;
}
.hotspot-target { fill: transparent; stroke: none; pointer-events: all; }
.flow-hotspot text { fill: currentColor; font-size: 16px; font-weight: 650; }
.hotspot-label { fill: #f9fcff; stroke: #aec4d7; stroke-width: 1.5; transition: fill var(--motion-fast), stroke var(--motion-fast); }
.hotspot-leader { stroke: #7897b0; stroke-width: 1.5; }
.hotspot-point { fill: #7897b0; }
.hotspot-arrow { stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.flow-hotspot:hover .hotspot-label { fill: #e6eff7; }
.flow-hotspot.active { color: #fff; }
.flow-hotspot.active .hotspot-label { fill: #365c7c; stroke: #365c7c; }
.flow-hotspot.active .hotspot-point { fill: #bb6d38; }
.flow-hotspot:focus-visible .hotspot-label { stroke: #1e415f; stroke-width: 3.5; }
html.dark .ground-start { stop-color: #38536e; }
html.dark .ground-end { stop-color: #233850; }
html.dark .sheet-start { stop-color: #8fa6be; }
html.dark .sheet-middle { stop-color: #627b97; }
html.dark .sheet-end { stop-color: #3b5572; }
html.dark .flow-track { stroke: #425871; }
html.dark .flow-hotspot { color: var(--el-text-color-regular); }
html.dark .hotspot-label { fill: var(--surface-raised); stroke: #58738e; }
html.dark .flow-hotspot:hover .hotspot-label { fill: var(--rail-raised); }
html.dark .flow-hotspot.active { color: #f1f7ff; }
html.dark .flow-hotspot.active .hotspot-label { fill: var(--action); stroke: var(--accent); }
html.dark .flow-hotspot.active .hotspot-point { fill: var(--heat); }
html.dark .flow-hotspot:focus-visible .hotspot-label { stroke: var(--accent); }
.flow-trace { stroke-dasharray: 750; stroke-dashoffset: 0; animation: draw-flow 1.3s var(--ease-out) both; }
.flow-stream { animation: packet-stream 2.2s linear infinite; }
.beacon-dot { animation: beacon-soft 2.2s ease-in-out infinite; }
.ground { animation: ground-reveal 1s ease-out both; }

@keyframes draw-flow { from { stroke-dashoffset: 750; } to { stroke-dashoffset: 0; } }
@keyframes packet-stream { from { stroke-dashoffset: 72; } to { stroke-dashoffset: 0; } }
@keyframes beacon-soft { 0%, 100% { opacity: 0.65; } 50% { opacity: 1; } }
@keyframes ground-reveal { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .flow-trace, .flow-stream, .beacon-dot, .ground { animation: none; }
  .flow-station { transition: none; translate:none; }
  .industrial-flow { transition:none; transform:none!important; }
}
</style>
