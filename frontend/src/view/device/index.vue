<template>
  <section class="device-page" v-loading="busy" element-loading-text="正在读取设备" :aria-busy="busy" aria-label="设备列表">
    <header class="device-bar">
      <div class="bar-left">
        <template v-if="!busy && !error">
          <span class="count mono">{{ filtered.length }} 台设备</span>
          <button v-if="breachedDevices.length || onlyBreached" type="button" class="breach-filter"
            :aria-pressed="onlyBreached" @click="onlyBreached = !onlyBreached">
            {{ onlyBreached ? '清除越限筛选' : '只看越限 · ' + breachedDevices.length }}
          </button>
        </template>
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

        <el-select v-if="groups.length" v-model="selectedGroup" size="small" aria-label="按设备分组筛选" class="group-filter" placeholder="全部设备组">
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

    <WorkspaceState v-else-if="!busy && !filtered.length" :filtered="hasFilters" @action="clearFilters"
      :title="hasFilters ? '没有匹配的设备' : '当前账号暂无可查看的设备'" />
    <template v-else>
      <div v-if="displayMode === 'cards'" ref="cardScroll" class="cards-scroll">
        <div class="device-grid">
          <article
            v-for="(card, idx) in cards"
            :key="card.device.code"
            class="device-card"
            :data-status="card.status"
            :style="{ '--card-delay': Math.min(idx, 7) * 27 + 'ms' }"
          >
            <div class="card-head">
              <RouterLink class="device-entry" :to="'/device/' + encodeURIComponent(card.device.code)">
                <strong>{{ card.device.name }}</strong>
              </RouterLink>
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
                <RouterLink v-if="card.alert" class="quick-alert" :to="'/alerts/' + encodeURIComponent(card.alert.id)"
                  :title="card.alert.title">查看告警 <el-icon><ArrowRight /></el-icon></RouterLink>
                <el-icon v-else class="card-arrow" aria-hidden="true"><ArrowRight /></el-icon>
              </div>
            </footer>
          </article>
        </div>
      </div>

      <div v-else class="panel table-shell">
        <el-table class="device-table" height="100%" :data="tableDevices" row-key="code" empty-text="正在读取设备">
          <el-table-column label="设备" min-width="178">
            <template #default="{ row }: { row: Device }">
              <RouterLink class="table-name" :to="`/device/${encodeURIComponent(row.code)}`">
                <strong>{{ row.name }}</strong>
                <span class="mono muted">{{ row.code }}</span>
              </RouterLink>
            </template>
          </el-table-column>
          <el-table-column label="工段 / 设备组" min-width="120">
            <template #default="{ row }: { row: Device }">
              {{ row.area }}<small v-if="row.group">{{ row.group.name }}</small>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="94">
            <template #default="{ row }: { row: Device }">
              <span class="table-status"><i class="status-dot" :class="dotClass(row)" />{{ statusLabel(row) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="末次读数" min-width="204">
            <template #default="{ row }: { row: Device }">
              <div class="table-readings">
                <span v-for="m in row.metrics" :key="m.key">
                  <small>{{ m.name }}</small>
                  <b class="mono" :class="{ breached: isMetricBreached(m, row.latest[m.key]) }">
                    {{ formatValue(row.latest[m.key]) }} {{ m.unit }}
                  </b>
                </span>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="查看" width="108" align="right" fixed="right">
            <template #default="{ row }: { row: Device & { alert?: Alert } }">
              <div class="table-links">
                <RouterLink v-if="row.alert" class="section-link" :title="row.alert.title"
                  :to="'/alerts/' + encodeURIComponent(row.alert.id)">告警</RouterLink>
                <RouterLink v-if="deviceAllows(row, permission.telemetry)" class="section-link" :to="{ path: '/dataCenter', query: { code: row.code } }">趋势</RouterLink>
              </div>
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
import WorkspaceState from "../thesis/WorkspaceState.vue";
import { ArrowRight, Grid, Search, Tickets } from "@element-plus/icons-vue";
import { computed, onMounted, onUnmounted, ref, shallowReactive, watch } from "vue";
import type { EChartsOption } from "echarts";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { thresholdVisualMap } from "../../compoents/AsyncDataEcharts/thresholdVisualMap";
import AnimatedNumber from "../../compoents/motion/AnimatedNumber.vue";
import { deviceAllows, errorMessage, getAlerts, getDevices, getRecentTelemetry, hasPermission, pagePermission, permission } from "../../api/thesis";
import type { Alert, Device, Metric, Point } from "../../api/thesis";
import { formatValue, statusText } from "../thesis/format";
import { sampleLine } from "../thesis/sampleLine";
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
const historicalCodes = computed(() => new Set(alerts.value.map(item => item.deviceCode)));
const activeByDevice = computed(() => {
  const latest = new Map<string, Alert>();
  for (const alert of alerts.value) {
    if (alert.dispositionStatus === "resolved") continue;
    const prior = latest.get(alert.deviceCode);
    if (!prior || Date.parse(alert.occurredAt) > Date.parse(prior.occurredAt)) latest.set(alert.deviceCode, alert);
  }
  return latest;
});
function activeAlert(device: Device) {
  return deviceAllows(device, permission.alarms) ? activeByDevice.value.get(device.code) : undefined;
}
function statusLabel(device: Device) {
  return dotClass(device) === "past-breach" ? "曾越限" : statusText[device.status];
}
const onlyBreached = ref(false);
const hasFilters = computed(() => !!(keyword.value || selectedGroup.value || selectedArea.value || onlyBreached.value));
function clearFilters() {
  keyword.value = "";
  selectedGroup.value = "";
  selectedArea.value = "";
  onlyBreached.value = false;
}

const matched = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return devices.value.filter(
    (d) =>
      (!selectedArea.value || d.area === selectedArea.value) &&
      (!selectedGroup.value || d.group?.id === selectedGroup.value) &&
      (!kw || d.name.toLowerCase().includes(kw) || d.code.toLowerCase().includes(kw)),
  );
});
const breachedDevices = computed(() => matched.value.filter(d => d.status !== "normal"));
const filtered = computed(() => onlyBreached.value ? breachedDevices.value : matched.value);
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

const tableDevices = computed(() => displayDevices.value.map(device => ({ ...device, alert: activeAlert(device) })));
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
    statusLabel: statusLabel(device), alert: activeAlert(device),
  };
}));

let trendRequests: AbortController | undefined;
let refreshTimer: ReturnType<typeof setInterval> | undefined;
const twelveHours = 12 * 60 * 60 * 1000;

function dotClass(device: Device): string {
  if (device.status !== "normal") return device.status;
  return deviceAllows(device, permission.alarms) && historicalCodes.value.has(device.code) ? "past-breach" : "normal";
}

function readingText(value: number | undefined): string {
  return value !== undefined && Number.isFinite(value) ? formatValue(value) : "—";
}

function trendOption(points: Point[], metric: Metric, end: number, reduceMotion: boolean): EChartsOption | undefined {
  const { data: samples, samples: readings, symbols } = sampleLine(points, metric.key);
  if (!readings.length) return;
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
      connectNulls: false,
      ...symbols,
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
      hasPermission(permission.alarms) ? getAlerts(force).catch(() => [] as Alert[]) : [],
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
watch([selectedArea, selectedGroup, keyword, onlyBreached], () => { page.value = 1; });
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
  gap: 12px;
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
.count { font-size: 14px; font-weight: 600; color: var(--ink); }
.breach-filter { font: inherit; font-size: 13px; color: var(--status-critical); cursor: pointer; padding: 5px 8px; background: transparent; border: 0; border-radius: 6px; }
.breach-filter:hover, .breach-filter[aria-pressed="true"] { background: var(--danger-soft); }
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
  animation: equipment-arrive .45s var(--ease-out) var(--card-delay) backwards;
  transition: border-color .17s, box-shadow .17s, transform .17s var(--ease-out);
}
.device-card[data-status="warning"] { --card-status: var(--status-warning); }
.device-card[data-status="critical"] { --card-status: var(--status-critical); }
.device-card:is([data-status="critical"],[data-status="warning"]) {
  border-color: color-mix(in srgb, var(--card-status) 40%, var(--border));
  box-shadow: inset 3px 0 var(--card-status);
}
.device-card:hover, .device-card:focus-within {
  z-index: 1;
  border-color: var(--border-strong);
  box-shadow: var(--specular-card), 0 12px 26px rgba(20, 34, 50, 0.1);
  transform: translateY(-3px);
}
.device-entry { color: inherit; }
.device-entry::after { content: ""; position: absolute; inset: 0; z-index: 1; border-radius: var(--panel-radius); }
.quick-alert { white-space: nowrap; position: relative; z-index: 2; display: inline-flex; align-items: center; gap: 2px; color: var(--accent); font-size: 12px; }
.quick-alert:hover { text-decoration: underline; }
.device-entry:focus-visible::after { outline: 2px solid var(--accent); outline-offset: 1px; }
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
.device-card:hover .equipment-art, .device-card:focus-within .equipment-art { transform: translateY(-2px) scale(1.06); }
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
.device-card:hover .card-arrow, .device-card:focus-within .card-arrow { transform: translateX(3px); }

@keyframes equipment-arrive {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}
@container (max-width: 990px) { .device-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@container (max-width: 730px) { .device-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container (max-width: 490px) { .device-grid { grid-template-columns: minmax(0, 1fr); } }

.table-shell { flex: 1; min-height: 0; padding: 0; overflow: hidden; }
.device-table { height: 100%; }
.table-name { display: inline-grid; gap: 2px; color: var(--ink); }
.table-name strong { font-weight: 600; }
.table-name:hover strong { color: var(--accent); }
.device-table small, .table-name .muted { display: block; color: var(--muted); font-size: 12px; }
.table-status, .table-links { display: inline-flex; align-items: center; gap: 7px; }
.table-links { gap: 12px; }
.table-readings { display: grid; grid-template-columns: repeat(auto-fit, minmax(100px, 1fr)); gap: 4px 12px; }
.table-readings b { font-weight: 560; white-space: nowrap; }
.table-readings .breached { color: var(--status-critical); font-weight: 600; }
@media (max-width: 620px) {
  .bar-controls { width: 100%; min-width: 0; }
  .stage-switch { max-width: 100%; overflow-x: auto; }
  .stage-switch button { white-space: nowrap; }
  .group-filter, .search-input { flex: 1 1 110px; min-width: 0; }
}
</style>
