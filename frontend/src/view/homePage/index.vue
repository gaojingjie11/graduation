<template>
  <div v-loading="busy" class="overview">
    <div v-if="error" class="load-error">
      <el-alert :title="error" type="error" :closable="false" show-icon />
      <el-button @click="load(true)">重新加载</el-button>
    </div>
    <template v-if="overview">
      <header class="overview-heading">
        <div>
          <h1>运行总览</h1>
          <p>{{ overview.workshop }}的设备、运行状态与数据</p>
        </div>
        <RouterLink class="analysis-link" to="/agent">
          <el-icon><ChatDotRound /></el-icon>
          AI 智能分析
          <el-icon><ArrowRight /></el-icon>
        </RouterLink>
      </header>

      <dl class="summary-strip" aria-label="运行指标">
        <div class="coverage-stat">
          <dt><RouterLink to="/device">授权设备 <el-icon><ArrowRight /></el-icon></RouterLink></dt>
          <dd>{{ overview.deviceCount }} <small>台</small></dd>
        </div>
        <div class="health-stat">
          <dt>运行正常</dt>
          <dd class="normal-value">{{ overview.normalCount }} <small>台</small></dd>
          <div class="health-meter" aria-hidden="true"><span :style="{ width: `${overview.deviceCount ? overview.normalCount / overview.deviceCount * 100 : 0}%` }" /></div>
        </div>
        <div>
          <dt><button type="button" @click="view = 'alerts'">历史告警 <el-icon><ArrowRight /></el-icon></button></dt>
          <dd class="alert-value">{{ overview.alertCount }} <small>条</small></dd>
        </div>
        <div>
          <dt><button type="button" @click="view = 'trend'">历史采样 <el-icon><ArrowRight /></el-icon></button></dt>
          <dd>{{ formatValue(overview.sampleCount) }} <small>点</small></dd>
        </div>
      </dl>

      <section class="overview-workspace" :class="`view-${view}`" aria-label="运行视图">
        <div class="view-toolbar">
          <div class="view-switch" role="group" aria-label="切换运行视图">
            <button v-for="item in views" :key="item.key" type="button" :aria-pressed="view === item.key" @click="view = item.key">
              <el-icon><component :is="item.icon" /></el-icon>{{ item.label }}
            </button>
          </div>
          <span class="snapshot">
            数据截至
            <time class="mono" :datetime="overview.end">{{ formatDate(overview.end) }}</time>
          </span>
        </div>

        <div class="overview-content">
          <section v-if="view === 'map'" class="facility-panel" aria-labelledby="facility-title">
            <header class="surface-head facility-head">
              <div><h2 id="facility-title">产线全景</h2><p>选择设备，追踪运行变化</p></div>
              <RouterLink class="panel-link" to="/visualization"><el-icon><Monitor /></el-icon>可视化大屏</RouterLink>
            </header>
            <div v-if="overview.devices.length" class="facility-picker">
              <el-select v-model="mapCode" aria-label="选择产线设备" size="small">
                <el-option v-for="device in overview.devices" :key="device.code" :label="device.name" :value="device.code" />
              </el-select>
              <RouterLink v-if="mapCode" class="panel-link" :to="{ path: '/dataCenter', query: { code: mapCode } }">
                历史数据 <el-icon><ArrowRight /></el-icon>
              </RouterLink>
            </div>
            <div class="facility-body" tabindex="0" aria-label="产线工艺视图">
              <WorkshopMap :devices="overview.devices" />
            </div>
          </section>

          <section v-if="view !== 'trend'" class="attention-panel" aria-labelledby="attention-title">
            <header class="surface-head">
              <div>
                <h2 id="attention-title">近期重点告警</h2>
                <p>按严重程度和时间排序</p>
              </div>
              <RouterLink class="panel-link" to="/alerts">全部告警 <el-icon><ArrowRight /></el-icon></RouterLink>
            </header>
            <ul v-if="attentionAlerts.length" class="attention-list">
              <li v-for="alert in attentionAlerts" :key="alert.id">
                <RouterLink :to="`/alerts/${alert.id}`" class="attention-item">
                  <div class="attention-title">
                    <el-tag :type="statusType[alert.severity]" size="small" disable-transitions>{{ statusText[alert.severity] }}</el-tag>
                    <el-icon><ArrowRight /></el-icon>
                  </div>
                  <strong>{{ alert.title }}</strong>
                  <span class="attention-context">{{ alert.deviceName }} · <time :datetime="alert.occurredAt">{{ formatDate(alert.occurredAt) }}</time></span>
                  <dl class="attention-readings">
                    <div><dt>触发读数</dt><dd class="mono">{{ formatValue(alert.value) }} {{ alert.unit }}</dd></div>
                    <div><dt>{{ alert.direction === "above" ? "上限阈值" : "下限阈值" }}</dt><dd class="mono">{{ formatValue(alert.threshold) }} {{ alert.unit }}</dd></div>
                  </dl>
                </RouterLink>
              </li>
            </ul>
            <p v-else class="attention-empty"><el-icon><CircleCheck /></el-icon>授权范围内暂无历史告警</p>
          </section>

          <section v-if="view === 'trend'" class="trends-panel" aria-labelledby="trends-title">
            <header class="surface-head trend-head">
              <div>
                <h2 id="trends-title">指标趋势</h2>
                <p>末尾 24 小时 · UTC+8</p>
              </div>
              <RouterLink class="panel-link" :to="{ path: '/dataCenter', query: { code: trendDevice?.code } }">
                数据中心 <el-icon><ArrowRight /></el-icon>
              </RouterLink>
            </header>
            <div v-if="trendDevice" class="trend-controls">
              <el-select v-model="trendCode" aria-label="趋势设备" size="small">
                <el-option v-for="device in trendDevices" :key="device.code" :label="device.name" :value="device.code" />
              </el-select>
              <el-select v-model="metricKey" aria-label="趋势指标" size="small">
                <el-option v-for="metric in trendDevice.metrics" :key="metric.key" :label="metric.name" :value="metric.key" />
              </el-select>
              <div v-if="metric && latestReading !== undefined" class="trend-value">
                <span>末次读数</span>
                <strong class="mono">{{ formatValue(latestReading) }} <small>{{ metric.unit }}</small></strong>
              </div>
            </div>
            <div v-loading="trendBusy" class="trend-region">
              <template v-if="trendError">
                <el-alert :title="trendError" type="error" :closable="false" show-icon />
                <el-button size="small" @click="trendReload++">重试</el-button>
              </template>
              <ChartCanvas v-else-if="chartOption && trendDevice && metric" :option="chartOption"
                :label="`${trendDevice.name}${metric.name}末尾 24 小时趋势`" class="trend-chart" />
              <p v-else-if="!trendBusy" class="attention-empty">此时段暂无可展示的采样</p>
            </div>
          </section>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ArrowRight, Bell, ChatDotRound, CircleCheck, DataLine, Grid, Monitor } from "@element-plus/icons-vue";
import { computed, onMounted, ref, watch } from "vue";
import type { EChartsOption } from "echarts";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import WorkshopMap from "./WorkshopMap.vue";
import { errorMessage, getHistory, getOverview } from "../../api/thesis";
import type { Overview, Point } from "../../api/thesis";
import { formatDate, formatTick, formatValue, statusText, statusType } from "../thesis/format";

const views = [
  { key: "map", label: "产线设备", icon: Grid },
  { key: "trend", label: "指标趋势", icon: DataLine },
  { key: "alerts", label: "告警", icon: Bell },
] as const;
const view = ref<(typeof views)[number]["key"]>("map");
const overview = ref<Overview>();
const busy = ref(false);
const error = ref("");
const trendBusy = ref(false);
const trendError = ref("");
const trendReload = ref(0);
const mapCode = ref("");
const trendCode = ref("");
const metricKey = ref("");
const points = ref<Point[]>([]);
const severityOrder = { critical: 0, warning: 1 };

const attentionAlerts = computed(() => [...(overview.value?.alerts ?? [])]
  .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity] || Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
  .slice(0, 3));
const trendDevices = computed(() => overview.value?.devices.filter(device => device.metrics.length > 0) ?? []);
const trendDevice = computed(() => trendDevices.value.find(device => device.code === trendCode.value));
const metric = computed(() => trendDevice.value?.metrics.find(item => item.key === metricKey.value));
const latestReading = computed(() => metric.value ? trendDevice.value?.latest[metric.value.key] : undefined);

watch(trendDevices, devices => {
  if (!devices.some(device => device.code === trendCode.value)) trendCode.value = devices[0]?.code ?? "";
});
watch(trendDevice, device => {
  if (!device?.metrics.some(item => item.key === metricKey.value)) metricKey.value = device?.metrics[0]?.key ?? "";
});
watch([view, trendDevice, overview, trendReload], async ([activeView, device, summary, reload], previous, onCleanup) => {
  points.value = [];
  trendError.value = "";
  trendBusy.value = false;
  if (activeView !== "trend" || !device || !summary) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  const from = new Date(Math.max(Date.parse(summary.start), Date.parse(summary.end) - 24 * 60 * 60 * 1000)).toISOString();
  trendBusy.value = true;
  try {
    const samples = await getHistory(device.code, { from, to: summary.end }, controller.signal, reload !== previous[3]);
    if (!controller.signal.aborted) points.value = samples;
  } catch (cause) {
    if (!controller.signal.aborted) trendError.value = errorMessage(cause);
  } finally {
    if (!controller.signal.aborted) trendBusy.value = false;
  }
});

const chartOption = computed<EChartsOption | undefined>(() => {
  const selectedMetric = metric.value;
  if (!selectedMetric || !points.value.length) return;
  return {
    animationDuration: 300,
    color: ["#3e53bd"],
    grid: { top: 30, right: 22, bottom: 12, left: 10, containLabel: true },
    xAxis: {
      type: "time",
      axisLabel: { color: "#627088", fontSize: 11, formatter: formatTick, hideOverlap: true },
      axisLine: { lineStyle: { color: "#dce2ec" } },
      axisTick: { show: false },
      splitNumber: 5,
    },
    yAxis: {
      type: "value",
      name: selectedMetric.unit,
      scale: true,
      splitNumber: 4,
      nameTextStyle: { color: "#627088" },
      axisLabel: { color: "#627088", fontSize: 11, formatter: formatValue },
      splitLine: { lineStyle: { color: "#e8ecf4" } },
    },
    tooltip: {
      trigger: "axis", renderMode: "richText", backgroundColor: "#202b3d", borderColor: "#3b4861",
      textStyle: { color: "#f5f7fb" },
      formatter: data => {
        const value = (Array.isArray(data) ? data[0] : data)?.value;
        return Array.isArray(value) && typeof value[0] === "number" && typeof value[1] === "number"
          ? `${formatDate(value[0])}\n${selectedMetric.name}  ${formatValue(value[1])} ${selectedMetric.unit}` : "";
      },
    },
    series: [{
      type: "line", showSymbol: false, lineStyle: { width: 2 },
      areaStyle: { color: "#e9edfc", opacity: 0.7 },
      markLine: selectedMetric.threshold === undefined ? undefined : {
        silent: true,
        symbol: "none",
        lineStyle: { color: "#934e19", type: "dashed", width: 1.2 },
        label: { show: true, position: "insideEndTop", color: "#934e19", formatter: `阈值 ${formatValue(selectedMetric.threshold)}` },
        data: [{ yAxis: selectedMetric.threshold }],
      },
      data: points.value.map(point => [Date.parse(point.time), point.values[selectedMetric.key]]),
    }],
  };
});

async function load(force = false) {
  busy.value = true;
  error.value = "";
  try {
    overview.value = await getOverview(force);
    if (!overview.value.devices.some(device => device.code === mapCode.value)) {
      mapCode.value = overview.value.devices[0]?.code ?? "";
    }
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    busy.value = false;
  }
}
onMounted(() => load());
</script>

<style scoped>
.overview {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  gap: 16px;
  container-type: inline-size;
}
.load-error { display: grid; gap: 10px; justify-items: start; }
.overview-heading {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.overview-heading h1 { color: var(--ink); font-size: clamp(23px, 2.2vw, 29px); line-height: 1.2; font-weight: 700; letter-spacing: -.035em; }
.overview-heading p, .surface-head p { margin-top: 4px; color: var(--muted); font-size: 12px; line-height: 1.4; }
.analysis-link, .panel-link {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--accent);
  font-size: 12px;
  font-weight: 650;
  white-space: nowrap;
  transition: background-color .16s, border-color .16s;
}
.analysis-link { min-height: 37px; padding-inline: 12px; border-color: var(--accent); background: var(--accent); color: #fff; }
.analysis-link:hover { background: var(--el-color-primary-dark-2); border-color: var(--el-color-primary-dark-2); }
.panel-link:hover { border-color: var(--accent); background: var(--accent-soft); }
.summary-strip {
  display: grid;
  grid-template-columns: 1.12fr repeat(3, minmax(0, 1fr));
  flex: none;
  margin: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 16px;
  background: var(--surface);
}
.summary-strip > div {
  min-width: 0;
  display: grid;
  align-content: center;
  position: relative;
  gap: 6px;
  padding: 14px clamp(12px, 1.8vw, 24px);
}
.summary-strip > div + div { border-inline-start: 1px solid var(--border); }
.summary-strip dt { min-width: 0; color: var(--muted); font-size: 12px; }
.summary-strip dt a, .summary-strip dt button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--accent);
  font: inherit;
  cursor: pointer;
}
.summary-strip dt :is(a, button):hover { text-decoration: underline; text-underline-offset: 3px; }
.summary-strip dd { margin: 0; color: var(--ink); font-size: clamp(22px, 2.4vw, 32px); line-height: 1.12; font-weight: 710; font-variant-numeric: tabular-nums; letter-spacing: -.035em; white-space: nowrap; }
.summary-strip dd.normal-value { color: var(--el-color-success); }
.summary-strip dd.alert-value { color: var(--el-color-warning); }
.summary-strip .coverage-stat { background: var(--accent-soft); }
.summary-strip .coverage-stat dd { color: var(--accent); }
.health-meter { position: absolute; right: 20px; bottom: 19px; width: 52px; height: 4px; overflow: hidden; border-radius: 4px; background: #e6eaf0; }
.health-meter span { display: block; height: 100%; border-radius: inherit; background: var(--el-color-success); }
.summary-strip small { color: var(--muted); font-size: 11px; font-weight: 500; letter-spacing: 0; }

.overview-workspace {
  min-height: 0;
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 16px;
  background: var(--surface);
}
.view-toolbar {
  display: flex;
  flex: none;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  border-bottom: 1px solid var(--border);
  padding: 9px 14px;
}
.view-switch { display: flex; gap: 4px; padding: 3px; border-radius: 9px; background: var(--surface-raised); }
.view-switch button {
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 12px;
  font-weight: 620;
  cursor: pointer;
  white-space: nowrap;
}
.view-switch button:hover { background: var(--page); }
.view-switch button[aria-pressed="true"] { border-color: var(--border); background: var(--surface); color: var(--accent); box-shadow: 0 2px 5px #202b3d0a; }
.overview :is(a, button, .facility-body):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.snapshot { color: var(--muted); font-size: 11px; text-align: right; }
.snapshot time { white-space: nowrap; }
.overview-content {
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  flex: 1;
}
.view-map .attention-panel { display: none; }
.facility-panel, .attention-panel, .trends-panel {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 12px clamp(11px, 1.5vw, 18px);
}
.surface-head { display: flex; flex: none; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.surface-head h2 { margin: 0; color: var(--ink); font-size: 15px; line-height: 1.35; font-weight: 680; }
.facility-head { align-items: center; margin-bottom: 10px; }
.facility-head > div { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; }
.facility-head p { margin: 0; }
.facility-picker { display: none; }
.facility-body { min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; border-radius: 10px; }
.facility-body :deep(.workshop-map) { display: flex; flex-direction: column; height: 100%; border-color: var(--border); background: var(--surface-raised); }
.facility-body :deep(.map-head), .facility-body :deep(.scada-inspector) { flex: none; }
.facility-body :deep(.scada-wrap) { display: flex; flex: 1; flex-direction: column; min-height: 0; }
.facility-body :deep(.scada-svg) { flex: 1; height: 100%; min-height: 0; }
.facility-body :deep(.map-chart) { min-height: 125px; max-height: min(28dvh, 295px); }

.attention-panel { background: #f9fafd; }
.attention-list { min-height: 0; overflow-y: auto; overscroll-behavior: contain; list-style: none; margin: 0; padding: 0; }
.attention-list li { border-top: 1px solid var(--border); }
.attention-item { display: grid; gap: 4px; padding: 8px 4px; border-radius: 5px; transition: background-color .14s; }
.attention-item:hover { background: var(--accent-soft); }
.attention-item:focus-visible { outline-offset: -2px; }
.attention-item > strong { color: var(--ink); font-size: 13px; }
.attention-title { display: flex; align-items: center; justify-content: space-between; color: var(--accent); font-size: 12px; }
.attention-context { color: var(--muted); font-size: 11px; line-height: 1.42; }
.attention-readings { display: flex; gap: 6px 14px; flex-wrap: wrap; margin: 2px 0 0; color: var(--muted); font-size: 11px; }
.attention-readings div { display: flex; align-items: baseline; gap: 4px; }
.attention-readings dd { margin: 0; color: var(--ink); font-weight: 650; }
.attention-empty { display: flex; align-items: center; gap: 7px; margin: 0; padding: 12px 0; color: var(--muted); font-size: 13px; }
.view-alerts .attention-list { display: grid; align-content: start; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(min(250px, 100%), 1fr)); }
.view-alerts .attention-list li { padding: 6px 8px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); }

.trend-controls { display: flex; flex: none; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 8px; }
.trend-controls .el-select { width: min(205px, 50% - 3px); }
.trend-value { margin-left: auto; display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; color: var(--muted); font-size: 11px; }
.trend-value strong { color: var(--ink); font-size: 17px; font-weight: 700; }
.trend-value small { font-size: 11px; color: var(--muted); font-weight: 500; }
.trend-region { position: relative; min-height: 125px; flex: 1; }
.trend-region :deep(.el-alert) { margin-bottom: 8px; }
.trend-chart { position: absolute; inset: 0; }
@container (min-width: 860px) {
  .view-map .overview-content { grid-template-columns: minmax(0, 1fr) minmax(270px, .39fr); }
  .view-map .attention-panel { display: flex; border-inline-start: 1px solid var(--border); }
}
@container (max-width: 680px) {
  .facility-picker { display: flex; flex: none; gap: 6px; align-items: center; margin-bottom: 8px; }
  .facility-picker .el-select { width: min(205px, 63%); }
  .facility-picker .panel-link { padding-block: 4px; }
  .facility-body :deep(.scada-inspector) { display: none; }
}
@container (max-width: 520px) {
  .overview { gap: 9px; }
  .overview-heading p { font-size: 11px; }
  .analysis-link { padding-inline: 8px; min-height: 32px; }
  .analysis-link .el-icon:last-child { display: none; }
  .summary-strip > div { padding: 10px 8px; gap: 4px; }
  .health-meter { display: none; }
  .summary-strip dt { font-size: 10px; }
  .summary-strip dd { font-size: clamp(14px, 5cqw, 22px); }
  .summary-strip small { font-size: 9px; }
  .summary-strip dt .el-icon { display: none; }
  .view-toolbar { padding: 6px 8px; gap: 4px; }
  .view-switch { gap: 2px; }
  .view-switch button { gap: 4px; padding-inline: 6px; font-size: 11px; }
  .view-switch button .el-icon { display: none; }
  .snapshot { font-size: 10px; }
  .snapshot time { display: block; }
  .surface-head h2 { font-size: 14px; }
  .trend-value { margin-left: 0; }
  .facility-body :deep(.scada-svg) { min-width: min(460px, 136%); }
  .facility-body :deep(.map-title) { flex-wrap: wrap; }
}
</style>
