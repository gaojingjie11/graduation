<template>
  <div ref="element" class="chart-canvas" role="img" :aria-label="label" />
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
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

const props = defineProps<{ option: EChartsOption; label?: string }>();
const element = ref<HTMLDivElement>();
let chart: EChartsType | undefined;
let observer: ResizeObserver | undefined;
let frameId = 0;

onMounted(() => {
  if (!element.value) return;
  chart = init(element.value);
  chart.setOption(props.option);
  observer = new ResizeObserver(() => {
    if (frameId) cancelAnimationFrame(frameId);
    frameId = requestAnimationFrame(() => {
      frameId = 0;
      chart?.resize();
    });
  });
  observer.observe(element.value);
});
watch(() => props.option, (option) => chart?.setOption(option, { notMerge: true }));
onUnmounted(() => {
  if (frameId) cancelAnimationFrame(frameId);
  observer?.disconnect();
  chart?.dispose();
});
</script>

<style scoped>
.chart-canvas { width: 100%; min-width: 0; height: 100%; }
</style>
