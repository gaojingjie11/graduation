<template>
  <div class="workshop-map" :class="{ 'screen-map': screen }">
    <div class="map-head">
      <div class="map-title">
        <span>{{ viewMode === 'scada' ? '热轧产线工艺流图' : '三维热轧产线模型' }}</span>
        <div v-if="webglReady" class="mode-switch" role="group" aria-label="视图模式">
          <button type="button" :aria-pressed="viewMode === 'scada'" @click="setMode('scada')">工艺流图</button>
          <button type="button" :aria-pressed="viewMode === '3d'" @click="setMode('3d')">三维产线</button>
        </div>
      </div>

      <div v-if="viewMode === '3d'" class="map-tools">
        <div class="view-presets" role="group" aria-label="视角预设">
          <button
            v-for="preset in viewPresets"
            :key="preset.key"
            type="button"
            class="preset-btn"
            :aria-pressed="activePreset === preset.key"
            @click="applyPreset(preset.key)"
          >
            {{ preset.label }}
          </button>
        </div>
        <button
          type="button"
          class="preset-btn"
          :aria-pressed="autoRotate"
          @click="toggleRotate"
        >
          {{ autoRotate ? "停止旋转" : "自动旋转" }}
        </button>
      </div>
    </div>

    <div v-if="viewMode === '3d'" class="map-stage">
      <div ref="chartElement" class="map-chart" role="img" aria-label="热轧一线三维工艺图" />
      <div class="map-legend" aria-label="工艺图图例">
        <span><i />板坯上料 → 加热 → 粗轧 → 精轧 → 层流冷却</span>
        <span v-if="showFlue || showSecondFlue" class="flue"><i />烟气支路</span>
      </div>
      <div v-if="screen" class="map-devices" aria-label="图上设备">
        <button
          v-for="device in devices"
          :key="device.code"
          type="button"
          class="map-chip"
          :class="device.status"
          :aria-pressed="selectedCode === device.code"
          @click="emit('select', device.code)"
        >
          <i />{{ device.code }}
        </button>
      </div>
      <div v-else class="map-devices" aria-label="图上设备">
        <RouterLink
          v-for="device in devices"
          :key="device.code"
          class="map-device"
          :to="{ path: '/dataCenter', query: { code: device.code } }"
        >
          {{ device.name }}<el-tag size="small" :type="statusType[device.status]" disable-transitions>{{ statusText[device.status] }}</el-tag>
        </RouterLink>
      </div>
    </div>

    <FacilitySchematic
      v-else
      :devices="devices"
      :interactive="screen"
      :screen="screen"
      :selected-code="selectedCode"
      @select="emit('select', $event)"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { init, registerMap, use } from "echarts/core";
import { GeoComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsType } from "echarts/core";
import type { Device } from "../../api/thesis";
import FacilitySchematic from "../thesis/FacilitySchematic.vue";
import { formatValue, statusText, statusType } from "../thesis/format";

use([GeoComponent, TooltipComponent, CanvasRenderer]);

const props = defineProps<{ devices: Device[]; screen?: boolean; selectedCode?: string }>();
const emit = defineEmits<{ select: [code: string] }>();
const router = useRouter();
const chartElement = ref<HTMLDivElement>();
const webglReady = ref(true);
const viewMode = ref<"scada" | "3d">(props.screen ? "3d" : "scada");
const activePreset = ref<"all" | "furnace" | "rolling">("all");
const autoRotate = ref(false);

let myEchart: EChartsType | undefined;
let resizeObserver: ResizeObserver | undefined;
let frameId = 0;
let stopped = false;
let glLoaded = false;

type Bounds = [number, number, number, number];
const mapName = "thesis-hot-rolling";

const viewPresets = [
  { key: "all", label: "全景", distance: 118, alpha: 38, beta: 12, center: [0, 0, 0] as [number, number, number] },
  { key: "furnace", label: "炉区", distance: 92, alpha: 42, beta: -18, center: [-28, 0, 0] as [number, number, number] },
  { key: "rolling", label: "轧制区", distance: 95, alpha: 36, beta: 22, center: [26, 0, 0] as [number, number, number] },
] as const;

const workshopLayout: Record<string, Bounds> = {
  "RHF-01": [24, 37, 50, 50],
  "RHF-02": [24, 15, 50, 28],
  "IDF-01": [69, 53, 85, 62],
  "IDF-02": [69, 4, 85, 13],
  "RLT-01": [70, 28, 88, 34],
  "RM-01": [95, 25, 110, 37],
  "FM-01": [117, 25, 132, 37],
  "CLP-01": [139, 25, 155, 37],
};

const visibleCodes = computed(() => new Set(props.devices.map((device) => device.code)));
const showFlue = computed(() => visibleCodes.value.has("RHF-01") && visibleCodes.value.has("IDF-01"));
const showSecondFlue = computed(() => visibleCodes.value.has("RHF-02") && visibleCodes.value.has("IDF-02"));

const processLayout: { name: string; bounds: Bounds; branch?: string; flue?: 1 | 2; station?: boolean }[] = [
  { name: "板坯上料", bounds: [3, 18, 11, 46], station: true },
  { name: "进炉辊道 1", bounds: [11, 41, 24, 44], branch: "RHF-01" },
  { name: "进炉辊道 2", bounds: [11, 19, 24, 22], branch: "RHF-02" },
  { name: "出炉辊道 1", bounds: [50, 41, 66, 44], branch: "RHF-01" },
  { name: "出炉辊道 2", bounds: [50, 19, 66, 22], branch: "RHF-02" },
  { name: "1 号炉出料汇接", bounds: [63, 31, 66, 41], branch: "RHF-01" },
  { name: "2 号炉出料汇接", bounds: [63, 22, 66, 31], branch: "RHF-02" },
  { name: "出炉辊道入口", bounds: [66, 29, 70, 32], branch: "RLT-01" },
  { name: "粗轧入口", bounds: [88, 29, 95, 32], branch: "RM-01" },
  { name: "精轧入口", bounds: [110, 29, 117, 32], branch: "FM-01" },
  { name: "冷却区入口", bounds: [132, 29, 139, 32], branch: "CLP-01" },
  { name: "1 号炉烟道入口", bounds: [43, 50, 46, 58], flue: 1 },
  { name: "1 号炉烟道", bounds: [46, 55, 69, 58], flue: 1 },
  { name: "2 号炉烟道入口", bounds: [43, 8, 46, 15], flue: 2 },
  { name: "2 号炉烟道", bounds: [46, 8, 69, 11], flue: 2 },
];

const equipmentColor = {
  normal: "#5d9bc6",
  warning: "#d99b43",
  critical: "#d4625b",
};

const rectangle = (name: string, [left, bottom, right, top]: Bounds) => ({
  type: "Feature" as const,
  properties: { name },
  geometry: { type: "Polygon" as const, coordinates: [[[left, bottom], [right, bottom], [right, top], [left, top], [left, bottom]]] },
});

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function setOption(resetCamera = false) {
  if (!myEchart) return;
  const mapped = props.devices.filter((device) => workshopLayout[device.code]);
  const deviceByCode = new Map(mapped.map((item) => [item.code, item]));
  const processParts = processLayout.filter(
    (part) =>
      (!part.branch || visibleCodes.value.has(part.branch)) &&
      (!part.flue || (part.flue === 1 ? showFlue.value : showSecondFlue.value)),
  );
  registerMap(mapName, {
    type: "FeatureCollection",
    features: [
      rectangle("热轧车间", [0, 0, 160, 65]),
      ...processParts.map((part) => rectangle(part.name, part.bounds)),
      ...mapped.map((device) => rectangle(device.code, workshopLayout[device.code])),
    ],
  });
  const preset = viewPresets.find((item) => item.key === activePreset.value) ?? viewPresets[0];

  myEchart.setOption(
    {
      tooltip: {
        trigger: "item",
        renderMode: "html",
        confine: true,
        backgroundColor: props.screen ? "#0e1d30f0" : "#fffffffa",
        borderColor: props.screen ? "#3b5e80" : "#cddbe9",
        borderWidth: 1,
        textStyle: { color: props.screen ? "#ecf4ff" : "#1b293a", fontSize: 12 },
        formatter: (params: unknown) => {
          const name = typeof params === "object" && params && "name" in params ? String((params as { name?: unknown }).name) : "";
          const device = deviceByCode.get(name);
          if (!device) return "";
          const rows = device.metrics
            .map((metric) => {
              const value = formatValue(device.latest[metric.key]);
              return `<div style="display:flex;justify-content:space-between;gap:14px;margin-top:3px;"><span style="opacity:.78">${escapeHtml(metric.name)}</span><strong style="font-family:ui-monospace,monospace">${escapeHtml(value)} ${escapeHtml(metric.unit)}</strong></div>`;
            })
            .join("");
          return `<div style="min-width:165px"><div style="display:flex;justify-content:space-between;gap:10px;font-weight:700;margin-bottom:4px"><span>${escapeHtml(device.name)}</span><span style="opacity:.7;font-family:ui-monospace,monospace">${escapeHtml(device.code)}</span></div><div style="font-size:11px;opacity:.8;margin-bottom:4px">${escapeHtml(device.area)} · ${escapeHtml(statusText[device.status])}</div>${rows}</div>`;
        },
      },
      series: [
        {
          type: "map3D",
          map: mapName,
          boxWidth: 132,
          boxDepth: 54,
          regionHeight: 0.45,
          shading: "lambert",
          itemStyle: {
            color: props.screen ? "#1b2d43" : "#dce6f0",
            borderColor: props.screen ? "#3f5f80" : "#9db4c8",
            borderWidth: 0.8,
          },
          emphasis: {
            itemStyle: { color: "#4e92cc" },
            label: { show: true },
          },
          data: [
            ...processParts.map((part) => ({
              name: part.name,
              height: part.station ? 3.8 : 1.0,
              itemStyle: { color: part.flue ? "#9e7a56" : "#4b79a1" },
              label: { show: false },
            })),
            ...mapped.map((device) => {
              const isSelected = Boolean(props.selectedCode && props.selectedCode === device.code);
              const baseHeight = device.area === "板坯加热" ? 8.5 : 5.4;
              return {
                name: device.code,
                height: isSelected ? baseHeight + 2.8 : baseHeight,
                itemStyle: {
                  color: equipmentColor[device.status],
                  borderColor: isSelected ? "#ffffff" : props.screen ? "#375575" : "#6c87a3",
                  borderWidth: isSelected ? 2.0 : 0.7,
                },
                label: {
                  show: isSelected || device.status !== "normal" || !props.screen,
                  formatter: () => device.code,
                  color: isSelected ? "#ffffff" : props.screen ? "#dceafb" : "#1e3a57",
                  backgroundColor: isSelected ? "#1f5384f5" : props.screen ? "#102236e6" : "#f4f9fee8",
                },
              };
            }),
          ],
          light: {
            main: { intensity: 1.15, alpha: 35, beta: 310, shadow: true, shadowQuality: "medium" },
            ambient: { intensity: 0.58 },
          },
          viewControl: {
            autoRotate: autoRotate.value,
            autoRotateSpeed: 8,
            damping: 0.85,
            minDistance: 72,
            maxDistance: 230,
            ...(resetCamera
              ? {
                  distance: preset.distance,
                  alpha: preset.alpha,
                  beta: preset.beta,
                  center: [...preset.center],
                }
              : {}),
          },
          label: {
            show: false,
            distance: 8,
            color: props.screen ? "#dceafb" : "#213c59",
            fontSize: 10,
            padding: [3, 6],
            borderRadius: 4,
            backgroundColor: props.screen ? "#13263be8" : "#f1f7fce8",
          },
        },
      ],
    },
    { notMerge: resetCamera },
  );
}

function disposeChart() {
  if (frameId) cancelAnimationFrame(frameId);
  frameId = 0;
  resizeObserver?.disconnect();
  resizeObserver = undefined;
  myEchart?.dispose();
  myEchart = undefined;
}

async function mount3D() {
  if (stopped || viewMode.value !== "3d" || !chartElement.value) return;
  try {
    if (!glLoaded) {
      const [, { default: graphicGL }, { default: displayShadow }] = await Promise.all([
        import("echarts-gl/lib/chart/map3D"),
        import("echarts-gl/lib/util/graphicGL"),
        import("echarts-gl/lib/util/shader/displayShadow.glsl.js"),
      ]);
      // The standalone Map3D entry does not register the ground shadow shader.
      graphicGL.Shader.import(displayShadow);
      glLoaded = true;
    }
    if (stopped || viewMode.value !== "3d" || !chartElement.value) return;
    disposeChart();
    myEchart = init(chartElement.value);
    myEchart.on("click", (event) => {
      if (props.devices.some((device) => device.code === event.name)) {
        if (props.screen) emit("select", event.name);
        else void router.push({ path: "/dataCenter", query: { code: event.name } });
      }
    });
    setOption(true);
    resizeObserver = new ResizeObserver(() => {
      if (frameId) cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(() => {
        frameId = 0;
        myEchart?.resize();
      });
    });
    resizeObserver.observe(chartElement.value);
  } catch {
    disposeChart();
    webglReady.value = false;
    viewMode.value = "scada";
  }
}

async function setMode(next: "scada" | "3d") {
  if (viewMode.value === next) return;
  if (viewMode.value === "3d") disposeChart();
  viewMode.value = next;
  if (next === "3d") {
    await nextTick();
    void mount3D();
  }
}

function applyPreset(key: "all" | "furnace" | "rolling") {
  activePreset.value = key;
  try {
    setOption(true);
  } catch {
    disposeChart();
    webglReady.value = false;
    viewMode.value = "scada";
  }
}

function toggleRotate() {
  autoRotate.value = !autoRotate.value;
  try {
    setOption(false);
  } catch {
    disposeChart();
    webglReady.value = false;
    viewMode.value = "scada";
  }
}

onMounted(() => {
  const probe = document.createElement("canvas").getContext("webgl");
  if (!probe) {
    webglReady.value = false;
    viewMode.value = "scada";
    return;
  }
  probe.getExtension("WEBGL_lose_context")?.loseContext();
  if (viewMode.value === "3d") {
    void mount3D();
  }
});

watch(
  () => [props.devices, props.selectedCode],
  () => {
    if (viewMode.value === "3d") {
      try {
        setOption(false);
      } catch {
        disposeChart();
        webglReady.value = false;
        viewMode.value = "scada";
      }
    }
  },
);

onUnmounted(() => {
  stopped = true;
  disposeChart();
});
</script>

<style scoped>
.workshop-map { border: 1px solid #d7e4ef; border-radius: 12px; padding: 12px; background: #f4f8fc; }
.map-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; min-height: 28px; margin-bottom: 8px; color: var(--muted); font-size: 12px; }
.map-title { display: flex; align-items: center; gap: 10px; font-weight: 600; }
.mode-switch { display: inline-flex; padding: 2px; border: 1px solid #cddbe8; border-radius: 7px; background: #e8f0f7; }
.mode-switch button { padding: 3px 9px; border: 0; border-radius: 5px; background: transparent; color: #4c647d; font: inherit; font-size: 11px; font-weight: 600; cursor: pointer; transition: background .15s, color .15s; }
.mode-switch button[aria-pressed="true"] { background: #fff; color: var(--accent); box-shadow: 0 1px 3px rgba(27, 41, 58, 0.1); }
.map-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.view-presets { display: inline-flex; gap: 4px; }
.preset-btn { padding: 3px 8px; border: 1px solid #cddbe8; border-radius: 5px; background: #fff; color: #4c647d; font: inherit; font-size: 11px; cursor: pointer; transition: border-color .15s, background .15s, color .15s; }
.preset-btn:hover, .preset-btn[aria-pressed="true"] { border-color: var(--accent); background: #eaf2fb; color: var(--accent); font-weight: 600; }

.map-chart { width: 100%; aspect-ratio: 1.7; min-height: 220px; max-height: 330px; }
.map-legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 14px; padding: 6px 0; color: var(--muted); font-size: 12px; }
.map-legend span { display: inline-flex; align-items: center; gap: 6px; }
.map-legend i { width: 14px; height: 3px; background: #4b79a1; border-radius: 2px; }
.map-legend .flue i { background: #9e7a56; }
.map-devices { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 12px; }
.map-device { display: inline-flex; align-items: center; gap: 5px; padding: 4px 0; color: var(--accent); font-size: 12px; }
.map-device:hover { text-decoration: underline; text-underline-offset: 3px; }

.screen-map { padding: 10px 13px 13px; border-color: #263e57; background: radial-gradient(ellipse at 50% 60%, #152e46, #0f1c2e 72%); }
.screen-map .map-head, .screen-map .map-legend { color: #a4b9d0; }
.screen-map .mode-switch { border-color: #2e4b68; background: #102033; }
.screen-map .mode-switch button { color: #8faac6; }
.screen-map .mode-switch button[aria-pressed="true"] { background: #21405e; color: #e8f4ff; box-shadow: none; }
.screen-map .preset-btn { border-color: #2e4b68; background: #132539; color: #a8c0d9; }
.screen-map .preset-btn:hover, .screen-map .preset-btn[aria-pressed="true"] { border-color: #6ab6df; background: #21415f; color: #ecf6ff; }
.screen-map .map-chart { min-height: 250px; max-height: 315px; }
.map-chip { display: inline-flex; align-items: center; gap: 5px; padding: 5px 8px; border: 1px solid #314d68; border-radius: 5px; background: #182b3e; color: #c1d8ee; font: 11px ui-monospace, monospace; cursor: pointer; }
.map-chip i { width: 6px; height: 6px; border-radius: 50%; background: #67d6c0; }
.map-chip.warning i { background: #f0bc78; }
.map-chip.critical i { background: #f68c89; }
.map-chip:hover, .map-chip[aria-pressed="true"] { border-color: #71b8dc; background: #24415a; }
</style>
