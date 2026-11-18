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

      <nav class="twin-tabs" aria-label="档案内容">
        <button v-for="tab in sections" :key="tab.key" :aria-pressed="section === tab.key" @click="section = tab.key">{{ tab.label }}</button>
      </nav>
      <div v-if="section === 'metrics'" class="metric-grid">
        <article
          v-for="(item, idx) in metricCards"
          :key="item.metric.key"
          class="panel metric-card stagger-in"
          :style="{ '--stagger': idx }"
        >
          <div class="metric-card-top">
            <div>
              <span class="metric-name">{{ item.metric.name }}</span>
              <div class="metric-val">
                <span v-if="item.latest === undefined">—</span><AnimatedNumber v-else :value="item.latest" :decimals="item.decimals" />
                <small>{{ item.metric.unit }}</small>
              </div>
            </div>
            <div class="safety-badge" :class="item.latest === undefined ? '' : item.breached ? 'is-breached' : 'is-safe'">
              {{ item.latest === undefined ? "无读数" : item.metric.threshold !== undefined ? (item.breached ? "当前越限" : "阈值内") : "监测通道" }}
            </div>
          </div>

          <div v-if="item.metric.threshold !== undefined && item.latest !== undefined" class="margin-bar-wrap">
            <div class="margin-labels">
              <span>{{ item.upperBound ? "上限阈值" : "下限阈值" }}：<b class="mono">{{ formatValue(item.metric.threshold) }} {{ item.metric.unit }}</b></span>
              <span class="mono">越限 {{ item.breachCount }} 个采样点（{{ item.breachPct }}%）</span>
            </div>
            <div class="margin-track">
              <div class="margin-fill" :class="{ breached: item.breached }" :style="{ width: `${item.gaugePct}%` }" />
            </div>
          </div>

          <dl class="metric-stats">
            <div><dt>7 天最低</dt><dd class="mono">{{ item.min === undefined ? "—" : formatValue(item.min) }}</dd></div>
            <div><dt>7 天最高</dt><dd class="mono">{{ item.max === undefined ? "—" : formatValue(item.max) }}</dd></div>
            <div><dt>均值</dt><dd class="mono">{{ item.avg === undefined ? "—" : formatValue(item.avg) }}</dd></div>
            <div><dt>采样点数</dt><dd class="mono">{{ formatValue(points.length) }}</dd></div>
          </dl>
        </article>
      </div>

      <!-- Visual Grid: 7x24 Heatmap + Physical Coupling Scatter -->
      <div v-if="section === 'charts'" class="charts-grid">
        <section class="panel chart-panel stagger-in" style="--stagger: 2">
          <header class="panel-head">
            <div>
              <h2>分日逐时均值</h2>
              <p>按采样日期和小时比较指标水平</p>
            </div>
            <el-select v-model="heatmapMetricKey" size="small" aria-label="选择热力图指标">
              <el-option v-for="m in device.metrics" :key="m.key" :label="`${m.name} (${m.unit})`" :value="m.key" />
            </el-select>
          </header>
          <div class="chart-box">
            <ChartCanvas v-if="heatmapOption" :option="heatmapOption" label="逐日小时均值热力图" />
          </div>
        </section>

        <section v-if="device.metrics.length >= 2" class="panel chart-panel stagger-in" style="--stagger: 3">
          <header class="panel-head">
            <div>
              <h2>双指标物理工况散点与耦合</h2>
              <p>{{ device.metrics[0].name }} × {{ device.metrics[1].name }}（历史采样分布）</p>
            </div>
            <span v-if="pairCorrelation !== null" class="corr-pill mono">
              相关系数 r = {{ pairCorrelation > 0 ? `+${pairCorrelation}` : pairCorrelation }}
            </span>
          </header>
          <div class="chart-box">
            <ChartCanvas v-if="scatterOption" :option="scatterOption" label="双指标物理散点图" />
          </div>
        </section>
      </div>

      <!-- Equipment Incident Timeline -->
      <section v-if="section === 'alerts'" class="panel alerts-panel stagger-in" style="--stagger: 4">
        <header class="panel-head">
          <div>
            <h2>本机历史越限与排查记录</h2>
            <p>共 {{ deviceAlerts.length }} 条关联告警记录</p>
          </div>
          <RouterLink class="section-link" to="/alerts">查看全车间告警</RouterLink>
        </header>
        <el-empty v-if="!deviceAlerts.length" description="该设备在当前 7 天窗口内暂无越限告警" :image-size="68" />
        <ul v-else class="incident-list">
          <li v-for="alert in deviceAlerts" :key="alert.id" class="incident-row">
            <div class="inc-head">
              <el-tag :type="statusType[alert.severity]" size="small">{{ statusText[alert.severity] }}</el-tag>
              <strong>{{ alert.title }}</strong>
              <span class="mono">{{ formatDate(alert.occurredAt) }}</span>
            </div>
            <p class="inc-action">{{ alert.action }}</p>
            <div class="inc-links">
              <span class="mono">触发 {{ formatValue(alert.value) }} {{ alert.unit }} / 阈值 {{ formatValue(alert.threshold) }} {{ alert.unit }}</span>
              <RouterLink :to="`/alerts/${alert.id}`">详情</RouterLink>
              <RouterLink :to="`/replay?alert=${alert.id}`">回放此刻</RouterLink>
            </div>
          </li>
        </ul>
      </section>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ArrowLeft, DataLine, MagicStick, VideoPlay } from "@element-plus/icons-vue";
import type { EChartsOption } from "echarts";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import AnimatedNumber from "../../compoents/motion/AnimatedNumber.vue";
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
const sections = [{key:'metrics',label:'运行指标'},{key:'charts',label:'分布与相关性'},{key:'alerts',label:'告警记录'}] as const;
const section = ref<(typeof sections)[number]['key']>('metrics');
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
    const gaugePct = metric.threshold && latest !== undefined
      ? Math.max(8, Math.min(100, Math.round((latest / (metric.threshold * 1.15)) * 100)))
      : 50;
    const decimals = Number.isInteger(latest) ? 0 : 1;
    return { metric, latest, min, max, avg, breachCount, breachPct, upperBound, breached, gaugePct, decimals };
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
      itemHeight: 160,
      textStyle: { color: "#5a6a82", fontSize: 10 },
      inRange: { color: ["#eaf0fc", "#7aa7ff", "#f59e0b", "#c83636"] },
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
  return {
    animationDuration: 360,
    grid: { top: 28, right: 24, bottom: 38, left: 52 },
    legend: { top: 0, right: 12, textStyle: { color: "#5a6a82", fontSize: 11 } },
    tooltip: {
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
.twin-page { display: grid; gap: 16px; min-height: 280px; }
.twin-page{align-content:start}.twin-tabs{display:flex;gap:5px;border-bottom:1px solid var(--border)}.twin-tabs button{padding:8px 12px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--muted);cursor:pointer}.twin-tabs button[aria-pressed=true]{border-color:var(--accent);color:var(--accent);font-weight:650}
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

.metric-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 14px; }
.metric-card { display: grid; gap: 12px; }
.metric-card-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
.metric-name { font-size: 12.5px; color: var(--muted); font-weight: 600; }
.metric-val { margin-top: 4px; font-size: clamp(24px, 2.5vw, 34px); font-weight: 740; color: var(--ink); letter-spacing: -.03em; }
.metric-val small { margin-left: 5px; font-size: 13px; color: var(--muted); font-weight: 500; }
.safety-badge { padding: 3px 8px; border-radius: 6px; font-size: 11px; font-weight: 650; }
.safety-badge.is-safe { background: #e8f5ef; color: #1e7a58; }
.safety-badge.is-breached { background: #fdecec; color: #c83636; }

.margin-bar-wrap { display: grid; gap: 6px; }
.margin-labels { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--muted); }
.margin-track { height: 7px; border-radius: 999px; background: var(--inset); overflow: hidden; }
.margin-fill { height: 100%; border-radius: inherit; background: linear-gradient(90deg, #2254b8, #4f85ea); transition: width 420ms var(--ease-out); }
.margin-fill.breached { background: linear-gradient(90deg, #d95f24, #c83636); }

.metric-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}
.metric-stats dt { font-size: 11px; color: var(--muted); }
.metric-stats dd { margin: 3px 0 0; font-size: 14px; font-weight: 680; color: var(--ink); }

.charts-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 14px; }
.chart-panel { display: flex; flex-direction: column; }
.chart-panel :deep(.el-select) { width: 170px; }
.chart-box { height: 270px; min-height: 220px; }
.corr-pill { padding: 3px 9px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-size: 11.5px; font-weight: 680; }

.incident-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.incident-row { padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-raised); display: grid; gap: 6px; }
.inc-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.inc-head span { margin-left: auto; color: var(--muted); font-size: 12px; }
.inc-action { font-size: 12.5px; color: var(--muted); line-height: 1.6; }
.inc-links { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; font-size: 12px; }
.inc-links span { color: var(--ink); font-weight: 600; margin-right: auto; }
.inc-links a { color: var(--accent); font-weight: 650; }
.inc-links a:hover { text-decoration: underline; }
</style>
