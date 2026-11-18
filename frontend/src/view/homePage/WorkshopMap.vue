<template>
  <section class="workshop-map" :class="{ 'screen-map': screen }" aria-label="产线工艺视图">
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
      </div>
    </header>
    <div v-if="mode === '3d'" class="map-stage">
      <div ref="host" class="map-chart" role="img" aria-label="可旋转的三维热轧产线，使用设备选择器可定位设备" />
      <span class="scene-hint">
        <span class="pointer-hint">拖动旋转 · 滚轮缩放</span>
        <span class="touch-hint">单指旋转 · 双指缩放</span>
      </span>
    </div>
    <FacilitySchematic
      v-else
      :devices="devices"
      :alerts="alerts"
      :screen="screen"
      :interactive="true"
      :selected-code="code"
      @select="select"
    />
    <small v-if="unavailable" role="status">当前图形环境使用工艺流图</small>
    <footer v-if="mode === '3d' && devices.length" class="scene-footer">
      <select aria-label="三维设备选择" :value="code" @change="select(($event.target as HTMLSelectElement).value)">
        <option v-for="d in devices" :key="d.code" :value="d.code">{{ d.name }}</option>
      </select>
      <span>{{ code }}</span>
      <RouterLink v-if="code && !screen" :to="'/device/' + encodeURIComponent(code)">设备档案 ↗</RouterLink>
    </footer>
  </section>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import type { Device, Alert } from "../../api/thesis";
import type { CameraView, createSteelScene } from "./steelScene";
import FacilitySchematic from "../thesis/FacilitySchematic.vue";

const props = defineProps<{ devices: Device[]; alerts?: Alert[]; screen?: boolean; selectedCode?: string }>();
const emit = defineEmits<{ select: [code: string] }>();
const local = ref(""),
  host = ref<HTMLDivElement>(),
  mode = ref<"3d" | "flow">("3d"),
  camera = ref<CameraView>("line"),
  unavailable = ref(false);
const code = computed(() => props.selectedCode || local.value || props.devices[0]?.code || "");
const cameras = [
  { key: "line", label: "全景" },
  { key: "top", label: "俯视" },
  { key: "device", label: "设备近景" },
] as const;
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
    scene.update(props.devices, code.value);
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
