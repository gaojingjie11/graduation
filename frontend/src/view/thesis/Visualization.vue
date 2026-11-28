<template>
  <main class="board">
    <header class="board-header">
      <RouterLink class="identity" to="/homePage" aria-label="返回工作台">
        <img src="/industrial-mark.svg" alt="" width="35" height="35" />
        <h1>{{ overview?.workshop || "热轧一线" }}生产监测</h1>
      </RouterLink>
      <div class="header-actions">
        <RouterLink class="board-action back-action" to="/homePage" aria-label="返回工作台">
          <el-icon><Back /></el-icon><span>工作台</span>
        </RouterLink>
        <RouterLink class="board-action" to="/replay" aria-label="打开时空回放剧场">
          <el-icon><VideoPlay /></el-icon><span>时空回放</span>
        </RouterLink>
        <button v-if="visibleDevices.length > 1" type="button" class="board-action" :aria-pressed="autoTour" @click="toggleAutoTour">
          <el-icon><component :is="autoTour ? VideoPause : VideoPlay" /></el-icon>{{ autoTour ? "暂停巡检" : "自动巡检" }}
        </button>
        <button type="button" class="board-action primary" @click="toggleFullScreen">
          <el-icon><FullScreen /></el-icon>{{ fullscreen ? "退出全屏" : "全屏" }}
        </button>
      </div>
    </header>

    <p v-if="fullscreenError" class="notice" role="status">{{ fullscreenError }}</p>
    <p v-if="loading" class="notice" role="status">正在加载产线数据…</p>
    <div v-else-if="overviewError" class="notice" role="alert">
      {{ overviewError }} <button class="board-action" type="button" @click="loadOverview(true)">重试</button>
    </div>

    <template v-if="overview">
      <div class="replay-meta">
        <span>监测区间</span>
        <span class="time-window">
          <time :datetime="overview.start">{{ formatDate(overview.start) }}</time>
          <span aria-hidden="true">—</span>
          <time :datetime="overview.end">{{ formatDate(overview.end) }}</time>
        </span>
        <span class="time-zone">UTC+8</span>
      </div>
      <dl class="kpis" aria-label="监测指标">
        <div v-for="item in kpis" :key="item.label" class="kpi" :class="item.color">
          <dt><el-icon><component :is="item.icon" /></el-icon>{{ item.label }}</dt>
          <dd><strong><AnimatedNumber :value="item.value" /></strong><small>{{ item.unit }}</small></dd>
        </div>
      </dl>

      <div class="view-bar">
        <div class="view-controls" role="group" aria-label="大屏视图">
          <button v-for="item in views" :key="item.id" type="button" :aria-pressed="view === item.id" @click="view = item.id">
            {{ item.label }}
            <span v-if="item.id === 'alarms'" class="view-count">{{ overview.alertCount }}</span>
          </button>
        </div>
        <span v-if="selectedDevice" class="active-scope">
          <i class="status" :class="selectedDevice.status" aria-hidden="true" />
          {{ selectedDevice.name }}
        </span>
      </div>

      <div class="board-grid" :class="{ 'wide-overview': wideLayout && showMap && !mapFocus, 'device-view': view === 'devices' }">
        <section v-if="showDevices" class="panel devices-panel" aria-labelledby="devices-title">
          <div class="panel-head">
            <div><h2 id="devices-title">监测设备</h2><p>{{ visibleDevices.length }} 台授权设备</p></div>
            <select aria-label="工段筛选" :value="selectedArea" @change="selectArea(($event.target as HTMLSelectElement).value)">
              <option value="">全部工段</option>
              <option v-for="area in areas" :key="area">{{ area }}</option>
            </select>
          </div>
          <div class="device-list" tabindex="0" aria-label="设备采样列表">
            <button v-for="device in visibleDevices" :key="device.code" type="button" class="device-row"
              :aria-pressed="selectedCode === device.code"
              @click="view === 'devices' ? openDeviceTrend(device.code) : selectDevice(device.code)">
              <div class="device-row-top">
                <strong>{{ device.name }}</strong>
                <small class="status" :class="device.status"><i />{{ statusText[device.status] }}</small>
              </div>
              <div class="device-row-bottom">
                <code>{{ device.code }}</code>
                <span class="device-reading mono">{{ devicePrimaryReading(device) }}</span>
              </div>
            </button>
            <p v-if="!visibleDevices.length" class="empty">当前账号没有可查看的设备。</p>
          </div>
        </section>

        <section v-if="showMap" class="panel map-panel" aria-labelledby="map-title">
          <div class="panel-head">
            <div><h2 id="map-title">三维产线</h2><p>{{ selectedArea || overview.workshop }} · {{ visibleDevices.length }} 台设备</p></div>
            <button v-if="wideLayout" type="button" class="board-action" :aria-pressed="mapFocus" @click="mapFocus = !mapFocus">{{ mapFocus ? "恢复分栏" : "展开产线" }}</button>
            <button v-if="!wideLayout && selectedDevice" class="board-action" type="button" @click="view = 'trend'">
              <el-icon><TrendCharts /></el-icon>查看趋势
            </button>
          </div>
          <div class="map-scroll">
            <WorkshopMap :devices="visibleDevices" :alerts="overview.alerts" screen :selected-code="selectedCode" @select="selectDevice" />
          </div>
          <div class="map-footer" aria-label="设备状态图例">
            <span v-for="state in states" :key="state" class="status" :class="state"><i />{{ statusText[state] }}</span>
          </div>
        </section>

        <section v-if="showTrend" class="panel trend-panel" aria-labelledby="trend-title">
          <div class="panel-head">
            <div><h2 id="trend-title">设备趋势</h2><p v-if="selectedDevice">{{ selectedDevice.name }} · <code>{{ selectedDevice.code }}</code></p></div>
            <RouterLink v-if="selectedDevice" class="detail-link" :to="`/device/${encodeURIComponent(selectedCode)}`">
              孪生档案 <el-icon><ArrowRight /></el-icon>
            </RouterLink>
          </div>
          <div v-if="selectedDevice" class="trend-body">
            <div class="trend-main">
              <div class="reading">
                <p>末次读数</p><strong>{{ latestReading }}</strong><small>{{ selectedMetric?.unit }}</small>
              </div>
              <div class="trend-selectors">
                <select v-if="view === 'trend'" aria-label="趋势设备" :value="selectedCode" @change="selectDevice(($event.target as HTMLSelectElement).value)">
                  <option v-for="device in overview.devices" :key="device.code" :value="device.code">{{ device.name }}</option>
                </select>
                <select v-model="metricKey" aria-label="趋势指标">
                  <option v-for="metric in selectedDevice.metrics" :key="metric.key" :value="metric.key">{{ metric.name }}</option>
                </select>
              </div>
            </div>

            <div class="trend-toolbar">
              <div class="range-controls" role="group" aria-label="趋势时间范围">
                <button v-for="range in ranges" :key="range.hours" type="button" :aria-pressed="hours === range.hours" @click="hours = range.hours">
                  {{ range.label }}
                </button>
              </div>
              <span v-if="autoTour" class="tour-indicator" role="status">自动巡检中</span>
            </div>

            <div class="chart-frame" :aria-busy="trendLoading">
              <p v-if="trendLoading" class="empty" role="status">正在读取采样点…</p>
              <p v-else-if="trendError" class="empty" role="alert">{{ trendError }} <button class="inline-action" type="button" @click="trendRetry++">重试</button></p>
              <p v-else-if="!trendData.length" class="empty">所选时段没有采样。</p>
              <ChartCanvas v-else class="trend-chart" :option="chartOption" :label="`${selectedDevice.name} ${selectedMetric?.name}趋势`" fixed-palette />
            </div>
            <dl v-if="trendStats" class="trend-stats">
              <div><dt>最低</dt><dd>{{ formatValue(trendStats.min) }}</dd></div>
              <div><dt>最高</dt><dd>{{ formatValue(trendStats.max) }}</dd></div>
              <div><dt>平均</dt><dd>{{ formatValue(trendStats.avg) }}</dd></div>
              <div v-if="selectedMetric?.threshold !== undefined"><dt>阈值</dt><dd>{{ formatValue(selectedMetric.threshold) }}</dd></div>
            </dl>
            <div v-if="trendWindow" class="trend-foot">
              <span><time :datetime="trendWindow.from">{{ formatDate(trendWindow.from).slice(5) }}</time> — <time :datetime="trendWindow.to">{{ formatDate(trendWindow.to).slice(5) }}</time></span>
              <span>{{ formatValue(trendData.length) }} 个采样点</span>
            </div>
          </div>
          <p v-else class="empty">请选择设备。</p>
        </section>

        <section v-if="view === 'alarms'" class="panel alarm-panel" aria-labelledby="alarms-title">
          <div class="panel-head">
            <div><h2 id="alarms-title">历史告警</h2><p>{{ overview.alertCount }} 条记录</p></div>
            <RouterLink class="detail-link" to="/alerts">全部告警 <el-icon><ArrowRight /></el-icon></RouterLink>
          </div>
          <div v-if="overview.alerts.length" class="alarm-table" tabindex="0" aria-label="历史告警记录">
            <table>
              <thead>
                <tr><th scope="col">发生时间</th><th scope="col">级别</th><th scope="col">设备</th><th scope="col">告警</th><th scope="col">触发读数</th><th scope="col">阈值</th><th scope="col">操作</th></tr>
              </thead>
              <tbody>
                <tr v-for="alarm in overview.alerts" :key="alarm.id">
                  <td><time :datetime="alarm.occurredAt">{{ formatDate(alarm.occurredAt) }}</time></td>
                  <td><span class="status" :class="alarm.severity"><i />{{ statusText[alarm.severity] }}</span></td>
                  <td><code>{{ alarm.deviceCode }}</code></td>
                  <td><RouterLink class="detail-link" :to="`/alerts/${alarm.id}`">{{ alarm.title }}</RouterLink></td>
                  <td class="mono">{{ formatValue(alarm.value) }} {{ alarm.unit }}</td>
                  <td class="mono">{{ formatValue(alarm.threshold) }} {{ alarm.unit }}</td>
                  <td><button class="inline-action" type="button" @click="openDeviceTrend(alarm.deviceCode, alarm.metric)">查看设备趋势</button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="empty">当前授权范围内没有历史告警。</p>
        </section>
      </div>
    </template>
  </main>
</template>

<script setup lang="ts">
import { ArrowRight, Back, Bell, Cpu, DataLine, FullScreen, TrendCharts, VideoPause, VideoPlay, Warning } from "@element-plus/icons-vue";
import type { EChartsOption } from "echarts";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { errorMessage, getHistory, getOverview } from "../../api/thesis";
import type { Device, DeviceStatus, Overview, Point } from "../../api/thesis";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { thresholdVisualMap } from "../../compoents/AsyncDataEcharts/thresholdVisualMap";
import AnimatedNumber from "../../compoents/motion/AnimatedNumber.vue";
import WorkshopMap from "../homePage/WorkshopMap.vue";
import { formatDate, formatTick, formatValue, statusText } from "./format";
import { isUpperBoundMetric } from "./metrics";

const states: DeviceStatus[] = ["normal", "warning", "critical"];
const ranges = [{ label: "24 小时", hours: 24 }, { label: "3 天", hours: 72 }, { label: "7 天", hours: 168 }];
const views = [
  { id: "overview", label: "产线总览" },
  { id: "trend", label: "设备趋势" },
  { id: "devices", label: "设备列表" },
  { id: "alarms", label: "历史告警" },
] as const;
const view = ref<(typeof views)[number]["id"]>("overview");
const desktopMedia = window.matchMedia("(min-width: 1100px)");
const wideLayout = ref(desktopMedia.matches);
const mapFocus = ref(false);
const showMap = computed(() => view.value === "overview");
const showDevices = computed(() => view.value === "devices" || (showMap.value && wideLayout.value && !mapFocus.value));
const showTrend = computed(() => view.value === "trend" || (showMap.value && wideLayout.value && !mapFocus.value));
const overview = ref<Overview>();
const loading = ref(true);
const overviewError = ref("");
const selectedArea = ref("");
const selectedCode = ref("");
const metricKey = ref("");
const hours = ref(24);
const points = ref<Point[]>([]);
const trendLoading = ref(false);
const trendError = ref("");
const trendRetry = ref(0);
const fullscreen = ref(false);
const fullscreenError = ref("");
const autoTour = ref(false);
let tourTimer: ReturnType<typeof setInterval> | undefined;
const areas = computed(() => [...new Set(overview.value?.devices.map((device) => device.area))]);
const visibleDevices = computed(() => (overview.value?.devices ?? []).filter((device) =>
  !selectedArea.value || device.area === selectedArea.value));
const selectedDevice = computed(() => overview.value?.devices.find((device) => device.code === selectedCode.value));
const selectedMetric = computed(() => selectedDevice.value?.metrics.find((metric) => metric.key === metricKey.value));
const latestReading = computed(() => {
  const value = selectedDevice.value?.latest[metricKey.value];
  return value === undefined ? "—" : formatValue(value);
});
const trendWindow = computed(() => {
  if (!overview.value) return undefined;
  const to = overview.value.end;
  const start = Date.parse(overview.value.start);
  const from = Math.max(start, Date.parse(to) - hours.value * 3_600_000);
  if (!Number.isFinite(from)) return undefined;
  return { from: new Date(from).toISOString(), to };
});
const kpis = computed(() => {
  const data = overview.value;
  if (!data) return [];
  return [
    { label: "监测设备", value: data.deviceCount, unit: "台", icon: Cpu, color: "neutral" },
    { label: "末次采样异常", value: data.deviceCount - data.normalCount, unit: "台", icon: Warning, color: "amber" },
    { label: "设备采样", value: data.sampleCount, unit: "个点", icon: DataLine, color: "sapphire" },
    { label: "历史告警", value: data.alertCount, unit: "条", icon: Bell, color: "rose" },
  ];
});

function stopAutoTour() {
  autoTour.value = false;
  if (tourTimer) {
    clearInterval(tourTimer);
    tourTimer = undefined;
  }
}

function toggleAutoTour() {
  if (autoTour.value) {
    stopAutoTour();
    return;
  }
  const list = visibleDevices.value;
  if (list.length < 2) return;
  autoTour.value = true;
  tourTimer = setInterval(() => {
    const items = visibleDevices.value;
    if (items.length < 2) {
      stopAutoTour();
      return;
    }
    const index = items.findIndex((item) => item.code === selectedCode.value);
    const next = items[(index + 1) % items.length];
    if (next) {
      selectedCode.value = next.code;
      metricKey.value = next.metrics[0]?.key ?? "";
    }
  }, 4500);
}

function selectDevice(code: string) {
  stopAutoTour();
  const device = overview.value?.devices.find((item) => item.code === code);
  if (!device || selectedCode.value === code) return;
  if (selectedArea.value && selectedArea.value !== device.area) selectedArea.value = device.area;
  selectedCode.value = code;
  metricKey.value = device.metrics[0]?.key ?? "";
}

function selectArea(area: string) {
  selectedArea.value = area;
  if (visibleDevices.value.some((device) => device.code === selectedCode.value)) return;
  const first = visibleDevices.value[0];
  if (first) selectDevice(first.code);
}

async function loadOverview(force = false) {
  loading.value = true;
  overviewError.value = "";
  try {
    overview.value = await getOverview(force);
    const first = overview.value.devices[0];
    if (first) selectDevice(first.code);
  } catch (error) {
    overviewError.value = errorMessage(error);
  } finally {
    loading.value = false;
  }
}

watch([selectedCode, trendWindow, trendRetry], async ([code, window, retryCount], [previousCode, previousWindow, previousRetry], onCleanup) => {
  if (!code || !window) return;
  const controller = new AbortController();
  const { signal } = controller;
  onCleanup(() => controller.abort());
  const force = retryCount !== previousRetry && code === previousCode && window === previousWindow;
  points.value = [];
  trendError.value = "";
  trendLoading.value = true;
  try {
    const history = await getHistory(code, window, signal, force);
    if (!signal.aborted) points.value = history;
  } catch (error) {
    if (!signal.aborted) trendError.value = errorMessage(error);
  } finally {
    if (!signal.aborted) trendLoading.value = false;
  }
});

const trendData = computed(() => points.value.flatMap((point): [number, number][] => {
  const value = point.values[metricKey.value];
  return value === undefined ? [] : [[Date.parse(point.time), value]];
}));
const trendStats = computed(() => {
  if (!trendData.value.length) return undefined;
  const values = trendData.value.map((item) => item[1]);
  const sum = values.reduce((acc, value) => acc + value, 0);
  return { min: Math.min(...values), max: Math.max(...values), avg: sum / values.length };
});

function devicePrimaryReading(device: Device): string {
  const metric = device.metrics[0];
  if (!metric) return "—";
  return `${formatValue(device.latest[metric.key])} ${metric.unit}`;
}

function openDeviceTrend(code: string, metric?: string) {
  selectDevice(code);
  if (metric && selectedDevice.value?.metrics.some((item) => item.key === metric)) metricKey.value = metric;
  view.value = "trend";
}

function syncLayout(event: MediaQueryListEvent) {
  wideLayout.value = event.matches;
}

const chartOption = computed<EChartsOption>(() => {
  const metric = selectedMetric.value;
  const threshold = metric?.threshold;
  const upperBound = metric ? isUpperBoundMetric(metric.key) : true;
  const stats = trendStats.value;
  return {
    animationDuration: 450,
    animationEasing: "cubicOut",
    grid: { left: 10, right: 18, top: 36, bottom: 5, containLabel: true },
    visualMap: threshold !== undefined && stats
      ? thresholdVisualMap(threshold, stats, upperBound, { normal: "#7aa7ff", breached: "#f87171" })
      : undefined,
    xAxis: {
      type: "time",
      splitNumber: 4,
      axisLabel: { formatter: formatTick, hideOverlap: true, color: "#9eb2cc", fontSize: 11 },
      axisLine: { lineStyle: { color: "#2b4263" } },
    },
    yAxis: {
      type: "value", scale: true,
      name: metric?.unit,
      nameGap: 12,
      nameTextStyle: { color: "#9eb2cc", fontSize: 11 },
      splitNumber: 4,
      axisLabel: { color: "#9eb2cc", fontSize: 11, formatter: formatValue },
      splitLine: { lineStyle: { color: "#233652", type: "dashed" } },
    },
    tooltip: {
      trigger: "axis", renderMode: "richText", backgroundColor: "#0e192cf5", borderColor: "#355078",
      textStyle: { color: "#f0f5fc", fontSize: 12 },
      formatter: (items) => {
        const item = Array.isArray(items) ? items[0] : items;
        const value = item?.value;
        if (!Array.isArray(value) || typeof value[0] !== "number" || typeof value[1] !== "number") return "";
        return formatDate(value[0]) + "\n" + formatValue(value[1]) + " " + (metric?.unit ?? "");
      },
    },
    series: [{
      type: "line", data: trendData.value, showSymbol: false,
      lineStyle: { width: 2.3 },
      itemStyle: { color: "#7aa7ff" },
      areaStyle: {
        color: {
          type: "linear", x: 0, y: 0, x2: 0, y2: 1,
          colorStops: [{ offset: 0, color: "#7aa7ff2e" }, { offset: 1, color: "#7aa7ff00" }],
        },
      },
      markLine: threshold === undefined ? undefined : {
        silent: true,
        symbol: "none",
        label: { position: "insideEndTop", formatter: () => `阈值 ${formatValue(threshold)} ${metric?.unit ?? ""}`.trim(), color: "#fbbf24", fontSize: 10 },
        lineStyle: { type: "dashed", color: "#f59e0b" },
        data: [{ yAxis: threshold }],
      },
    }],
  };
});

function syncFullscreen() {
  fullscreen.value = Boolean(document.fullscreenElement);
}

async function toggleFullScreen() {
  fullscreenError.value = "";
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    fullscreenError.value = "浏览器未允许全屏显示。";
  }
}

onMounted(() => {
  syncFullscreen();
  desktopMedia.addEventListener("change", syncLayout);
  document.addEventListener("fullscreenchange", syncFullscreen);
  void loadOverview();
});
onUnmounted(() => {
  stopAutoTour();
  desktopMedia.removeEventListener("change", syncLayout);
  document.removeEventListener("fullscreenchange", syncFullscreen);
  if (document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(() => {});
});
</script>

<style scoped>
.board {
  --board-panel-gap: 12px;
  display: flex;
  flex-direction: column;
  gap: var(--board-panel-gap);
  height: 100vh;
  height: 100dvh;
  min-height: 380px;
  overflow: hidden;
  padding: clamp(12px, 2vw, 24px) clamp(12px, 2.8vw, 42px);
  background: radial-gradient(circle at 50% 0%, #15243c 0%, var(--board-bg) 62%);
  color: var(--board-text);
  color-scheme: dark;
  scrollbar-color: #365075 var(--board-inset);
}
.board ::selection { background: #2d4c84; color: white; }
.board-header, .replay-meta, .kpis, .view-bar, .board-grid, .notice {
  width: 100%;
  max-width: 1800px;
  margin-inline: auto;
}
.board-header, .identity, .header-actions, .replay-meta, .view-bar {
  display: flex;
  align-items: center;
}
.board-header { justify-content: space-between; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid var(--board-line); }
.identity { gap: 10px; min-width: 0; color: var(--board-text); text-decoration: none; }
.identity img { flex: none; width: 35px; height: 35px; border-radius: 8px; }
.identity h1 { margin: 0; font-size: clamp(17px, 2.15vw, 28px); line-height: 1.18; letter-spacing: -.025em; font-weight: 680; }
.header-actions { gap: 7px; flex: none; }
.board-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  padding: 4px 10px;
  border: 1px solid var(--board-line);
  border-radius: 8px;
  background: #17263f;
  color: var(--board-text);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  text-decoration: none;
  cursor: pointer;
  transition: background .18s ease-out, border-color .18s ease-out;
}
.board-action:hover, .board-action[aria-pressed="true"] { background: #22385c; border-color: #5b89d9; }
.board-action.primary { background: var(--board-accent); color: #0c1422; border-color: transparent; font-weight: 680; }
.board-action.primary:hover { background: #9cbdff; }
.replay-meta { gap: 8px; flex-wrap: wrap; color: var(--board-muted); font-size: 12px; }
.time-window { display: inline-flex; flex-wrap: wrap; gap: 4px 7px; color: var(--board-text); }
.time-zone { padding: 2px 6px; border: 1px solid var(--board-line); border-radius: 4px; font-size: 10px; }
.board :is(code, time, .mono, .kpi strong, .reading strong, .trend-stats dd) {
  font-family: "IBM Plex Mono", ui-monospace, SFMono-Regular, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}
.kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin-block: 0;
  border: 1px solid var(--board-line);
  border-radius: 12px;
  background: var(--board-surface);
}
.kpi { --kpi-ink: var(--board-text); min-width: 0; padding: 9px clamp(10px, 1.4vw, 21px); }
.kpi + .kpi { border-left: 1px solid var(--board-line); }
.kpi.amber { --kpi-ink: #f5b961; }
.kpi.sapphire { --kpi-ink: #8cb4ff; }
.kpi.rose { --kpi-ink: #fca5a5; }
.kpi dt { display: flex; align-items: center; gap: 6px; color: var(--board-muted); font-size: 11px; line-height: 1.25; }
.kpi dt .el-icon { color: var(--kpi-ink); }
.kpi dd { margin: 4px 0 0; }
.kpi strong { color: var(--kpi-ink); font-size: clamp(19px, 2.2vw, 31px); line-height: 1.12; font-weight: 640; }
.kpi small, .reading small { margin-left: 5px; color: var(--board-muted); font-size: 11px; white-space: nowrap; }
.view-bar { gap: 12px; justify-content: space-between; }
.view-controls { display: flex; flex-wrap: wrap; gap: 4px; padding: 3px; border: 1px solid var(--board-line); border-radius: 10px; background: var(--board-inset); }
.view-controls button, .range-controls button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--board-muted);
  padding: 6px 10px;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
.view-controls button { font-size: 12px; }
.view-controls button:hover, .range-controls button:hover { background: #1e314e; color: var(--board-text); }
.view-controls button[aria-pressed="true"], .range-controls button[aria-pressed="true"] {
  background: #233b60;
  border-color: #466ba6;
  color: #edf3ff;
  font-weight: 650;
}
.view-count { padding-inline: 3px; color: #fca5a5; font-size: 10px; }
.active-scope { display: inline-flex; align-items: center; gap: 7px; min-width: 0; color: var(--board-muted); font-size: 12px; }
.active-scope .status { flex: none; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.board-grid { display: grid; grid-template-columns: minmax(0, 1fr); flex: 1; min-height: 0; gap: var(--board-panel-gap); }
.board-grid.wide-overview { grid-template-columns: minmax(178px, .75fr) minmax(0, 2.7fr) minmax(260px, 1.12fr); }
.panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  padding: 0 13px 12px;
  border: 1px solid var(--board-line);
  border-radius: 12px;
  background: var(--board-surface);
  box-shadow: none;
}
.panel-head {
  flex: none;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  min-height: 56px;
  margin: 0;
  padding-block: 8px;
}
.panel-head h2 { margin: 0; color: var(--board-text); font-size: 15px; line-height: 1.2; font-weight: 650; }
.panel-head p { margin: 4px 0 0; color: var(--board-muted); font-size: 11px; line-height: 1.3; }
.board select {
  min-width: 0;
  max-width: 100%;
  min-height: 31px;
  padding: 4px 7px;
  border: 1px solid #30476b;
  border-radius: 7px;
  background: #101b2e;
  color: var(--board-text);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.device-list {
  display: grid;
  align-content: start;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 218px), 1fr));
  gap: 6px;
  min-height: 0;
  overflow: auto;
  padding: 2px;
}
.wide-overview .device-list { grid-template-columns: minmax(0, 1fr); }
.device-row {
  display: grid;
  gap: 5px;
  min-width: 0;
  padding: 8px 9px;
  border: 1px solid var(--board-line);
  border-radius: 8px;
  background: #17253d;
  color: var(--board-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background .18s ease-out, border-color .18s ease-out;
}
.device-row:hover, .device-row[aria-pressed="true"] { border-color: #6b99f0; background: #21375a; }
.device-row-top, .device-row-bottom { display: flex; align-items: center; justify-content: space-between; gap: 7px; }
.device-row strong { overflow-wrap: anywhere; font-size: 12px; line-height: 1.2; font-weight: 620; }
.device-row code { color: var(--board-muted); }
.device-readout, .device-row code, .device-reading { font-size: 11px; }
.device-reading { color: #8cb4ff; white-space: nowrap; }
.status { display: inline-flex; align-items: center; gap: 5px; flex: none; color: #6ee7b7; white-space: nowrap; font-size: 11px; font-style: normal; }
.status i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.status.warning { color: #fbbf24; }
.status.critical { color: #fca5a5; }
.map-scroll { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: auto; }
.map-scroll :deep(.screen-map) {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  padding: 10px;
  border-color: var(--board-line);
  background: #0f1929;
}
.map-scroll :deep(.scada-wrap) { display: flex; flex-direction: column; flex: 1; min-height: 0; justify-content: space-between; }
.map-scroll :deep(.scada-svg) { flex: 1; min-height: 0; width: 100%; height: 100%; }
.map-scroll :deep(.map-stage) { display: flex; flex-direction: column; flex: 1; justify-content: center; }
.map-scroll :deep(.map-chart) { height: clamp(185px, 38dvh, 475px); min-height: 0; max-height: none; aspect-ratio: auto; }
.map-footer { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; padding-top: 9px; }
.trend-body { display: flex; flex: 1; flex-direction: column; gap: 8px; min-height: 0; overflow: auto; }
.trend-main, .trend-toolbar, .trend-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.trend-main { flex-wrap: wrap; }
.reading p { margin: 0 0 2px; font-size: 11px; font-weight: 500; color: var(--board-muted); }
.reading strong { font-size: clamp(23px, 2.8vw, 35px); line-height: 1.15; color: #8cb4ff; }
.trend-selectors { display: flex; flex-wrap: wrap; gap: 4px; max-width: 100%; }
.range-controls { display: flex; flex-wrap: wrap; gap: 4px; }
.range-controls button { padding: 4px 7px; border-color: var(--board-line); font-size: 11px; }
.tour-indicator, .trend-foot { color: var(--board-muted); font-size: 11px; }
.trend-foot { flex-wrap: wrap; }
.chart-frame { flex: 1 0 155px; min-height: 155px; position: relative; }
.trend-chart { height: 100%; position: absolute; inset: 0; }
.trend-stats { display: flex; gap: 0; margin: 0; padding: 7px 0; border-block: 1px solid var(--board-line); }
.trend-stats div { min-width: 0; flex: 1; padding-inline: 6px; }
.trend-stats div + div { border-left: 1px solid var(--board-line); }
.trend-stats dt { color: var(--board-muted); font-size: 10px; }
.trend-stats dd { margin: 2px 0 0; overflow-wrap: anywhere; color: var(--board-text); font-size: 12px; }
.detail-link { display: inline-flex; align-items: center; gap: 3px; color: var(--board-accent); text-decoration: none; font-size: 12px; }
.detail-link:hover, .inline-action:hover { text-decoration: underline; text-underline-offset: 3px; }
.alarm-table { min-height: 0; overflow: auto; border: 1px solid var(--board-line); border-radius: 8px; }
.alarm-table table { width: 100%; min-width: 640px; border-collapse: collapse; text-align: left; font-size: 12px; }
.alarm-table th, .alarm-table td { padding: 9px 10px; }
.alarm-table th { position: sticky; top: 0; z-index: 1; color: var(--board-muted); font-size: 11px; font-weight: 550; background: #16243b; }
.alarm-table td { border-top: 1px solid var(--board-line); }
.alarm-table td:not(:nth-child(4)) { white-space: nowrap; }
.alarm-table tbody tr:hover { background: #1b2c47; }
.notice, .empty { padding: 10px 4px; color: var(--board-muted); font-size: 13px; }
.inline-action { padding: 0; border: 0; background: transparent; color: var(--board-accent); font: inherit; cursor: pointer; }
.board :is(a, button, select, [tabindex]):focus-visible { outline: 2px solid #9ec0ff; outline-offset: 2px; }

@media (max-height: 780px) {
  .board { --board-panel-gap: 8px; padding-block: 12px; }
  .board-header { padding-bottom: 8px; }
  .panel-head { min-height: 48px; }
  .kpi { padding-block: 7px; }
  .map-scroll :deep(.map-chart) { height: clamp(160px, 34dvh, 365px); }
}
@media (max-width: 640px) {
  .board { --board-panel-gap: 8px; }
  .board-header { flex-wrap: wrap; gap: 6px; padding-bottom: 7px; }
  .identity img { width: 27px; height: 27px; }
  .identity h1 { font-size: 17px; }
  .back-action span { display: none; }
  .board-action { padding-inline: 6px; min-height: 30px; }
  .header-actions { gap: 4px; }
  .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kpi + .kpi { border-left: none; }
  .kpi:nth-child(even) { border-left: 1px solid var(--board-line); }
  .kpi:nth-child(n + 3) { border-top: 1px solid var(--board-line); }
  .kpi dt { font-size: 10px; }
  .kpi strong { font-size: 17px; }
  .kpi dd { margin-top: 2px; }
  .kpi { padding-block: 5px; }
  .replay-meta { gap: 4px 7px; font-size: 11px; }
  .view-controls button { padding-inline: 7px; font-size: 11px; }
  .active-scope { display: none; }
  .panel { padding-inline: 9px; }
  .panel-head { min-height: 47px; }
}
</style>
