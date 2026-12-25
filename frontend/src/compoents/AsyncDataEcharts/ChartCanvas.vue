<template>
  <div ref="element" class="chart-canvas" role="img" :aria-label="label" />
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { init, use } from "echarts/core";
import { BarChart, HeatmapChart, LineChart, ScatterChart } from "echarts/charts";
import {
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  MarkPointComponent,
  TitleComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsType } from "echarts/core";
import type { EChartsOption } from "echarts";
import { workbenchTheme } from "../../utils/workbenchTheme";
import { nightChartOptions } from "./nightChartOptions";

use([
  LineChart,
  BarChart,
  ScatterChart,
  HeatmapChart,
  GridComponent,
  TitleComponent,
  TooltipComponent,
  LegendComponent,
  DataZoomComponent,
  MarkAreaComponent,
  MarkLineComponent,
  MarkPointComponent,
  VisualMapComponent,
  CanvasRenderer,
]);

const props = defineProps<{ option: EChartsOption; label?: string; fixedPalette?: boolean }>();
const dark = computed(() => !props.fixedPalette && workbenchTheme.value === "dark");
const options = computed(() => dark.value ? nightChartOptions(props.option) : props.option);
const element = ref<HTMLDivElement>();
let chart: EChartsType | undefined;
let observer: ResizeObserver | undefined;
let frameId = 0;

function renderVisibleChart() {
  const host = element.value;
  if (!host?.clientWidth || !host.clientHeight) return;
  if (chart) {
    chart.resize();
    return;
  }
  chart = init(host);
  chart.setOption(options.value);
}

onMounted(() => {
  if (!element.value) return;
  renderVisibleChart();
  observer = new ResizeObserver(() => {
    if (frameId) cancelAnimationFrame(frameId);
    frameId = requestAnimationFrame(() => {
      frameId = 0;
      renderVisibleChart();
    });
  });
  observer.observe(element.value);
});
watch([options, dark], ([option, currentDark], [, previousDark]) => {
  if (!chart) return;
  const zoom = currentDark !== previousDark ? chart.getOption().dataZoom as { start?: number; end?: number }[] | undefined : undefined;
  chart.setOption(option, { notMerge: true });
  zoom?.forEach(({ start, end }, dataZoomIndex) => {
    if (start !== undefined && end !== undefined) chart?.dispatchAction({ type: "dataZoom", dataZoomIndex, start, end });
  });
});
onUnmounted(() => {
  if (frameId) cancelAnimationFrame(frameId);
  observer?.disconnect();
  chart?.dispose();
});
</script>

<style scoped>
.chart-canvas { width: 100%; min-width: 0; height: 100%; }
</style>
