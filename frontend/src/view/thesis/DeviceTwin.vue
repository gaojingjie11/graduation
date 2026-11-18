<template>
  <section class="twin-page" v-loading="loading" aria-labelledby="twin-title">
    <div v-if="error" class="twin-error">
      <el-alert :title="error" type="error" :closable="false" show-icon />
      <div class="error-actions">
        <el-button @click="router.push('/device')">返回设备列表</el-button>
        <el-button type="primary" @click="loadDevice(true)">重新加载</el-button>
      </div>
    </div>

    <template v-else-if="device">
      <header class="twin-header">
        <div>
          <RouterLink class="back-link" to="/device"><el-icon><ArrowLeft /></el-icon>返回设备档案</RouterLink>
          <div class="title-row">
            <h1 id="twin-title">{{ device.name }}</h1>
            <code class="mono code-pill">{{ device.code }}</code>
            <el-tag :type="statusType[device.status]">{{ statusText[device.status] }}</el-tag>
          </div>
          <p class="muted">{{ device.area }} · {{ device.type }} · {{ formatValue(points.length) }} 个设备采样点（UTC+8）</p>
        </div>

        <div class="header-actions">
          <RouterLink class="action-btn" :to="{ path: '/replay', query: { device: device.code } }">
            <el-icon><VideoPlay /></el-icon>时空回放定位
          </RouterLink>
          <RouterLink class="action-btn" :to="{ path: '/dataCenter', query: { code: device.code } }">
            <el-icon><DataLine /></el-icon>数据中心明细
          </RouterLink>
          <RouterLink class="action-btn primary" :to="aiTarget">
            <el-icon><MagicStick /></el-icon>AI 单机体检
          </RouterLink>
        </div>
      </header>

      <div class="device-sheet">
        <section class="readings" aria-labelledby="readings-title">
          <header class="sheet-head">
            <h2 id="readings-title">运行指标</h2>
            <span v-if="points.length" class="section-meta">末次采样 {{ formatDate(points[points.length - 1].time) }}</span>
          </header>
          <table class="readings-table">
            <thead><tr>
              <th scope="col">监测指标</th><th scope="col">当前读数</th><th scope="col">7 天最低 / 最高</th><th scope="col">均值</th>
              <th scope="col">阈值</th><th scope="col">越限点 / 采样点</th><th scope="col">当前状态</th>
            </tr></thead>
            <tbody>
              <tr v-for="item in metricCards" :key="item.metric.key">
                <th scope="row">{{ item.metric.name }}</th>
                <td class="reading" data-label="当前读数">{{ displayValue(item.latest) }} <small>{{ item.metric.unit }}</small></td>
                <td data-label="7 天最低 / 最高">{{ displayValue(item.min) }} <span class="separator">/</span> {{ displayValue(item.max) }}</td>
                <td data-label="均值">{{ displayValue(item.avg) }}</td>
                <td data-label="阈值">{{ item.metric.threshold === undefined ? '—' : (item.upperBound ? '上限 ' : '下限 ') + formatValue(item.metric.threshold) }}</td>
                <td data-label="越限点 / 采样点">
                  {{ item.metric.threshold === undefined ? '—' : formatValue(item.breachCount) }} <span class="separator">/</span> {{ formatValue(item.count) }}
                  <small v-if="item.metric.threshold !== undefined && item.count" class="rate">({{ item.breachPct }}%)</small>
                </td>
                <td class="channel-state"><span :class="['status-dot', item.latest == null || item.metric.threshold === undefined ? '' : item.breached ? 'is-breached' : 'is-safe']"></span>{{ item.latest == null ? '无读数' : item.metric.threshold === undefined ? '监测通道' : item.breached ? '当前越限' : '阈值内' }}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <div class="charts-grid">
          <section class="chart-panel" aria-labelledby="heat-title">
            <header class="sheet-head">
              <h2 id="heat-title">分日逐时均值</h2>
              <el-select v-if="device.metrics.length" v-model="heatmapMetricKey" size="small" aria-label="选择热力图指标">
                <el-option v-for="m in device.metrics" :key="m.key" :label="m.name + ' (' + m.unit + ')'" :value="m.key" />
              </el-select>
            </header>
            <div class="chart-box">
              <ChartCanvas v-if="heatmapOption" :option="heatmapOption" label="逐日小时均值热力图" />
              <p v-else class="empty-note">{{ loading ? '正在读取采样…' : '该指标在当前窗口内没有采样' }}</p>
            </div>
          </section>
          <section v-if="device.metrics.length >= 2" class="chart-panel" aria-labelledby="scatter-title">
            <header class="sheet-head">
              <div><h2 id="scatter-title">双指标相关性</h2><p class="axis-caption">{{ device.metrics[0].name }} × {{ device.metrics[1].name }}</p></div>
              <span v-if="pairCorrelation !== null" class="corr-pill">r = {{ pairCorrelation > 0 ? '+' : '' }}{{ pairCorrelation }}</span>
            </header>
            <div class="chart-box">
              <ChartCanvas v-if="scatterOption" :option="scatterOption" label="双指标物理散点图" />
              <p v-else class="empty-note">{{ loading ? '正在读取采样…' : '当前窗口内没有成对采样' }}</p>
            </div>
          </section>
        </div>

        <section class="alerts-panel" aria-labelledby="incidents-title">
          <header class="sheet-head">
            <h2 id="incidents-title">本机告警记录 <span class="count">{{ deviceAlerts.length }}</span></h2>
            <RouterLink class="section-link" to="/alerts">查看全车间告警</RouterLink>
          </header>
          <p v-if="!deviceAlerts.length" class="empty-alerts">当前采样窗口内暂无本机告警</p>
          <ul v-else class="incident-list">
            <li v-for="alert in deviceAlerts" :key="alert.id" class="incident-row">
              <time :datetime="alert.occurredAt">{{ formatDate(alert.occurredAt) }}</time>
              <div class="incident-body">
                <div class="incident-title"><el-tag :type="statusType[alert.severity]" size="small">{{ statusText[alert.severity] }}</el-tag><strong>{{ alert.title }}</strong></div>
                <p>{{ alert.action }}</p>
              </div>
              <div class="incident-values">触发 <b>{{ formatValue(alert.value) }} {{ alert.unit }}</b> <span class="separator">/</span> 阈值 {{ formatValue(alert.threshold) }} {{ alert.unit }}</div>
              <div class="incident-links"><RouterLink :to="`/alerts/${alert.id}`">详情</RouterLink><RouterLink :to="`/replay?alert=${alert.id}`">回放此刻</RouterLink></div>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ArrowLeft, DataLine, MagicStick, VideoPlay } from "@element-plus/icons-vue";
import type { EChartsOption } from "echarts";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { errorMessage, getHistory, getOverview } from "../../api/thesis";
import type { Alert, Device, Overview, Point } from "../../api/thesis";
import { formatDate, formatValue, statusText, statusType } from "./format";
import { isMetricBreached, isUpperBoundMetric, pearsonCorrelation } from "./metrics";

const route = useRoute();
const router = useRouter();
const overview = ref<Overview>();
const points = ref<Point[]>([]);
const loading = ref(true);
const error = ref("");
const displayValue = (value?: number) => value == null ? "—" : formatValue(value);
const heatmapMetricKey = ref("");
let controller: AbortController | undefined;

const code = computed(() => String(route.params.code ?? ""));
const device = computed<Device | undefined>(() => overview.value?.devices.find((item) => item.code === code.value));
const deviceAlerts = computed<Alert[]>(() => (overview.value?.alerts ?? []).filter((item) => item.deviceCode === code.value));

const metricCards = computed(() => {
  const current = device.value;
  if (!current) return [];
  return current.metrics.map((metric) => {
    const values = points.value.map((p) => p.values[metric.key]).filter(Number.isFinite);
    const latest = current.latest[metric.key] ?? values[values.length - 1];
    const min = values.length ? Math.min(...values) : undefined;
    const max = values.length ? Math.max(...values) : undefined;
    const avg = values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined;
    const breachCount = values.filter((v) => isMetricBreached(metric, v)).length;
    const breachPct = values.length ? ((breachCount / values.length) * 100).toFixed(1) : "0.0";
    const upperBound = isUpperBoundMetric(metric.key);
    const breached = isMetricBreached(metric, latest);
    return { metric, latest, min, max, avg, count: values.length, breachCount, breachPct, upperBound, breached };
  });
});

const pairCorrelation = computed(() => {
  const current = device.value;
  if (!current || current.metrics.length < 2 || !points.value.length) return null;
  const k1 = current.metrics[0].key;
  const k2 = current.metrics[1].key;
  return pearsonCorrelation(
    points.value.map((p) => p.values[k1]),
    points.value.map((p) => p.values[k2]),
  );
});

const heatmapOption = computed<EChartsOption | undefined>(() => {
  const current = device.value;
  const metric = current?.metrics.find((m) => m.key === heatmapMetricKey.value) ?? current?.metrics[0];
  if (!metric || !points.value.length) return undefined;

  const daySet = new Set<string>();
  const buckets = new Map<string, { sum: number; count: number }>();
  for (const p of points.value) {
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
      inRange: { color: ["#eaf2fb", "#9ebfe1", "#527fac", "#234777"] },
    },
    series: [{
      type: "heatmap",
      data,
      emphasis: { itemStyle: { shadowBlur: 8, shadowColor: "rgba(21,33,50,0.28)" } },
    }],
  };
});

const scatterOption = computed<EChartsOption | undefined>(() => {
  const current = device.value;
  if (!current || current.metrics.length < 2 || !points.value.length) return undefined;
  const m0 = current.metrics[0];
  const m1 = current.metrics[1];
  const normalPts: [number, number, string][] = [];
  const breachPts: [number, number, string][] = [];
  for (const p of points.value) {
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
        itemStyle: { color: "#2254b899" },
        data: normalPts,
        markLine: m0.threshold !== undefined ? {
          silent: true, symbol: "none",
          lineStyle: { color: "#d95f24", type: "dashed", width: 1.3 },
          label: { formatter: `${m0.name}阈值 ${formatValue(m0.threshold)}`, color: "#b94c19", position: "insideEndTop" },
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

const aiTarget = computed(() => {
  const current = device.value;
  if (!current) return "/agent";
  return {
    path: "/agent",
    query: {
      device: current.code,
      prompt: `请对 ${current.name}（${current.code}）做完整健康体检，分析全部指标在 7 天窗口内的分布、越限时刻与恢复情况，并给出核查重点。`,
      draft: "1",
    },
  };
});

async function loadDevice(force = false) {
  controller?.abort();
  controller = new AbortController();
  const currentCtrl = controller;
  loading.value = true;
  error.value = "";
  points.value = [];
  try {
    const ov = await getOverview(force);
    if (currentCtrl.signal.aborted) return;
    overview.value = ov;
    const found = ov.devices.find((d) => d.code === code.value);
    if (!found) {
      error.value = `当前账号无权查看设备「${code.value}」或该设备不存在。`;
      return;
    }
    heatmapMetricKey.value = found.metrics[0]?.key ?? "";
    const pts = await getHistory(found.code, { from: ov.start, to: ov.end }, currentCtrl.signal, force);
    if (!currentCtrl.signal.aborted) points.value = pts;
  } catch (cause) {
    if (!currentCtrl.signal.aborted) error.value = errorMessage(cause);
  } finally {
    if (!currentCtrl.signal.aborted) loading.value = false;
  }
}

watch(code, () => void loadDevice(), { immediate: true });
onUnmounted(() => controller?.abort());
</script>

<style scoped>
.twin-page { min-width: 0; display: grid; align-content: start; gap: 12px; min-height: 240px; }
.twin-error { display: grid; gap: 10px; justify-items: start; }
.error-actions { display: flex; gap: 8px; }
.twin-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 14px; }
.back-link { display: inline-flex; align-items: center; gap: 5px; color: var(--accent); font-size: 12px; font-weight: 600; margin-bottom: 6px; }
.back-link:hover { text-decoration: underline; }
.title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.title-row h1 { font-size: clamp(22px, 2.3vw, 29px); font-weight: 740; letter-spacing: -.03em; }
.code-pill { padding: 3px 8px; border-radius: 6px; background: var(--inset); color: var(--muted); font-size: 12px; font-weight: 600; }
.header-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.action-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 0 13px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface);
  color: var(--ink);
  font-size: 12.5px;
  font-weight: 620;
  transition: border-color .16s, background-color .16s, transform .16s;
}
.action-btn:hover { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); transform: translateY(-1px); }
.action-btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.action-btn.primary:hover { background: var(--accent-hover); color: #fff; }

.twin-header .muted { margin: 3px 0 0; font-size: 12px; }
.device-sheet { min-width: 0; border: 1px solid var(--border); border-radius: var(--panel-radius); background: var(--surface); overflow: hidden; }
.sheet-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px 12px; min-height: 27px; margin-bottom: 7px; }
.sheet-head h2 { font-size: 15px; line-height: 1.35; }
.section-meta, .axis-caption, .rate, .separator { color: var(--muted); }
.section-meta, .axis-caption, .rate { font-size: 11.5px; }
.readings, .chart-panel, .alerts-panel { min-width: 0; padding: 12px 16px; }
.readings-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: 13px; text-align: left; }
.readings-table th, .readings-table td { padding: 5px 8px; }
.readings-table thead { background: var(--surface-raised); color: var(--muted); font-size: 11.5px; }
.readings-table thead th { font-weight: 550; }
.readings-table tbody tr + tr { border-top: 1px solid var(--border); }
.reading { font-size: 18px; font-weight: 700; white-space: nowrap; }
.reading small { font-size: 11.5px; color: var(--muted); font-weight: 500; }
.channel-state { font-size: 12px; white-space: nowrap; }
.status-dot { display: inline-block; width: 6px; height: 6px; margin-right: 6px; border-radius: 50%; background: var(--muted); vertical-align: 1px; }
.status-dot.is-safe { background: #218263; }
.status-dot.is-breached { background: #bf463a; }
.charts-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 315px), 1fr)); border-block: 1px solid var(--border); }
.chart-panel + .chart-panel { border-left: 1px solid var(--border); }
.chart-panel .sheet-head { min-height: 38px; margin-bottom: 1px; }
.axis-caption { margin: 2px 0 0; }
.chart-panel :deep(.el-select) { width: 150px; }
.chart-box { height: clamp(165px, 24vh, 235px); }
.corr-pill, .count { color: var(--accent); background: var(--accent-soft); padding: 2px 6px; border-radius: 4px; font-size: 12px; font-variant-numeric: tabular-nums; }
.empty-note { display: grid; height: 100%; place-items: center; color: var(--muted); font-size: 13px; }
.empty-alerts { margin: 0; padding: 8px 0; color: var(--muted); font-size: 13px; }
.incident-list { list-style: none; margin: 0; padding: 0; }
.incident-row { display: grid; grid-template-columns: auto minmax(10em, 1fr) auto auto; align-items: center; gap: 6px 16px; padding: 7px 0; border-top: 1px solid var(--border); font-size: 12px; }
.incident-row time, .incident-body p, .incident-values { color: var(--muted); }
.incident-body p { font-size: 12px; line-height: 1.45; margin: 4px 0 0; }
.incident-title, .incident-links { display: flex; align-items: center; gap: 8px; }
.incident-title strong { font-size: 13px; }
.incident-links a { color: var(--accent); font-weight: 650; padding-block: 5px; }
.incident-links a:hover { text-decoration: underline; }
@media (max-width: 1100px) {
  .incident-row { grid-template-columns: minmax(0, 1fr) auto; }
  .incident-body { grid-column: 1; grid-row: span 2; }
  .incident-row time { grid-column: 2; grid-row: 1; text-align: right; }
  .incident-links { justify-content: flex-end; }
}
@container device-sheet (max-width: 760px) {
  .readings-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .readings-table tbody { display: grid; gap: 4px; }
  .readings-table tbody tr { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); align-items: center; gap: 3px 8px; padding: 6px 0; }
  .readings-table th, .readings-table td { padding: 0; }
  .readings-table td[data-label]::before { display: block; content: attr(data-label); font-size: 11px; color: var(--muted); }
  .readings-table .reading::before { display: none; }
  .readings-table .channel-state { grid-row: 1; grid-column: 3 / 5; text-align: right; }
}
.device-sheet { container: device-sheet / inline-size; }
@container device-sheet (max-width: 630px) {
  .charts-grid { grid-template-columns: 1fr; }
  .chart-panel + .chart-panel { border-left: 0; border-top: 1px solid var(--border); }
  .chart-box { height: 185px; }
  .readings, .chart-panel, .alerts-panel { padding: 10px 12px; }
  .incident-row { grid-template-columns: 1fr; }
  .incident-row time, .incident-body { grid-row: auto; grid-column: auto; text-align: left; }
  .incident-links { justify-content: flex-start; }
}
@media (max-width: 650px) {
  .twin-header { gap: 7px; }
  .header-actions { gap: 5px; }
  .action-btn { padding: 6px 8px; font-size: 12px; }
}
</style>
