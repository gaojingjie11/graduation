import type { VisualMapComponentOption } from "echarts";
import type { ThresholdDirection } from "../../api/thesis";

export function thresholdVisualMap(
  threshold: number,
  bounds: { min: number; max: number },
  direction: ThresholdDirection | undefined,
  colors: { normal: string; breached: string },
): VisualMapComponentOption | undefined {
  if (!direction || ![threshold, bounds.min, bounds.max].every(Number.isFinite)) return undefined;

  // ECharts 5 needs finite color stops to render a gradient on a line series.
  const min = Math.min(bounds.min, threshold) - 1;
  const max = Math.max(bounds.max, threshold) + 1;
  return {
    type: "piecewise",
    show: false,
    dimension: 1,
    seriesIndex: 0,
    pieces: direction === "above"
      ? [
        { gte: min, lte: threshold, color: colors.normal },
        { gt: threshold, lte: max, color: colors.breached },
      ]
      : [
        { gte: min, lt: threshold, color: colors.breached },
        { gte: threshold, lte: max, color: colors.normal },
      ],
  };
}
