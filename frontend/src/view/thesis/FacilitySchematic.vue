<template>
  <div class="scada-wrap" :class="{ 'is-dark': screen }">
    <svg
      class="scada-svg"
      viewBox="0 0 980 390"
      role="img"
      aria-label="热轧一线设备工艺图"
    >
      <defs>
        <pattern id="scada-grid" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" class="grid-line" stroke-width="0.7" />
        </pattern>
        <linearGradient id="hot-slab-grad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#f97316" />
          <stop offset="65%" stop-color="#ea580c" />
          <stop offset="100%" stop-color="#0ea5e9" />
        </linearGradient>
      </defs>

      <rect width="980" height="390" rx="10" fill="url(#scada-grid)" />

      <!-- Zone bands -->
      <rect x="112" y="8" width="184" height="374" rx="8" class="zone-band" />
      <text x="204" y="380" text-anchor="middle" class="zone-title">加热炉区</text>
      <rect x="326" y="8" width="188" height="374" rx="8" class="zone-band" />
      <text x="420" y="380" text-anchor="middle" class="zone-title">排烟与出炉</text>
      <rect x="500" y="128" width="320" height="134" rx="8" class="zone-band" />
      <text x="660" y="252" text-anchor="middle" class="zone-title">热轧机组区</text>

      <!-- Process flow pipes (base + animated stream) -->
      <g class="pipes">
        <!-- Branch to RHF-01 -->
        <template v-if="deviceMap['RHF-01']">
          <path d="M 86 175 H 104 V 141 H 122" class="pipe-base" />
          <path d="M 86 175 H 104 V 141 H 122" class="pipe-flow hot" />
          <path d="M 286 141 H 312 V 195 H 338" class="pipe-base" />
          <path d="M 286 141 H 312 V 195 H 338" class="pipe-flow hot" />
        </template>

        <!-- Branch to RHF-02 -->
        <template v-if="deviceMap['RHF-02']">
          <path d="M 86 215 H 104 V 249 H 122" class="pipe-base" />
          <path d="M 86 215 H 104 V 249 H 122" class="pipe-flow hot" />
          <path d="M 286 249 H 312 V 195 H 338" class="pipe-base" />
          <path d="M 286 249 H 312 V 195 H 338" class="pipe-flow hot" />
        </template>

        <!-- Flue Gas Branches -->
        <template v-if="deviceMap['RHF-01'] && deviceMap['IDF-01']">
          <path d="M 204 104 V 48 H 338" class="pipe-base" />
          <path d="M 204 104 V 48 H 338" class="pipe-flow flue" />
        </template>
        <template v-if="deviceMap['RHF-02'] && deviceMap['IDF-02']">
          <path d="M 204 286 V 342 H 338" class="pipe-base" />
          <path d="M 204 286 V 342 H 338" class="pipe-flow flue" />
        </template>

        <!-- Main Rolling Line Connectors -->
        <template v-if="deviceMap['RLT-01'] && deviceMap['RM-01']">
          <path d="M 482 195 H 508" class="pipe-base" />
          <path d="M 482 195 H 508" class="pipe-flow hot" />
        </template>
        <template v-if="deviceMap['RM-01'] && deviceMap['FM-01']">
          <path d="M 644 195 H 670" class="pipe-base" />
          <path d="M 644 195 H 670" class="pipe-flow hot" />
        </template>
        <template v-if="deviceMap['FM-01'] && deviceMap['CLP-01']">
          <path d="M 806 195 H 832" class="pipe-base" />
          <path d="M 806 195 H 832" class="pipe-flow cool" />
        </template>
      </g>

      <!-- Slab Intake Station -->
      <g class="intake-station">
        <rect x="16" y="148" width="70" height="94" rx="8" class="station-box" />
        <text x="51" y="182" text-anchor="middle" class="station-label">板坯</text>
        <text x="51" y="200" text-anchor="middle" class="station-label">上料</text>
        <text x="51" y="223" text-anchor="middle" class="station-code">SLAB</text>
      </g>

      <!-- Equipment Nodes -->
      <g
        v-for="node in renderedNodes"
        :key="node.device.code"
        class="scada-node"
        :class="[
          node.device.status,
          { 'is-selected': selectedCode === node.device.code, 'is-hovered': hoveredCode === node.device.code }
        ]"
        tabindex="0"
        role="button"
        :aria-pressed="interactive ? selectedCode === node.device.code : undefined"
        :aria-label="`${node.device.name} ${statusText[node.device.status]} ${primaryReading(node.device)}`"
        @click="open(node.device.code)"
        @keydown.enter.prevent="open(node.device.code)"
        @keydown.space.prevent="open(node.device.code)"
        @mouseenter="hoveredCode = node.device.code"
        @mouseleave="hoveredCode = ''"
      >
        <!-- Pulsing beacon halo for abnormal equipment -->
        <rect
          v-if="node.device.status !== 'normal'"
          :x="node.x - 4"
          :y="node.y - 4"
          :width="node.w + 8"
          :height="node.h + 8"
          rx="11"
          class="alert-halo"
        />

        <!-- Card container -->
        <rect :x="node.x" :y="node.y" :width="node.w" :height="node.h" rx="8" class="node-bg" />
        <!-- Left status accent bar -->
        <rect :x="node.x" :y="node.y" width="4" :height="node.h" rx="2" class="node-accent" />

        <!-- Vector equipment glyph -->
        <g v-if="node.kind === 'fan'" :transform="`translate(${node.x + node.w - 22}, ${node.y + 18})`">
          <circle r="10" class="glyph-ring" />
          <g class="fan-spin" :class="node.device.status">
            <path d="M 0 -7 C 3 -7 4 -2 0 0 C -4 -2 -3 -7 0 -7 Z" class="glyph-fill" />
            <path d="M 7 0 C 7 3 2 4 0 0 C 2 -4 7 -3 7 0 Z" class="glyph-fill" />
            <path d="M 0 7 C -3 7 -4 2 0 0 C 4 2 3 7 0 7 Z" class="glyph-fill" />
            <path d="M -7 0 C -7 -3 -2 -4 0 0 C -2 4 -7 3 -7 0 Z" class="glyph-fill" />
          </g>
        </g>
        <g v-else-if="node.kind === 'furnace'" :transform="`translate(${node.x + node.w - 22}, ${node.y + 18})`">
          <rect x="-9" y="-7" width="18" height="14" rx="3" class="glyph-ring" />
          <path d="M -4 4 C -4 0 -1 -2 0 -5 C 1 -2 4 0 4 4 Z" class="glyph-flame" />
        </g>
        <g v-else-if="node.kind === 'pump'" :transform="`translate(${node.x + node.w - 22}, ${node.y + 18})`">
          <circle r="9" class="glyph-ring" />
          <path d="M 0 -5 C 4 -1 5 2 3 5 C 1 7 -1 7 -3 5 C -5 2 -4 -1 0 -5 Z" class="glyph-cool" />
        </g>
        <g v-else :transform="`translate(${node.x + node.w - 22}, ${node.y + 18})`">
          <rect x="-9" y="-6" width="18" height="4" rx="1.5" class="glyph-fill" />
          <rect x="-9" y="2" width="18" height="4" rx="1.5" class="glyph-fill" />
        </g>

        <!-- Text content -->
        <text :x="node.x + 12" :y="node.y + 20" class="node-code">{{ node.device.code }}</text>
        <text :x="node.x + 12" :y="node.y + (node.h > 64 ? 38 : 36)" class="node-name">{{ node.device.name }}</text>

        <!-- Bottom primary metric readout & status -->
        <text :x="node.x + 12" :y="node.y + node.h - 10" class="node-metric">{{ primaryReading(node.device) }}</text>
        <text :x="node.x + node.w - 10" :y="node.y + node.h - 10" text-anchor="end" class="node-status">
          {{ statusText[node.device.status] }}
        </text>
      </g>
    </svg>

    <!-- Live telemetry inspection strip on hover or selection -->
    <div v-if="inspectedDevice" class="scada-inspector" aria-live="polite">
      <div class="inspector-title">
        <span class="status-dot" :class="inspectedDevice.status" />
        <strong>{{ inspectedDevice.name }}</strong>
        <code class="mono">{{ inspectedDevice.code }}</code>
        <span class="inspector-area">{{ inspectedDevice.area }}</span>
      </div>
      <div class="inspector-metrics">
        <span v-for="metric in inspectedDevice.metrics" :key="metric.key" class="inspector-pill">
          {{ metric.name }}：
          <strong class="mono">{{ formatValue(inspectedDevice.latest[metric.key]) }} {{ metric.unit }}</strong>
          <small v-if="metric.threshold !== undefined">（阈值 {{ formatValue(metric.threshold) }}）</small>
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import type { Device } from "../../api/thesis";
import { formatValue, statusText } from "./format";

const props = defineProps<{ devices: Device[]; interactive?: boolean; screen?: boolean; selectedCode?: string }>();
const emit = defineEmits<{ select: [code: string] }>();
const router = useRouter();
const hoveredCode = ref("");

interface NodeSlot {
  code: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: "furnace" | "fan" | "mill" | "pump";
}

const layoutSlots: NodeSlot[] = [
  { code: "RHF-01", x: 122, y: 104, w: 164, h: 74, kind: "furnace" },
  { code: "RHF-02", x: 122, y: 212, w: 164, h: 74, kind: "furnace" },
  { code: "IDF-01", x: 338, y: 18, w: 164, h: 60, kind: "fan" },
  { code: "IDF-02", x: 338, y: 312, w: 164, h: 60, kind: "fan" },
  { code: "RLT-01", x: 338, y: 158, w: 144, h: 74, kind: "mill" },
  { code: "RM-01", x: 508, y: 158, w: 136, h: 74, kind: "mill" },
  { code: "FM-01", x: 670, y: 158, w: 136, h: 74, kind: "mill" },
  { code: "CLP-01", x: 832, y: 158, w: 136, h: 74, kind: "pump" },
];

const deviceMap = computed(() =>
  Object.fromEntries(props.devices.map((device) => [device.code, device])) as Record<string, Device | undefined>,
);

const renderedNodes = computed(() =>
  layoutSlots.flatMap((slot) => {
    const device = deviceMap.value[slot.code];
    return device ? [{ ...slot, device }] : [];
  }),
);

const inspectedDevice = computed(() => {
  const target = hoveredCode.value || props.selectedCode || props.devices[0]?.code || "";
  return deviceMap.value[target];
});

function primaryReading(device: Device): string {
  const metric = device.metrics[0];
  if (!metric) return "—";
  return `${formatValue(device.latest[metric.key])} ${metric.unit}`;
}

function open(code: string) {
  if (props.interactive) emit("select", code);
  else void router.push({ path: "/dataCenter", query: { code } });
}
</script>

<style scoped>
.scada-wrap {
  --bg: #f6f9fd;
  --grid: #e4edf6;
  --zone: #eef4fb;
  --zone-text: #7288a0;
  --pipe: #cbd9e8;
  --node-bg: #ffffff;
  --node-border: #ccdbe9;
  --node-text: #1b293a;
  --node-muted: #5a7086;
  --inspector-bg: #edf4fc;
  --inspector-border: #d0e0f0;
  display: grid;
  gap: 8px;
}
.scada-wrap.is-dark {
  --bg: #0c192a;
  --grid: #192f47;
  --zone: #112338;
  --zone-text: #62809f;
  --pipe: #2b4562;
  --node-bg: #15283f;
  --node-border: #335375;
  --node-text: #edf5ff;
  --node-muted: #93aec9;
  --inspector-bg: #14273d;
  --inspector-border: #2a4766;
}
.scada-svg {
  width: 100%;
  height: auto;
  display: block;
  background: var(--bg);
  border: 1px solid var(--node-border);
  border-radius: 10px;
}
.grid-line { stroke: var(--grid); }
.zone-band { fill: var(--zone); opacity: 0.65; pointer-events: none; }
.zone-title { fill: var(--zone-text); font-size: 10px; font-weight: 600; letter-spacing: 0.08em; pointer-events: none; }
.pipes { pointer-events: none; }

.pipe-base { fill: none; stroke: var(--pipe); stroke-width: 5; stroke-linecap: round; stroke-linejoin: round; }
.pipe-flow {
  fill: none;
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 7 9;
  animation: pipe-flow 1.4s linear infinite;
}
.pipe-flow.hot { stroke: #ea6a2c; }
.pipe-flow.flue { stroke: #b4854d; animation-duration: 1.8s; }
.pipe-flow.cool { stroke: #2996d8; animation-duration: 1.1s; }

.station-box { fill: var(--node-bg); stroke: var(--node-border); stroke-width: 1.5; }
.station-label { fill: var(--node-text); font-size: 12px; font-weight: 700; }
.station-code { fill: var(--node-muted); font: 600 10px ui-monospace, monospace; }

.scada-node { cursor: pointer; outline: none; }
.scada-node > text, .scada-node > g, .scada-node > .alert-halo, .scada-node > .node-accent { pointer-events: none; }
.node-bg {
  fill: var(--node-bg);
  stroke: var(--node-border);
  stroke-width: 1.4;
  transition: stroke 0.18s ease, filter 0.18s ease;
}
.scada-node:hover .node-bg,
.scada-node:focus-visible .node-bg,
.scada-node.is-selected .node-bg {
  stroke: #3b82c4;
  stroke-width: 2.2;
  filter: drop-shadow(0 4px 10px rgba(39, 93, 152, 0.2));
}
.scada-wrap.is-dark .scada-node.is-selected .node-bg {
  stroke: #68d9c8;
  filter: drop-shadow(0 0 12px rgba(104, 217, 200, 0.28));
}

.node-accent { fill: #2b7251; }
.scada-node.warning .node-accent { fill: #d97706; }
.scada-node.critical .node-accent { fill: #dc2626; }
.scada-wrap.is-dark .node-accent { fill: #34d399; }
.scada-wrap.is-dark .scada-node.warning .node-accent { fill: #fbbf24; }
.scada-wrap.is-dark .scada-node.critical .node-accent { fill: #f87171; }

.alert-halo {
  fill: none;
  stroke: #dc2626;
  stroke-width: 1.8;
  opacity: 0.55;
  animation: beacon-pulse 2s ease-out infinite;
}
.scada-node.warning .alert-halo { stroke: #d97706; }

.node-code { fill: var(--node-muted); font: 600 10px ui-monospace, monospace; }
.node-name { fill: var(--node-text); font-size: 12px; font-weight: 700; }
.node-metric { fill: #275d98; font: 700 11.5px ui-monospace, monospace; }
.scada-wrap.is-dark .node-metric { fill: #7fe3d4; }
.node-status { fill: #2b7251; font-size: 10.5px; font-weight: 700; }
.scada-node.warning .node-status { fill: #b45309; }
.scada-node.critical .node-status { fill: #b91c1c; }
.scada-wrap.is-dark .node-status { fill: #6ee7b7; }
.scada-wrap.is-dark .scada-node.warning .node-status { fill: #fcd34d; }
.scada-wrap.is-dark .scada-node.critical .node-status { fill: #fca5a5; }

.glyph-ring { fill: none; stroke: var(--node-border); stroke-width: 1.2; }
.glyph-fill { fill: var(--node-muted); }
.glyph-flame { fill: #ea580c; }
.glyph-cool { fill: #0284c7; }
.fan-spin { transform-box: fill-box; transform-origin: center; animation: fan-rotate 2.4s linear infinite; }
.fan-spin.warning { animation-duration: 5.5s; }
.fan-spin.warning .glyph-fill { fill: #d97706; }

.scada-inspector {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  padding: 8px 12px;
  border: 1px solid var(--inspector-border);
  border-radius: 8px;
  background: var(--inspector-bg);
  font-size: 12px;
  color: var(--node-text);
}
.inspector-title { display: flex; align-items: center; gap: 7px; }
.inspector-title code { color: var(--node-muted); font-size: 11px; }
.inspector-area { padding: 1px 6px; border-radius: 4px; background: var(--node-bg); border: 1px solid var(--node-border); font-size: 11px; color: var(--node-muted); }
.inspector-metrics { display: flex; flex-wrap: wrap; gap: 8px 14px; }
.inspector-pill { color: var(--node-muted); }
.inspector-pill strong { color: var(--node-text); }
.inspector-pill small { color: var(--node-muted); font-size: 11px; }
.status-dot { width: 7px; height: 7px; border-radius: 50%; background: #2b7251; }
.status-dot.warning { background: #d97706; }
.status-dot.critical { background: #dc2626; }

@keyframes pipe-flow {
  from { stroke-dashoffset: 32; }
  to { stroke-dashoffset: 0; }
}
@keyframes fan-rotate {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@keyframes beacon-pulse {
  0% { opacity: 0.7; stroke-width: 2; }
  70% { opacity: 0.15; stroke-width: 4.5; }
  100% { opacity: 0.7; stroke-width: 2; }
}
</style>
