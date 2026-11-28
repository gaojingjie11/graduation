<template>
  <section class="data-workspace" aria-labelledby="data-title">
    <header class="data-header">
      <div>
        <h1 id="data-title">数据</h1>
      </div>
      <div v-if="device" class="data-actions">
        <RouterLink class="twin-link" :to="`/device/${encodeURIComponent(device.code)}`">
          <el-icon><Monitor /></el-icon>详情
        </RouterLink>
        <el-button :icon="Download" :disabled="!csvSourcePoints.length" @click="exportCsv">
          导出
        </el-button>
        <RouterLink v-if="analysisTarget" :to="analysisTarget" class="analysis-link">
          <el-icon><MagicStick /></el-icon>AI 分析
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
          <label v-if="crossChannelOptions.length" class="filter-field cross-field">
            <span>叠加对照</span>
            <el-select v-model="compareChannelId" clearable placeholder="可选：叠加任意关联指标" aria-label="选择叠加对照设备指标">
              <el-option v-for="opt in crossChannelOptions" :key="opt.id" :label="opt.label" :value="opt.id" />
            </el-select>
          </label>
          <el-switch v-else-if="comparison" v-model="compareSameType" class="compare-switch"
            :active-text="'对比 ' + comparison.name" :aria-label="'对比 ' + comparison.name" />
        </div>
        <div v-if="device" class="filter-row window-row">
          <el-radio-group :model-value="windowKind" aria-label="选择时间窗口" @update:model-value="selectWindowKind">
            <el-radio-button v-if="linkedWindow" value="selection">选定时段</el-radio-button>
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
        <div class="scope-period">
          <span class="scope-window mono">
            <time :datetime="range.from">{{ formatDate(range.from) }}</time>
            <span aria-hidden="true">—</span>
            <time :datetime="range.to">{{ formatDate(range.to) }}</time>
            <span class="scope-zone">UTC+8</span>
          </span>
          <div v-if="windowTrack" class="window-track" title="所选时段在全部记录中的位置" aria-hidden="true">
            <span class="selected-window" :style="{ left: windowTrack.from + '%', right: (100 - windowTrack.to) + '%' }"></span>
            <span v-if="windowTrack.event !== undefined" class="window-trigger" :style="{ left: windowTrack.event + '%' }"></span>
          </div>
        </div>
        <span v-if="activeCompare && correlationStat.correlation !== null" class="corr-badge mono">
          对齐 {{ formatValue(correlationStat.alignedSamples) }} 点 · r =
          <strong>{{ correlationStat.correlation > 0 ? `+${correlationStat.correlation}` : correlationStat.correlation }}</strong>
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
              <dt><el-icon aria-hidden="true"><component :is="item.icon" /></el-icon>{{ item.label }}</dt>
              <dd class="mono">{{ formatValue(item.value) }} <small>{{ item.unit }}</small></dd>
              <dd v-if="item.compare !== undefined" class="compare-value mono">对照 {{ formatValue(item.compare) }} {{ item.compareUnit }}</dd>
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
import { Aim, ArrowRight, Bottom, DataLine, Download, MagicStick, Monitor, Refresh, Top, Warning } from "@element-plus/icons-vue";
import { useRoute, useRouter } from "vue-router";
import type { EChartsOption, LineSeriesOption } from "echarts";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { thresholdVisualMap } from "../../compoents/AsyncDataEcharts/thresholdVisualMap";
import { errorMessage, getHistory, getOverview } from "../../api/thesis";
import type { Device, Metric, Overview, Point } from "../../api/thesis";
import { formatDate, formatTick, formatValue, statusText, statusType } from "../thesis/format";
import { alignCorrelation, isMetricBreached, isUpperBoundMetric } from "../thesis/metrics";

interface CrossChannel {
  id: string;
  device: Device;
  metric: Metric;
  label: string;
}

const route = useRoute();
const router = useRouter();
const overview = ref<Overview>();
const catalogBusy = ref(false);
const catalogError = ref("");
const historyBusy = ref(false);
const historyError = ref("");
const metricKey = ref("");
const windowKind = ref<"all" | "tail" | "incident" | "custom" | "selection">("all");
const activeView = ref<"trend" | "records">("trend");
const timeLineVal = ref<[string, string] | null>(null);
const queriedDates = ref<[string, string] | null>(null);
const recordPage = ref(1);
const recordSize = ref(10);
const onlyBreached = ref(false);
const compareSameType = ref(false);
const compareChannelId = ref("");
const points = ref<Point[]>([]);
const comparisonPoints = ref<Point[]>([]);

const filteredPoints = computed(() => {
  const fields = device.value?.metrics ?? [];
  if (!onlyBreached.value) return points.value;
  return points.value.filter((point) => fields.some((field) => isMetricBreached(field, point.values[field.key])));
});

const csvSourcePoints = computed(() => (onlyBreached.value && activeView.value === "records" ? filteredPoints.value : points.value));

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

const crossChannelOptions = computed<CrossChannel[]>(() => {
  const list = overview.value?.devices ?? [];
  const currentId = `${code.value}:${metricKey.value}`;
  return list.flatMap((dev) =>
    dev.metrics
      .filter((m) => `${dev.code}:${m.key}` !== currentId)
      .map((m) => ({
        id: `${dev.code}:${m.key}`,
        device: dev,
        metric: m,
        label: `${dev.name} · ${m.name} (${m.unit})`,
      })),
  );
});

const activeCompare = computed<{ device: Device; metric: Metric } | undefined>(() => {
  if (crossChannelOptions.value.length && compareChannelId.value) {
    const found = crossChannelOptions.value.find((item) => item.id === compareChannelId.value);
    return found ? { device: found.device, metric: found.metric } : undefined;
  }
  if (compareSameType.value && comparison.value && metric.value) {
    return { device: comparison.value, metric: metric.value };
  }
  return undefined;
});

const comparisonCode = computed(() => activeCompare.value?.device.code);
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
const linkedWindow = computed(() => {
  const ov = overview.value;
  if (!ov || !device.value || typeof route.query.from !== 'string' || typeof route.query.to !== 'string') return;
  const from = Math.max(Date.parse(ov.start), Date.parse(route.query.from));
  const to = Math.min(Date.parse(ov.end), Date.parse(route.query.to));
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) return;
  return {from:new Date(from).toISOString(), to:new Date(to).toISOString()};
});
function selectWindowKind(value: string | number | boolean | undefined) {
  if (value === "all" || value === "tail" || value === "incident" || value === "selection") {
    windowKind.value = value;
    timeLineVal.value = null;
    queriedDates.value = null;
  }
}
const range = computed(() => {
  const data = overview.value;
  if (!data) return undefined;
  if (windowKind.value === "selection" && linkedWindow.value) return linkedWindow.value;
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

const windowTrack = computed(() => {
  const full = overview.value;
  const selected = range.value;
  if (!full || !selected) return;
  const start = Date.parse(full.start);
  const span = Date.parse(full.end) - start;
  if (!Number.isFinite(span) || span <= 0) return;
  const percent = (time: string) => Math.max(0, Math.min(100, (Date.parse(time) - start) / span * 100));
  const event = focusedAlert.value?.occurredAt;
  return {
    from: percent(selected.from),
    to: percent(selected.to),
    event: event && Number.isFinite(Date.parse(event)) ? percent(event) : undefined,
  };
});

const correlationStat = computed(() => {
  const cmp = activeCompare.value;
  const primary = metric.value;
  if (!cmp || !primary || !points.value.length || !comparisonPoints.value.length) {
    return { correlation: null, alignedSamples: 0 };
  }
  return alignCorrelation(points.value, primary.key, comparisonPoints.value, cmp.metric.key);
});

const analysisTarget = computed(() => {
  const selected = device.value;
  const channel = metric.value;
  const window = range.value;
  if (!selected || !channel || !window) return undefined;
  const cmp = activeCompare.value;
  const prompt = cmp
    ? `请结合 ${window.from} 至 ${window.to} 的采样窗口，对比分析 ${selected.name}（${selected.code}）的${channel.name}与 ${cmp.device.name}（${cmp.device.code}）的${cmp.metric.name}（观察相关系数 r=${correlationStat.value.correlation ?? "待计算"}），给出越限时刻、统计依据与排查建议。`
    : `请分析 ${selected.name}（${selected.code}）的${channel.name}（${channel.unit}）。采样窗口从 ${window.from} 至 ${window.to}，请按该设备、指标和时间范围查询历史数据，给出趋势、关键采样时刻与依据。`;
  return {
    path: "/agent",
    query: {
      ...(!cmp || cmp.device.code === selected.code ? { device: selected.code } : {}),
      prompt,
      draft: "1",
    },
  };
});

watch([device, focusedAlert, () => route.fullPath], ([current, alert]) => {
  metricKey.value = current?.metrics.find(m => m.key === route.query.metric)?.key ?? alert?.metric ?? current?.metrics[0]?.key ?? "";
  windowKind.value = linkedWindow.value ? "selection" : alert ? "incident" : "all";
  compareSameType.value = false;
  compareChannelId.value = crossChannelOptions.value.find(o => o.id === route.query.compare)?.id ?? "";
  onlyBreached.value = false;
  timeLineVal.value = null;
  queriedDates.value = null;
  if (alert) activeView.value = "trend";
}, { immediate: true });

watch([code, range, comparisonCode, retry], async ([selected, bounds, compared, retryCount], [prevSelected, prevBounds, prevCompared, prevRetry], onCleanup) => {
  if (!device.value || !selected || !bounds) { points.value = []; comparisonPoints.value = []; historyBusy.value = false; return; }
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
      compared ? (compared === selected ? getHistory(selected, bounds, controller.signal, force) : getHistory(compared, bounds, controller.signal, force)) : Promise.resolve([]),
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
  const cmp = activeCompare.value;
  if (!cmp || !comparisonPoints.value.length) return undefined;
  const values = comparisonPoints.value.map((point) => point.values[cmp.metric.key]);
  return { count: values.length, min: Math.min(...values), max: Math.max(...values), latest: values[values.length - 1], unit: cmp.metric.unit };
});

const sampleStats = computed(() => {
  const current = summary.value;
  if (!current) return [];
  const compared = comparisonSummary.value;
  const unit = metric.value?.unit ?? "";
  return [
    { label: "窗口末值", icon: Aim, value: current.latest, unit, compare: compared?.latest, compareUnit: compared?.unit ?? "" },
    { label: "最低", icon: Bottom, value: current.min, unit, compare: compared?.min, compareUnit: compared?.unit ?? "" },
    { label: "最高", icon: Top, value: current.max, unit, compare: compared?.max, compareUnit: compared?.unit ?? "" },
    { label: "样本量", icon: DataLine, value: current.count, unit: "点", compare: compared?.count, compareUnit: "点" },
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
  const focus = typeof route.query.at === 'string' ? Date.parse(route.query.at) : NaN;
  if (Number.isFinite(focus) && range.value && focus >= Date.parse(range.value.from) && focus <= Date.parse(range.value.to)) {
    marks.push({name:'焦点时刻', xAxis:focus, label:{formatter:'焦点时刻'}});
  }
  const eventTime = event?.metric === channel.key ? Date.parse(event.occurredAt) : undefined;
  const trigger = points.value.find((point) => Date.parse(point.time) === eventTime);
  if (trigger) {
    marks.push({ name: "告警触发", xAxis: Date.parse(trigger.time), label: { formatter: "告警触发" } });
  }
  const cmp = activeCompare.value;
  const hasComparison = Boolean(cmp && comparisonPoints.value.length);
  const dualUnit = hasComparison && cmp!.metric.unit !== channel.unit;

  const series: LineSeriesOption[] = [{
    name: `${asset.name} · ${channel.name}`,
    type: "line",
    showSymbol: false,
    data: points.value.map((point) => [Date.parse(point.time), point.values[channel.key]]),
    lineStyle: { width: 2.3 },
    areaStyle: hasComparison ? undefined : {
      color: {
        type: "linear", x: 0, y: 0, x2: 0, y2: 1,
        colorStops: [{ offset: 0, color: "rgba(59, 98, 132, 0.16)" }, { offset: 1, color: "rgba(59, 98, 132, 0.01)" }],
      },
    },
    markLine: {
      symbol: "none", lineStyle: { color: "#d95f24", type: "dashed", width: 1.4 },
      label: { color: "#b94c19", position: "insideEndTop" }, data: marks,
    },
    markPoint: trigger ? {
      symbol: "circle", symbolSize: 12, label: { show: false },
      itemStyle: { color: "#d95f24", borderColor: "#fff", borderWidth: 2 },
      data: [{ name: "触发采样", coord: [Date.parse(trigger.time), trigger.values[channel.key]] }],
    } : undefined,
  }];

  if (cmp && comparisonPoints.value.length) {
    series.push({
      name: `${cmp.device.name} · ${cmp.metric.name}`,
      type: "line",
      yAxisIndex: dualUnit ? 1 : 0,
      showSymbol: false,
      lineStyle: { width: 2, color: "#d95f24" },
      itemStyle: { color: "#d95f24" },
      data: comparisonPoints.value.map((point) => [Date.parse(point.time), point.values[cmp.metric.key]]),
    });
  }

  const primaryVals = points.value.map((point) => point.values[channel.key]);
  const low = Math.min(...primaryVals);
  const high = Math.max(...primaryVals);
  const threshold = channel.threshold;
  const upperBound = isUpperBoundMetric(channel.key);

  const yAxes: NonNullable<EChartsOption["yAxis"]> = [{
    type: "value",
    name: channel.unit,
    scale: true,
    min: !dualUnit && threshold !== undefined && threshold <= low ? Math.floor(threshold - Math.max((high - threshold) * 0.06, 1)) : undefined,
    max: !dualUnit && threshold !== undefined && threshold >= high ? Math.ceil(threshold + Math.max((threshold - low) * 0.06, 1)) : undefined,
    axisLabel: { color: "#5a6a82", formatter: formatValue },
    nameTextStyle: { color: "#152132" },
    splitLine: { lineStyle: { color: "#e5ecf5", type: "dashed" } },
  }];

  if (dualUnit && cmp) {
    yAxes.push({
      type: "value",
      name: cmp.metric.unit,
      scale: true,
      position: "right",
      axisLabel: { color: "#d95f24", formatter: formatValue },
      nameTextStyle: { color: "#d95f24" },
      splitLine: { show: false },
    });
  }

  return {
    color: ["#3b6284", "#c57438"],
    animationDuration: 420,
    animationEasing: "cubicOut",
    visualMap: !hasComparison && threshold !== undefined
      ? thresholdVisualMap(threshold, { min: low, max: high }, upperBound, { normal: "#3b6284", breached: "#c44949" })
      : undefined,
    grid: { top: 46, left: 12, right: dualUnit ? 54 : 24, bottom: 47, containLabel: true },
    legend: { top: 10, right: 18, textStyle: { color: "#5a6a82" } },
    tooltip: {
      trigger: "axis",
      renderMode: "richText",
      backgroundColor: "#152132",
      borderColor: "#2d4363",
      textStyle: { color: "#f0f5fc" },
      formatter: (data) => {
        const items = Array.isArray(data) ? data : [data];
        const time = items[0]?.value;
        if (!Array.isArray(time) || typeof time[0] !== "number") return "";
        return [
          formatDate(time[0]),
          ...items.flatMap((item, idx) => {
            const sample = item.value;
            const u = idx === 0 ? channel.unit : cmp?.metric.unit ?? channel.unit;
            return Array.isArray(sample) && typeof sample[1] === "number"
              ? [`${item.seriesName}  ${formatValue(sample[1])} ${u}`] : [];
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
    xAxis: { type: "time", axisLabel: { formatter: formatTick, hideOverlap: true, color: "#5a6a82" }, axisLine: { lineStyle: { color: "#ced9e8" } } },
    yAxis: yAxes,
    dataZoom: [
      { type: "inside" },
      { type: "slider", height: 17, bottom: 10, showDetail: false, borderColor: "#dfe5ec",
        backgroundColor: "#f7f9fb", fillerColor: "rgba(59, 98, 132, 0.14)", handleStyle: { color: "#3b6284" } },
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
  const rowsData = csvSourcePoints.value;
  if (!current || !rowsData.length) return;
  const headers = ["采样时间(UTC+8)", ...current.metrics.map((field) => `${field.name}(${field.unit})`)];
  const rows = rowsData.map((point) => [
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
  link.download = `${current.code}_${current.name}_${onlyBreached.value && activeView.value === "records" ? "越限" : "采样记录"}.csv`;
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
.data-header h1 { margin: 0; font-size: clamp(23px, 2.2vw, 29px); font-weight: 700; line-height: 1.15; letter-spacing: -.034em; }
.data-header p { margin: 4px 0 0; color: var(--muted); font-size: 12px; line-height: 1.4; }
.data-actions, .scope-device { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.twin-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 11px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface);
  color: var(--accent);
  font-size: 12.5px;
  font-weight: 640;
}
.twin-link:hover { border-color: var(--accent); background: var(--accent-soft); }
.analysis-link {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 32px;
  padding: 0 12px;
  border: 1px solid var(--accent);
  border-radius: 9px;
  background: var(--accent);
  color: #fff;
  font-size: 13px;
  font-weight: 680;
  white-space: nowrap;
}
.analysis-link:hover { background: var(--accent-hover); }
.analysis-arrow { opacity: .8; }
.explorer-panel { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; padding: 0; overflow: clip; background: var(--surface); }
.filters { display: grid; flex: 0 0 auto; gap: 12px; padding: 14px 18px; background: var(--surface-raised); }
.filter-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; min-width: 0; }
.filter-field { display: flex; flex: 0 1 224px; align-items: center; gap: 8px; min-width: 144px; max-width: 100%; color: var(--muted); font-size: 12px; font-weight: 650; white-space: nowrap; }
.filter-field.cross-field { flex: 1 1 260px; max-width: 340px; margin-inline-start: auto; }
.filter-field :deep(.el-select) { min-width: 0; width: 100%; }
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
.scope-period { display: grid; gap: 5px; min-width: 0; }
.window-track {
  position: relative;
  height: 4px;
  margin-inline: 1px;
  border-radius: 5px;
  background: var(--inset);
}
.selected-window {
  position: absolute;
  inset-block: 0;
  min-width: 2px;
  border-radius: inherit;
  background: var(--accent);
  transition: left .23s var(--ease-out), right .23s var(--ease-out);
}
.window-trigger {
  position: absolute;
  top: 50%;
  width: 8px;
  height: 8px;
  border: 1px solid var(--surface);
  border-radius: 50%;
  background: var(--status-warning);
  transform: translate(-50%, -50%);
}
.scope-zone { color: var(--muted); }
.corr-badge {
  margin-inline-start: auto;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 11.5px;
}
.event-note {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 14px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--heat-soft);
  color: var(--heat);
  font-size: 12px;
}
.event-link { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; }
.event-link:hover { text-decoration: underline; text-underline-offset: 3px; }
.data-error { display: flex; align-items: center; gap: 8px; padding: 8px 14px; }
.history-views { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; padding: 0 18px 14px; }
.history-views :deep(.el-tabs__item) { height: 42px; font-weight: 600; }
.history-views :deep(.el-tabs__nav-wrap::after) { height: 1px; background: var(--border); }
.history-views :deep(.el-tabs__header) { order: -1; flex: 0 0 auto; margin: 0 0 8px; }
.history-views :deep(.el-tabs__content) { flex: 1 1 auto; min-height: 0; }
.history-views :deep(.el-tab-pane) { display: flex; flex-direction: column; gap: 8px; height: 100%; min-height: 0; }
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
.sample-stat dt { display: flex; align-items: center; gap: 5px; color: var(--muted); font-size: 12px; line-height: 1.4; }
.sample-stat dt .el-icon { color: var(--accent); font-size: 13px; }
.sample-stat dd { margin: 2px 0 0; color: var(--ink); font-size: clamp(16px, 1.65vw, 23px); font-weight: 700; line-height: 1.2; }
.sample-stat:first-child dd { color: var(--accent); }
.sample-stat dd small { color: var(--muted); font-size: 11px; font-weight: 500; }
.sample-stat .compare-value { color: var(--heat); font-size: 11px; font-weight: 600; line-height: 1.3; margin-top: 3px; }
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
  .filter-field.cross-field, .compare-switch, .corr-badge { margin-inline-start: 0; max-width: 100%; }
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
  .sample-stat dt .el-icon { display: none; }
  .scope-period { width: 100%; }
  .scope-window { font-size: 10.5px; }
  .record-pages :deep(.el-pagination__sizes) { margin-inline: 0; }
}

@media (max-height: 575px) {
  .data-workspace { min-height: 440px; }
}
</style>

<style>
@media (max-width: 680px) {
  .sample-date-range-popper .el-date-range-picker { width: min(360px, calc(100vw - 28px)); }
  .sample-date-range-popper .el-picker-panel__body-wrapper { max-height: min(440px, 52dvh); overflow-y: auto; overscroll-behavior: contain; }
  .sample-date-range-popper .el-date-range-picker .el-picker-panel__body { display: flex; flex-direction: column; min-width: 0; }
  .sample-date-range-popper .el-date-range-picker__content { float: none; width: 100%; padding: 10px 12px; }
  .sample-date-range-popper .el-date-range-picker__content.is-left { border-right: 0; border-bottom: 1px solid var(--border); }
}
</style>
