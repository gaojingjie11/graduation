import type { EChartsOption } from "echarts";
import { defineAsyncComponent, h } from "vue";
import type { AgentEvidence } from "../../api/thesis/agent";
import { formatDate, formatTick, formatValue } from "./format";

export interface EvidenceSampleSeries {
  metric: string;
  unit: string;
  deviceCode: string;
  series: { time: string; value: number; gapBefore?: boolean }[];
}

export const EvidenceChart = defineAsyncComponent({
  loader: () => import("../../compoents/AsyncDataEcharts/ChartCanvas.vue"),
  delay: 180,
  loadingComponent: () => h("span", { role: "status" }, "正在加载曲线…"),
  errorComponent: () => h("span", { role: "alert" }, "曲线加载失败，请刷新后重试。"),
});

function sampleSeries(item: AgentEvidence) {
  const data = item.data as { kind?: string; left?: EvidenceSampleSeries; right?: EvidenceSampleSeries } & EvidenceSampleSeries;
  const series =
    data?.kind === "history"
      ? [data]
      : data?.kind === "comparison" && data.left && data.right
        ? [data.left, data.right]
        : [];
  return series.length && series.every(value => Array.isArray(value.series) && value.series.length)
    ? series : undefined;
}

export function hasEvidenceChart(item: AgentEvidence) {
  return !!sampleSeries(item);
}

export function buildEvidenceChartOption(item: AgentEvidence): EChartsOption | undefined {
  const series = sampleSeries(item);
  if (!series) return;

  return {
    animation: false,
    color: ["#3b6284", "#c57438"],
    grid: { left: 48, right: series.length > 1 ? 48 : 18, top: 38, bottom: 26 },
    tooltip: {
      trigger: "axis",
      renderMode: "richText",
      backgroundColor: "#192431",
      borderColor: "#314458",
      textStyle: { color: "#edf2f7", fontSize: 12 },
      formatter: (params) => {
        const items = Array.isArray(params) ? params : [params];
        const first = items[0]?.value;
        const timeVal = Array.isArray(first) ? first[0] : undefined;
        if (typeof timeVal !== "number" && typeof timeVal !== "string") return "";
        const header = formatDate(typeof timeVal === "number" ? timeVal : Date.parse(timeVal));
        const lines = items.flatMap((entry, idx) => {
          const sample = entry.value;
          const unit = series[entry.seriesIndex ?? idx]?.unit ?? "";
          return Array.isArray(sample) && typeof sample[1] === "number"
            ? [`${entry.seriesName}  ${formatValue(sample[1])} ${unit}`.trim()]
            : [];
        });
        return [header, ...lines].join("\n");
      },
    },
    legend: { top: 0, textStyle: { fontSize: 11, color: "#6e7d8f" } },
    xAxis: {
      type: "time",
      axisLabel: { fontSize: 10, color: "#6e7d8f", formatter: formatTick, hideOverlap: true },
      axisLine: { lineStyle: { color: "#dfe5ec" } },
      splitLine: { show: false },
    },
    yAxis: series.map((value, index) => ({
      type: "value",
      scale: true,
      name: value.unit,
      position: index ? "right" : "left",
      axisLabel: { fontSize: 10, color: index ? "#c57438" : "#6e7d8f" },
      nameTextStyle: { fontSize: 10, color: index ? "#c57438" : "#6e7d8f" },
      splitLine: { show: index === 0, lineStyle: { color: "#edf1f6", type: "dashed" } },
    })),
    series: series.map((value, index) => {
      const data: [number, number | "-"][] = [];
      for (const sample of value.series) {
        const at = Date.parse(sample.time);
        const previous = data[data.length - 1];
        if (sample.gapBefore && previous) data.push([(previous[0] + at) / 2, "-"]);
        data.push([at, sample.value]);
      }
      return {
        name: `${value.deviceCode} · ${value.unit}`,
        type: "line",
        yAxisIndex: index,
        connectNulls: false,
        symbol: "circle",
        symbolSize: (_, { dataIndex }) =>
          typeof data[dataIndex]?.[1] === "number" && typeof data[dataIndex - 1]?.[1] !== "number" && typeof data[dataIndex + 1]?.[1] !== "number" ? 5 : 0,
        smooth: false,
        lineStyle: { width: 2 },
        data,
      };
    }),
  };
}
