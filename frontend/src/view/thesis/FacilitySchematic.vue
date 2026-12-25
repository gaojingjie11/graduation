<template>
  <div class="scada-wrap" :class="{ 'is-dark': workbenchTheme === 'dark', 'has-focus': Boolean(activeCode) }">
    <svg
      class="scada-svg"
      viewBox="0 0 1020 420"
      role="img"
      aria-label="热轧一线工艺孪生流图"
    >
      <defs>
        <pattern id="scada-grid" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" class="grid-line" stroke-width="0.7" />
        </pattern>
        <linearGradient id="slab-heat-grad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#e8732c" />
          <stop offset="55%" stop-color="#df9643" />
          <stop offset="85%" stop-color="#5da8d6" />
          <stop offset="100%" stop-color="#3b6284" />
        </linearGradient>
        <radialGradient id="furnace-heat-critical" cx="50%" cy="50%" r="60%">
          <stop offset="0%" stop-color="#f97316" stop-opacity="0.34" />
          <stop offset="100%" stop-color="#dc2626" stop-opacity="0" />
        </radialGradient>
        <filter id="billet-glow" x="-40%" y="-60%" width="180%" height="220%">
          <feGaussianBlur stdDeviation="3.2" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>

      <rect width="1020" height="420" rx="12" fill="url(#scada-grid)" />

      <!-- Non-overlapping Zone Bands -->
      <g class="zones">
        <rect x="116" y="14" width="182" height="390" rx="10" class="zone-band" />
        <text x="207" y="34" text-anchor="middle" class="zone-title">板坯加热区</text>

        <rect x="314" y="14" width="194" height="390" rx="10" class="zone-band" />
        <text x="411" y="34" text-anchor="middle" class="zone-title">烟气与出炉区</text>

        <rect x="522" y="128" width="480" height="172" rx="10" class="zone-band" />
        <text x="762" y="150" text-anchor="middle" class="zone-title">热轧与层流冷却区</text>
        <g v-if="deviceMap['HPP-01'] || deviceMap['HYD-01']">
          <rect x="522" y="311" width="480" height="95" rx="10" class="zone-band" />
          <text x="975" y="332" text-anchor="end" class="zone-title">轧制辅助设备</text>
        </g>
      </g>

      <!-- Process flow pipes (base + animated stream + causal highlight) -->
      <g class="pipes">
        <template v-if="deviceMap['RHF-01']">
          <path d="M 88 186 H 104 V 135 H 126" :class="pipeClass('RHF-01', 'hot')" />
          <path d="M 88 186 H 104 V 135 H 126" :class="flowClass('RHF-01', 'hot')" />
          <path d="M 288 135 H 306 V 208 H 338" :class="pipeClass('RHF-01', 'hot', 'RLT-01')" />
          <path d="M 288 135 H 306 V 208 H 338" :class="flowClass('RHF-01', 'hot', 'RLT-01')" />
        </template>

        <template v-if="deviceMap['RHF-02']">
          <path d="M 88 230 H 104 V 281 H 126" :class="pipeClass('RHF-02', 'hot')" />
          <path d="M 88 230 H 104 V 281 H 126" :class="flowClass('RHF-02', 'hot')" />
          <path d="M 288 281 H 306 V 208 H 338" :class="pipeClass('RHF-02', 'hot', 'RLT-01')" />
          <path d="M 288 281 H 306 V 208 H 338" :class="flowClass('RHF-02', 'hot', 'RLT-01')" />
        </template>

        <template v-if="deviceMap['RHF-01'] && deviceMap['IDF-01']">
          <path d="M 207 96 V 76 H 328" :class="pipeClass('RHF-01', 'flue', 'IDF-01')" />
          <path d="M 207 96 V 76 H 328" :class="flowClass('RHF-01', 'flue', 'IDF-01')" />
        </template>

        <template v-if="deviceMap['RHF-02'] && deviceMap['IDF-02']">
          <path d="M 207 320 V 350 H 328" :class="pipeClass('RHF-02', 'flue', 'IDF-02')" />
          <path d="M 207 320 V 350 H 328" :class="flowClass('RHF-02', 'flue', 'IDF-02')" />
        </template>

        <template v-if="deviceMap['RLT-01'] && deviceMap['RM-01']">
          <path d="M 482 208 H 534" :class="pipeClass('RLT-01', 'hot', 'RM-01')" />
          <path d="M 482 208 H 534" :class="flowClass('RLT-01', 'hot', 'RM-01')" />
        </template>

        <template v-if="deviceMap['RM-01'] && deviceMap['FM-01']">
          <path d="M 672 208 H 690" :class="pipeClass('RM-01', 'hot', 'FM-01')" />
          <path d="M 672 208 H 690" :class="flowClass('RM-01', 'hot', 'FM-01')" />
        </template>
        <path v-if="deviceMap['HPP-01'] && deviceMap['RM-01']" d="M 548 344 V 279 H 571 V 247" :class="pipeClass('HPP-01', 'cool', 'RM-01')" />
        <path v-if="deviceMap['HYD-01'] && deviceMap['RM-01']" d="M 688 344 V 280 H 638 V 247" :class="pipeClass('HYD-01', 'cool', 'RM-01')" />

        <template v-if="deviceMap['FM-01'] && deviceMap['CLP-01']">
          <path d="M 828 208 H 846" :class="pipeClass('FM-01', 'cool', 'CLP-01')" />
          <path d="M 828 208 H 846" :class="flowClass('FM-01', 'cool', 'CLP-01')" />
        </template>
      </g>

      <!-- Moving Steel Billet Sprite along active rolling spine -->
      <g v-if="showBilletStream" class="billet-track" aria-hidden="true">
        <line x1="318" y1="208" x2="988" y2="208" class="spine-guide" />
        <g class="billet-runner" filter="url(#billet-glow)">
          <rect x="-13" y="-4" width="26" height="8" rx="3" fill="url(#slab-heat-grad)" />
          <circle cx="9" cy="0" r="2.2" fill="#fff7ed" />
        </g>
      </g>

      <!-- Slab Intake Station -->
      <g class="intake-station">
        <rect x="18" y="156" width="70" height="104" rx="10" class="station-box" />
        <rect x="26" y="168" width="54" height="8" rx="4" fill="#d95f24" opacity="0.22" />
        <rect x="26" y="168" width="28" height="8" rx="4" fill="#d95f24" />
        <text x="53" y="203" text-anchor="middle" class="station-label">板坯</text>
        <text x="53" y="221" text-anchor="middle" class="station-label">上料</text>
        <text x="53" y="244" text-anchor="middle" class="station-code">SLAB</text>
      </g>

      <!-- Equipment Nodes -->
      <g
        v-for="node in renderedNodes"
        :key="node.device.code"
        class="scada-node"
        :class="[
          node.device.updatedAt ? node.device.status : 'missing',
          {
            'is-selected': selectedCode === node.device.code,
            'is-hovered': hoveredCode === node.device.code,
            'is-coupled': isCoupled(node.device.code),
            'is-dimmed': Boolean(activeCode) && !isCoupled(node.device.code),
          },
        ]"
        tabindex="0"
        role="button"
        :aria-pressed="interactive ? selectedCode === node.device.code : undefined"
        :aria-label="`${node.device.name} ${(node.device.previewOnly ? '仅展示' : node.device.updatedAt ? statusText[node.device.status] : '无采样')} ${primaryReading(node.device)}`"
        @click="open(node.device.code)"
        @keydown.enter.prevent="open(node.device.code)"
        @keydown.space.prevent="open(node.device.code)"
        @mouseenter="hoveredCode = node.device.code"
        @mouseleave="hoveredCode = ''"
      >
        <!-- Thermal glow behind furnace -->
        <rect
          v-if="node.kind === 'furnace' && node.device.status === 'critical'"
          :x="node.x - 10"
          :y="node.y - 10"
          :width="node.w + 20"
          :height="node.h + 20"
          rx="16"
          fill="url(#furnace-heat-critical)"
          class="furnace-aura"
        />

        <!-- Pulsing beacon halo for abnormal equipment -->
        <rect
          v-if="node.device.status !== 'normal'"
          :x="node.x - 4"
          :y="node.y - 4"
          :width="node.w + 8"
          :height="node.h + 8"
          rx="12"
          class="alert-halo"
        />

        <!-- Card container -->
        <rect :x="node.x" :y="node.y" :width="node.w" :height="node.h" rx="9" class="node-bg" />
        <!-- Left status accent bar -->
        <rect :x="node.x" :y="node.y + 4" width="4" :height="node.h - 8" rx="2" class="node-accent" />

        <!-- Vector equipment glyph -->
        <g v-if="node.kind === 'fan'" :transform="`translate(${node.x + node.w - 22}, ${node.y + 19})`">
          <circle r="10.5" class="glyph-ring" />
          <g class="fan-spin" :class="node.device.status">
            <path d="M 0 -7 C 3 -7 4 -2 0 0 C -4 -2 -3 -7 0 -7 Z" class="glyph-fill" />
            <path d="M 7 0 C 7 3 2 4 0 0 C 2 -4 7 -3 7 0 Z" class="glyph-fill" />
            <path d="M 0 7 C -3 7 -4 2 0 0 C 4 2 3 7 0 7 Z" class="glyph-fill" />
            <path d="M -7 0 C -7 -3 -2 -4 0 0 C -2 4 -7 3 -7 0 Z" class="glyph-fill" />
          </g>
        </g>
        <g v-else-if="node.kind === 'furnace'" :transform="`translate(${node.x + node.w - 22}, ${node.y + 19})`">
          <rect x="-9.5" y="-8" width="19" height="16" rx="3.5" class="glyph-ring" />
          <path d="M -4 5 C -4 0 -1 -2.5 0 -6 C 1.5 -2.5 4.5 0 4.5 5 Z" class="glyph-flame" />
        </g>
        <g v-else-if="node.kind === 'pump'" :transform="`translate(${node.x + node.w - 22}, ${node.y + 19})`">
          <circle r="10" class="glyph-ring" />
          <path d="M 0 -5.5 C 4 -1 5 2 3 5 C 1 7 -1 7 -3 5 C -5 2 -4 -1 0 -5.5 Z" class="glyph-cool" />
        </g>
        <g v-else :transform="`translate(${node.x + node.w - 22}, ${node.y + 19})`">
          <circle cx="-4" cy="-3.5" r="3" class="glyph-ring" />
          <circle cx="4" cy="-3.5" r="3" class="glyph-ring" />
          <rect x="-9" y="3" width="18" height="3.5" rx="1.5" class="glyph-fill" />
        </g>

        <!-- Historical breach marker on recovered equipment -->
        <g v-if="node.device.updatedAt && node.device.status === 'normal' && historicalAlertCodes.has(node.device.code)">
          <circle :cx="node.x + node.w - 40" :cy="node.y + 15" r="3.5" class="history-dot" />
        </g>

        <!-- Text content -->
        <text :x="node.x + 12" :y="node.y + 20" class="node-code">{{ node.device.code }}</text>
        <text :x="node.x + 12" :y="node.y + (node.h > 66 ? 39 : 36)" class="node-name">{{ node.device.name }}</text>

        <!-- Bottom primary metric readout & status -->
        <text :x="node.x + 12" :y="node.y + node.h - 11" class="node-metric">{{ primaryReading(node.device) }}</text>
        <text :x="node.x + node.w - 10" :y="node.y + node.h - 11" text-anchor="end" class="node-status">
          {{ (node.device.previewOnly ? '仅展示' : node.device.updatedAt ? statusText[node.device.status] : '无采样') }}
        </text>
      </g>
    </svg>

    <!-- Live telemetry inspection strip on hover or selection -->
    <div v-if="inspectedDevice" class="scada-inspector" aria-live="polite">
      <div class="inspector-title">
        <span class="status-dot" :class="inspectedDevice.updatedAt ? inspectedDevice.status : 'missing'" />
        <strong>{{ inspectedDevice.name }}</strong>
        <code class="mono">{{ inspectedDevice.code }}</code>
        <span class="inspector-area">{{ inspectedDevice.area }}</span>
        <span v-if="couplingSummary" class="inspector-coupling">{{ couplingSummary }}</span>
        <span v-else-if="inspectedDevice.updatedAt && inspectedDevice.status === 'normal' && historicalAlertCodes.has(inspectedDevice.code)" class="inspector-history">
          历史曾越限（已恢复）
        </span>
      </div>
      <div class="inspector-metrics">
        <span v-for="metric in inspectedDevice.metrics" :key="metric.key" class="inspector-pill">
          {{ metric.name }}：
          <strong class="mono">{{ Number.isFinite(inspectedDevice.latest[metric.key]) ? formatValue(inspectedDevice.latest[metric.key]) : "—" }} {{ metric.unit }}</strong>
          <small v-if="metric.threshold !== undefined">（阈值 {{ formatValue(metric.threshold) }}）</small>
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import type { Alert, Device } from "../../api/thesis";
import { workbenchTheme } from "../../utils/workbenchTheme";
import { formatValue, statusText } from "./format";

const props = defineProps<{ devices: Device[]; alerts?: Alert[]; interactive?: boolean; screen?: boolean; selectedCode?: string }>();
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
  { code: "RHF-01", x: 126, y: 96, w: 162, h: 78, kind: "furnace" },
  { code: "RHF-02", x: 126, y: 242, w: 162, h: 78, kind: "furnace" },
  { code: "IDF-01", x: 328, y: 46, w: 164, h: 64, kind: "fan" },
  { code: "IDF-02", x: 328, y: 318, w: 164, h: 64, kind: "fan" },
  { code: "RLT-01", x: 338, y: 169, w: 144, h: 78, kind: "mill" },
  { code: "RM-01", x: 534, y: 169, w: 138, h: 78, kind: "mill" },
  { code: "FM-01", x: 690, y: 169, w: 138, h: 78, kind: "mill" },
  { code: "CLP-01", x: 846, y: 169, w: 142, h: 78, kind: "pump" },
  { code: "HPP-01", x: 534, y: 344, w: 138, h: 54, kind: "pump" },
  { code: "HYD-01", x: 690, y: 344, w: 138, h: 54, kind: "pump" },
];

const causalNeighbors: Record<string, { peers: string[]; label?: string }> = {
  "RHF-01": { peers: ["IDF-01", "RLT-01"], label: "排烟热耦合 · RHF-01 ↔ IDF-01" },
  "IDF-01": { peers: ["RHF-01"], label: "排烟热耦合 · IDF-01 ↔ RHF-01" },
  "RHF-02": { peers: ["IDF-02", "RLT-01"], label: "排烟与出炉关联 · RHF-02 ↔ IDF-02" },
  "IDF-02": { peers: ["RHF-02"], label: "排烟支路 · IDF-02 ↔ RHF-02" },
  "RLT-01": { peers: ["RHF-01", "RHF-02", "RM-01"], label: "出炉接坯输送链路" },
  "RM-01": { peers: ["RLT-01", "HPP-01", "HYD-01", "FM-01"], label: "粗轧—精轧连轧链路" },
  "FM-01": { peers: ["RM-01", "CLP-01"], label: "精轧—层流冷却链路" },
  "CLP-01": { peers: ["FM-01"], label: "层流冷却出口链路" },
  "HPP-01": { peers: ["RM-01"], label: "粗轧前高压水除鳞" },
  "HYD-01": { peers: ["RM-01"], label: "粗轧液压供给" },
};

const deviceMap = computed(() =>
  Object.fromEntries(props.devices.map((device) => [device.code, device])) as Record<string, Device | undefined>,
);

const historicalAlertCodes = computed(() => new Set((props.alerts ?? []).map((item) => item.deviceCode)));

const renderedNodes = computed(() =>
  layoutSlots.flatMap((slot) => {
    const device = deviceMap.value[slot.code];
    return device ? [{ ...slot, device }] : [];
  }),
);

const showBilletStream = computed(() =>
  ["RLT-01", "RM-01", "FM-01", "CLP-01"].some((code) => Boolean(deviceMap.value[code])),
);

const activeCode = computed(() => hoveredCode.value || props.selectedCode || "");

const coupledSet = computed(() => {
  const code = activeCode.value;
  if (!code) return new Set<string>();
  const peers = causalNeighbors[code]?.peers ?? [];
  return new Set<string>([code, ...peers]);
});

const inspectedDevice = computed(() => {
  const target = hoveredCode.value || props.selectedCode || props.devices[0]?.code || "";
  return deviceMap.value[target];
});

const couplingSummary = computed(() => {
  const code = inspectedDevice.value?.code;
  if (!code || !activeCode.value) return "";
  const entry = causalNeighbors[code];
  if (!entry?.label) return "";
  const hasAnyPeer = entry.peers.some((peer) => Boolean(deviceMap.value[peer]));
  return hasAnyPeer ? entry.label : "";
});

function isCoupled(code: string): boolean {
  return !activeCode.value || coupledSet.value.has(code);
}

function isPipeHighlighted(a: string, b?: string): boolean {
  if (!activeCode.value) return false;
  if (b) return coupledSet.value.has(a) && coupledSet.value.has(b);
  return coupledSet.value.has(a);
}

function pipeClass(a: string, _kind: string, b?: string) {
  return ["pipe-base", { "is-lit": isPipeHighlighted(a, b) }];
}

function flowClass(a: string, kind: "hot" | "flue" | "cool", b?: string) {
  return ["pipe-flow", kind, { "is-lit": isPipeHighlighted(a, b) }];
}

function primaryReading(device: Device): string {
  const metric = device.metrics[0];
  if (!metric || !Number.isFinite(device.latest[metric.key])) return "—";
  return `${formatValue(device.latest[metric.key])} ${metric.unit}`;
}

function open(code: string) {
  if (props.interactive) emit("select", code);
  else void router.push(`/device/${encodeURIComponent(code)}`);
}
</script>

<style scoped>
.scada-wrap {
  --bg: #f6f9fb;
  --grid: #e4ebf2;
  --zone: #edf2f7;
  --zone-border: #d6e0eb;
  --zone-text: #5a6f85;
  --pipe: #cbd7e4;
  --node-bg: #ffffff;
  --node-border: #cdd9e6;
  --node-text: #1a2430;
  --node-muted: #64768a;
  --inspector-bg: #eff4f9;
  --inspector-border: #d2dfec;
  display: grid;
  gap: 10px;
}
.scada-wrap.is-dark {
  --bg: #131d29;
  --grid: #1c2b3d;
  --zone: #172434;
  --zone-border: #293d54;
  --zone-text: #8da8c4;
  --pipe: #2b4058;
  --node-bg: #1b2839;
  --node-border: #344b64;
  --node-text: #eaf1f8;
  --node-muted: #9ab0c6;
  --inspector-bg: #172434;
  --inspector-border: #2c425b;
}
.scada-svg {
  width: 100%;
  height: auto;
  display: block;
  background: var(--bg);
  border: 1px solid var(--node-border);
  border-radius: 12px;
}
.grid-line { stroke: var(--grid); }
.zone-band { fill: var(--zone); stroke: var(--zone-border); stroke-width: 1; opacity: 0.72; pointer-events: none; }
.zone-title { fill: var(--zone-text); font-size: 11px; font-weight: 700; letter-spacing: 0.08em; pointer-events: none; }
.pipes { pointer-events: none; }

.pipe-base { fill: none; stroke: var(--pipe); stroke-width: 5.5; stroke-linecap: round; stroke-linejoin: round; transition: stroke 0.2s, opacity 0.2s; }
.pipe-base.is-lit { stroke: #8eb2d4; }
.scada-wrap.is-dark .pipe-base.is-lit { stroke: #4b749c; }
.pipe-flow {
  fill: none;
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 8 10;
  animation: pipe-flow 1.3s linear infinite;
  transition: opacity 0.2s, stroke-width 0.2s;
}
.scada-wrap.has-focus .pipe-flow:not(.is-lit) { opacity: 0.28; }
.pipe-flow.is-lit { stroke-width: 3.4; animation-duration: 0.9s; }
.pipe-flow.hot { stroke: #d47436; }
.pipe-flow.flue { stroke: #b87e3e; animation-duration: 1.8s; }
.pipe-flow.cool { stroke: #498eb8; animation-duration: 1.05s; }

.billet-track { pointer-events: none; }
.spine-guide { stroke: transparent; }
.billet-runner {
  animation: billet-travel 6.8s cubic-bezier(0.35, 0.05, 0.65, 0.95) infinite;
}

.station-box { fill: var(--node-bg); stroke: var(--node-border); stroke-width: 1.5; }
.station-label { fill: var(--node-text); font-size: 12.5px; font-weight: 700; }
.station-code { fill: var(--node-muted); font: 600 10px ui-monospace, monospace; }

.scada-node { cursor: pointer; outline: none; transition: opacity 0.22s ease; }
.scada-node.is-dimmed { opacity: 0.44; }
.scada-node > text, .scada-node > g, .scada-node > .alert-halo, .scada-node > .node-accent, .scada-node > .furnace-aura { pointer-events: none; }
.node-bg {
  fill: var(--node-bg);
  stroke: var(--node-border);
  stroke-width: 1.4;
  transition: stroke 0.18s ease, filter 0.18s ease, stroke-width 0.18s ease;
}
.scada-node:hover .node-bg,
.scada-node:focus-visible .node-bg,
.scada-node.is-selected .node-bg {
  stroke: #3b6284;
  stroke-width: 2.3;
  filter: drop-shadow(0 6px 14px rgba(59, 98, 132, 0.2));
}
.scada-wrap.is-dark .scada-node:hover .node-bg,
.scada-wrap.is-dark .scada-node.is-selected .node-bg {
  stroke: #8abce8;
  filter: drop-shadow(0 0 14px rgba(138, 188, 232, 0.28));
}

.node-accent { fill: #1e7a58; }
.scada-node.warning .node-accent { fill: #c26d14; }
.scada-node.critical .node-accent { fill: #c83636; }
.scada-wrap.is-dark .node-accent { fill: #34d399; }
.scada-wrap.is-dark .scada-node.warning .node-accent { fill: #f59e0b; }
.scada-wrap.is-dark .scada-node.critical .node-accent { fill: #f87171; }

.furnace-aura { animation: thermal-breathe 2.6s ease-in-out infinite; }
.alert-halo {
  fill: none;
  stroke: #d94646;
  stroke-width: 1.8;
  opacity: 0.58;
  animation: beacon-pulse 2s ease-out infinite;
}
.scada-node.warning .alert-halo { stroke: #e0861c; }

.history-dot { fill: #d95f24; opacity: 0.85; }
.node-code { fill: var(--node-muted); font: 600 10px ui-monospace, monospace; }
.node-name { fill: var(--node-text); font-size: 12px; font-weight: 700; }
.node-metric { fill: #3b6284; font: 700 11.5px ui-monospace, monospace; }
.scada-wrap.is-dark .node-metric { fill: #8abce8; }
.node-status { fill: #1e7a58; font-size: 10.5px; font-weight: 700; }
.scada-node.warning .node-status { fill: #b45309; }
.scada-node.critical .node-status { fill: #b91c1c; }
.scada-wrap.is-dark .node-status { fill: #6ee7b7; }
.scada-wrap.is-dark .scada-node.warning .node-status { fill: #fcd34d; }
.scada-wrap.is-dark .scada-node.critical .node-status { fill: #fca5a5; }

.glyph-ring { fill: none; stroke: var(--node-border); stroke-width: 1.3; }
.glyph-fill { fill: var(--node-muted); }
.glyph-flame { fill: #d95f24; }
.glyph-cool { fill: #0284c7; }
.fan-spin { transform-box: fill-box; transform-origin: center; animation: fan-rotate 1.8s linear infinite; }
.fan-spin.warning { animation-duration: 4.8s; }
.fan-spin.warning .glyph-fill { fill: #e0861c; }

.scada-inspector {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  padding: 9px 13px;
  border: 1px solid var(--inspector-border);
  border-radius: 9px;
  background: var(--inspector-bg);
  font-size: 12px;
  color: var(--node-text);
}
.inspector-title { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.inspector-title code { color: var(--node-muted); font-size: 11px; }
.inspector-area { padding: 1px 6px; border-radius: 4px; background: var(--node-bg); border: 1px solid var(--node-border); font-size: 11px; color: var(--node-muted); }
.inspector-coupling { padding: 1px 7px; border-radius: 999px; background: rgba(59, 98, 132, 0.12); color: #3b6284; font-size: 11px; font-weight: 600; }
.scada-wrap.is-dark .inspector-coupling { background: rgba(138, 188, 232, 0.16); color: #9ec8ef; }
.inspector-history { padding: 1px 7px; border-radius: 999px; background: #d95f241f; color: #c9521a; font-size: 11px; font-weight: 600; }
.scada-wrap.is-dark .inspector-history { color: #fbbf24; }
.inspector-metrics { display: flex; flex-wrap: wrap; gap: 8px 14px; }
.inspector-pill { color: var(--node-muted); }
.inspector-pill strong { color: var(--node-text); }
.inspector-pill small { color: var(--node-muted); font-size: 11px; }
.status-dot { width: 7px; height: 7px; border-radius: 50%; background: #1e7a58; }
.status-dot.warning { background: #e0861c; }
.status-dot.critical { background: #c83636; }

@keyframes pipe-flow {
  from { stroke-dashoffset: 36; }
  to { stroke-dashoffset: 0; }
}
@keyframes billet-travel {
  0% { transform: translate(316px, 208px); opacity: 0; }
  8% { opacity: 1; }
  90% { opacity: 1; }
  100% { transform: translate(976px, 208px); opacity: 0; }
}
@keyframes thermal-breathe {
  0%, 100% { opacity: 0.7; }
  50% { opacity: 1; }
}
@keyframes fan-rotate {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@keyframes beacon-pulse {
  0% { opacity: 0.72; stroke-width: 2; }
  70% { opacity: 0.14; stroke-width: 4.5; }
  100% { opacity: 0.72; stroke-width: 2; }
}
@media (prefers-reduced-motion: reduce) {
  .pipe-flow, .billet-runner, .furnace-aura, .fan-spin, .alert-halo { animation: none; }
  .billet-runner { transform: translate(600px, 208px); }
}
.scada-node.missing .node-accent,.status-dot.missing{fill:#8b9a9e;background:#8b9a9e}
</style>
