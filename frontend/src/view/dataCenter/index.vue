<template>
  <section ref="ledgerPage" class="data-workspace" aria-label="采样分析">
    <section class="panel explorer-panel" :aria-busy="catalogBusy" aria-label="采样分析">
      <WorkspaceState v-if="catalogBusy" busy title="正在读取设备目录" />
      <WorkspaceState v-else-if="catalogError" error :title="catalogError" @action="loadCatalog(true)" />
      <div v-if="overview" class="filters">
        <div class="filter-row">
          <label class="filter-field">
            <span>设备</span>
            <el-select :model-value="code" placeholder="选择要查询的设备" aria-label="选择设备" @update:model-value="selectDevice">
              <el-option v-for="item in overview.devices" :key="item.code" :label="item.name" :value="item.code" />
            </el-select>
          </label>
          <label v-if="device" class="filter-field">
            <span>指标</span>
            <el-select v-model="metricKey" aria-label="选择指标">
              <el-option v-for="item in device.metrics" :key="item.key" :label="item.name + '（' + item.unit + '）'" :value="item.key" />
            </el-select>
          </label>
          <label v-if="device && crossChannelOptions.length" class="filter-field cross-field">
            <span>叠加对照</span>
            <el-select v-model="compareChannelId" clearable placeholder="可选：叠加关联指标" aria-label="选择叠加对照设备指标">
              <el-option v-for="opt in crossChannelOptions" :key="opt.id" :label="opt.label" :value="opt.id" />
            </el-select>
          </label>
          <el-switch v-else-if="comparison" v-model="compareSameType" class="compare-switch"
            :active-text="'对比 ' + comparison.name" :aria-label="'对比 ' + comparison.name" />
        </div>
        <div v-if="device" class="filter-row window-row">
          <el-radio-group :model-value="windowKind" size="small" aria-label="选择时间窗口" @update:model-value="selectWindowKind">
            <el-radio-button v-if="linkedWindow" value="selection">选定时段</el-radio-button>
            <el-radio-button value="all">全部</el-radio-button>
            <el-radio-button value="tail">近 12 小时</el-radio-button>
            <el-radio-button v-if="focusedAlert" value="incident">事发前后 2 小时</el-radio-button>
          </el-radio-group>
          <el-date-picker v-model="timeLineVal" type="daterange" size="small" value-format="YYYY-MM-DD" popper-class="sample-date-range-popper"
            :default-value="defaultDates" :disabled-date="isOutsideSampleRange" aria-label="采样日期范围"
            range-separator="至" start-placeholder="开始日期" end-placeholder="结束日期"
            unlink-panels class="range-picker" @change="getDataAndChangeCol" />
          <el-button size="small" :icon="Refresh" :disabled="historyBusy || comparisonBusy" @click="retry++; compareRetry++">刷新</el-button>

          <span v-if="windowKind === 'selection' && linkedWindow" class="selection-window mono">
            {{ formatDate(linkedWindow.from) }} 至 {{ formatDate(linkedWindow.to) }}（UTC+8）
          </span>
          <div class="data-actions">
            <button v-if="returnLabel" type="button" class="return-analysis" @click="router.back()">{{ returnLabel }}</button>
            <RouterLink class="twin-link" :to="`/device/${encodeURIComponent(device.code)}`">
              <el-icon><Monitor /></el-icon>档案
            </RouterLink>
            <el-button size="small" :icon="Download" :disabled="!csvSourcePoints.length" @click="exportCsv">
              导出
            </el-button>
            <RouterLink v-if="analysisTarget && deviceAllows(device, permission.analysis) && (!activeCompare || deviceAllows(activeCompare.device, permission.analysis))" :to="analysisTarget" class="analysis-link">
              <el-icon><MagicStick /></el-icon>AI 分析
            </RouterLink>
          </div>
        </div>
      </div>

      <WorkspaceState v-if="activeCompare && comparisonBusy && !historyError" compact busy title="正在读取对照采样" />
      <WorkspaceState v-else-if="activeCompare && comparisonError && !historyError" class="compare-failure"
        compact error :title="activeCompare.device.code + ' 对照采样读取失败'" @action="compareRetry++" />
      <WorkspaceState v-else-if="activeCompare && !historyBusy && summary && !comparisonSummary"
        compact :title="activeCompare.device.code + ' 对照指标在该时段没有采样'" />
      <div v-else-if="activeCompare && correlationStat.correlation !== null" class="scope-line">
        <span class="corr-badge mono">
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
          <span v-if="Number.isFinite(focusedAlert.value)">读数 {{ formatValue(focusedAlert.value) }} {{ focusedAlert.unit }}</span>
          <span>{{ focusedAlert.direction === "above" ? "上限" : "下限" }} {{ formatValue(focusedAlert.threshold) }} {{ focusedAlert.unit }}</span>
        </div>
      </aside>

      <WorkspaceState v-if="historyError" error :title="historyError" @action="retry++" />
      <el-tabs v-else-if="device" v-model="activeView" class="history-views" aria-label="数据视图">
        <el-tab-pane label="历史趋势" name="trend">
          <dl v-if="sampleStats.length" class="sample-summary" aria-label="窗口指标摘要">
            <div v-for="item in sampleStats" :key="item.label" class="sample-stat">
              <dt>{{ item.label }}</dt>
              <dd class="mono">{{ formatValue(item.value) }} <small>{{ item.unit }}</small></dd>
              <dd v-if="item.compare !== undefined" class="compare-value mono">对照 {{ formatValue(item.compare) }} {{ item.compareUnit }}</dd>
            </div>
            <div v-if="gapNotice" class="gap-notice">
              <dt>采样中断</dt><dd>{{ gapNotice }}</dd>
            </div>
          </dl>
          <div v-if="activeView === 'trend'" v-loading="historyBusy" class="plot">
            <ChartCanvas v-if="option" :option="option" :label="device.name + (metric?.name ?? '') + '历史趋势'" />
            <WorkspaceState v-else-if="!historyBusy" title="该时段没有该指标的采样" />
          </div>
        </el-tab-pane>
        <el-tab-pane label="分布与相关性" name="diagnostics" lazy>
          <div v-loading="historyBusy" class="diagnostics-content">
            <SampleDiagnostics v-if="activeView === 'diagnostics'" :device="device" :points="points" :metric-key="metricKey" />
          </div>
        </el-tab-pane>
        <el-tab-pane label="原始记录" name="records" lazy>
          <div v-loading="historyBusy" class="records-content">
            <div class="records-bar">
              <span class="muted">{{ historyBusy ? '正在读取采样' : formatValue(filteredPoints.length) + ' 条采样 · 时间倒序' }}</span>
              <el-switch v-model="onlyBreached" active-text="仅看越限采样" aria-label="仅看越限采样" @change="recordPage = 1" />
            </div>
            <div class="records-table">
              <WorkspaceState v-if="!historyBusy && !recordRows.length" :filtered="onlyBreached && !!points.length"
                :title="points.length ? '该时段没有越限采样' : '该时段没有采样'" action-label="查看全部采样"
                @action="onlyBreached = false; recordPage = 1" />
              <el-table v-else-if="recordRows.length" :data="recordRows" height="100%" row-key="time">
                <el-table-column v-if="compact" label="采样记录（UTC+8）">
                  <template #default="{ row }: { row: Point }">
                    <time class="mono record-time" :datetime="row.time">{{ recordTime(row.time) }}</time>
                    <dl class="record-values">
                      <div v-for="field in device.metrics" :key="field.key">
                        <dt>{{ field.name }}</dt>
                        <dd class="mono" :class="{ 'breach-val': isMetricBreached(field, row.values[field.key]) }">
                          {{ formatValue(row.values[field.key]) }} <small>{{ field.unit }}</small>
                        </dd>
                      </div>
                    </dl>
                  </template>
                </el-table-column>
                <template v-else>
                  <el-table-column label="采样时间（UTC+8）" min-width="184">
                    <template #default="{ row }: { row: Point }"><time class="mono" :datetime="row.time">{{ recordTime(row.time) }}</time></template>
                  </el-table-column>
                  <el-table-column v-for="field in device.metrics" :key="field.key" :label="`${field.name}（${field.unit}）`" min-width="140">
                    <template #default="{ row }: { row: Point }">
                      <span class="mono" :class="{ 'breach-val': isMetricBreached(field, row.values[field.key]) }">
                        {{ formatValue(row.values[field.key]) }}
                      </span>
                    </template>
                  </el-table-column>
                </template>
              </el-table>
            </div>
            <div v-if="filteredPoints.length > 10" class="record-pages">
              <span v-if="compact" class="mono" aria-live="polite">{{ recordPage }} / {{ Math.ceil(filteredPoints.length / recordSize) }} 页</span>
              <el-pagination v-model:current-page="recordPage" v-model:page-size="recordSize" :page-sizes="[10, 20, 50]"
                :total="filteredPoints.length" :pager-count="5" :layout="compact ? 'sizes, prev, next' : 'sizes, prev, pager, next'" />
            </div>
          </div>
        </el-tab-pane>
      </el-tabs>
      <WorkspaceState v-else-if="!catalogBusy && !catalogError && overview"
        :title="overview.devices.length ? '当前设备不可用，请重新选择设备' : '暂无可查看历史采样的设备'" />
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { ArrowRight, Download, MagicStick, Monitor, Refresh, Warning } from "@element-plus/icons-vue";
import { useRoute, useRouter } from "vue-router";
import type { EChartsOption, LineSeriesOption } from "echarts";
import { sampleLine } from "../thesis/sampleLine";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { thresholdVisualMap } from "../../compoents/AsyncDataEcharts/thresholdVisualMap";
import { deviceAllows, errorMessage, getHistory, getOverview, permission } from "../../api/thesis";
import type { Device, Metric, Overview, Point } from "../../api/thesis";
import { formatDate, formatTick, formatValue } from "../thesis/format";
import SampleDiagnostics from "../thesis/SampleDiagnostics.vue";
import WorkspaceState from "../thesis/WorkspaceState.vue";
import { usePageReturn } from "../thesis/usePageReturn";
import { useLedgerLayout } from "../thesis/useLedgerLayout";
import { alignCorrelation, isMetricBreached } from "../thesis/metrics";

interface CrossChannel {
  id: string;
  device: Device;
  metric: Metric;
  label: string;
}

const route = useRoute();
const router = useRouter();
const previousPath = String(router.options.history.state.back || "").split("?")[0];
const returnLabel = previousPath === "/agent" ? "返回分析依据"
  : previousPath === "/alerts" || previousPath.startsWith("/alerts/") ? "返回告警" : "";
const overview = ref<Overview>();
const catalogBusy = ref(false);
const catalogError = ref("");
const metricKey = ref("");
const windowKind = ref<"all" | "tail" | "incident" | "custom" | "selection">("all");
const activeView = ref<"trend" | "records" | "diagnostics">("trend");
const timeLineVal = ref<[string, string] | null>(null);
const queriedDates = ref<[string, string] | null>(null);
const recordPage = ref(1);
const { ledgerPage, compact } = useLedgerLayout(560);
const timestamp = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});
const recordTime = (iso: string) => timestamp.format(new Date(iso));
const recordSize = ref(10);
const onlyBreached = ref(false);
const compareSameType = ref(false);
const compareChannelId = ref("");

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
const compareRetry = ref(0);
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
  const spanLabel = `${formatDate(window.from).slice(5, 16)}—${formatDate(window.to).slice(5, 16)}`;
  return {
    path: "/agent",
    query: {
      origin: "trend",
      ...(!cmp || cmp.device.code === selected.code ? { device: selected.code } : { pair: [selected.code, cmp.device.code] }),
      ctxLabel: cmp
        ? `${selected.code} ${channel.name} × ${cmp.device.code} ${cmp.metric.name}`
        : `${selected.code} · ${channel.name} · ${spanLabel}`,
      ctxSpec: cmp
        ? `采样窗口 ${window.from} 至 ${window.to}，对比 ${selected.name}（${selected.code}）的${channel.name}与 ${cmp.device.name}（${cmp.device.code}）的${cmp.metric.name}（观察相关系数 r=${correlationStat.value.correlation ?? "待计算"}）`
        : `设备 ${selected.name}（${selected.code}）的${channel.name}（${channel.unit}），采样窗口从 ${window.from} 至 ${window.to}，请按该设备、指标和时间范围查询历史数据`,
      prompt: cmp ? "对比分析两项指标的变化相关性、越限时刻与排查建议" : "分析该时段的变化趋势、关键采样时刻与统计依据",
      draft: "1",
    },
  };
});

let saved = usePageReturn(() => ({
  code: code.value, metric: metricKey.value, compare: compareChannelId.value,
  sameType: compareSameType.value, view: activeView.value, kind: windowKind.value,
  dates: queriedDates.value, breached: onlyBreached.value, size: recordSize.value, page: recordPage.value,
}));
let pendingPage = 0;
watch([device, focusedAlert, () => route.fullPath], ([current, alert]) => {
  metricKey.value = current?.metrics.find(m => m.key === route.query.metric)?.key ?? alert?.metric ?? current?.metrics[0]?.key ?? "";
  windowKind.value = linkedWindow.value ? "selection" : alert ? "incident" : "all";
  compareSameType.value = false;
  compareChannelId.value = crossChannelOptions.value.find(o => o.id === route.query.compare)?.id ?? "";
  onlyBreached.value = false;
  timeLineVal.value = null;
  queriedDates.value = null;
  if (alert) activeView.value = "trend";
  pendingPage = 0;
  if (!current || !saved) return;
  const prior = saved;
  saved = undefined;
  if (prior.code !== current.code || !current.metrics.some(m => m.key === prior.metric)) return;
  metricKey.value = prior.metric;
  compareSameType.value = prior.sameType;
  compareChannelId.value = crossChannelOptions.value.find(o => o.id === prior.compare)?.id ?? "";
  if (prior.kind !== "incident" || alert) windowKind.value = prior.kind;
  timeLineVal.value = queriedDates.value = prior.dates;
  onlyBreached.value = prior.breached;
  activeView.value = prior.view;
  recordSize.value = prior.size;
  pendingPage = prior.page;
}, { immediate: true });

// Each device has its own cancellation and retry lifecycle. A failed comparison
// must leave the primary series and its export available.
function useHistorySeries(source: () => string | undefined, refresh: () => number) {
  const rows = ref<Point[]>([]);
  const busy = ref(false);
  const error = ref("");
  watch([source, range, refresh], async ([selected, bounds, count], [, , previous], onCleanup) => {
    rows.value = [];
    error.value = "";
    busy.value = Boolean(selected && bounds);
    if (!selected || !bounds) return;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    try {
      const data = await getHistory(selected, bounds, controller.signal, count !== (previous ?? 0));
      if (!controller.signal.aborted) rows.value = data;
    } catch (cause) {
      if (!controller.signal.aborted) error.value = errorMessage(cause);
    } finally {
      if (!controller.signal.aborted) busy.value = false;
    }
  }, { immediate: true });
  return { rows, busy, error };
}

const { rows: points, busy: historyBusy, error: historyError } =
  useHistorySeries(() => device.value?.code, () => retry.value);
const { rows: otherPoints, busy: comparisonBusy, error: comparisonError } =
  useHistorySeries(() => comparisonCode.value !== device.value?.code ? comparisonCode.value : undefined, () => compareRetry.value);
const comparisonPoints = computed(() => comparisonCode.value === device.value?.code ? points.value : otherPoints.value);
watch(points, (rows) => {
  if (pendingPage && historyBusy.value && !rows.length) return;
  const last = Math.max(1, Math.ceil(filteredPoints.value.length / recordSize.value));
  recordPage.value = Math.min(last, pendingPage || 1);
  pendingPage = 0;
});

const primaryLine = computed(() => sampleLine(points.value, metric.value?.key ?? ""));
const comparisonLine = computed(() => sampleLine(comparisonPoints.value, activeCompare.value?.metric.key ?? ""));
const gapNotice = computed(() => {
  const gaps = primaryLine.value.gaps;
  if (!activeCompare.value && gaps.length === 1) {
    return formatTick(gaps[0].from) + " 起中断，" + formatTick(gaps[0].to) + " 恢复";
  }
  const compared = activeCompare.value ? comparisonLine.value.gaps.length : 0;
  return [gaps.length && "主线 " + gaps.length + " 段", compared && "对照 " + compared + " 段"].filter(Boolean).join(" · ");
});

const summary = computed(() => {
  const values = primaryLine.value.samples.map(([, v]) => v);
  if (!values.length) return undefined;
  return { count: values.length, min: Math.min(...values), max: Math.max(...values), latest: values[values.length - 1] };
});

const comparisonSummary = computed(() => {
  const cmp = activeCompare.value;
  if (!cmp || !comparisonLine.value.samples.length) return undefined;
  const values = comparisonLine.value.samples.map(([, v]) => v);
  return { count: values.length, min: Math.min(...values), max: Math.max(...values), latest: values[values.length - 1], unit: cmp.metric.unit };
});

const sampleStats = computed(() => {
  const current = summary.value;
  if (!current) return [];
  const compared = comparisonSummary.value;
  const unit = metric.value?.unit ?? "";
  return [
    { label: "窗口末值", value: current.latest, unit, compare: compared?.latest, compareUnit: compared?.unit ?? "" },
    { label: "最低", value: current.min, unit, compare: compared?.min, compareUnit: compared?.unit ?? "" },
    { label: "最高", value: current.max, unit, compare: compared?.max, compareUnit: compared?.unit ?? "" },
    { label: "样本量", value: current.count, unit: "点", compare: compared?.count, compareUnit: "点" },
  ];
});

const option = computed<EChartsOption | undefined>(() => {
  const asset = device.value;
  const channel = metric.value;
  if (!asset || !channel || !summary.value) return undefined;
  const event = focusedAlert.value;
  const marks = [];
  if (channel.threshold !== undefined) {
    marks.push({ name: "告警阈值", yAxis: channel.threshold, label: { formatter: `阈值 ${channel.threshold} ${channel.unit}` } });
  }
  const focus = typeof route.query.at === 'string' ? Date.parse(route.query.at) : NaN;
  if (Number.isFinite(focus) && range.value && focus >= Date.parse(range.value.from) && focus <= Date.parse(range.value.to)) {
    marks.push({ name: '焦点时刻', xAxis: focus, label: {
      formatter: formatTick(focus), position: focus === Date.parse(range.value.from) ? 'insideEndBottom' as const : 'insideEndTop' as const,
    } });
  }
  const eventTime = event?.metric === channel.key ? Date.parse(event.occurredAt) : undefined;
  const trigger = points.value.find((point) => Date.parse(point.time) === eventTime);
  if (trigger) {
    marks.push({ name: "告警触发", xAxis: Date.parse(trigger.time), label: { formatter: "告警触发" } });
  }
  const cmp = activeCompare.value;
  const hasComparison = Boolean(cmp && comparisonSummary.value);
  const dualUnit = hasComparison && cmp!.metric.unit !== channel.unit;

  const series: LineSeriesOption[] = [{
    name: `${asset.name} · ${channel.name}`,
    type: "line",
    ...primaryLine.value.symbols,
    data: primaryLine.value.data,
    connectNulls: false,
    markArea: hasComparison ? undefined : {
      silent: true,
      itemStyle: { color: "rgba(128, 145, 165, 0.09)" },
      data: primaryLine.value.gaps.map(({ from, to }) => [{ xAxis: from }, { xAxis: to }]),
    },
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

  if (cmp && hasComparison) {
    series.push({
      name: `${cmp.device.name} · ${cmp.metric.name}`,
      type: "line",
      yAxisIndex: dualUnit ? 1 : 0,
      ...comparisonLine.value.symbols,
      lineStyle: { width: 2, color: "#d95f24" },
      itemStyle: { color: "#d95f24" },
      data: comparisonLine.value.data,
      connectNulls: false,
    });
  }

  const { min: low, max: high } = summary.value;
  const threshold = channel.threshold;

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
      ? thresholdVisualMap(threshold, { min: low, max: high }, channel.direction, { normal: "#3b6284", breached: "#c44949" })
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
          ...items.flatMap((item) => {
            const sample = item.value;
            const u = item.seriesIndex === 0 ? channel.unit : cmp?.metric.unit ?? channel.unit;
            return Array.isArray(sample) && typeof sample[1] === "number" && Number.isFinite(sample[1])
              ? [`${item.seriesName}  ${formatValue(sample[1])} ${u}`] : [String(item.seriesName) + "  无采样"];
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
    xAxis: { type: "time", splitNumber: compact.value ? 3 : 6, axisLabel: {
      formatter: (ms: number) => compact.value && range.value && formatDate(range.value.from).slice(0, 10) === formatDate(range.value.to).slice(0, 10)
        ? formatTick(ms).slice(-5) : formatTick(ms),
      hideOverlap: true, color: "#5a6a82" }, axisLine: { lineStyle: { color: "#ced9e8" } } },
    yAxis: yAxes,
    dataZoom: [
      { type: "inside" },
      { type: "slider", showDataShadow: !gapNotice.value, height: 17, bottom: 10, showDetail: false, borderColor: "#dfe5ec",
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
    recordTime(point.time),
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
  try {
    const result = await getOverview(force, "trends");
    overview.value = { ...result, devices: result.devices.filter(d => deviceAllows(d, permission.telemetry)) };
  } catch (cause) { catalogError.value = errorMessage(cause); }
  finally { catalogBusy.value = false; }
}
onMounted(loadCatalog);
</script>

<style scoped>
.diagnostics-content { max-height: min(62vh, 580px); overflow: auto; padding: 10px 2px; }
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
.selection-window { color: var(--muted); font-size: 12px; }
.data-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; margin-inline-start: auto; }
.twin-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
}
.twin-link:hover { border-color: var(--accent); background: var(--accent-soft); }
.analysis-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 0 11px;
  border: 1px solid var(--action);
  border-radius: 7px;
  background: var(--action);
  color: #fff;
  font-size: 12px;
  font-weight: 640;
  white-space: nowrap;
}
.analysis-link:hover { background: var(--action-hover); }
.panel.explorer-panel { box-shadow: none; display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; padding: 0; overflow: clip; background: var(--surface); }
.filters { display: grid; flex: 0 0 auto; gap: 8px; padding: 12px 18px; border-bottom: 1px solid var(--border); background: var(--surface); }
.filter-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; min-width: 0; }
.filter-field { display: flex; flex: 0 1 224px; align-items: center; gap: 8px; min-width: 144px; max-width: 100%; color: var(--muted); font-size: 12px; font-weight: 650; white-space: nowrap; }
.filter-field.cross-field { flex: 1 1 260px; max-width: 340px; margin-inline-start: auto; }
.filter-field :deep(.el-select) { min-width: 0; width: 100%; }
.compare-switch { margin-inline-start: auto; }
.window-row :deep(.el-radio-button:not(.is-active) .el-radio-button__inner) {
  color: var(--muted); background: var(--surface); border-color: var(--border-strong);
}
.window-row :deep(.el-radio-button:not(.is-active):hover .el-radio-button__inner) { color: var(--accent); }
.range-picker.el-range-editor { flex: 0 1 220px; min-width: min(202px, 100%); }
.scope-line {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  padding: 5px 18px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
  font-size: 12px;
}
.corr-badge {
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
.compare-failure { border-bottom: 1px solid var(--border); }
.records-table:has(.workspace-state) { overflow: auto; }
.history-views { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; padding: 0 18px 14px; }
.history-views :deep(.el-tabs__item) { height: 42px; font-weight: 600; }
.history-views :deep(.el-tabs__nav-wrap::after) { height: 1px; background: var(--border); }
.history-views :deep(.el-tabs__header) { order: -1; flex: 0 0 auto; margin: 0 0 8px; }
.history-views :deep(.el-tabs__content) { flex: 1 1 auto; min-height: 0; }
.history-views :deep(.el-tab-pane) { display: flex; flex-direction: column; gap: 8px; height: 100%; min-height: 0; }
.gap-notice { flex-wrap: wrap; margin-inline-start: auto; display: flex; gap: 7px; font-size: 12px; align-items: baseline; color: var(--muted); }
.gap-notice dd { margin: 0; font-variant-numeric: tabular-nums; }
.gap-notice dt { font-weight: 600; color: var(--ink); }
.return-analysis {
  border: 0; background: transparent; padding: 5px; color: var(--accent); cursor: pointer;
  font: inherit; font-size: 13px; font-weight: 560; white-space: nowrap;
}
.return-analysis:hover { text-decoration: underline; }
.sample-summary { display: flex; flex: none; flex-wrap: wrap; align-items: baseline; gap: 5px 20px; margin: 0; padding: 3px 0 9px; border-bottom: 1px solid var(--border); }
.sample-stat { display: inline-flex; align-items: baseline; flex-wrap: wrap; gap: 1px 5px; }
.sample-stat:first-child dd:not(.compare-value) { color: var(--accent); }
.sample-stat dd { white-space: nowrap; font-variant-numeric: tabular-nums; }
.sample-stat dt { color: var(--muted); font-size: 12px; }
.sample-stat dd { margin: 0; color: var(--ink); font-size: 15px; font-weight: 620; }
.sample-stat dd small { color: var(--muted); font-size: 11px; font-weight: 500; }
.sample-stat .compare-value { color: var(--heat); font-size: 11px; font-weight: 500; }
.plot { flex: 1 1 auto; min-height: 0; min-width: 0; }
.records-content { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; gap: 8px; }
.records-table { flex: 1 1 auto; min-height: 0; overflow: hidden; }
.record-time { color: var(--muted); font-size: 12px; }
.record-values { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 10px; margin: 4px 0 0; line-height: 1.5; }
.record-values dt, .record-values small { font-size: 12px; color: var(--muted); }
.record-values dd { margin: 0; font-weight: 620; font-size: 14px; overflow-wrap: anywhere; }
.record-values small { font-weight: 450; }
.record-pages > span { margin-right: auto; color: var(--muted); font-size: 12px; }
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
  .data-actions { margin-inline-start: 0; gap: 6px; }
  .sample-stat { padding-inline: 5px; }
  .sample-stat dd { font-size: 14px; }
  .record-pages :deep(.el-pagination__sizes) { margin-inline: 0; }
  .record-pages :deep(.el-pagination__sizes .el-select) { width: 94px; }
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
