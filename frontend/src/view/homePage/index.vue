<template>
  <div v-loading="busy" class="overview">
    <div v-if="error" class="load-error">
      <el-alert :title="error" type="error" :closable="false" show-icon />
      <el-button @click="load(true)">重试</el-button>
    </div>

    <template v-if="overview">
      <header class="kpi-header">
        <dl class="summary-strip" aria-label="运行指标">
          <div class="summary-cell stagger-in" style="--stagger: 0">
            <dt><RouterLink to="/device"><el-icon aria-hidden="true"><Monitor /></el-icon>设备<el-icon class="summary-arrow" aria-hidden="true"><ArrowRight /></el-icon></RouterLink></dt>
            <dd><AnimatedNumber :value="overview.deviceCount" /></dd>
          </div>
          <div class="summary-cell summary-normal stagger-in" style="--stagger: 1">
            <dt><span><el-icon aria-hidden="true"><CircleCheck /></el-icon>正常</span></dt>
            <dd class="normal-value">
              <AnimatedNumber :value="overview.normalCount" />
              <small>/ {{ overview.deviceCount }}</small>
              <span v-if="overview.deviceCount" class="normal-share" :style="{ '--normal-share': (overview.normalCount / overview.deviceCount * 100) + '%' }" aria-hidden="true"><i /></span>
            </dd>
          </div>
          <div class="summary-cell summary-alert stagger-in" style="--stagger: 2" :class="{ 'has-alerts': overview.alertCount }">
            <dt><button type="button" :aria-pressed="view === 'alerts'" @click="view = 'alerts'"><el-icon aria-hidden="true"><Warning /></el-icon>告警<el-icon class="summary-arrow" aria-hidden="true"><ArrowRight /></el-icon></button></dt>
            <dd class="alert-value"><AnimatedNumber :value="overview.alertCount" /></dd>
          </div>
          <div class="summary-cell stagger-in" style="--stagger: 3">
            <dt><button type="button" :aria-pressed="view === 'trend'" @click="view = 'trend'"><el-icon aria-hidden="true"><DataLine /></el-icon>采样<el-icon class="summary-arrow" aria-hidden="true"><ArrowRight /></el-icon></button></dt>
            <dd><AnimatedNumber :value="overview.sampleCount" /></dd>
          </div>
        </dl>

        <div class="heading-actions">
          <RouterLink class="action-ghost" to="/replay">
            <el-icon><VideoPlay /></el-icon>
            <span>回放</span>
          </RouterLink>
          <RouterLink class="action-primary" to="/agent">
            <el-icon><ChatDotRound /></el-icon>
            <span>AI 分析</span>
          </RouterLink>
        </div>
      </header>

      <section class="overview-workspace stagger-in" style="--stagger: 4" :class="`view-${view}`" aria-label="运行视图">
        <div class="view-toolbar">
          <div class="view-switch" role="group" aria-label="切换运行视图">
            <button v-for="item in views" :key="item.key" type="button" :aria-pressed="view === item.key" @click="view = item.key">
              {{ item.label }}
            </button>
          </div>
          <span class="snapshot">末次采样 <time class="mono" :datetime="overview.end" :title="formatDate(overview.end)">{{ formatTick(Date.parse(overview.end)) }}</time></span>
        </div>

        <div class="overview-content">
          <LineAtlas v-if="view === 'map'" :overview="overview" />

          <section v-if="view === 'alerts'" class="attention-panel" aria-labelledby="attention-title">
            <header class="surface-head">
              <h2 id="attention-title">近期告警</h2>
              <RouterLink class="panel-link" to="/alerts">全部 <el-icon><ArrowRight /></el-icon></RouterLink>
            </header>
            <ul v-if="attentionAlerts.length" class="attention-list">
              <li v-for="alert in attentionAlerts" :key="alert.id">
                <RouterLink :to="`/alerts/${alert.id}`" class="attention-item">
                  <div class="attention-title">
                    <span class="sev-dot" :class="alert.severity" />
                    <strong>{{ alert.title }}</strong>
                    <el-icon class="row-arrow"><ArrowRight /></el-icon>
                  </div>
                  <div class="attention-meta">
                    <span>{{ alert.deviceName }}</span>
                    <time class="mono" :datetime="alert.occurredAt">{{ formatDate(alert.occurredAt).slice(5) }}</time>
                  </div>
                  <div class="attention-reading mono">
                    <b>{{ formatValue(alert.value) }} {{ alert.unit }}</b>
                    <span>/ {{ formatValue(alert.threshold) }} {{ alert.unit }}</span>
                  </div>
                </RouterLink>
              </li>
            </ul>
            <p v-else class="attention-empty"><el-icon><CircleCheck /></el-icon>暂无告警</p>
          </section>

          <section v-if="view === 'trend'" class="trends-panel" aria-label="近 24 小时趋势">
            <div v-if="trendDevice" class="trend-controls">
              <el-select v-model="trendCode" aria-label="趋势设备" size="small">
                <el-option v-for="device in trendDevices" :key="device.code" :label="device.name" :value="device.code" />
              </el-select>
              <el-select v-model="metricKey" aria-label="趋势指标" size="small">
                <el-option v-for="m in trendDevice.metrics" :key="m.key" :label="m.name" :value="m.key" />
              </el-select>
              <div v-if="metric && latestReading !== undefined" class="trend-value mono">
                <strong>{{ formatValue(latestReading) }}</strong>
                <small>{{ metric.unit }}</small>
              </div>
              <RouterLink class="panel-link trend-more" :to="{ path: '/dataCenter', query: { code: trendDevice?.code } }">
                数据中心 <el-icon><ArrowRight /></el-icon>
              </RouterLink>
            </div>
            <div v-loading="trendBusy" class="trend-region">
              <template v-if="trendError">
                <el-alert :title="trendError" type="error" :closable="false" show-icon />
                <el-button size="small" @click="trendReload++">重试</el-button>
              </template>
              <ChartCanvas
                v-else-if="chartOption && trendDevice && metric"
                :option="chartOption"
                :label="`${trendDevice.name}${metric.name}趋势`"
                class="trend-chart"
              />
              <p v-else-if="!trendBusy" class="attention-empty">暂无采样</p>
            </div>
          </section>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ArrowRight, ChatDotRound, CircleCheck, DataLine, Monitor, VideoPlay, Warning } from "@element-plus/icons-vue";
import { computed, onMounted, ref, watch } from "vue";
import type { EChartsOption } from "echarts";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { thresholdVisualMap } from "../../compoents/AsyncDataEcharts/thresholdVisualMap";
import AnimatedNumber from "../../compoents/motion/AnimatedNumber.vue";
import LineAtlas from "./LineAtlas.vue";
import { errorMessage, getHistory, getOverview } from "../../api/thesis";
import type { Overview, Point } from "../../api/thesis";
import { formatDate, formatTick, formatValue } from "../thesis/format";
import { isUpperBoundMetric } from "../thesis/metrics";

const views = [
  { key: "map", label: "产线" },
  { key: "trend", label: "趋势" },
  { key: "alerts", label: "告警" },
] as const;
const view = ref<(typeof views)[number]["key"]>("map");
const overview = ref<Overview>();
const busy = ref(false);
const error = ref("");
const trendBusy = ref(false);
const trendError = ref("");
const trendReload = ref(0);

const trendCode = ref("");
const metricKey = ref("");
const points = ref<Point[]>([]);
const severityOrder = { critical: 0, warning: 1 };

const attentionAlerts = computed(() =>
  [...(overview.value?.alerts ?? [])]
    .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity] || Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
    .slice(0, 6),
);
const trendDevices = computed(() => overview.value?.devices.filter((device) => device.metrics.length > 0) ?? []);
const trendDevice = computed(() => trendDevices.value.find((device) => device.code === trendCode.value));
const metric = computed(() => trendDevice.value?.metrics.find((item) => item.key === metricKey.value));
const latestReading = computed(() => (metric.value ? trendDevice.value?.latest[metric.value.key] : undefined));

watch(trendDevices, (devices) => {
  if (!devices.some((device) => device.code === trendCode.value)) trendCode.value = devices[0]?.code ?? "";
});
watch(trendDevice, (device) => {
  if (!device?.metrics.some((item) => item.key === metricKey.value)) metricKey.value = device?.metrics[0]?.key ?? "";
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
  const values = points.value.map((point) => point.values[selectedMetric.key]).filter(Number.isFinite);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const upper = isUpperBoundMetric(selectedMetric.key);
  return {
    animationDuration: 360,
    color: ["#3b6284"],
    visualMap:
      selectedMetric.threshold !== undefined
        ? thresholdVisualMap(selectedMetric.threshold, { min: low, max: high }, upper, { normal: "#3b6284", breached: "#c44949" })
        : undefined,
    grid: { top: 30, right: 24, bottom: 14, left: 10, containLabel: true },
    xAxis: {
      type: "time",
      axisLabel: { color: "#6e7d8f", fontSize: 11, formatter: formatTick, hideOverlap: true },
      axisLine: { lineStyle: { color: "#dfe5ec" } },
      axisTick: { show: false },
      splitNumber: 5,
    },
    yAxis: {
      type: "value",
      name: selectedMetric.unit,
      scale: true,
      splitNumber: 4,
      nameGap: 10,
      nameTextStyle: { color: "#6e7d8f" },
      axisLabel: { color: "#6e7d8f", fontSize: 11, formatter: formatValue },
      splitLine: { lineStyle: { color: "#edf1f6", type: "dashed" } },
    },
    tooltip: {
      trigger: "axis",
      renderMode: "richText",
      backgroundColor: "#192431",
      borderColor: "#334659",
      textStyle: { color: "#edf2f7" },
      formatter: (data) => {
        const value = (Array.isArray(data) ? data[0] : data)?.value;
        return Array.isArray(value) && typeof value[0] === "number" && typeof value[1] === "number"
          ? `${formatDate(value[0])}\n${selectedMetric.name}  ${formatValue(value[1])} ${selectedMetric.unit}`
          : "";
      },
    },
    series: [
      {
        type: "line",
        showSymbol: false,
        lineStyle: { width: 2.1 },
        areaStyle: {
          color: {
            type: "linear",
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: "rgba(59, 98, 132, 0.14)" },
              { offset: 1, color: "rgba(59, 98, 132, 0.01)" },
            ],
          },
        },
        markLine:
          selectedMetric.threshold === undefined
            ? undefined
            : {
                silent: true,
                symbol: "none",
                lineStyle: { color: "#c57438", type: "dashed", width: 1.2 },
                label: { show: true, position: "insideEndTop", color: "#a85f2a", formatter: `${formatValue(selectedMetric.threshold)}` },
                data: [{ yAxis: selectedMetric.threshold }],
              },
        data: points.value.map((point) => [Date.parse(point.time), point.values[selectedMetric.key]]),
      },
    ],
  };
});

async function load(force = false) {
  busy.value = true;
  error.value = "";
  try {
    overview.value = await getOverview(force);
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
  gap: 18px;
  container-type: inline-size;
}
.load-error { display: grid; gap: 10px; justify-items: start; }

.kpi-header {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.summary-strip { display: grid; flex: 1 1 570px; grid-template-columns: repeat(4, minmax(0, 1fr)); max-width: 880px; gap: 8px; margin: 0; }
.summary-cell {
  --summary-color: var(--accent);
  --summary-inset: var(--accent-soft);
  position: relative;
  min-width: 0;
  padding: 9px 13px 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  transition: background-color var(--motion-fast), border-color var(--motion-fast);
}
.summary-normal { --summary-color: var(--status-normal); --summary-inset: #eaf4ef; }
.summary-alert { --summary-color: #94531f; --summary-inset: #f4e8dd; }
html.dark .summary-normal { --summary-inset: #243b38; }
html.dark .summary-alert { --summary-color: var(--heat); --summary-inset: var(--heat-soft); }
.summary-alert.has-alerts { border-color: #eddacd; background: linear-gradient(110deg, #fff8f2, var(--surface) 83%); }
html.dark .summary-alert.has-alerts { border-color: var(--border); background: linear-gradient(110deg, var(--heat-soft), var(--surface) 83%); }
.summary-cell:has(dt :is(a, button):hover) { border-color: var(--border-strong); background: var(--surface-raised); }
.summary-strip dt { font-size: 12px; font-weight: 550; }
.summary-strip dt :is(a, button, span) { display: flex; width: 100%; align-items: center; gap: 7px; padding: 0; border: 0; background: transparent; color: var(--muted); font: inherit; }
.summary-strip dt :is(a, button) { cursor: pointer; }
.summary-strip dt :is(a, button)::after { content: ""; position: absolute; inset: 0; border-radius: inherit; }
.summary-strip dt :is(a, button):hover { color: var(--accent); }
.summary-strip dt .el-icon:first-child { width: 24px; height: 24px; flex: none; border-radius: 6px; background: var(--summary-inset); color: var(--summary-color); font-size: 13px; }
.summary-arrow { margin-inline-start: auto; opacity: .6; }
.summary-strip dd {
  display: flex;
  align-items: baseline;
  gap: 4px;
  margin: 5px 0 0;
  color: var(--ink);
  font: 700 clamp(20px, 2.1vw, 27px)/1.15 "DIN Alternate", "SF Mono", ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
}
.summary-strip dd.normal-value, .summary-strip dd.alert-value { color: var(--summary-color); }
.summary-strip small { color: var(--muted); font: 450 11px system-ui, sans-serif; white-space: nowrap; }
.normal-share { align-self: center; width: 28%; min-width: 14px; height: 4px; margin-inline-start: auto; overflow: hidden; border-radius: 5px; background: var(--inset); }
.normal-share i { display: block; width: var(--normal-share); height: 100%; border-radius: inherit; background: var(--status-normal); }
@container (max-width: 510px) { .summary-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); } }

.heading-actions { display: flex; align-items: center; gap: 8px; }
.action-ghost, .action-primary, .panel-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 0 13px;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 560;
  white-space: nowrap;
  transition: background-color .16s, border-color .16s, color .16s;
}
.action-ghost { border: 1px solid var(--border); background: var(--surface); color: var(--ink); }
.action-ghost:hover { border-color: var(--border-strong); color: var(--accent); }
.action-primary { border: 1px solid var(--action); background: var(--action); color: #fff; }
.action-primary:hover { background: var(--action-hover); border-color: var(--action-hover); }
.panel-link { min-height: 30px; padding: 0 8px; color: var(--accent); font-size: 12.5px; }
.panel-link:hover { background: var(--accent-soft); }

.overview-workspace {
  min-height: 0;
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--panel-radius);
  background: var(--surface);
  box-shadow: var(--elevation);
}
.view-toolbar { display: flex; flex: none; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 16px; border-bottom: 1px solid var(--border); }
.view-switch { display: inline-flex; gap: 3px; padding: 3px; border-radius: 8px; background: var(--inset); }
.view-switch button { min-height: 30px; padding: 4px 14px; border: 0; border-radius: 6px; background: transparent; color: var(--muted); font-size: 12.5px; font-weight: 550; cursor: pointer; transition: background-color var(--motion-fast), color var(--motion-fast); }
.view-switch button:hover { color: var(--accent); }
.view-switch button[aria-pressed="true"] { background: var(--surface); color: var(--accent); font-weight: 650; box-shadow: 0 1px 3px #1b253015; }
.snapshot { color: var(--muted); font-size: 12px; white-space: nowrap; }
.snapshot time { margin-inline-start: 3px; color: var(--ink); }
.overview-content { min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr); flex: 1; }
@container (max-width: 390px) {
  .view-toolbar { padding-inline: 8px; gap: 7px; }
  .view-switch button { padding-inline: 7px; }
}

.attention-panel, .trends-panel {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 20px 24px;
}
.surface-head { display: flex; flex: none; align-items: center; justify-content: space-between; margin-bottom: 16px; }
.surface-head h2 { font-size: 15px; font-weight: 620; }
.attention-list {
  display: grid;
  align-content: start;
  gap: 12px;
  grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr));
  overflow-y: auto;
  list-style: none;
  margin: 0;
  padding: 0;
}
.attention-item {
  display: grid;
  gap: 10px;
  padding: 16px 18px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  transition: border-color .15s, background-color .15s;
}
.attention-item:hover { border-color: var(--border-strong); background: var(--surface-raised); }
.attention-title { display: flex; align-items: center; gap: 8px; }
.attention-title strong { font-size: 13.5px; font-weight: 600; color: var(--ink); }
.row-arrow { margin-left: auto; color: var(--muted); font-size: 13px; }
.sev-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--status-warning); }
.sev-dot.critical { background: var(--status-critical); }
.attention-meta { display: flex; justify-content: space-between; font-size: 12px; color: var(--muted); }
.attention-reading { font-size: 13px; color: var(--muted); }
.attention-reading b { color: var(--ink); font-weight: 650; margin-right: 4px; }
.attention-empty { display: flex; align-items: center; gap: 7px; color: var(--muted); font-size: 13px; }

.trend-controls { display: flex; flex: none; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 14px; }
.trend-controls .el-select { width: 190px; }
.trend-value { display: flex; align-items: baseline; gap: 4px; margin-left: 8px; }
.trend-value strong { font-size: 20px; font-weight: 650; color: var(--ink); }
.trend-value small { font-size: 12px; color: var(--muted); }
.trend-more { margin-left: auto; }
.trend-region { position: relative; min-height: 180px; flex: 1; }
.trend-chart { position: absolute; inset: 0; }
</style>
