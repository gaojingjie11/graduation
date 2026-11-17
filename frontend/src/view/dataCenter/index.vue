<template>
  <section class="data-workspace" aria-labelledby="data-title">
    <header class="data-header">
      <div>
        <h1 id="data-title">数据中心</h1>
        <p>设备采样与趋势分析</p>
      </div>
      <div v-if="device" class="data-actions">
        <el-button :icon="Download" :disabled="!points.length" @click="exportCsv">导出 CSV</el-button>
        <RouterLink v-if="analysisTarget" :to="analysisTarget" class="analysis-link">
          <el-icon><MagicStick /></el-icon>用 AI 分析<el-icon class="analysis-arrow"><ArrowRight /></el-icon>
        </RouterLink>
      </div>
    </header>
    <div v-if="catalogError" class="data-error">
      <el-alert :title="catalogError" type="error" :closable="false" show-icon />
      <el-button @click="loadCatalog(true)">重新加载</el-button>
    </div>

    <section class="panel explorer-panel" v-loading="catalogBusy" aria-label="采样分析">
      <div v-if="overview" class="filters">
        <div class="filter-row">
          <label class="filter-field">
            <span>设备</span>
            <el-select :model-value="code" aria-label="选择设备" @update:model-value="selectDevice">
              <el-option v-for="item in overview.devices" :key="item.code" :label="item.name" :value="item.code" />
            </el-select>
          </label>
          <label v-if="device" class="filter-field">
            <span>指标</span>
            <el-select v-model="metricKey" aria-label="选择指标">
              <el-option v-for="item in device.metrics" :key="item.key" :label="item.name + '（' + item.unit + '）'" :value="item.key" />
            </el-select>
          </label>
          <el-switch v-if="comparison" v-model="compareEnabled" class="compare-switch"
            :active-text="'对比 ' + comparison.name" :aria-label="'对比 ' + comparison.name" />
        </div>
        <div v-if="device" class="filter-row window-row">
          <el-radio-group :model-value="windowKind" aria-label="选择时间窗口" @update:model-value="selectWindowKind">
            <el-radio-button value="all">全部记录</el-radio-button>
            <el-radio-button value="tail">末尾 12 小时</el-radio-button>
            <el-radio-button v-if="focusedAlert" value="incident">事发前后 2 小时</el-radio-button>
          </el-radio-group>
          <el-date-picker v-model="timeLineVal" type="daterange" value-format="YYYY-MM-DD" popper-class="sample-date-range-popper"
            :default-value="defaultDates" :disabled-date="isOutsideSampleRange" aria-label="采样日期范围"
            range-separator="至" start-placeholder="开始日期" end-placeholder="结束日期"
            unlink-panels class="range-picker" @change="getDataAndChangeCol" />
          <el-button :icon="Refresh" :disabled="historyBusy" @click="retry++">刷新</el-button>
        </div>
      </div>

      <div v-if="device && range" class="scope-line">
        <div class="scope-device">
          <el-tag size="small" :type="statusType[device.status]">{{ statusText[device.status] }}</el-tag>
          <code class="mono">{{ device.code }}</code>
        </div>
        <span class="scope-window mono">
          <time :datetime="range.from">{{ formatDate(range.from) }}</time>
          <span aria-hidden="true">—</span>
          <time :datetime="range.to">{{ formatDate(range.to) }}</time>
          <span class="scope-zone">UTC+8</span>
        </span>
      </div>

      <aside v-if="focusedAlert" class="event-note" aria-label="关联告警">
        <RouterLink class="event-link" :to="'/alerts/' + focusedAlert.id">
          <el-icon><Warning /></el-icon>{{ focusedAlert.title }}<el-icon><ArrowRight /></el-icon>
        </RouterLink>
        <div class="event-details mono">
          <time :datetime="focusedAlert.occurredAt">{{ formatDate(focusedAlert.occurredAt) }}</time>
          <span>读数 {{ formatValue(focusedAlert.value) }} {{ focusedAlert.unit }}</span>
          <span>{{ focusedAlert.direction === "above" ? "上限" : "下限" }} {{ formatValue(focusedAlert.threshold) }} {{ focusedAlert.unit }}</span>
        </div>
      </aside>

      <div v-if="historyError" class="data-error">
        <el-alert :title="historyError" type="error" :closable="false" show-icon />
        <el-button @click="retry++">重新加载</el-button>
      </div>
      <el-tabs v-else-if="device" v-model="activeView" class="history-views" aria-label="数据视图">
        <el-tab-pane label="历史趋势" name="trend">
          <dl v-if="sampleStats.length" class="sample-summary" aria-label="窗口指标摘要">
            <div v-for="item in sampleStats" :key="item.label" class="sample-stat">
              <dt>{{ item.label }}</dt>
              <dd class="mono">{{ formatValue(item.value) }} <small>{{ item.unit }}</small></dd>
              <dd v-if="item.compare !== undefined" class="compare-value mono">对比 {{ formatValue(item.compare) }} {{ item.unit }}</dd>
            </div>
          </dl>
          <div v-if="activeView === 'trend'" v-loading="historyBusy" class="plot">
            <ChartCanvas v-if="option" :option="option" :label="device.name + (metric?.name ?? '') + '历史趋势'" />
            <el-empty v-else-if="!historyBusy" description="该时间窗口没有采样点" :image-size="68" />
          </div>
        </el-tab-pane>
        <el-tab-pane label="原始记录" name="records" lazy>
          <div v-loading="historyBusy" class="records-content">
            <div class="records-bar">
              <span class="muted">{{ formatValue(filteredPoints.length) }} 条采样 · 时间倒序</span>
              <el-switch v-model="onlyBreached" active-text="仅看越限采样" aria-label="仅看越限采样" @change="recordPage = 1" />
            </div>
            <div class="records-table">
            <el-table :data="recordRows" height="100%" row-key="time" empty-text="该时间窗口没有符合条件的采样点">
              <el-table-column label="采样时间（UTC+8）" min-width="155">
                <template #default="{ row }: { row: Point }"><time class="mono" :datetime="row.time">{{ formatDate(row.time) }}</time></template>
              </el-table-column>
              <el-table-column v-for="field in device.metrics" :key="field.key" :label="`${field.name}（${field.unit}）`" min-width="140">
                <template #default="{ row }: { row: Point }">
                  <span class="mono" :class="{ 'breach-val': isMetricBreached(field, row.values[field.key]) }">
                    {{ formatValue(row.values[field.key]) }}
                  </span>
                  <el-tag v-if="isMetricBreached(field, row.values[field.key])" type="danger" size="small" disable-transitions class="breach-tag">越限</el-tag>
                </template>
              </el-table-column>
            </el-table>
            </div>
            <el-pagination v-model:current-page="recordPage" v-model:page-size="recordSize" :page-sizes="[10, 20, 50]"
              :total="filteredPoints.length" :pager-count="5" layout="sizes, prev, pager, next" class="record-pages" />
          </div>
        </el-tab-pane>
      </el-tabs>
      <el-empty v-else-if="!catalogBusy && !catalogError && overview" :image-size="68"
        :description="code ? '当前设备不可用，请重新选择设备' : '暂无授权设备'" />
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { ArrowRight, Download, MagicStick, Refresh, Warning } from "@element-plus/icons-vue";
import { useRoute, useRouter } from "vue-router";
import type { EChartsOption, LineSeriesOption } from "echarts";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { thresholdVisualMap } from "../../compoents/AsyncDataEcharts/thresholdVisualMap";
import { errorMessage, getHistory, getOverview } from "../../api/thesis";
import type { Metric, Overview, Point } from "../../api/thesis";
import { formatDate, formatTick, formatValue, statusText, statusType } from "../thesis/format";

const route = useRoute();
const router = useRouter();
const overview = ref<Overview>();
const catalogBusy = ref(false);
const catalogError = ref("");
const historyBusy = ref(false);
const historyError = ref("");
const metricKey = ref("");
const windowKind = ref<"all" | "tail" | "incident" | "custom">("all");
const activeView = ref<"trend" | "records">("trend");
const timeLineVal = ref<[string, string] | null>(null);
const queriedDates = ref<[string, string] | null>(null);
const recordPage = ref(1);
const recordSize = ref(10);
const onlyBreached = ref(false);
const compareEnabled = ref(false);
const points = ref<Point[]>([]);
const comparisonPoints = ref<Point[]>([]);

function isMetricBreached(field: Metric, value: number | undefined): boolean {
  if (field.threshold === undefined || value === undefined) return false;
  const upperBound = field.key === "temperature" || field.key === "current";
  return upperBound ? value > field.threshold : value < field.threshold;
}

const filteredPoints = computed(() => {
  const fields = device.value?.metrics ?? [];
  if (!onlyBreached.value) return points.value;
  return points.value.filter((point) => fields.some((field) => isMetricBreached(field, point.values[field.key])));
});

const recordRows = computed(() => [...filteredPoints.value].reverse().slice(
  (recordPage.value - 1) * recordSize.value, recordPage.value * recordSize.value,
));
const retry = ref(0);
const code = computed(() => typeof route.query.code === "string" && route.query.code
  ? route.query.code : overview.value?.devices[0]?.code ?? "");
const device = computed(() => overview.value?.devices.find((item) => item.code === code.value));
const focusedAlert = computed(() => overview.value?.alerts.find((item) =>
  item.id === route.query.alert && item.deviceCode === code.value));
const metric = computed(() => device.value?.metrics.find((item) => item.key === metricKey.value));
const comparison = computed(() => {
  const current = device.value;
  const measurement = metric.value;
  if (!current || !measurement) return undefined;
  return overview.value?.devices.find((item) => item.code !== current.code && item.type === current.type &&
    item.metrics.some((field) => field.key === measurement.key && field.unit === measurement.unit));
});
const comparisonCode = computed(() => compareEnabled.value ? comparison.value?.code : undefined);
const defaultDates = computed<[Date, Date] | undefined>(() => {
  if (!overview.value) return undefined;
  return [new Date(overview.value.start), new Date(overview.value.end)];
});
function isOutsideSampleRange(date: Date): boolean {
  if (!overview.value) return false;
  const startDay = new Date(`${formatDate(overview.value.start).slice(0, 10)}T00:00:00+08:00`).getTime();
  const endDay = new Date(`${formatDate(overview.value.end).slice(0, 10)}T23:59:59+08:00`).getTime();
  const time = date.getTime();
  return time < startDay || time > endDay;
}
function selectWindowKind(value: string | number | boolean | undefined) {
  if (value === "all" || value === "tail" || value === "incident") {
    windowKind.value = value;
    timeLineVal.value = null;
    queriedDates.value = null;
  }
}
const range = computed(() => {
  const data = overview.value;
  if (!data) return undefined;
  const start = Date.parse(data.start);
  const end = Date.parse(data.end);
  let from = start;
  let to = end;
  const hour = 60 * 60 * 1000;
  if (windowKind.value === "custom" && queriedDates.value) {
    const [startDate, endDate] = queriedDates.value;
    return { from: `${startDate}T00:00:00+08:00`, to: `${endDate}T23:59:59+08:00` };
  }
  if (windowKind.value === "tail") from = Math.max(start, end - 12 * hour);
  if (windowKind.value === "incident" && focusedAlert.value) {
    const incident = Date.parse(focusedAlert.value.occurredAt);
    from = Math.max(start, incident - 2 * hour);
    to = Math.min(end, incident + 2 * hour);
  }
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
});

const analysisTarget = computed(() => {
  const selected = device.value;
  const channel = metric.value;
  const window = range.value;
  if (!selected || !channel || !window) return undefined;

  const prompt = `请分析 ${selected.name}（${selected.code}）的${channel.name}（${channel.unit}）。采样窗口从 ${window.from} 至 ${window.to}，请按该设备、指标和时间范围查询历史数据，给出趋势、关键采样时刻与依据。`;
  return { path: "/agent", query: { device: selected.code, prompt, draft: "1" } };
});

watch([device, focusedAlert], ([current, alert]) => {
  metricKey.value = alert?.metric ?? current?.metrics[0]?.key ?? "";
  windowKind.value = alert ? "incident" : "all";
  compareEnabled.value = false;
  onlyBreached.value = false;
  timeLineVal.value = null;
  queriedDates.value = null;
  if (alert) activeView.value = "trend";
}, { immediate: true });

watch([code, range, comparisonCode, retry], async ([selected, bounds, compared, retryCount], [prevSelected, prevBounds, prevCompared, prevRetry], onCleanup) => {
  if (!selected || !bounds) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  const force = retryCount !== (prevRetry ?? 0) && selected === prevSelected && bounds === prevBounds && compared === prevCompared;
  historyBusy.value = true;
  historyError.value = "";
  points.value = [];
  recordPage.value = 1;
  comparisonPoints.value = [];
  try {
    const [primary, other] = await Promise.all([
      getHistory(selected, bounds, controller.signal, force),
      compared ? getHistory(compared, bounds, controller.signal, force) : Promise.resolve([]),
    ]);
    if (!controller.signal.aborted) {
      points.value = primary;
      comparisonPoints.value = other;
    }
  } catch (cause) {
    if (!controller.signal.aborted) historyError.value = errorMessage(cause);
  } finally {
    if (!controller.signal.aborted) historyBusy.value = false;
  }
}, { immediate: true });

const summary = computed(() => {
  const key = metric.value?.key;
  if (!key || !points.value.length) return undefined;
  const values = points.value.map((point) => point.values[key]);
  return { count: values.length, min: Math.min(...values), max: Math.max(...values), latest: values[values.length - 1] };
});

const comparisonSummary = computed(() => {
  const key = metric.value?.key;
  if (!compareEnabled.value || !key || !comparisonPoints.value.length) return undefined;
  const values = comparisonPoints.value.map((point) => point.values[key]);
  return { count: values.length, min: Math.min(...values), max: Math.max(...values), latest: values[values.length - 1] };
});

const sampleStats = computed(() => {
  const current = summary.value;
  if (!current) return [];
  const compared = comparisonSummary.value;
  const unit = metric.value?.unit ?? "";
  return [
    { label: "窗口末值", value: current.latest, unit, compare: compared?.latest },
    { label: "最低", value: current.min, unit, compare: compared?.min },
    { label: "最高", value: current.max, unit, compare: compared?.max },
    { label: "样本量", value: current.count, unit: "点", compare: compared?.count },
  ];
});

const option = computed<EChartsOption | undefined>(() => {
  const asset = device.value;
  const channel = metric.value;
  if (!asset || !channel || !points.value.length) return undefined;
  const event = focusedAlert.value;
  const marks = [];
  if (channel.threshold !== undefined) {
    marks.push({ name: "告警阈值", yAxis: channel.threshold, label: { formatter: `阈值 ${channel.threshold} ${channel.unit}` } });
  }
  const eventTime = event?.metric === channel.key ? Date.parse(event.occurredAt) : undefined;
  const trigger = points.value.find((point) => Date.parse(point.time) === eventTime);
  if (trigger) {
    marks.push({ name: "告警触发", xAxis: Date.parse(trigger.time), label: { formatter: "告警触发" } });
  }
  const hasComparison = Boolean(comparison.value && comparisonPoints.value.length);
  const series: LineSeriesOption[] = [{
    name: asset.name, type: "line", showSymbol: false, data: points.value.map((point) => [Date.parse(point.time), point.values[channel.key]]),
    lineStyle: { width: 2.3 },
    areaStyle: hasComparison ? undefined : {
      color: {
        type: "linear", x: 0, y: 0, x2: 0, y2: 1,
        colorStops: [{ offset: 0, color: "#3e53bd26" }, { offset: 1, color: "#3e53bd03" }],
      },
    },
    markLine: {
      symbol: "none", lineStyle: { color: "#a35e17", type: "dashed", width: 1.4 },
      label: { color: "#894d13", position: "insideEndTop" }, data: marks,
    },
    markPoint: trigger ? {
      symbol: "circle", symbolSize: 12, label: { show: false },
      itemStyle: { color: "#a35e17", borderColor: "#fff", borderWidth: 2 },
      data: [{ name: "触发采样", coord: [Date.parse(trigger.time), trigger.values[channel.key]] }],
    } : undefined,
  }];
  if (comparison.value && comparisonPoints.value.length) {
    series.push({
      name: comparison.value.name, type: "line", showSymbol: false, lineStyle: { width: 2 },
      data: comparisonPoints.value.map((point) => [Date.parse(point.time), point.values[channel.key]]),
    });
  }
  const values = [...points.value, ...comparisonPoints.value].map((point) => point.values[channel.key]);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const threshold = channel.threshold;
  const upperBound = channel.key === "temperature" || channel.key === "current";
  return {
    color: ["#3e53bd", "#65758e"],
    animationDuration: 420,
    animationEasing: "cubicOut",
    visualMap: !hasComparison && threshold !== undefined
      ? thresholdVisualMap(threshold, { min: low, max: high }, upperBound, { normal: "#3e53bd", breached: "#c23d32" })
      : undefined,
    grid: { top: 46, left: 12, right: 24, bottom: 47, containLabel: true },
    legend: { top: 10, right: 18, textStyle: { color: "#627088" } },
    tooltip: {
      trigger: "axis",
      renderMode: "richText", backgroundColor: "#1b293a", borderColor: "#334b68", textStyle: { color: "#f3f7fc" },
      formatter: (data) => {
        const items = Array.isArray(data) ? data : [data];
        const time = items[0]?.value;
        if (!Array.isArray(time) || typeof time[0] !== "number") return "";
        return [
          formatDate(time[0]),
          ...items.flatMap((item) => {
            const sample = item.value;
            return Array.isArray(sample) && typeof sample[1] === "number"
              ? [`${item.seriesName}  ${formatValue(sample[1])} ${channel.unit}`] : [];
          }),
        ].join("\n");
      },
      axisPointer: {
        type: "cross",
        label: {
          formatter: (item) => {
            if (typeof item.value !== "number") return String(item.value);
            return item.axisDimension === "x" ? formatDate(item.value) : formatValue(item.value);
          },
        },
      },
    },
    xAxis: { type: "time", axisLabel: { formatter: formatTick, hideOverlap: true, color: "#526275" }, axisLine: { lineStyle: { color: "#cbd8e6" } } },
    yAxis: {
      type: "value", name: channel.unit, scale: true,
      min: threshold !== undefined && threshold <= low ? Math.floor(threshold - Math.max((high - threshold) * 0.06, 1)) : undefined,
      max: threshold !== undefined && threshold >= high ? Math.ceil(threshold + Math.max((threshold - low) * 0.06, 1)) : undefined,
      axisLabel: { color: "#526275" }, nameTextStyle: { color: "#364b61" },
      splitLine: { lineStyle: { color: "#e2ebf3", type: "dashed" } },
    },
    dataZoom: [
      { type: "inside" },
      { type: "slider", height: 17, bottom: 10, showDetail: false, borderColor: "#d5e1ee",
        backgroundColor: "#f3f7fc", fillerColor: "#3e53bd26", handleStyle: { color: "#3e53bd" } },
    ],
    series,
  };
});

function getDataAndChangeCol() {
  const nextDates: [string, string] | null = timeLineVal.value ? [...timeLineVal.value] : null;
  const nextKind = nextDates ? "custom" : "all";
  const sameDates = JSON.stringify(queriedDates.value) === JSON.stringify(nextDates);
  queriedDates.value = nextDates;
  windowKind.value = nextKind;
  if (sameDates) retry.value++;
}

function exportCsv() {
  const current = device.value;
  if (!current || !points.value.length) return;
  const headers = ["采样时间(UTC+8)", ...current.metrics.map((field) => `${field.name}(${field.unit})`)];
  const rows = points.value.map((point) => [
    formatDate(point.time),
    ...current.metrics.map((field) => String(point.values[field.key] ?? "")),
  ]);
  const csvContent = "\uFEFF" + [headers, ...rows]
    .map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(","))
    .join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${current.code}_${current.name}_采样记录.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function selectDevice(selected: string) {
  void router.replace({ path: "/dataCenter", query: { code: selected } });
}
async function loadCatalog(force = false) {
  catalogBusy.value = true;
  catalogError.value = "";
  try { overview.value = await getOverview(force); } catch (cause) { catalogError.value = errorMessage(cause); }
  finally { catalogBusy.value = false; }
}
onMounted(loadCatalog);
</script>

<style scoped>
.data-workspace {
  container: data-workspace / inline-size;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  color: var(--ink);
}
.data-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
}
.data-header h1 {
  margin: 0;
  font-size: clamp(23px, 2.2vw, 29px);
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -.034em;
}
.data-header p {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.4;
}
.data-actions, .scope-device {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.analysis-link {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 32px;
  padding: 0 11px;
  border: 1px solid var(--accent);
  border-radius: 9px;
  background: var(--accent);
  color: #fff;
  font-size: 13px;
  font-weight: 680;
  white-space: nowrap;
}
.analysis-link:hover { background: color-mix(in srgb, var(--accent) 86%, #101b20); }
.analysis-arrow { opacity: .8; }
.explorer-panel {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  padding: 0;
  overflow: clip;
  background: var(--surface);
}
.filters {
  display: grid;
  flex: 0 0 auto;
  gap: 12px;
  padding: 16px 18px;
  background: var(--surface-raised);
}
.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  min-width: 0;
}
.filter-field {
  display: flex;
  flex: 0 1 232px;
  align-items: center;
  gap: 8px;
  min-width: 144px;
  max-width: 100%;
  color: var(--muted);
  font-size: 12px;
  font-weight: 650;
  white-space: nowrap;
}
.filter-field :deep(.el-select) { min-width: 0; }
.compare-switch { margin-inline-start: auto; }
.range-picker.el-range-editor { flex: 0 1 220px; min-width: min(202px, 100%); }
.scope-line {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  padding: 9px 18px;
  border-block: 1px solid var(--border);
  background: var(--surface);
  color: var(--ink);
  font-size: 12px;
}
.scope-line code { font-weight: 700; }
.scope-window, .event-details { display: flex; flex-wrap: wrap; gap: 3px 8px; }
.scope-window time, .event-details span { white-space: nowrap; }
.scope-zone { color: var(--muted); }
.event-note {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 14px;
  padding: 8px 14px;
  border-bottom: 1px solid #efdeca;
  background: #fff5e6;
  color: #76501e;
  font-size: 12px;
}
.event-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 700;
}
.event-link:hover { text-decoration: underline; text-underline-offset: 3px; }
.data-error { display: flex; align-items: center; gap: 8px; padding: 8px 14px; }
.history-views {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  padding: 0 18px 14px;
}
.history-views :deep(.el-tabs__item) { height: 42px; font-weight: 600; }
.history-views :deep(.el-tabs__nav-wrap::after) { height: 1px; background: var(--border); }
.history-views :deep(.el-tabs__header) { order: -1; flex: 0 0 auto; margin: 0 0 8px; }
.history-views :deep(.el-tabs__content) { flex: 1 1 auto; min-height: 0; }
.history-views :deep(.el-tab-pane) {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-height: 0;
}
.sample-summary {
  display: grid;
  flex: 0 0 auto;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  margin: 0;
  border: 1px solid var(--border);
  border-radius: 11px;
  background: var(--surface-raised);
}
.sample-stat { min-width: 0; padding: 10px 14px; }
.sample-stat + .sample-stat { border-inline-start: 1px solid var(--border); }
.sample-stat dt { color: var(--muted); font-size: 12px; line-height: 1.4; }
.sample-stat dd {
  margin: 2px 0 0;
  color: var(--ink);
  font-size: clamp(16px, 1.65vw, 23px);
  font-weight: 700;
  line-height: 1.2;
}
.sample-stat:first-child dd { color: var(--accent); }
.sample-stat dd small { color: var(--muted); font-size: 11px; font-weight: 500; }
.sample-stat .compare-value { color: var(--muted); font-size: 11px; font-weight: 600; line-height: 1.3; }
.plot { flex: 1 1 auto; min-height: 0; min-width: 0; }
.records-content { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; gap: 8px; }
.records-table { flex: 1 1 auto; min-height: 0; overflow: hidden; }
.records-bar, .record-pages { display: flex; flex: 0 0 auto; flex-wrap: wrap; align-items: center; gap: 8px; }
.records-bar { justify-content: space-between; }
.record-pages { justify-content: flex-end; padding-top: 8px; border-top: 1px solid var(--border); }
.breach-val { color: var(--el-color-danger); font-weight: 700; }
.breach-tag { margin-left: 6px; vertical-align: 1px; }

@container data-workspace (max-width: 695px) {
  .filter-field { flex: 1 1 140px; min-width: 122px; }
  .compare-switch { margin-inline-start: 0; }
  .filter-row { gap: 7px 8px; }
  .filters { gap: 6px; padding: 8px 10px; }
  .scope-line, .event-note { padding-inline: 10px; }
  .history-views { padding-inline: 10px; }
}

@container data-workspace (max-width: 410px) {
  .data-header p, .analysis-arrow { display: none; }
  .data-header { align-items: start; }
  .data-actions { gap: 6px; }
  .sample-stat { padding-inline: 5px; }
  .sample-stat dd { font-size: 14px; }
  .scope-window { font-size: 10.5px; }
  .record-pages :deep(.el-pagination__sizes) { margin-inline: 0; }
}

@media (max-height: 575px) {
  .data-workspace { min-height: 440px; }
}
</style>

<style>
/* Element Plus teleports the picker outside the workspace. */
@media (max-width: 680px) {
  .sample-date-range-popper .el-date-range-picker {
    width: min(360px, calc(100vw - 28px));
  }
  .sample-date-range-popper .el-picker-panel__body-wrapper {
    max-height: min(440px, 52dvh);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .sample-date-range-popper .el-date-range-picker .el-picker-panel__body {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .sample-date-range-popper .el-date-range-picker__content {
    float: none;
    width: 100%;
    padding: 10px 12px;
  }
  .sample-date-range-popper .el-date-range-picker__content.is-left {
    border-right: 0;
    border-bottom: 1px solid var(--border);
  }
}
</style>
