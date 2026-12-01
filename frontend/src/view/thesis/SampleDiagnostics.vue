<template>
<div class="charts-grid">
          <section class="chart-panel" aria-labelledby="heat-title">
            <header class="sheet-head">
              <h2 id="heat-title">分日逐时均值</h2>
              <span class="axis-caption">{{ heatMetric?.name }}</span>
            </header>
            <div class="chart-box">
              <ChartCanvas v-if="heatmapOption" :option="heatmapOption" label="逐日小时均值热力图" />
              <p v-else class="empty-note">该指标在当前窗口内没有采样</p>
            </div>
          </section>
          <section v-if="device.metrics.length >= 2" class="chart-panel" aria-labelledby="scatter-title">
            <header class="sheet-head">
              <div><h2 id="scatter-title">双指标相关性</h2><p class="axis-caption">{{ device.metrics[0].name }} × {{ device.metrics[1].name }}</p></div>
              <span v-if="pairCorrelation !== null" class="corr-pill">r = {{ pairCorrelation > 0 ? '+' : '' }}{{ pairCorrelation }}</span>
            </header>
            <div class="chart-box">
              <ChartCanvas v-if="scatterOption" :option="scatterOption" label="双指标物理散点图" />
              <p v-else class="empty-note">当前窗口内没有成对采样</p>
            </div>
          </section>
        </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { EChartsOption } from "echarts";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import type { Device, Point } from "../../api/thesis";
import { formatDate, formatValue } from "./format";
import { isMetricBreached, pearsonCorrelation } from "./metrics";

const props = defineProps<{ device: Device; points: Point[]; metricKey: string }>();
const heatMetric = computed(() => props.device.metrics.find(m => m.key === props.metricKey) ?? props.device.metrics[0]);

const pairCorrelation = computed(() => {
  const current = props.device;
  if (!current || current.metrics.length < 2 || !props.points.length) return null;
  const k1 = current.metrics[0].key;
  const k2 = current.metrics[1].key;
  return pearsonCorrelation(
    props.points.map((p) => p.values[k1]),
    props.points.map((p) => p.values[k2]),
  );
});

const heatmapOption = computed<EChartsOption | undefined>(() => {
  const metric = heatMetric.value;
  if (!metric || !props.points.length) return undefined;

  const daySet = new Set<string>();
  const buckets = new Map<string, { sum: number; count: number }>();
  for (const p of props.points) {
    const label = formatDate(p.time); // YYYY-MM-DD HH:mm
    const day = label.slice(5, 10);
    const hour = Number(label.slice(11, 13));
    daySet.add(day);
    const key = `${day}|${hour}`;
    const v = p.values[metric.key];
    if (!Number.isFinite(v)) continue;
    const prev = buckets.get(key) ?? { sum: 0, count: 0 };
    prev.sum += v;
    prev.count++;
    buckets.set(key, prev);
  }
  const days = [...daySet];
  const hours = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, "0")}时`);
  const data: [number, number, number][] = [];
  let minVal = Infinity;
  let maxVal = -Infinity;
  days.forEach((day, dIdx) => {
    for (let h = 0; h < 24; h++) {
      const b = buckets.get(`${day}|${h}`);
      if (b && b.count) {
        const mean = Number((b.sum / b.count).toFixed(2));
        minVal = Math.min(minVal, mean);
        maxVal = Math.max(maxVal, mean);
        data.push([h, dIdx, mean]);
      }
    }
  });
  if (!data.length) return undefined;

  return {
    animationDuration: 360,
    grid: { top: 14, left: 48, right: 16, bottom: 52 },
    tooltip: {
      confine: true,
      position: "top",
      backgroundColor: "#152132",
      borderColor: "#304868",
      textStyle: { color: "#f0f5fc", fontSize: 12 },
      formatter: (params: unknown) => {
        const val = typeof params === "object" && params && "value" in params ? (params as { value?: unknown }).value : undefined;
        if (!Array.isArray(val) || val.length < 3) return "";
        return `${days[Number(val[1])]} ${hours[Number(val[0])]}<br/>${metric.name}均值：<b>${formatValue(Number(val[2]))} ${metric.unit}</b>`;
      },
    },
    xAxis: { type: "category", data: hours, splitArea: { show: true }, axisLabel: { color: "#5a6a82", fontSize: 10, interval: 2 } },
    yAxis: { type: "category", data: days, splitArea: { show: true }, axisLabel: { color: "#5a6a82", fontSize: 11 } },
    visualMap: {
      min: minVal,
      max: maxVal,
      calculable: false,
      orient: "horizontal",
      left: "center",
      bottom: 4,
      itemWidth: 12,
      itemHeight: 110,
      text: [formatValue(maxVal), formatValue(minVal)],
      textStyle: { color: "#5a6a82", fontSize: 10 },
      inRange: { color: ["#edf3f8", "#adc5db", "#668db0", "#2f5373"] },
    },
    series: [{
      type: "heatmap",
      data,
      emphasis: { itemStyle: { shadowBlur: 8, shadowColor: "rgba(21,33,50,0.28)" } },
    }],
  };
});

const scatterOption = computed<EChartsOption | undefined>(() => {
  const current = props.device;
  if (!current || current.metrics.length < 2 || !props.points.length) return undefined;
  const m0 = current.metrics[0];
  const m1 = current.metrics[1];
  const normalPts: [number, number, string][] = [];
  const breachPts: [number, number, string][] = [];
  for (const p of props.points) {
    const x = p.values[m0.key];
    const y = p.values[m1.key];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const isBreach = isMetricBreached(m0, x) || isMetricBreached(m1, y);
    (isBreach ? breachPts : normalPts).push([x, y, formatDate(p.time)]);
  }
  if (!normalPts.length && !breachPts.length) return undefined;
  return {
    animationDuration: 360,
    grid: { top: 28, right: 24, bottom: 38, left: 52 },
    legend: { top: 0, right: 12, textStyle: { color: "#5a6a82", fontSize: 11 } },
    tooltip: {
      confine: true,
      backgroundColor: "#152132",
      borderColor: "#304868",
      textStyle: { color: "#f0f5fc", fontSize: 12 },
      formatter: (params: unknown) => {
        const val = typeof params === "object" && params && "value" in params ? (params as { value?: unknown }).value : undefined;
        if (!Array.isArray(val) || val.length < 3) return "";
        return `${val[2]}<br/>${m0.name}：${formatValue(Number(val[0]))} ${m0.unit}<br/>${m1.name}：${formatValue(Number(val[1]))} ${m1.unit}`;
      },
    },
    xAxis: {
      type: "value", scale: true, name: m0.unit, nameLocation: "middle", nameGap: 24,
      axisLabel: { color: "#5a6a82", fontSize: 10, formatter: formatValue },
      splitLine: { lineStyle: { color: "#e8eef6", type: "dashed" } },
    },
    yAxis: {
      type: "value", scale: true, name: m1.unit,
      axisLabel: { color: "#5a6a82", fontSize: 10, formatter: formatValue },
      splitLine: { lineStyle: { color: "#e8eef6", type: "dashed" } },
    },
    series: [
      {
        name: "正常采样",
        type: "scatter",
        symbolSize: 5,
        itemStyle: { color: "rgba(59, 98, 132, 0.58)" },
        data: normalPts,
        markLine: m0.threshold !== undefined ? {
          silent: true, symbol: "none",
          lineStyle: { color: "#c57438", type: "dashed", width: 1.2 },
          label: { formatter: `${formatValue(m0.threshold)}`, color: "#a85f2a", position: "insideEndTop" },
          data: [{ xAxis: m0.threshold }],
        } : undefined,
      },
      ...(breachPts.length
        ? [{
            name: "越限工况",
            type: "scatter" as const,
            symbolSize: 6.5,
            itemStyle: { color: "#c83636" },
            data: breachPts,
          }]
        : []),
    ],
  };
});

</script>

<style scoped>
.charts-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); gap: 14px; }
.chart-panel { min-width: 0; padding: 12px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); }
.sheet-head { min-height: 41px; display: flex; justify-content: space-between; align-items: start; gap: 8px; }
.sheet-head h2 { margin: 0; font-size: 14px; }
.axis-caption, .empty-note { color: var(--muted); font-size: 12px; }
.axis-caption { margin: 2px 0; }
.corr-pill { font-size: 12px; color: var(--accent); white-space: nowrap; }
.chart-box { height: clamp(230px, 36vh, 365px); }
.empty-note { padding: 24px 0; text-align: center; }
</style>
