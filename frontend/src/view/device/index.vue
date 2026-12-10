<template>
  <section class="device-page" v-loading="busy" aria-label="设备列表">
    <header class="device-bar">
      <div class="bar-left">
        <span v-if="!busy && !error" class="count mono">{{ filtered.length }} 台设备</span>
      </div>

      <div class="bar-controls">
        <div class="stage-switch" role="group" aria-label="按工段筛选">
          <button
            v-for="tab in areaTabs"
            :key="tab.value"
            type="button"
            :aria-pressed="selectedArea === tab.value"
            @click="selectedArea = tab.value"
          >
            {{ tab.label }}
          </button>
        </div>

        <el-select v-if="groups.length" v-model="selectedGroup" size="small" aria-label="按设备分组筛选" class="group-filter">
          <el-option label="全部设备组" value="" />
          <el-option v-for="group in groups" :key="group.id" :label="group.name" :value="group.id" />
        </el-select>
        <el-input
          v-model="keyword"
          clearable
          size="small"
          class="search-input"
          placeholder="搜索设备"
          aria-label="搜索设备名称或编号"
          :prefix-icon="Search"
        />

        <div class="view-toggle" role="group" aria-label="切换视图">
          <button type="button" :aria-pressed="displayMode === 'cards'" aria-label="卡片视图" @click="displayMode = 'cards'">
            <el-icon><Grid /></el-icon>
          </button>
          <button type="button" :aria-pressed="displayMode === 'table'" aria-label="列表视图" @click="displayMode = 'table'">
            <el-icon><Tickets /></el-icon>
          </button>
        </div>
      </div>
    </header>

    <div v-if="error" class="device-error">
      <el-alert :title="error" type="error" :closable="false" show-icon />
      <el-button @click="load(true)">重试</el-button>
    </div>

    <template v-else>
      <div v-if="displayMode === 'cards'" ref="cardScroll" class="cards-scroll">
        <el-empty v-if="!filtered.length" description="暂无匹配设备" :image-size="68" />
        <div v-else class="device-grid">
          <RouterLink
            v-for="(card, idx) in cards"
            :key="card.device.code"
            :to="{ path: '/device/' + encodeURIComponent(card.device.code) }"
            class="device-card"
            :data-status="card.status"
            :style="{ '--card-delay': Math.min(idx, 7) * 27 + 'ms' }"
          >
            <div class="card-head">
              <strong>{{ card.device.name }}</strong>
              <span class="status-marker">
                <span class="status-dot" :class="card.status" aria-hidden="true" />
                {{ card.statusLabel }}
              </span>
            </div>

            <div class="card-reading">
              <div>
                <span v-if="card.metric" class="hero-label">{{ card.metric.name }}</span>
                <div class="hero-value mono" :class="{ breached: card.breached }">
                  <AnimatedNumber v-if="card.reading !== undefined" :value="card.reading" :decimals="1" />
                  <span v-else>—</span>
                  <small v-if="card.metric">{{ card.metric.unit }}</small>
                </div>
              </div>
              <div v-if="card.image" class="equipment-art" :class="'equipment-art--' + card.image" aria-hidden="true">
                <div class="equipment-image" />
              </div>
            </div>

            <div v-if="card.metric && deviceAllows(card.device, permission.telemetry)" class="card-trend">
              <div class="trend-caption">
                <span title="截至末次采样的 12 小时">12 小时趋势</span>
                <span v-if="card.metric.threshold !== undefined && card.trend" class="threshold-key">阈值 {{ formatValue(card.metric.threshold) }}</span>
              </div>
              <div class="trend-plot">
                <ChartCanvas
                  v-if="card.trend"
                  :option="card.trend"
                  :label="card.metric.name + '的历史趋势'"
                />
                <span v-else class="trend-placeholder">{{ card.trend === null ? '暂无采样' : '读取中…' }}</span>
              </div>
            </div>

            <footer class="card-foot">
              <div v-if="card.secondary" class="sub-metric">
                <span>{{ card.secondary.name }}</span>
                <b class="mono">{{ readingText(card.device.latest[card.secondary.key]) }} {{ card.secondary.unit }}</b>
              </div>
              <div class="card-link">
                <span class="mono">{{ card.device.code }}</span><span v-if="card.device.group">{{ card.device.group.name }}</span>
                <el-icon class="card-arrow" aria-hidden="true"><ArrowRight /></el-icon>
              </div>
            </footer>
          </RouterLink>
        </div>
      </div>

      <div v-else class="panel table-shell">
        <el-table class="device-table" height="100%" :data="displayDevices" row-key="code" empty-text="暂无匹配设备">
          <el-table-column label="设备" min-width="200">
            <template #default="{ row }: { row: Device }">
              <RouterLink class="table-name" :to="`/device/${encodeURIComponent(row.code)}`">
                <span class="status-dot" :class="dotClass(row)" />
                <strong>{{ row.name }}</strong>
                <span class="mono muted">{{ row.code }}</span>
              </RouterLink>
            </template>
          </el-table-column>
          <el-table-column prop="area" label="工段" width="120" />
          <el-table-column prop="group.name" label="设备组" width="120" />
          <el-table-column label="读数" min-width="220">
            <template #default="{ row }: { row: Device }">
              <div class="table-readings mono">
                <span
                  v-for="m in row.metrics"
                  :key="m.key"
                  :class="{ breached: isMetricBreached(m, row.latest[m.key]) }"
                >
                  {{ formatValue(row.latest[m.key]) }} {{ m.unit }}
                </span>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="" width="110" align="right">
            <template #default="{ row }: { row: Device }">
              <RouterLink v-if="deviceAllows(row, permission.telemetry)" class="section-link" :to="{ path: '/dataCenter', query: { code: row.code } }">趋势</RouterLink>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <nav v-if="!busy && pageCount > 1" class="device-pager" aria-label="设备分页">
        <span class="page-range" aria-live="polite">
          第 {{ pageStart + 1 }}–{{ pageStart + pageDevices.length }} 台，共 {{ filtered.length }} 台
        </span>
        <el-pagination
          v-model:current-page="page"
          :page-size="pageSize"
          :total="filtered.length"
          :pager-count="5"
          background
          layout="prev, pager, next"
        />
      </nav>
    </template>
  </section>
</template>

<script setup lang="ts">
import { ArrowRight, Grid, Search, Tickets } from "@element-plus/icons-vue";
import { computed, onMounted, onUnmounted, ref, shallowReactive, watch } from "vue";
import type { EChartsOption } from "echarts";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { thresholdVisualMap } from "../../compoents/AsyncDataEcharts/thresholdVisualMap";
import AnimatedNumber from "../../compoents/motion/AnimatedNumber.vue";
import { deviceAllows, errorMessage, getAlerts, getDevices, getRecentTelemetry, pagePermission, permission } from "../../api/thesis";
import type { Alert, Device, Metric, Point } from "../../api/thesis";
import { formatValue, statusText } from "../thesis/format";
import { isMetricBreached } from "../thesis/metrics";

const areaTabs = [
  { value: "", label: "全部" },
  { value: "板坯加热", label: "加热" },
  { value: "烟气系统", label: "烟气" },
  { value: "轧制输送", label: "轧制" },
  { value: "层流冷却", label: "冷却" },
] as const;

const selectedArea = ref("");
const selectedGroup = ref("");
const keyword = ref("");
const displayMode = ref<"cards" | "table">("cards");
const devices = ref<Device[]>([]);
const alerts = ref<Alert[]>([]);
const busy = ref(false);
const error = ref("");
const pageSize = 8;
const page = ref(1);
const cardScroll = ref<HTMLElement>();

const groups = computed(() => [...new Map(devices.value.flatMap(d => d.group ? [[d.group.id, d.group] as const] : [])).values()]);
const alertCodes = computed(() => new Set(alerts.value.map((a) => a.deviceCode)));
const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return devices.value.filter(
    (d) =>
      (!selectedArea.value || d.area === selectedArea.value) &&
      (!selectedGroup.value || d.group?.id === selectedGroup.value) &&
      (!kw || d.name.toLowerCase().includes(kw) || d.code.toLowerCase().includes(kw)),
  );
});
const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)));
const pageStart = computed(() => (Math.min(page.value, pageCount.value) - 1) * pageSize);
const pageDevices = computed(() => filtered.value.slice(pageStart.value, pageStart.value + pageSize));

const equipmentImages: Record<string, string> = {
  "步进梁加热炉": "furnace",
  "烟气引风机": "fan",
  "辊道": "rollers",
  "粗轧机": "roughing",
  "精轧机": "finishing",
  "供水泵": "pump",
  "除鳞泵": "pump",
  "液压站": "pump",
};

const trends = shallowReactive<Partial<Record<string, EChartsOption | null>>>({});
const latestPoints = shallowReactive<Partial<Record<string, Point>>>({});
const loadedAt = new Map<string, string>();
const displayDevices = computed(() => pageDevices.value.map((device) => {
  const point = latestPoints[device.code];
  if (!point || !deviceAllows(device, permission.telemetry) || Date.parse(point.time) < Date.parse(device.updatedAt)) return device;
  return { ...device, updatedAt: point.time, latest: point.values };
}));

const cards = computed(() => displayDevices.value.map((device) => {
  const [metric, secondary] = device.metrics;
  const value = metric ? device.latest[metric.key] : undefined;
  const status = dotClass(device);
  return {
    device, metric, secondary, status,
    trend: deviceAllows(device, permission.telemetry) ? trends[device.code] : null,
    image: equipmentImages[device.type],
    reading: Number.isFinite(value) ? value : undefined,
    breached: !!metric && isMetricBreached(metric, value),
    statusLabel: status === "past-breach" ? "曾越限" : statusText[device.status],
  };
}));

let trendRequests: AbortController | undefined;
let refreshTimer: ReturnType<typeof setInterval> | undefined;
const twelveHours = 12 * 60 * 60 * 1000;

function dotClass(device: Device): string {
  if (device.status !== "normal") return device.status;
  return alertCodes.value.has(device.code) ? "past-breach" : "normal";
}

function readingText(value: number | undefined): string {
  return value !== undefined && Number.isFinite(value) ? formatValue(value) : "—";
}

function trendOption(points: Point[], metric: Metric, end: number, reduceMotion: boolean): EChartsOption | undefined {
  const samples: [number, number | "-"][] = points
    .map(({ time, values }): [number, number | "-"] => [
      Date.parse(time), Number.isFinite(values[metric.key]) ? values[metric.key] : "-",
    ])
    .filter(([time]) => Number.isFinite(time));
  const readings = samples.filter((sample): sample is [number, number] => sample[1] !== "-");
  if (readings.length < 2) return;
  const last = readings[readings.length - 1];
  const colors = { normal: "#47769a", breached: "#b84948" };
  const lastColor = isMetricBreached(metric, last[1]) ? colors.breached : colors.normal;
  const values = readings.map(([, value]) => value);
  if (metric.threshold !== undefined) values.push(metric.threshold);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max((max - min) * .18, Math.abs(max) * .0005, .01);
  const visualMap = metric.threshold === undefined ? undefined :
    thresholdVisualMap(metric.threshold, { min, max }, metric.direction, colors);

  return {
    color: [colors.normal],
    visualMap,
    animation: !reduceMotion,
    animationDuration: 525,
    animationEasing: "cubicInOut",
    grid: { left: 3, right: 5, bottom: 5, top: 5 },
    xAxis: { type: "time", show: false, min: end - twelveHours, max: end },
    yAxis: { type: "value", show: false, min: min - pad, max: max + pad },
    series: [{
      type: "line",
      data: samples,
      showSymbol: false,
      silent: true,
      lineStyle: { width: 1.6 },
      areaStyle: { opacity: .085 },
      markPoint: {
        symbol: "circle", symbolSize: 5,
        data: [{ name: "末次采样", coord: last }],
        itemStyle: { color: lastColor },
        label: { show: false },
      },
      markLine: metric.threshold === undefined ? undefined : {
        silent: true,
        symbol: "none",
        label: { show: false },
        lineStyle: { color: "#b58242", type: "dashed", opacity: .7 },
        data: [{ yAxis: metric.threshold }],
      },
    }],
  };
}

async function loadRecent(list: Device[]) {
  trendRequests?.abort();
  const request = new AbortController();
  trendRequests = request;
  const { signal } = request;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  await Promise.all(list.map(async (device) => {
    if (loadedAt.get(device.code) === device.updatedAt) return;
    if (!deviceAllows(device, permission.telemetry)) return;
    try {
      const points = await getRecentTelemetry(device.code, "ledger", signal);
      if (signal.aborted) return;
      const latest = points[points.length - 1];
      const metric = device.metrics[0];
      if (latest) {
        latestPoints[device.code] = latest;
        const end = Date.parse(latest.time);
        const window = points.filter(point => Date.parse(point.time) >= end - twelveHours);
        trends[device.code] = metric ? trendOption(window, metric, end, reduceMotion) ?? null : null;
      }
      loadedAt.set(device.code, device.updatedAt);
    } catch {
      if (!signal.aborted) trends[device.code] = null;
    }
  }));
}

let refreshing = false;
async function load(force = false, background = false) {
  if (refreshing) return;
  refreshing = true;
  if (!background) {
    busy.value = true;
    error.value = "";
  }
  try {
    const [devList, alertList] = await Promise.all([
      getDevices(force).then((items) => items.filter((item) => deviceAllows(item, pagePermission("/device")))),
      getAlerts(force).catch(() => [] as Alert[]),
    ]);
    devices.value = devList;
    alerts.value = alertList;
    error.value = "";
  } catch (cause) {
    if (!background) error.value = errorMessage(cause);
  } finally {
    refreshing = false;
    if (!background) busy.value = false;
  }
}
watch([selectedArea, selectedGroup, keyword], () => { page.value = 1; });
watch(pageCount, (count) => { page.value = Math.min(page.value, count); });
watch(page, () => cardScroll.value?.scrollTo({ top: 0 }));
watch(pageDevices, list => { void loadRecent(list); });
onMounted(() => {
  void load(true);
  refreshTimer = setInterval(() => {
    if (!document.hidden) void load(true, true);
  }, 30_000);
});
onUnmounted(() => {
  clearInterval(refreshTimer);
  trendRequests?.abort();
});
</script>

<style scoped>
.group-filter { width: 132px; }
.device-page {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  gap: 20px;
}
.device-bar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}
.bar-left { display: flex; align-items: baseline; gap: 10px; }
.count { font-size: 13px; color: var(--muted); }
.device-pager {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 9px 4px 0;
  border-top: 1px solid var(--border);
}
.page-range { color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }

.bar-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.stage-switch {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface);
}
.stage-switch button {
  min-height: 30px;
  padding: 4px 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color .15s, color .15s;
}
.stage-switch button[aria-pressed="true"] { background: var(--accent-soft); color: var(--accent); font-weight: 620; }
.search-input { width: 150px; }
.view-toggle { display: inline-flex; gap: 2px; padding: 3px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); }
.view-toggle button {
  display: inline-grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
.view-toggle button[aria-pressed="true"] { background: var(--accent-soft); color: var(--accent); }

.device-error { display: grid; gap: 10px; justify-items: start; }
.cards-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 5px 4px 12px; container-type: inline-size; }
.device-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 15px; }

.device-card {
  --card-status: var(--accent);
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 9px;
  min-width: 0;
  padding: 14px 15px 12px;
  border: 1px solid var(--border);
  border-radius: var(--panel-radius);
  background: var(--surface);
  box-shadow: var(--specular-card), var(--elevation);
  animation: equipment-arrive .45s var(--ease-out) var(--card-delay) backwards;
  transition: border-color .17s, box-shadow .17s, transform .17s var(--ease-out);
}
.device-card[data-status="warning"] { --card-status: var(--status-warning); }
.device-card[data-status="critical"] { --card-status: var(--status-critical); }
.device-card:hover, .device-card:focus-visible {
  z-index: 1;
  border-color: var(--border-strong);
  box-shadow: var(--specular-card), 0 12px 26px rgba(20, 34, 50, 0.1);
  transform: translateY(-3px);
}
.device-card:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 7px; min-width: 0; }
.card-head strong { font-size: 14px; font-weight: 660; color: var(--ink); letter-spacing: -.01em; }
.status-marker {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 5px;
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--surface-raised);
  color: var(--muted);
  font-size: 11px;
  line-height: 16px;
}
.device-card[data-status="warning"] .status-marker {
  background: var(--heat-soft);
  color: var(--heat);
}
.device-card[data-status="critical"] .status-marker {
  background: var(--danger-soft);
  color: var(--status-critical);
}
.status-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--status-normal); }
.status-dot.past-breach { background: var(--surface); border: 1.5px solid var(--status-warning); }
.status-dot.warning { background: var(--status-warning); }
.status-dot.critical { background: var(--status-critical); }

.card-reading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
  min-height: 77px;
  margin: 0 -1px;
  padding: 0 9px 0 10px;
  border-radius: 8px;
  background: linear-gradient(104deg, var(--surface-raised) 5%, var(--inset));
  overflow: hidden;
}
.hero-label { display: block; margin-bottom: 5px; color: var(--muted); font-size: 11px; }
.hero-value { color: var(--ink); font-size: clamp(19px, 1.95vw, 28px); font-weight: 650; line-height: 1.15; letter-spacing: -.04em; white-space: nowrap; }
.hero-value.breached { color: var(--status-critical); }
.hero-value small { margin-left: 4px; color: var(--muted); font-size: 11px; font-weight: 500; letter-spacing: 0; }
.equipment-art { position: relative; width: clamp(64px, 39%, 124px); aspect-ratio: 1.3; flex: none; transition: transform .28s var(--ease-out); }
.equipment-image { position: absolute; inset: 0; background: url("/equipment-sheet.webp") no-repeat; background-size: 300% 260%; mask-image: linear-gradient(90deg, transparent, #000 9%, #000 94%, transparent); }
.equipment-art--furnace .equipment-image { background-position: 0 8%; }
.equipment-art--fan .equipment-image { background-position: 50% 8%; }
.equipment-art--rollers .equipment-image { background-position: 100% 8%; }
.equipment-art--roughing .equipment-image { background-position: 0 91%; }
.equipment-art--finishing .equipment-image { background-position: 50% 91%; }
.equipment-art--pump .equipment-image { background-position: 100% 91%; }
.device-card:hover .equipment-art, .device-card:focus-visible .equipment-art { transform: translateY(-2px) scale(1.06); }
.trend-caption { display: flex; justify-content: space-between; padding-inline: 1px; color: var(--muted); font-size: 10px; }
.threshold-key { display: inline-flex; align-items: center; gap: 4px; }
.threshold-key::before { content: ""; width: 10px; border-top: 1px dashed #b58242; }
.trend-plot { height: 36px; }
.trend-placeholder { display: grid; height: 100%; place-items: center; color: var(--muted); font-size: 11px; }
.card-foot { margin-top: auto; border-top: 1px solid var(--border); padding-top: 6px; }
.sub-metric, .card-link { display: flex; justify-content: space-between; align-items: center; gap: 5px; color: var(--muted); font-size: 11.5px; }
.sub-metric b { font-weight: 560; color: var(--ink); }
.card-link { margin-top: 5px; font-size: 10.5px; }
.card-arrow { font-size: 13px; color: var(--accent); transition: transform .14s var(--ease-out); }
.device-card:hover .card-arrow, .device-card:focus-visible .card-arrow { transform: translateX(3px); }

@keyframes equipment-arrive {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}
@container (max-width: 990px) { .device-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@container (max-width: 730px) { .device-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container (max-width: 490px) { .device-grid { grid-template-columns: minmax(0, 1fr); } }

.table-shell { flex: 1; min-height: 0; padding: 0; overflow: hidden; }
.device-table { height: 100%; }
.table-name { display: inline-flex; align-items: center; gap: 10px; }
.table-name strong { font-weight: 600; color: var(--ink); }
.table-name:hover strong { color: var(--accent); }
.table-readings { display: flex; gap: 18px; font-size: 13px; color: var(--ink); }
.table-readings .breached { color: var(--status-critical); font-weight: 600; }
</style>
