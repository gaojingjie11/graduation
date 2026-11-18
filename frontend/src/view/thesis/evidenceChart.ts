import type { EChartsOption } from "echarts";
import type { AgentEvidence } from "../../api/thesis/agent";
import { formatDate, formatTick, formatValue } from "./format";

export interface EvidenceSampleSeries {
  metric: string;
  unit: string;
  deviceCode: string;
  series: { time: string; value: number }[];
}

export interface ChartableEvidence {
  item: AgentEvidence;
  correlation?: number | null;
  option: EChartsOption;
}

export function buildEvidenceChartOption(item: AgentEvidence): EChartsOption | undefined {
  const data = item.data as { kind?: string; left?: EvidenceSampleSeries; right?: EvidenceSampleSeries } & EvidenceSampleSeries;
  const series =
    data?.kind === "history"
      ? [data]
      : data?.kind === "comparison" && data.left && data.right
        ? [data.left, data.right]
        : [];
  if (!series.length || !series.every((value) => Array.isArray(value.series) && value.series.length)) return undefined;

  return {
    animation: false,
    color: ["#2254b8", "#d95f24"],
    grid: { left: 48, right: series.length > 1 ? 48 : 18, top: 38, bottom: 26 },
    tooltip: {
      trigger: "axis",
      renderMode: "richText",
      backgroundColor: "#152132",
      borderColor: "#2d4363",
      textStyle: { color: "#f0f5fc", fontSize: 12 },
      formatter: (params) => {
        const items = Array.isArray(params) ? params : [params];
        const first = items[0]?.value;
        const timeVal = Array.isArray(first) ? first[0] : undefined;
        if (typeof timeVal !== "number" && typeof timeVal !== "string") return "";
        const header = formatDate(typeof timeVal === "number" ? timeVal : Date.parse(timeVal));
        const lines = items.flatMap((entry, idx) => {
          const sample = entry.value;
          const unit = series[idx]?.unit ?? "";
          return Array.isArray(sample) && typeof sample[1] === "number"
            ? [`${entry.seriesName}  ${formatValue(sample[1])} ${unit}`.trim()]
            : [];
        });
        return [header, ...lines].join("\n");
      },
    },
    legend: { top: 0, textStyle: { fontSize: 11, color: "#5a6a82" } },
    xAxis: {
      type: "time",
      axisLabel: { fontSize: 10, color: "#5a6a82", formatter: formatTick, hideOverlap: true },
      axisLine: { lineStyle: { color: "#ced9e8" } },
      splitLine: { show: false },
    },
    yAxis: series.map((value, index) => ({
      type: "value",
      scale: true,
      name: value.unit,
      position: index ? "right" : "left",
      axisLabel: { fontSize: 10, color: index ? "#d95f24" : "#5a6a82" },
      nameTextStyle: { fontSize: 10, color: index ? "#d95f24" : "#5a6a82" },
      splitLine: { show: index === 0, lineStyle: { color: "#e8eef6", type: "dashed" } },
    })),
    series: series.map((value, index) => ({
      name: `${value.deviceCode} · ${value.unit}`,
      type: "line",
      yAxisIndex: index,
      showSymbol: false,
      smooth: false,
      lineStyle: { width: 2 },
      data: value.series.map((row) => [Date.parse(row.time), row.value]),
    })),
  };
}

export function extractChartableEvidence(evidence: AgentEvidence[]): ChartableEvidence[] {
  const result: ChartableEvidence[] = [];
  for (const item of evidence) {
    const option = buildEvidenceChartOption(item);
    if (!option) continue;
    const raw = item.data as { correlation?: number | null } | undefined;
    result.push({ item, correlation: raw?.correlation, option });
  }
  return result;
}
