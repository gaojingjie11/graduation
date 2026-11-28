<template>
  <section
    class="workshop-map"
    :class="{ 'screen-map': screen, 'spatial-view': mode === '3d' }"
    aria-label="产线工艺视图"
  >
    <header class="map-head">
      <div class="mode-switch" role="group" aria-label="视图模式">
        <button type="button" :aria-pressed="mode === '3d'" :disabled="unavailable" @click="mode = '3d'">
          三维产线
        </button>
        <button type="button" :aria-pressed="mode === 'flow'" @click="mode = 'flow'">工艺流图</button>
      </div>
      <div v-if="mode === '3d'" class="view-presets" role="group" aria-label="相机视角">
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
        <button
          class="structure-toggle"
          type="button"
          :aria-pressed="hallVisible"
          title="显示或隐藏厂房结构，背面视角自动剖开"
          @click="hallVisible = !hallVisible"
        >
          厂房结构
        </button>
      </div>
    </header>
    <div v-if="mode === '3d'" class="map-stage">
      <div ref="host" class="map-chart" role="img" aria-label="可旋转的三维热轧产线，使用设备选择器可定位设备" />
      <footer v-if="devices.length" class="scene-footer">
        <select
          aria-label="三维设备选择"
          :value="code"
          @change="select(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="d in devices" :key="d.code" :value="d.code">{{ d.name }}</option>
        </select>
        <span>{{ code }}</span>
        <span v-if="screen && reading" class="instrument-reading">{{ reading }}</span>
        <RouterLink v-if="code && !screen" :to="'/device/' + encodeURIComponent(code)">设备档案 ↗</RouterLink>
      </footer>
      <span class="scene-hint">
        <span class="pointer-hint">拖动旋转 · 滚轮缩放</span>
        <span class="touch-hint">单指旋转 · 双指缩放</span>
      </span>
    </div>
    <nav v-if="mode === '3d' && processStages.length > 1" class="process-route" aria-label="沿物料方向定位工段">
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
    <FacilitySchematic
      v-if="mode === 'flow'"
      :devices="devices"
      :alerts="alerts"
      :screen="screen"
      :interactive="true"
      :selected-code="code"
      @select="select"
    />
    <small v-if="unavailable" role="status">当前图形环境使用工艺流图</small>
  </section>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import type { Device, Alert } from "../../api/thesis";
import { formatValue } from "../thesis/format";
import type { CameraView, createSteelScene } from "./steelScene";
import FacilitySchematic from "../thesis/FacilitySchematic.vue";
import { workbenchTheme } from "../../utils/workbenchTheme";

const props = defineProps<{ devices: Device[]; alerts?: Alert[]; screen?: boolean; selectedCode?: string }>();
const night = computed(() => Boolean(props.screen) || workbenchTheme.value === "dark");
const emit = defineEmits<{ select: [code: string] }>();
const hallVisible = ref(true);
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
const cameras = [
  { key: "line", label: "全景" },
  { key: "top", label: "俯视" },
  { key: "device", label: "设备近景" },
] as const;
// Auxiliary draft fans belong to the same furnace bay as their parent furnace.
const sequence = [
  { label: "加热", codes: ["RHF-01", "RHF-02", "IDF-01", "IDF-02"] },
  { label: "输送", codes: ["RLT-01"] },
  { label: "粗轧", codes: ["RM-01"] },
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
  await nextTick();
  setCamera("device");
}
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
    scene = createSteelScene(element, Boolean(props.screen), select);
    scene.setNight(night.value);
    scene.update(props.devices, code.value);
    scene.showHall(hallVisible.value);
    scene.frame(camera.value);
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
  --paper: #e6e9e7;
  --map-ink: #2c3c46;
  --control: #f6f8f7;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  position: relative;
  isolation: isolate;
  color: var(--map-ink);
  background: var(--paper);
  border-radius: 9px;
  overflow: hidden;
}
.screen-map {
  --paper: #142433;
  --map-ink: #d6e4ed;
  --control: #203747;
}
html.dark .workshop-map:not(.screen-map) {
  --paper: #213143;
  --map-ink: #e0eaf3;
  --control: #1a2736;
}
html.dark .workshop-map:not(.screen-map) :deep(.station-label:not(.selected)) {
  color: #d9e8f6;
  background: #1b2a3ce8;
  border-color: #53687e;
}
.map-head,
.scene-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 5px;
  padding: 6px 9px;
  flex: none;
}
.mode-switch,
.view-presets {
  display: flex;
  align-items: center;
  gap: 2px;
}
.map-head button,
.scene-footer select {
  background: transparent;
  border: 1px solid transparent;
  color: inherit;
  font: inherit;
  font-size: 11px;
  border-radius: 5px;
  padding: 5px 7px;
  cursor: pointer;
}
.map-head button[aria-pressed="true"],
.scene-footer select {
  background: var(--control);
  border-color: color-mix(in srgb, currentColor 22%, transparent);
  font-weight: 650;
}
.map-stage {
  position: relative;
  flex: 1;
  min-height: 85px;
  background: radial-gradient(ellipse at 49% 55%, color-mix(in srgb, var(--paper) 91%, white), var(--paper) 72%);
}
.map-chart {
  position: absolute;
  inset: 0;
  height: 100% !important;
  max-height: none !important;
  min-height: 0 !important;
  width: 100%;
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
.map-chart :deep(.station-label) {
  pointer-events: none;
  position: absolute;
  transform: translate(-50%, -100%);
  color: #3b4b51;
  background: #f1f5f1e8;
  border: 1px solid #a9b8b9;
  border-radius: 3px;
  padding: 2px 4px;
  font:
    600 9px ui-monospace,
    monospace;
  white-space: nowrap;
}
.map-chart :deep(.station-label::before) {
  content: "";
  display: inline-block;
  width: 5px;
  height: 5px;
  margin-right: 4px;
  border-radius: 50%;
  background: var(--lamp);
}
.map-chart :deep(.station-label.selected) {
  background: #193c53;
  border-color: #5786a2;
  color: #fff;
  z-index: 1;
}
.screen-map .map-chart :deep(.station-label:not(.selected)) {
  background: #223540ea;
  color: #d6e2e5;
  border-color: #556e7b;
}
.scene-hint {
  position: absolute;
  bottom: 4px;
  right: 10px;
  font-size: 10px;
  opacity: 0.7;
  pointer-events: none;
}
.scene-footer {
  border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  font-size: 11px;
  justify-content: flex-start;
}
.scene-footer span {
  font-family: ui-monospace, monospace;
  opacity: 0.8;
}
.scene-footer a {
  margin-left: auto;
}
/* Keep the scene interactive around the two floating instrument strips. */
.spatial-view .map-head {
  position: absolute;
  inset: 6px 7px auto;
  z-index: 2;
  padding: 0;
  pointer-events: none;
  align-items: flex-start;
}
.spatial-view .map-head > div,
.spatial-view .scene-footer {
  pointer-events: auto;
  border: 1px solid color-mix(in srgb, var(--map-ink) 24%, transparent);
  background: color-mix(in srgb, var(--control) 90%, transparent);
  backdrop-filter: blur(9px);
  border-radius: 5px;
  box-shadow: 0 2px 5px #101b2321;
}
.spatial-view .map-head button {
  padding: 5px 8px;
  border-radius: 3px;
}
.spatial-view .map-head button[aria-pressed="true"] {
  background: var(--map-ink);
  color: var(--control);
}
.spatial-view .view-presets .structure-toggle {
  border-left: 1px solid color-mix(in srgb, var(--map-ink) 25%, transparent);
}
.spatial-view .view-presets .structure-toggle[aria-pressed="true"] {
  background: transparent;
  color: var(--map-ink);
}
.structure-toggle::before {
  content: "";
  width: 7px;
  height: 7px;
  margin-right: 4px;
  display: inline-block;
  border: 1px solid currentColor;
}
.structure-toggle[aria-pressed="true"]::before {
  background: currentColor;
  box-shadow: inset 0 0 0 1px var(--control);
}
.spatial-view .scene-footer {
  position: absolute;
  left: 7px;
  bottom: 7px;
  z-index: 2;
  padding: 2px 5px;
  gap: 7px;
}
.spatial-view .scene-footer select {
  border: 0;
  background: transparent;
}
.spatial-view .scene-footer a {
  border-left: 1px solid color-mix(in srgb, var(--map-ink) 22%, transparent);
  padding: 2px 5px 2px 8px;
}
.scene-hint {
  z-index: 1;
  bottom: 9px;
  padding: 3px 6px;
  border-radius: 3px;
  color: #edf3f1;
  background: #24332fe3;
  opacity: 1;
}
.map-chart :deep(.station-label) {
  border-radius: 2px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
}
.map-chart :deep(.station-label::after) {
  content: "";
  position: absolute;
  top: 100%;
  left: 50%;
  height: 6px;
  border-left: 1px solid #97aaa4;
  pointer-events: none;
}
@media (max-width: 700px) {
  .spatial-view .map-head {
    position: static;
    padding: 5px;
    gap: 4px;
  }
  .spatial-view .map-head button {
    padding: 4px 5px;
  }
  .spatial-view .scene-footer {
    position: static;
    border-radius: 0;
    box-shadow: none;
  }
  .scene-hint {
    bottom: 3px;
    right: 4px;
    font-size: 9px;
  }
}
.scene-footer .instrument-reading {
  border-left: 1px solid color-mix(in srgb, var(--map-ink) 22%, transparent);
  padding-left: 8px;
  color: var(--map-ink);
  opacity: 1;
  font-family: inherit;
  font-variant-numeric: tabular-nums;
}
.process-route {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  padding: 3px 4px;
  border-top: 1px solid color-mix(in srgb, var(--map-ink) 16%, transparent);
  background: var(--control);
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
.process-route button + button::before {
  content: "";
  position: absolute;
  left: -3px;
  top: 50%;
  width: 5px;
  height: 5px;
  border: solid currentColor;
  border-width: 1px 1px 0 0;
  transform: translateY(-50%) rotate(45deg);
  opacity: 0.42;
}
.process-route button span {
  border-bottom: 2px solid transparent;
  padding: 1px 4px;
}
.process-route button:hover span,
.process-route button[aria-pressed="true"] span {
  border-color: #c18e55;
  font-weight: 700;
}
.spatial-view .map-stage {
  overflow: hidden;
}
@media (max-width: 700px) {
  .spatial-view .scene-footer {
    position: absolute;
    bottom: 4px;
    left: 4px;
    border-radius: 4px;
  }
  .process-route button {
    padding: 4px 0;
  }
  .scene-hint {
    max-width: 38%;
  }
}
.touch-hint {
  display: none;
}
@media (pointer: coarse) {
  .pointer-hint {
    display: none;
  }
  .touch-hint {
    display: inline;
  }
}
</style>
