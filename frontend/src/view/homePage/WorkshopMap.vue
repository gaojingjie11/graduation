<template>
  <section
    class="workshop-map"
    :class="{
      'screen-map': screen,
      'immersive-map': immersive,
      'spatial-view': mode === '3d',
    }"
    aria-label="产线工艺视图"
  >
    <header v-if="!hideControls" class="map-head">
      <div
        class="unified-controls glass-pill"
        :class="{ 'is-collapsed': controlsCollapsed }"
        role="group"
        aria-label="视图与视角控制"
      >
        <div class="controls-summary-wrap" :inert="!controlsCollapsed">
          <div class="controls-summary-inner">
            <button
              type="button"
              class="controls-summary-chip"
              title="展开视图与视角控制"
              @click="controlsCollapsed = false"
            >
              <span class="summary-dot" aria-hidden="true" />
              <span>{{ mode === "3d" ? `三维 · ${activeCameraLabel}` : "流图" }}</span>
            </button>
          </div>
        </div>

        <div class="controls-full-wrap" :inert="controlsCollapsed">
          <div class="controls-full-inner">
            <div class="map-segment" role="group" aria-label="视图">
              <button type="button" :aria-pressed="mode === '3d'" :disabled="unavailable" @click="mode = '3d'">三维</button>
              <button type="button" :aria-pressed="mode === 'flow'" @click="mode = 'flow'">流图</button>
            </div>
            <div class="controls-3d-wrap" :class="{ 'is-hidden': mode !== '3d' }" :inert="mode !== '3d'">
              <div class="controls-3d-inner">
                <div class="map-segment" role="group" aria-label="镜头">
                  <button
                    v-for="v in cameras"
                    :key="v.key"
                    type="button"
                    :aria-pressed="camera === v.key"
                    :disabled="v.key === 'device' && !code"
                    @click="setCamera(v.key)"
                  >
                    {{ v.label }}
                  </button>
                </div>
                <button
                  class="structure-toggle"
                  type="button"
                  :aria-pressed="hallVisible"
                  title="显示或隐藏厂房屋架"
                  @click="hallVisible = !hallVisible"
                >
                  屋架
                </button>
                <button type="button" class="structure-toggle" :aria-pressed="motion"
                  title="工艺动画仅作示意，动作速度和节拍不代表现场实测" @click="motion = !motion">工艺动画</button>
              </div>
            </div>
          </div>
        </div>

        <button
          type="button"
          class="controls-collapse-btn"
          :aria-expanded="!controlsCollapsed"
          :aria-label="controlsCollapsed ? '展开视角控制栏' : '收起视角控制栏'"
          :title="controlsCollapsed ? '展开视角控制栏' : '收起视角控制栏'"
          @click="controlsCollapsed = !controlsCollapsed"
        >
          <el-icon class="controls-chevron"><ArrowLeft /></el-icon>
        </button>
      </div>
    </header>

    <div v-if="mode === '3d'" class="map-stage">
      <div ref="host" class="map-chart" role="img" aria-label="可旋转的三维热轧产线建筑沙盘" />

      <footer v-if="!immersive && devices.length" class="scene-footer glass-pill">
        <select
          aria-label="三维设备选择"
          :value="code"
          @change="select(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="d in devices" :key="d.code" :value="d.code">{{ d.name }}</option>
        </select>
        <span>{{ code }}</span>
        <span v-if="screen && reading" class="instrument-reading">{{ reading }}</span>
        <RouterLink v-if="code && !screen" :to="'/device/' + encodeURIComponent(code)">档案 ↗</RouterLink>
      </footer>

      <span v-if="!immersive" class="scene-hint">
        <span class="pointer-hint">拖动旋转 · 滚轮缩放</span>
        <span class="touch-hint">单指旋转 · 双指缩放</span>
      </span>
    </div>

    <nav v-if="!immersive && mode === '3d' && processStages.length > 1" class="process-route" aria-label="沿物料方向定位工段">
      <button
        v-for="stage in processStages"
        :key="stage.label"
        type="button"
        :aria-pressed="stage.codes.includes(code)"
        :aria-label="'定位' + stage.label + '工段'"
        @click="locateStage(stage.codes)"
      >
        <span>{{ stage.label }}</span>
      </button>
    </nav>

    <div v-if="mode === 'flow'" class="flow-stage" :class="{ 'immersive-flow': immersive }">
      <FacilitySchematic
        :devices="devices"
        :alerts="alerts"
        :screen="screen"
        :interactive="true"
        :selected-code="code"
        @select="select"
      />
    </div>
    <small v-if="unavailable" class="fallback-note" role="status">当前图形环境已切换至工艺流图</small>
  </section>
</template>

<script setup lang="ts">
import { ArrowLeft } from "@element-plus/icons-vue";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import type { Alert, Device } from "../../api/thesis";
import { formatValue } from "../thesis/format";
import type { CameraView, createSteelScene } from "./steelScene";
import FacilitySchematic from "../thesis/FacilitySchematic.vue";
import { workbenchTheme } from "../../utils/workbenchTheme";

const props = defineProps<{
  devices: Device[];
  alerts?: Alert[];
  screen?: boolean;
  immersive?: boolean;
  hideControls?: boolean;
  selectedCode?: string;
}>();
const night = computed(() => workbenchTheme.value === "dark");
const emit = defineEmits<{ select: [code: string]; preview: [code: string] }>();

const hallVisible = ref(true);
const allLabels = ref(!props.screen);
const motion = ref(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
const controlsCollapsed = ref(false);
const local = ref(""),
  host = ref<HTMLDivElement>(),
  mode = ref<"3d" | "flow">("3d"),
  camera = ref<CameraView>("line"),
  unavailable = ref(false);

const code = computed(() => props.selectedCode || local.value || props.devices[0]?.code || "");
const reading = computed(() => {
  const device = props.devices.find((item) => item.code === code.value);
  const metric = device?.metrics[0];
  if (!device || !metric) return "";
  const value = device.latest[metric.key];
  return metric.name + " " + (Number.isFinite(value) ? formatValue(value) + " " + metric.unit : "—");
});

const cameras = computed(() => [
  { key: "line", label: props.devices.length <= 4 ? "适配" : "全景" },
  ...(props.devices.length <= 4 ? [{ key: "wide" as const, label: "全景" }] : []),
  { key: "top", label: "俯视" },
  { key: "device", label: "近景" },
] as const);
const activeCameraLabel = computed(() => cameras.value.find((item) => item.key === camera.value)?.label ?? "全景");

const sequence = [
  { label: "加热", codes: ["RHF-01", "RHF-02", "IDF-01", "IDF-02"] },
  { label: "输送", codes: ["RLT-01", "HPP-01"] },
  { label: "粗轧", codes: ["RM-01", "HYD-01"] },
  { label: "精轧", codes: ["FM-01"] },
  { label: "冷却", codes: ["CLP-01"] },
];
const processStages = computed(() => {
  const allowed = new Set(props.devices.map((d) => d.code));
  return sequence
    .map((stage) => ({ ...stage, codes: stage.codes.filter((id) => allowed.has(id)) }))
    .filter((stage) => stage.codes.length);
});

async function locateStage(codes: string[]) {
  select(codes.includes(code.value) ? code.value : codes[0]);
  if (mode.value === "3d") {
    await nextTick();
    setCamera("device");
  }
}

function setHall(visible: boolean) {
  hallVisible.value = visible;
}

function preview(value: string) {
  scene?.preview(value);
}

defineExpose({ locateStage, setCamera, setHall, motion, allLabels, mode, preview });

let scene: ReturnType<typeof createSteelScene> | undefined;
function select(value: string) {
  local.value = value;
  emit("select", value);
}
function setCamera(v: CameraView) {
  camera.value = v;
  scene?.frame(v, true);
}

watch(host, async (element, _old, cleanup) => {
  let stopped = false;
  cleanup(() => {
    stopped = true;
    scene?.dispose();
    scene = undefined;
  });
  if (!element) return;
  try {
    const { createSteelScene } = await import("./steelScene");
    await nextTick();
    if (stopped) return;
    scene = createSteelScene(element, Boolean(props.screen), select, value => emit("preview", value));
    scene.setMotion(motion.value);
    scene.setAllLabels(allLabels.value);
    scene.setNight(night.value);
    scene.update(props.devices, code.value);
    scene.showHall(hallVisible.value);
    if (camera.value !== "line") scene.frame(camera.value, false);
    element.querySelector("canvas")?.addEventListener(
      "webglcontextlost",
      () => {
        if (!stopped) {
          unavailable.value = true;
          mode.value = "flow";
        }
      },
      { once: true },
    );
  } catch {
    if (!stopped) {
      unavailable.value = true;
      mode.value = "flow";
    }
  }
});

watch(allLabels, value => scene?.setAllLabels(value));
watch(motion, value => scene?.setMotion(value));
watch(hallVisible, (value) => scene?.showHall(value));
watch(night, (value) => scene?.setNight(value), { flush: "sync" });
watch([() => props.devices, code], () => scene?.update(props.devices, code.value));
onBeforeUnmount(() => {
  scene?.dispose();
  scene = undefined;
});
</script>

<style scoped>
.workshop-map {
  --paper: #eef2f6;
  --map-ink: #1e2d3d;
  --pill-bg: rgba(255, 255, 255, 0.8);
  --pill-border: rgba(196, 210, 224, 0.82);
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  position: relative;
  isolation: isolate;
  color: var(--map-ink);
  background: var(--paper);
  border-radius: 10px;
  overflow: hidden;
}
.immersive-map {
  border-radius: 0;
}
html.dark .workshop-map.screen-map {
  --paper: #2c3b4c;
  --map-ink: #deebf7;
  --pill-bg: rgba(39, 55, 72, 0.9);
  --pill-border: rgba(100, 124, 150, 0.75);
}
html.dark .workshop-map:not(.screen-map) {
  --paper: #141d29;
  --map-ink: #e4eef8;
  --pill-bg: rgba(24, 36, 51, 0.8);
  --pill-border: rgba(64, 86, 110, 0.66);
}

.map-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 10px;
  flex: none;
}
.immersive-map .map-head {
  position: absolute;
  top: 14px;
  left: 14px;
  z-index: 4;
  padding: 0;
  pointer-events: none;
}

.glass-pill {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--pill-border);
  border-radius: 12px;
  background: var(--pill-bg);
  backdrop-filter: blur(16px) saturate(1.18);
  -webkit-backdrop-filter: blur(16px) saturate(1.18);
  box-shadow: var(--specular-top), 0 6px 18px rgba(18, 30, 44, 0.07);
}
.unified-controls {
  pointer-events: auto;
  flex-wrap: nowrap;
  gap: 0;
  padding: 4px;
  max-width: calc(100vw - 28px);
  overflow: hidden;
  transition: padding 300ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 300ms cubic-bezier(0.22, 1, 0.36, 1);
}
.unified-controls.is-collapsed {
  padding: 5px 8px 5px 10px;
}

.controls-summary-wrap,
.controls-full-wrap,
.controls-3d-wrap {
  display: grid;
  transition:
    grid-template-columns 300ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 200ms ease;
}
.controls-summary-wrap {
  grid-template-columns: 0fr;
  opacity: 0;
}
.unified-controls.is-collapsed .controls-summary-wrap {
  grid-template-columns: 1fr;
  opacity: 1;
}
.controls-full-wrap {
  grid-template-columns: 1fr;
  opacity: 1;
}
.unified-controls.is-collapsed .controls-full-wrap {
  grid-template-columns: 0fr;
  opacity: 0;
}
.controls-3d-wrap {
  grid-template-columns: 1fr;
  opacity: 1;
}
.controls-3d-wrap.is-hidden {
  grid-template-columns: 0fr;
  opacity: 0;
}

.controls-summary-inner,
.controls-full-inner,
.controls-3d-inner {
  min-width: 0;
  overflow: hidden;
  display: flex;
  align-items: center;
  white-space: nowrap;
}
.controls-full-inner {
  gap: 4px;
  padding-right: 3px;
}
.controls-3d-inner {
  gap: 4px;
}

.controls-summary-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 6px 2px 2px !important;
  font-size: 11.5px !important;
  font-weight: 600 !important;
  color: var(--map-ink);
}
.summary-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: none;
  background: var(--accent);
}

.controls-collapse-btn {
  display: inline-grid !important;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0 !important;
  flex: none;
  border-radius: 6px !important;
  color: var(--muted) !important;
}
.controls-collapse-btn:hover {
  color: var(--map-ink) !important;
}
.controls-chevron {
  transition: transform 300ms cubic-bezier(0.22, 1, 0.36, 1);
}
.unified-controls.is-collapsed .controls-chevron {
  transform: rotate(180deg);
}
.map-segment {
  display: inline-flex;
  gap: 1px;
  padding: 2px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--map-ink) 7%, transparent);
}

.map-head button,
.scene-footer select {
  background: transparent;
  border: 1px solid transparent;
  color: var(--map-ink);
  font: inherit;
  font-size: 11.5px;
  font-weight: 540;
  border-radius: 7px;
  padding: 5px 9px;
  cursor: pointer;
  transition: background-color 150ms ease, color 150ms ease;
}
.map-head button:hover:not(:disabled):not([aria-pressed="true"]) {
  background: color-mix(in srgb, var(--map-ink) 7%, transparent);
}
.map-segment button[aria-pressed="true"] {
  border-color: color-mix(in srgb, var(--accent) 22%, transparent);
  background: color-mix(in srgb, var(--accent) 15%, var(--paper));
  color: var(--map-ink);
  font-weight: 650;
}
.map-head button:disabled {
  opacity: 0.4;
  cursor: default;
}

.structure-toggle {
  margin-inline: 2px;
}
.structure-toggle::before {
  content: "";
  width: 7px;
  height: 7px;
  margin-right: 5px;
  display: inline-block;
  border: 1.2px solid currentColor;
  border-radius: 1.5px;
  vertical-align: -0.5px;
}
.structure-toggle[aria-pressed="true"] {
  background: color-mix(in srgb, var(--map-ink) 11%, transparent) !important;
  color: var(--map-ink) !important;
}
.structure-toggle[aria-pressed="true"]::before {
  border-color: var(--accent);
  background: var(--accent);
}

.map-stage {
  position: relative;
  flex: 1;
  min-height: 120px;
  overflow: hidden;
}
.map-chart {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100% !important;
  cursor: grab;
}
.map-chart:active {
  cursor: grabbing;
}
.map-chart :deep(canvas) {
  width: 100%;
  height: 100%;
  display: block;
}

/* Architectural Tether Station Pins */
.map-chart :deep(.station-label) {
  position: absolute;
  top: 0;
  left: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 7px;
  border: 1px solid var(--pill-border);
  border-radius: 999px;
  background: var(--pill-bg);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow: 0 3px 10px rgba(18, 30, 44, 0.1);
  color: var(--map-ink);
  font: 620 10.5px/1.2 "SF Pro Display", "JetBrains Mono", ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  cursor: pointer;
  will-change: transform;
  transition: background-color 160ms ease, border-color 160ms ease, opacity 180ms ease, box-shadow 160ms ease;
}
.map-chart :deep(.station-label::before) {
  content: "";
  width: 5.5px;
  height: 5.5px;
  flex: none;
  border-radius: 50%;
  background: var(--lamp, #2fb386);
}
.map-chart :deep(.station-label::after) {
  content: "";
  position: absolute;
  top: 100%;
  left: 50%;
  height: 7px;
  border-left: 1px solid color-mix(in srgb, var(--map-ink) 32%, transparent);
  pointer-events: none;
}
.map-chart :deep(.station-label.below::after) {
  top: auto;
  bottom: 100%;
  height: 10px;
}
.map-chart :deep(.station-label .pin-reading) {
  display: none;
  padding-left: 5px;
  border-left: 1px solid color-mix(in srgb, currentColor 24%, transparent);
  font-weight: 680;
}
.map-chart :deep(.station-label:hover),
.map-chart :deep(.station-label.preview),
.map-chart :deep(.station-label.selected) {
  z-index: 3;
  background: #244560;
  border-color: #5f8eb3;
  color: #f6faff;
  box-shadow: 0 6px 16px rgba(18, 36, 54, 0.24);
}
.map-chart :deep(.station-label[hidden]) { display: none; }
.map-chart :deep(.station-label.expanded .pin-reading:not(:empty)) {
  display: inline;
}
.map-chart :deep(.station-label.coupled:not(.selected)) {
  border-color: #6b95b8;
}
.map-chart :deep(.station-label:not(.expanded, .selected, .preview, :hover, :focus-visible, [data-state="critical"], [data-state="warning"])) {
  box-shadow: none;
  font-weight: 540;
  background: color-mix(in srgb, var(--pill-bg) 85%, transparent);
}
.map-chart :deep(.station-label.dimmed:not(:hover, :focus-visible, .preview)) {
  opacity: 0.68;
}
.map-chart :deep(.station-label:focus-visible) { z-index: 4; }
.map-chart :deep(.station-label[data-state="critical"]),
.map-chart :deep(.station-label[data-state="warning"]) {
  z-index: 2;
  background: #90332f;
  border-color: #ffb6a8;
  color: white;
  box-shadow: 0 3px 9px #431e2030;
}
.map-chart :deep(.station-label[data-state="warning"]) {
  background: #854910;
  border-color: #ffd897;
}
.map-chart :deep(.station-label.selected),
.map-chart :deep(.station-label:focus-visible) {
  outline: 2px solid var(--pill-bg);
  outline-offset: 1px;
}

/* Floating positioning in 3D mode */
.spatial-view .map-head {
  position: absolute;
  inset: 10px 12px auto;
  z-index: 2;
  padding: 0;
  pointer-events: none;
}
.immersive-map .map-head {
  position: absolute;
  inset: 14px 14px auto;
  z-index: 3;
  padding: 0;
  pointer-events: none;
}
.spatial-view .map-head > div,
.immersive-map .map-head > div,
.spatial-view .scene-footer {
  pointer-events: auto;
}

.spatial-view .scene-footer {
  position: absolute;
  left: 10px;
  bottom: 10px;
  z-index: 2;
  padding: 3px 8px;
  gap: 7px;
  font-size: 11px;
}
.spatial-view .scene-footer select {
  border: 0;
  padding: 3px 4px;
  font-weight: 650;
}
.spatial-view .scene-footer a {
  border-left: 1px solid color-mix(in srgb, var(--map-ink) 20%, transparent);
  padding-left: 8px;
  font-weight: 600;
}
.scene-footer .instrument-reading {
  border-left: 1px solid color-mix(in srgb, var(--map-ink) 20%, transparent);
  padding-left: 8px;
  font-variant-numeric: tabular-nums;
}

.scene-hint {
  position: absolute;
  z-index: 1;
  bottom: 10px;
  right: 12px;
  padding: 3px 8px;
  border-radius: 999px;
  color: var(--map-ink);
  background: var(--pill-bg);
  border: 1px solid var(--pill-border);
  font-size: 10px;
  opacity: 0.82;
  pointer-events: none;
}
.touch-hint { display: none; }
@media (pointer: coarse) {
  .pointer-hint { display: none; }
  .touch-hint { display: inline; }
}

.process-route {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  padding: 3px 6px;
  border-top: 1px solid color-mix(in srgb, var(--map-ink) 14%, transparent);
  background: var(--pill-bg);
}
.process-route button {
  position: relative;
  cursor: pointer;
  flex: 1;
  min-width: 0;
  background: transparent;
  border: 0;
  padding: 5px 0;
  color: var(--map-ink);
  font: inherit;
  font-size: 11px;
}
.process-route button span {
  border-bottom: 2px solid transparent;
  padding: 1px 4px;
}
.process-route button:hover span,
.process-route button[aria-pressed="true"] span {
  border-color: var(--heat);
  font-weight: 680;
}

.flow-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 12px;
  overflow: auto;
}
.flow-stage.immersive-flow {
  padding: 64px 266px 86px 20px;
}
.fallback-note {
  padding: 4px 10px;
  font-size: 11px;
  color: var(--muted);
}

@media (max-width: 1040px) {
  .immersive-map .map-head {
    inset: 10px 10px auto;
  }
  .flow-stage.immersive-flow {
    padding: 54px 14px 14px;
  }
}
@media (max-width: 700px) {
  .spatial-view .map-head,
  .immersive-map .map-head {
    position: static;
    padding: 6px 8px;
    gap: 5px;
  }
}
@media (max-width: 540px) {
  .controls-full-inner { flex-wrap: wrap; }
  .controls-3d-inner { gap: 2px; flex-wrap: wrap; }
  .map-head button { padding: 6px 4px; }
  .structure-toggle { margin-inline: 0; }
}
</style>
