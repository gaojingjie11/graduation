<template>
  <article class="board-asset-card history-card" :aria-label="device.name + '时序'">
    <header class="asset-card-head">
      <div>
        <h3>{{ device.name }}</h3>
        <p><code>{{ device.code }}</code><span>{{ device.area }}</span></p>
      </div>
      <RouterLink :to="{ path: '/dataCenter', query: { code: device.code, metric: metric?.key, from: range.from, to: range.to } }">
        详细趋势
      </RouterLink>
    </header>
    <p v-if="busy" class="asset-card-message" role="status">正在读取采样…</p>
    <div v-else-if="error" class="asset-card-message" role="alert">
      {{ error }} <button type="button" class="board-button" @click="retry++">重试</button>
    </div>
    <p v-else-if="!points.length" class="asset-card-message">所选区间没有采样。</p>
    <div v-else class="history-card-content">
      <div class="history-samples">
        <table class="asset-table" :aria-label="device.name + '采样表'">
          <thead>
            <tr>
              <th scope="col">时刻</th>
              <th v-for="item in device.metrics" :key="item.key" scope="col" class="number">
                {{ item.name }}<small>{{ item.unit }}</small>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="point in pageRows" :key="point.time" :class="{ 'sample-selected': selectedTime === point.time }">
              <th scope="row">
                <button
                  class="sample-time mono"
                  type="button"
                  :aria-pressed="selectedTime === point.time"
                  @click="selectedTime = point.time"
                >
                  <time :datetime="point.time">{{ formatTick(Date.parse(point.time)) }}</time>
                </button>
              </th>
              <td
                v-for="item in device.metrics"
                :key="item.key"
                class="number mono"
                :class="{ breach: isMetricBreached(item, point.values[item.key]) }"
              >
                {{ showValue(point.values[item.key]) }}
              </td>
            </tr>
          </tbody>
        </table>
        <nav class="asset-pagination" :aria-label="device.name + '采样分页'">
          <span>{{ points.length }} 点</span>
          <span class="asset-page-controls">
            <button type="button" class="board-button" aria-label="上一页" :disabled="page <= 1" @click="page--">‹</button>
            <span class="mono" role="status">{{ page }}/{{ pageCount }}</span>
            <button type="button" class="board-button" aria-label="下一页" :disabled="page >= pageCount" @click="page++">›</button>
          </span>
        </nav>
      </div>
      <div class="history-trend">
        <div class="history-trend-head">
          <label>
            <select v-model="metricKey" :aria-label="device.name + '曲线指标'">
              <option v-for="item in device.metrics" :key="item.key" :value="item.key">{{ item.name }}</option>
            </select>
          </label>
          <span v-if="metric?.threshold !== undefined">
            {{ thresholdLabel(metric.direction) }} <b class="mono">{{ formatValue(metric.threshold) }}</b>
          </span>
        </div>
        <ChartCanvas
          v-if="chart"
          class="history-mini-chart"
          :option="chart"
          :label="device.name + ' ' + metric?.name + '曲线'"
          fixed-palette
        />
        <p v-else class="asset-card-message">该指标没有采样。</p>
      </div>
    </div>
  </article>
</template>

<script setup lang="ts">
import type { EChartsOption } from "echarts";
import { computed, ref, shallowRef, watch } from "vue";
import { errorMessage, getHistory, type Device, type Point } from "../../api/thesis";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { thresholdVisualMap } from "../../compoents/AsyncDataEcharts/thresholdVisualMap";
import { workbenchTheme } from "../../utils/workbenchTheme";
import { formatTick, formatValue } from "./format";
import { isMetricBreached, thresholdLabel } from "./metrics";

const props = defineProps<{ device: Device; range: { from: string; to: string } }>();
const points = shallowRef<Point[]>([]);
const busy = ref(true);
const error = ref("");
const retry = ref(0);
const page = ref(1);
const pageSize = 6;
const selectedTime = ref("");
const metricKey = ref(
  props.device.metrics.find((item) => isMetricBreached(item, props.device.latest[item.key]))?.key ??
    props.device.metrics[0]?.key ??
    "",
);
const metric = computed(() => props.device.metrics.find((item) => item.key === metricKey.value));
const pageCount = computed(() => Math.max(1, Math.ceil(points.value.length / pageSize)));
const pageRows = computed(() => points.value.slice((page.value - 1) * pageSize, page.value * pageSize));
const showValue = (value?: number) => (value === undefined || !Number.isFinite(value) ? "—" : formatValue(value));

watch(
  [() => props.range, retry],
  async ([range, attempt], [, previousAttempt], onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    busy.value = true;
    error.value = "";
    points.value = [];
    page.value = 1;
    try {
      const result = await getHistory(
        props.device.code,
        range,
        controller.signal,
        previousAttempt !== undefined && attempt !== previousAttempt,
      );
      if (!controller.signal.aborted) {
        points.value = [...result].sort((first, second) => Date.parse(second.time) - Date.parse(first.time));
      }
    } catch (cause) {
      if (!controller.signal.aborted) error.value = errorMessage(cause);
    } finally {
      if (!controller.signal.aborted) busy.value = false;
    }
  },
  { immediate: true },
);

watch(pageRows, (rows) => {
  selectedTime.value = rows[0]?.time ?? "";
});

const chart = computed<EChartsOption | undefined>(() => {
  const current = metric.value;
  if (!current) return;
  const rows = [...points.value].reverse().flatMap((point): [number, number][] => {
    const value = point.values[current.key];
    const time = Date.parse(point.time);
    return Number.isFinite(time) && Number.isFinite(value) ? [[time, value]] : [];
  });
  if (!rows.length) return;
  const values = rows.map(([, v]) => v);
  if (current.threshold !== undefined) values.push(current.threshold);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const selected = rows.find(([time]) => time === Date.parse(selectedTime.value));
  const isDark = workbenchTheme.value === "dark";
  const lineNormal = isDark ? "#a8d0f0" : "#3b6284";
  const lineBreach = isDark ? "#f0a968" : "#c86d1f";
  const axisInk = isDark ? "#c0ccd8" : "#64748b";
  const axisBorder = isDark ? "#5c738a" : "#cbd5e1";
  const splitBorder = isDark ? "#45596e" : "#e2e8f0";
  return {
    darkMode: isDark,
    animation: false,
    color: [lineNormal],
    visualMap:
      current.threshold !== undefined
        ? thresholdVisualMap(current.threshold, { min: low, max: high }, current.direction, {
            normal: lineNormal,
            breached: lineBreach,
          })
        : undefined,
    grid: { left: 6, right: 12, bottom: 9, top: 12, containLabel: true },
    tooltip: {
      trigger: "axis",
      renderMode: "richText",
      backgroundColor: isDark ? "#263647" : "#ffffff",
      borderColor: isDark ? "#58718a" : "#cbd5e1",
      textStyle: { color: isDark ? "#eef3f8" : "#1a2533", fontSize: 11 },
      valueFormatter: (value) => (typeof value === "number" ? formatValue(value) + " " + current.unit : String(value)),
    },
    xAxis: {
      type: "time",
      splitNumber: 2,
      axisLabel: { formatter: formatTick, hideOverlap: true, color: axisInk, fontSize: 10 },
      axisLine: { lineStyle: { color: axisBorder } },
    },
    yAxis: {
      type: "value",
      scale: true,
      splitNumber: 3,
      axisLabel: { color: axisInk, fontSize: 10 },
      splitLine: { lineStyle: { color: splitBorder, type: "dashed" } },
    },
    series: [
      {
        type: "line",
        data: rows,
        showSymbol: false,
        sampling: "lttb",
        lineStyle: { width: 1.8 },
        areaStyle: {
          color: {
            type: "linear",
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: isDark ? "rgba(168, 208, 240, 0.16)" : "rgba(59, 98, 132, 0.14)" },
              { offset: 1, color: isDark ? "rgba(168, 208, 240, 0.01)" : "rgba(59, 98, 132, 0.01)" },
            ],
          },
        },
        markLine:
          current.threshold === undefined
            ? undefined
            : {
                silent: true,
                symbol: "none",
                label: { show: false },
                lineStyle: { color: lineBreach, type: "dashed" },
                data: [{ yAxis: current.threshold }],
              },
        markPoint: selected
          ? {
              symbol: "circle",
              symbolSize: 8.5,
              label: { show: false },
              itemStyle: {
                color: isMetricBreached(current, selected[1]) ? lineBreach : isDark ? "#eef3f8" : "#2f5d86",
                borderColor: isDark ? "#304359" : "#ffffff",
                borderWidth: 2,
              },
              data: [{ name: "选中采样", coord: selected }],
            }
          : undefined,
      },
    ],
  };
});
</script>
