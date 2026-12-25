<template>
  <div class="theater" v-loading="loading" aria-label="产线回放">
    <header v-if="ready && currentTime" class="theater-head" :class="{ 'has-focus': ready && focusReading, 'is-breached': leftBreached }">
      <div class="theater-top">
        <div class="theater-clock">
          <time class="mono" :datetime="currentTime">{{ formatDate(currentTime) }}</time>
          <span v-if="currentAnomalyCount" class="clock-status">{{ currentAnomalyCount }} 台设备越限</span>
          <RouterLink v-if="aiTarget" class="theater-ai-btn" :to="aiTarget">
            <el-icon><MagicStick /></el-icon>
            AI 分析
          </RouterLink>
        </div>
        <div class="replay-source">
          <span>{{ sourceLabel }}</span>
          <RouterLink v-if="overview?.liveEnd && !latestMode" to="/replay">最新采样</RouterLink>
          <button v-if="latestMode" type="button" @click="loadAll(true)">刷新最新</button>
          <RouterLink v-if="route.query.mode !== 'demo'" :to="{ path: '/replay', query: { mode: 'demo' } }">往期回放</RouterLink>
        </div>
      </div>

      <div v-if="ready && focusReading" class="focus-body">
        <div class="focus-copy">
          <p>{{ focusReading.device.name }} <span>{{ focusReading.device.code }}</span></p>
          <h2>{{ focusReading.headline }}</h2>
        </div>
        <div class="focus-result">
          <div class="focus-value">
            {{ focusReading.value }}<small v-if="focusReading.hasValue">{{ focusReading.unit }}</small>
          </div>
          <div v-if="focusReading.limit" class="focus-compare">
            <span>{{ focusReading.limit }}</span>
            <strong v-if="focusReading.deviation">{{ focusReading.deviation }}</strong>
          </div>
        </div>
      </div>
    </header>

    <div v-if="error" class="theater-error">
      <el-alert :title="error" type="error" :closable="false" show-icon />
      <el-button type="primary" @click="loadAll(true)">重试加载</el-button>
    </div>

    <div v-if="ready" class="mobile-panes" role="group" aria-label="切换回放面板">
      <button v-for="p in panes" :key="p.key" :aria-pressed="pane === p.key" @click="pane = p.key">{{ p.label }}</button>
    </div>
    <div v-if="ready" class="theater-grid" :class="'show-'+pane">
      <section class="theater-stage" aria-label="产线状态">
        <div class="stage-bar">
          <h2>设备工况</h2>
          <div class="stage-legend">
            <span><i class="dot ok" />正常</span>
            <span><i class="dot warn" />预警</span>
            <span><i class="dot crit" />严重</span>
          </div>
        </div>

        <div class="twin-map" :class="{ 'is-playing': playing }">
          <svg class="twin-svg" viewBox="0 0 980 390" role="group" aria-label="回放产线动态视图">
            <!-- Zones -->
            <rect x="114" y="14" width="176" height="362" rx="10" class="zone-panel" />
            <text x="202" y="34" text-anchor="middle" class="zone-lbl">板坯加热</text>
            <rect x="306" y="14" width="186" height="362" rx="10" class="zone-panel" />
            <text x="399" y="34" text-anchor="middle" class="zone-lbl">排烟与出炉</text>
            <rect x="506" y="114" width="456" height="172" rx="10" class="zone-panel" />
            <text x="734" y="136" text-anchor="middle" class="zone-lbl">热轧与层流冷却</text>

            <!-- Pipes -->
            <g class="pipes" fill="none">
              <template v-if="hasDev('RHF-01')">
                <path d="M 86 176 H 104 V 134 H 124" class="t-pipe" />
                <path d="M 86 176 H 104 V 134 H 124" class="t-flow hot" />
                <path d="M 280 134 H 298 V 200 H 328" class="t-pipe" />
                <path d="M 280 134 H 298 V 200 H 328" class="t-flow hot" />
              </template>
              <template v-if="hasDev('RHF-02')">
                <path d="M 86 224 H 104 V 268 H 124" class="t-pipe" />
                <path d="M 86 224 H 104 V 268 H 124" class="t-flow hot" />
                <path d="M 280 268 H 298 V 200 H 328" class="t-pipe" />
                <path d="M 280 268 H 298 V 200 H 328" class="t-flow hot" />
              </template>
              <template v-if="hasDev('RHF-01') && hasDev('IDF-01')">
                <path d="M 202 96 V 76 H 318" class="t-pipe" />
                <path d="M 202 96 V 76 H 318" class="t-flow flue" :style="{ animationDuration: fanFlowDuration('IDF-01') }" />
              </template>
              <template v-if="hasDev('RHF-02') && hasDev('IDF-02')">
                <path d="M 202 306 V 326 H 318" class="t-pipe" />
                <path d="M 202 306 V 326 H 318" class="t-flow flue" :style="{ animationDuration: fanFlowDuration('IDF-02') }" />
              </template>
              <template v-if="hasDev('RLT-01') && hasDev('RM-01')">
                <path d="M 466 200 H 518" class="t-pipe" />
                <path d="M 466 200 H 518" class="t-flow hot" />
              </template>
              <template v-if="hasDev('RM-01') && hasDev('FM-01')">
                <path d="M 648 200 H 670" class="t-pipe" />
                <path d="M 648 200 H 670" class="t-flow hot" />
              </template>
              <path v-if="hasDev('HPP-01') && hasDev('RM-01')" d="M 533 304 V 266 H 547 V 236" class="t-pipe" />
              <path v-if="hasDev('HYD-01') && hasDev('RM-01')" d="M 683 304 V 266 H 620 V 236" class="t-pipe" />
              <template v-if="hasDev('FM-01') && hasDev('CLP-01')">
                <path d="M 800 200 H 822" class="t-pipe" />
                <path d="M 800 200 H 822" class="t-flow cool" :style="{ animationDuration: coolDuration }" />
              </template>
            </g>

            <rect x="20" y="152" width="66" height="96" rx="9" class="twin-card" />
            <text x="53" y="205" text-anchor="middle" class="t-name">上料</text>

            <!-- Dynamic Live Nodes -->
            <g
              v-for="slot in visibleSlots"
              :key="slot.code"
              class="twin-node"
              :class="[frameStatus(slot.code), { selected: selectedCode === slot.code }]"
              tabindex="0"
              role="button"
              :aria-label="`${deviceMap[slot.code]?.name}，${frameLabels[frameStatus(slot.code)]}`"
              :aria-pressed="selectedCode === slot.code"
              @click="selectedCode = slot.code"
              @keydown.enter.prevent="selectedCode = slot.code"
              @keydown.space.prevent="selectedCode = slot.code"
            >
              <title>{{ slot.code }} · {{ frameLabels[frameStatus(slot.code)] }}</title>
              <rect :x="slot.x" :y="slot.y" :width="slot.w" :height="slot.h" rx="9" class="twin-card" />
              <text :x="slot.x + 10" :y="slot.y + slot.h / 2 - 5" class="t-name">{{ deviceMap[slot.code]?.name }}</text>
              <text :x="slot.x + 10" :y="slot.y + slot.h / 2 + 17" class="t-val">{{ framePrimaryText(slot.code) }}</text>
              <circle :cx="slot.x + slot.w - 14" :cy="slot.y + slot.h / 2 + 12" r="4.5" class="t-status" />
            </g>
          </svg>
        </div>

        <div v-if="selectedDevice" class="device-strip">
          <select v-if="visibleSlots.length < devices.length" v-model="selectedCode" aria-label="查看设备读数">
            <option v-for="device in devices" :key="device.code" :value="device.code">{{ device.name }}</option>
          </select>
          <strong v-else class="device-name" :title="selectedDevice.code">{{ selectedDevice.name }}</strong>
          <dl class="device-readings">
            <div v-for="metric in selectedDevice.metrics" :key="metric.key">
              <dt>{{ metric.name }}</dt>
              <dd class="mono" :class="{ breached: isMetricBreached(metric, frameValue(selectedDevice.code, metric.key)) }">
                {{ formatMetricVal(frameValue(selectedDevice.code, metric.key)) }} {{ metric.unit }}
              </dd>
            </div>
          </dl>
          <RouterLink class="scope-link" :to="`/device/${encodeURIComponent(selectedDevice.code)}`">
            设备档案 <el-icon><ArrowRight /></el-icon>
          </RouterLink>
        </div>
      </section>

      <aside class="theater-scope" aria-label="趋势对照">
        <div class="scope-head">
          <h2>趋势对照</h2>
          <div class="win-pills" role="group" aria-label="观察窗宽">
            <button v-for="h in [12, 24, 48]" :key="h" type="button" :aria-pressed="windowHours === h" @click="windowHours = h">
              {{ h }}h
            </button>
          </div>
        </div>

        <div class="channel-pickers">
          <div class="channel">
            <select v-model="leftChannelId" aria-label="主通道（左轴）">
              <optgroup v-for="group in channelGroups" :key="group.code" :label="group.name">
                <option v-for="opt in group.options" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
              </optgroup>
            </select>
          </div>
          <div class="channel compare">
            <select v-model="rightChannelId" aria-label="对照通道（右轴）">
              <option value="">不叠加对照</option>
              <optgroup v-for="group in channelGroups" :key="group.code" :label="group.name">
                <option v-for="opt in group.options" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
              </optgroup>
            </select>
            <span v-if="rightChannel" class="channel-value mono" :class="{ breached: rightBreached }" aria-label="对照通道当前读数">
              {{ formatMetricVal(rightNow) }} {{ rightChannel.metric.unit }}
            </span>
          </div>
        </div>

        <div class="scope-chart-box">
          <ChartCanvas v-if="scopeOption" :option="scopeOption" label="回放同步波形" />
        </div>

        <div v-if="leftChannel" class="scope-actions">
          <span v-if="windowCorrelation !== null" class="correlation">
            相关系数 <strong class="mono">{{ windowCorrelation > 0 ? `+${windowCorrelation}` : windowCorrelation }}</strong>
          </span>
          <RouterLink class="scope-link" :to="{ path: '/dataCenter', query: { code:leftChannel.device.code, metric:leftChannel.metric.key, compare:rightChannelId || undefined, from:timeline[windowBounds.start], to:timeline[windowBounds.end], at:currentTime } }">
            数据趋势 <el-icon><ArrowRight /></el-icon>
          </RouterLink>
        </div>
      </aside>
    </div>

    <footer v-if="ready" class="playback-deck" aria-label="回放时间轴控制器">
      <div class="deck-controls">
        <div class="deck-buttons">
          <button type="button" class="deck-btn" aria-label="后退一帧" @click="step(-1)">
            <el-icon><DArrowLeft /></el-icon>
          </button>
          <button type="button" class="deck-btn play" :aria-label="playing ? '暂停回放' : '开始回放'" @click="togglePlay">
            <el-icon><component :is="playing ? VideoPause : VideoPlay" /></el-icon>
            <span>{{ playing ? "暂停" : "播放" }}</span>
          </button>
          <button type="button" class="deck-btn" aria-label="前进一帧" @click="step(1)">
            <el-icon><DArrowRight /></el-icon>
          </button>
          <div class="speed-group" role="group" aria-label="回放倍速">
            <button v-for="s in speeds" :key="s" type="button" :aria-pressed="speed === s" @click="speed = s">{{ s }}x</button>
          </div>
        </div>

        <div class="scrubber-wrap">
          <span class="mono" :title="formatDate(timeline[0])">{{ formatTick(Date.parse(timeline[0])) }}</span>
          <div class="slider-track-box">
            <input
              v-model.number="frameIndex"
              type="range"
              class="time-slider"
              :min="0"
              :max="Math.max(0, timeline.length - 1)"
              aria-label="回放时间滑块"
              :aria-valuetext="formatDate(currentTime)"
              @input="pause"
            />
            <button
              v-for="alert in alerts"
              :key="alert.id"
              type="button"
              class="track-marker"
              :class="alert.severity"
              :style="{ left: `${alertPositionPct(alert)}%` }"
              :title="`${alert.title} · ${formatDate(alert.occurredAt)}`"
              :aria-label="`定位到告警 ${alert.title}`"
              @click="jumpToAlert(alert)"
            />
          </div>
          <span class="mono" :title="formatDate(timeline[timeline.length - 1])">{{ formatTick(Date.parse(timeline[timeline.length - 1])) }}</span>
        </div>

        <select v-if="alerts.length" class="alert-picker" aria-label="定位告警" @change="chooseAlert">
          <option value="">定位告警</option>
          <option v-for="alert in alerts" :key="alert.id" :value="alert.id">
            {{ formatTick(Date.parse(alert.occurredAt)) }} · {{ alert.title }}
          </option>
        </select>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { ArrowRight, DArrowLeft, DArrowRight, MagicStick, VideoPause, VideoPlay } from "@element-plus/icons-vue";
import type { EChartsOption, LineSeriesOption } from "echarts";
import { replayBounds, sampleLine } from "./sampleLine";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { deviceAllows, errorMessage, getHistory, getOverview, getRecentTelemetry, permission } from "../../api/thesis";
import type { Alert, Device, DeviceStatus, Metric, Overview, Point } from "../../api/thesis";
import { formatDate, formatTick, formatValue, statusText } from "./format";
import { sampleStatus, isMetricBreached, pearsonCorrelation, thresholdLabel } from "./metrics";

interface ChannelOption {
  id: string;
  device: Device;
  metric: Metric;
  label: string;
}

const route = useRoute();
const overview = ref<Overview>();
const latestMode = ref(false);
const sourceLabel = ref("");
const historyByCode = ref<Record<string, Point[]>>({});
const loading = ref(true);
const error = ref("");

const panes = [{key:'line',label:'产线回放'},{key:'chart',label:'趋势对照'}] as const;
const pane = ref<'line'|'chart'>('line');
const frameIndex = ref(0);
const playing = ref(false);
const speed = ref(4);
const speeds = [1, 4, 12, 30] as const;
const windowHours = ref(24);
const selectedCode = ref("");
const leftChannelId = ref("");
const rightChannelId = ref("");
let playTimer: ReturnType<typeof setInterval> | undefined;
let loadController: AbortController | undefined;
let refreshTimer: ReturnType<typeof setInterval> | undefined;

const slots = [
  { code: "RHF-01", x: 124, y: 96, w: 156, h: 74 },
  { code: "RHF-02", x: 124, y: 232, w: 156, h: 74 },
  { code: "IDF-01", x: 318, y: 46, w: 160, h: 62 },
  { code: "IDF-02", x: 318, y: 294, w: 160, h: 62 },
  { code: "RLT-01", x: 328, y: 164, w: 138, h: 72 },
  { code: "RM-01", x: 518, y: 164, w: 130, h: 72 },
  { code: "FM-01", x: 670, y: 164, w: 130, h: 72 },
  { code: "CLP-01", x: 822, y: 164, w: 132, h: 72 },
  { code: "HPP-01", x: 518, y: 304, w: 130, h: 68 },
  { code: "HYD-01", x: 670, y: 304, w: 130, h: 68 },
] as const;

const devices = computed(() => overview.value?.devices ?? []);
const alerts = computed(() => overview.value?.alerts ?? []);
const deviceMap = computed(() => Object.fromEntries(devices.value.map((d) => [d.code, d])) as Record<string, Device | undefined>);
const visibleSlots = computed(() => slots.filter((slot) => Boolean(deviceMap.value[slot.code])));

const timeline = computed(() => {
  const firstCode = devices.value[0]?.code;
  return firstCode ? (historyByCode.value[firstCode] ?? []).map((p) => p.time) : [];
});

const ready = computed(() => !loading.value && !error.value && timeline.value.length > 0);
const currentTime = computed(() => timeline.value[frameIndex.value] ?? "");
const selectedDevice = computed(() => deviceMap.value[selectedCode.value] ?? devices.value[0]);

function hasDev(code: string): boolean {
  return Boolean(deviceMap.value[code]);
}

function framePoint(code: string): Point | undefined {
  return historyByCode.value[code]?.[frameIndex.value];
}

function frameValue(code: string, metricKey: string): number | undefined {
  return framePoint(code)?.values[metricKey];
}

const frameLabels = { ...statusText, missing: "无采样" };
function frameStatus(code: string): DeviceStatus | "missing" {
  const device = deviceMap.value[code];
  const sample = framePoint(code);
  if (!device || !sample || !Object.values(sample.values).some(Number.isFinite)) return "missing";
  return sampleStatus(device, Date.parse(sample.time), sample.values, alerts.value);
}

const currentAnomalyCount = computed(() =>
  devices.value.filter((d) => {
    const status = frameStatus(d.code);
    return status === "critical" || status === "warning";
  }).length,
);

function formatMetricVal(value: number | undefined): string {
  return value === undefined ? "—" : formatValue(value);
}

function framePrimaryText(code: string): string {
  const device = deviceMap.value[code];
  const metric = device?.metrics[0];
  if (!device || !metric) return "—";
  return `${formatMetricVal(frameValue(code, metric.key))} ${metric.unit}`;
}

function fanFlowDuration(code: string): string {
  const rpm = frameValue(code, "rpm") ?? 1400;
  return `${Math.max(0.8, Math.min(4.2, 2100 / Math.max(rpm, 350))).toFixed(2)}s`;
}

const coolDuration = computed(() => {
  const flow = frameValue("CLP-01", "flow") ?? 780;
  return `${Math.max(0.7, Math.min(2.6, 820 / Math.max(flow, 300))).toFixed(2)}s`;
});

const channelGroups = computed(() =>
  devices.value.map((device) => ({
    code: device.code,
    name: device.name,
    options: device.metrics.map((metric): ChannelOption => ({
      id: `${device.code}:${metric.key}`,
      device,
      metric,
      label: `${device.code} · ${metric.name}`,
    })),
  })),
);
const channelOptions = computed(() => channelGroups.value.flatMap((group) => group.options));

const leftChannel = computed(() => channelOptions.value.find((opt) => opt.id === leftChannelId.value) ?? channelOptions.value[0]);
const rightChannel = computed(() => channelOptions.value.find((opt) => opt.id === rightChannelId.value));
const leftNow = computed(() => leftChannel.value ? frameValue(leftChannel.value.device.code, leftChannel.value.metric.key) : undefined);
const rightNow = computed(() => rightChannel.value ? frameValue(rightChannel.value.device.code, rightChannel.value.metric.key) : undefined);
const leftBreached = computed(() => leftChannel.value ? isMetricBreached(leftChannel.value.metric, leftNow.value) : false);
const rightBreached = computed(() => rightChannel.value ? isMetricBreached(rightChannel.value.metric, rightNow.value) : false);

const focusReading = computed(() => {
  const channel = leftChannel.value;
  if (!channel) return;
  const { device, metric } = channel;
  const value = leftNow.value;
  const threshold = metric.threshold;
  const hasValue = value !== undefined && Number.isFinite(value);
  const hasThreshold = threshold !== undefined && Number.isFinite(threshold);
  const upper = metric.direction === "above";
  let headline = metric.name;
  if (!hasValue) headline += "暂无读数";
  else if (hasThreshold && metric.direction) headline += leftBreached.value ? (upper ? "超上限" : "低于下限") : "在阈值内";
  const valueWithUnit = (reading: number) => `${formatValue(reading)} ${metric.unit}`.trim();
  const deviation = leftBreached.value && hasValue && hasThreshold
    ? `${upper ? "超出" : "低于下限"} ${valueWithUnit(Math.abs(value - threshold))}`
    : "";
  return {
    device,
    headline,
    value: hasValue ? formatValue(value) : "—",
    hasValue,
    unit: metric.unit,
    limit: hasThreshold ? `${thresholdLabel(metric.direction)} ${valueWithUnit(threshold)}` : "",
    deviation,
  };
});

const timestamps = computed(() => timeline.value.map(time => Date.parse(time)));
const windowBounds = computed(() => replayBounds(timestamps.value, frameIndex.value, windowHours.value));

const windowCorrelation = computed(() => {
  const left = leftChannel.value;
  const right = rightChannel.value;
  if (!left || !right) return null;
  const { start, end } = windowBounds.value;
  const leftSlice = (historyByCode.value[left.device.code] ?? []).slice(start, end + 1);
  const rightSlice = (historyByCode.value[right.device.code] ?? []).slice(start, end + 1);
  const xs = leftSlice.map((p) => p.values[left.metric.key]);
  const ys = rightSlice.map((p) => p.values[right.metric.key]);
  return pearsonCorrelation(xs, ys);
});

const scopeOption = computed<EChartsOption | undefined>(() => {
  const left = leftChannel.value;
  if (!left || !timeline.value.length || !deviceAllows(left.device, permission.analysis)) return undefined;
  const right = rightChannel.value;
  const { start, end } = windowBounds.value;
  const leftSlice = (historyByCode.value[left.device.code] ?? []).slice(start, end + 1);
  const leftLine = sampleLine(leftSlice, left.metric.key);
  const cursorTime = Date.parse(currentTime.value);
  const mainColor = "#3b6284";
  const compareColor = "#c57438";
  const axisColor = "#6e7d8f";

  const series: LineSeriesOption[] = [
    {
      name: `${left.device.code} ${left.metric.name}`,
      type: "line",
      ...leftLine.symbols,
      lineStyle: { width: 2.3, color: mainColor },
      itemStyle: { color: mainColor },
      areaStyle: {
        color: {
          type: "linear", x: 0, y: 0, x2: 0, y2: 1,
          colorStops: [{ offset: 0, color: "#3b62841c" }, { offset: 1, color: "#3b628400" }],
        },
      },
      markLine: {
        silent: true,
        symbol: "none",
        data: [
          {
            xAxis: cursorTime,
            lineStyle: { color: "#7b8898", type: "solid", width: 1.25 },
            label: { show: false },
          },
          ...(left.metric.threshold !== undefined
            ? [{
                yAxis: left.metric.threshold,
                lineStyle: { color: compareColor, type: "dashed" as const, width: 1.2 },
                label: { formatter: `阈值 ${formatValue(left.metric.threshold)}`, color: "#985628", position: "insideEndTop" as const, fontSize: 12 },
              }]
            : []),
        ],
      },
      markPoint: {
        silent: true,
        symbol: "circle",
        symbolSize: 10,
        label: { show: false },
        itemStyle: { color: leftBreached.value ? "#c44949" : mainColor, borderColor: "#ffffff", borderWidth: 2 },
        data: leftNow.value !== undefined && Number.isFinite(leftNow.value)
          ? [{ name: "当前读数", coord: [cursorTime, leftNow.value] }]
          : [],
      },
      data: leftLine.data,
      connectNulls: false,
    },
  ];

  const yAxes: NonNullable<EChartsOption["yAxis"]> = [
    {
      type: "value",
      name: left.metric.unit,
      scale: true,
      nameGap: 12,
      nameTextStyle: { color: axisColor, fontSize: 12 },
      axisLabel: { color: axisColor, fontSize: 12, formatter: formatValue },
      splitLine: { lineStyle: { color: "#e7edf3", type: "dashed" } },
    },
  ];

  if (right) {
    const rightSlice = (historyByCode.value[right.device.code] ?? []).slice(start, end + 1);
    const rightLine = sampleLine(rightSlice, right.metric.key);
    yAxes.push({
      type: "value",
      name: right.metric.unit,
      scale: true,
      position: "right",
      nameGap: 12,
      nameTextStyle: { color: "#985628", fontSize: 12 },
      axisLabel: { color: "#985628", fontSize: 12, formatter: formatValue },
      splitLine: { show: false },
    });
    series.push({
      name: `${right.device.code} ${right.metric.name}`,
      type: "line",
      yAxisIndex: 1,
      ...rightLine.symbols,
      lineStyle: { width: 2, color: compareColor },
      itemStyle: { color: compareColor },
      data: rightLine.data,
      connectNulls: false,
    });
  }

  return {
    animation: false,
    grid: { top: 29, right: right ? 54 : 14, bottom: 28, left: 54 },
    tooltip: {
      trigger: "axis",
      renderMode: "richText",
      backgroundColor: "#ffffff",
      borderColor: "#cdd7e2",
      textStyle: { color: "#1b2530", fontSize: 12 },
      formatter: (params) => {
        const list = Array.isArray(params) ? params : [params];
        const first = list[0]?.value;
        const ts = Array.isArray(first) && typeof first[0] === "number" ? first[0] : undefined;
        if (ts === undefined) return "";
        const lines = list.map((item) => {
          const val = item.value;
          const unit = item.seriesIndex === 0 ? left.metric.unit : right?.metric.unit ?? "";
          return Array.isArray(val) && typeof val[1] === "number" && Number.isFinite(val[1]) ? `${item.seriesName}: ${formatValue(val[1])} ${unit}` : "";
        }).filter(Boolean);
        return [formatDate(ts), ...lines].join("\n");
      },
    },
    xAxis: {
      type: "time",
      axisLabel: { color: axisColor, fontSize: 12, formatter: formatTick, hideOverlap: true },
      axisLine: { lineStyle: { color: "#cdd7e2" } },
    },
    yAxis: yAxes,
    series,
  };
});

const aiTarget = computed(() => {
  const left = leftChannel.value;
  if (!left || !timeline.value.length) return undefined;
  const { start, end } = windowBounds.value;
  const from = timeline.value[start];
  const to = timeline.value[end];
  const right = rightChannel.value;
  if (right && !deviceAllows(right.device, permission.analysis)) return undefined;
  return {
    path: "/agent",
    query: {
      origin: "trend",
      ...(!right || right.device.code === left.device.code ? { device: left.device.code } : { pair: [left.device.code, right.device.code] }),
      ctxLabel: right
        ? `${left.device.code} × ${right.device.code} · ${formatDate(currentTime.value).slice(5)}`
        : `${left.device.code} · ${left.metric.name} · ${formatDate(currentTime.value).slice(5)}`,
      ctxSpec: right
        ? `回放窗口（${from} 至 ${to}，焦点时刻 ${currentTime.value}），联合对比 ${left.device.name}（${left.device.code}）的${left.metric.name}与 ${right.device.name}（${right.device.code}）的${right.metric.name}（观察到窗口相关系数 r=${windowCorrelation.value ?? "待核算"}）`
        : `回放窗口（${from} 至 ${to}，焦点时刻 ${currentTime.value}），设备 ${left.device.name}（${left.device.code}）的${left.metric.name}`,
      prompt: right ? "联合分析变化时序与统计相关性，区分已观测事实与待核查原因" : "分析越限演进过程与建议核查项",
      draft: "1",
    },
  };
});

function alertFrameIndex(alert: Alert): number {
  const targetMs = Date.parse(alert.occurredAt);
  const idx = timeline.value.findIndex((t) => Date.parse(t) >= targetMs);
  return idx >= 0 ? idx : 0;
}

function alertPositionPct(alert: Alert): number {
  const max = Math.max(1, timeline.value.length - 1);
  return (alertFrameIndex(alert) / max) * 100;
}

function pause() {
  playing.value = false;
  if (playTimer) {
    clearInterval(playTimer);
    playTimer = undefined;
  }
}

function startPlay() {
  pause();
  if (!timeline.value.length) return;
  if (frameIndex.value >= timeline.value.length - 1) frameIndex.value = 0;
  playing.value = true;
  const intervalMs = Math.max(25, Math.round(500 / speed.value));
  playTimer = setInterval(() => {
    if (frameIndex.value >= timeline.value.length - 1) {
      pause();
      return;
    }
    frameIndex.value++;
  }, intervalMs);
}

function togglePlay() {
  if (playing.value) pause();
  else startPlay();
}

function step(delta: number) {
  pause();
  const max = Math.max(0, timeline.value.length - 1);
  frameIndex.value = Math.min(max, Math.max(0, frameIndex.value + delta));
}

function jumpToAlert(alert: Alert) {
  selectedCode.value = alert.deviceCode;
  if (alert.deviceCode === "RHF-01" && hasDev("IDF-01")) {
    leftChannelId.value = "RHF-01:temperature";
    rightChannelId.value = "IDF-01:rpm";
  } else {
    leftChannelId.value = `${alert.deviceCode}:${alert.metric}`;
    const dev = deviceMap.value[alert.deviceCode];
    const secondMetric = dev?.metrics.find((m) => m.key !== alert.metric);
    rightChannelId.value = secondMetric ? `${alert.deviceCode}:${secondMetric.key}` : "";
  }
  const idx = alertFrameIndex(alert);
  frameIndex.value = Math.max(0, idx - 6);
  startPlay();
}

function chooseAlert(event: Event) {
  const select = event.currentTarget as HTMLSelectElement;
  const alert = alerts.value.find((item) => item.id === select.value);
  if (alert) jumpToAlert(alert);
  select.value = "";
}

watch(speed, () => {
  if (playing.value) startPlay();
});

watch(selectedCode, (code) => {
  const dev = deviceMap.value[code];
  if (!dev || !dev.metrics.length) return;
  if (!leftChannelId.value.startsWith(`${code}:`)) {
    leftChannelId.value = `${code}:${dev.metrics[0].key}`;
    if (code === "RHF-01" && hasDev("IDF-01")) rightChannelId.value = "IDF-01:rpm";
    else if (code === "IDF-01" && hasDev("RHF-01")) rightChannelId.value = "RHF-01:temperature";
    else if (dev.metrics[1]) rightChannelId.value = `${code}:${dev.metrics[1].key}`;
  }
});

async function loadAll(force = false, fresh?: Overview) {
  pause();
  loadController?.abort();
  const controller = new AbortController();
  loadController = controller;
  loading.value = true;
  error.value = "";
  try {
    const result = fresh ?? await getOverview(force, "replay");
    if (controller.signal.aborted) return;
    const readable = result.devices.filter(d => deviceAllows(d, permission.telemetry));
    const codes = new Set(readable.map(d => d.code));
    const queryAlertId = typeof route.query.alert === "string" ? route.query.alert : "";
    const queryDevice = typeof route.query.device === "string" ? route.query.device : "";
    const queryAlert = result.alerts.find(alert => alert.id === queryAlertId && codes.has(alert.deviceCode));
    const from = typeof route.query.from === "string" ? Date.parse(route.query.from) : NaN;
    const to = typeof route.query.to === "string" ? Date.parse(route.query.to) : NaN;
    const at = typeof route.query.at === "string" ? Date.parse(route.query.at) : NaN;
    const focusTime = queryAlert ? Date.parse(queryAlert.occurredAt) : at;
    const demo = route.query.mode === "demo";
    const recent = !!result.liveEnd && !demo && !queryAlert && ![from, to, at].some(Number.isFinite);
    latestMode.value = recent;
    const twelveHours = 12 * 60 * 60 * 1000;
    const availableStart = Date.parse(result.start);
    const availableEnd = Date.parse(result.end);
    const center = Number.isFinite(focusTime) ? focusTime : undefined;
    const lower = Math.max(availableStart, Number.isFinite(from) ? from
      : center === undefined ? availableStart : center - twelveHours);
    const upper = Math.min(availableEnd, Number.isFinite(to) ? to : center !== undefined
      ? center + twelveHours : demo ? Date.parse(result.replayEnd ?? result.end) : availableEnd);
    if (!recent && lower > upper) {
      error.value = "导航时间窗超出当前产线数据范围";
      return;
    }
    const loaded = await Promise.all(readable.map(async device => {
      const points = recent
        ? await getRecentTelemetry(device.code, "replay", controller.signal)
        : await getHistory(device.code, { from: new Date(lower).toISOString(), to: new Date(upper).toISOString() }, controller.signal, force);
      return [device.code, points] as const;
    }));
    if (controller.signal.aborted) return;
    const times = [...new Set(loaded.flatMap(([, points]) => points.map(point => Date.parse(point.time))))]
      .filter(Number.isFinite).sort((a, b) => a - b);
    if (times.length === 0) {
      error.value = "该时段没有可回放的采样。";
      return;
    }
    sourceLabel.value = (recent ? "最近采样 " : "历史回放 ") +
      formatTick(times[0]) + (times.length > 1 ? " 至 " + formatTick(times[times.length - 1]) : "");
    historyByCode.value = Object.fromEntries(loaded.map(([code, points]) => {
      const each = new Map(points.map(point => [Date.parse(point.time), point]));
      return [code, times.map(time => each.get(time) ?? { time: new Date(time).toISOString(), values: {} })];
    }));
    const first = times[0];
    const last = times[times.length - 1];
    const ov = {
      ...result, start: new Date(first).toISOString(), end: new Date(last).toISOString(), devices: readable,
      alerts: result.alerts.filter(alert => codes.has(alert.deviceCode) &&
        Date.parse(alert.occurredAt) >= first && Date.parse(alert.occurredAt) <= last),
    };
    overview.value = ov;
    const targetAlert = queryAlert ?? (!recent && demo ? ov.alerts.find(alert => alert.id === "ALM-002") : undefined);
    selectedCode.value = codes.has(queryDevice) ? queryDevice : targetAlert?.deviceCode ?? readable[0]?.code ?? "";
    frameIndex.value = recent ? Math.max(0, timeline.value.length - 1) : 0;
    const jumpTo = Number.isFinite(at) ? at : targetAlert ? Date.parse(targetAlert.occurredAt) : from;
    if (Number.isFinite(jumpTo)) {
      const target = times.findIndex(time => time >= jumpTo);
      frameIndex.value = target < 0 ? times.length - 1 : target;
    }
    const initial = ov.devices.find(device => device.code === selectedCode.value);
    if (initial) {
      const focusMetric = initial.metrics.find(metric => metric.key === route.query.metric)?.key ??
        (targetAlert?.deviceCode === initial.code ? targetAlert.metric : initial.metrics[0]?.key);
      leftChannelId.value = initial.code + ":" + (focusMetric ?? "");
      const counterpart = initial.code === "RHF-01" ? "IDF-01:rpm" : initial.code === "IDF-01" ? "RHF-01:temperature" : "";
      const other = initial.metrics.find(metric => metric.key !== focusMetric);
      const comparison = typeof route.query.compare === "string"
        ? channelOptions.value.find(item => item.id === route.query.compare)?.id : undefined;
      rightChannelId.value = comparison ?? (counterpart && hasDev(counterpart.split(":")[0])
        ? counterpart : other ? initial.code + ":" + other.key : "");
    }
  } catch (cause) {
    if (!controller.signal.aborted) error.value = errorMessage(cause);
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
}

watch(() => route.fullPath, () => { if (route.path === "/replay") void loadAll(); });
onMounted(() => {
  void loadAll();
  refreshTimer = setInterval(async () => {
    if (document.hidden || !latestMode.value || loading.value || playing.value || frameIndex.value < timeline.value.length - 1) return;
    const lastSeen = overview.value?.liveEnd;
    const refreshRoute = route.fullPath;
    try {
      const fresh = await getOverview(true, "replay");
      if (route.fullPath === refreshRoute && !playing.value && !loading.value &&
          frameIndex.value === timeline.value.length - 1 && fresh.liveEnd && fresh.liveEnd !== lastSeen) {
        void loadAll(false, fresh);
      }
    } catch {
      // Continue showing the current playable window until the next refresh.
    }
  }, 30_000);
});
onUnmounted(() => {
  clearInterval(refreshTimer);
  pause();
  loadController?.abort();
});
</script>

<style scoped>
.theater {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  gap: 14px;
  padding: clamp(12px, 1.6vw, 22px);
  background: var(--page);
  color: var(--ink);
  overflow: hidden;
  container: replay / inline-size;
}
.theater-head {
  flex: none;
}
.theater-head.has-focus {
  --focus-figure: #edf5ff;
  padding: 8px 15px 10px;
  border: 1px solid #39536c;
  border-radius: var(--panel-radius);
  background:
    repeating-linear-gradient(120deg, transparent 0 19px, #c3d9ed0d 19px 20px) right / 35% 100% no-repeat,
    linear-gradient(115deg, #23384c 28%, #2f4860);
  color: #f6f9fc;
  box-shadow: 0 3px 12px #243a4f18;
}
.theater-head.is-breached { --focus-figure: #ffd1aa; }
.replay-source { display: flex; align-items: center; flex-wrap: wrap; gap: 7px 12px; font-size: 13px; }
.replay-source a, .replay-source button { background: transparent; color: inherit; border: 1px solid currentColor; border-radius: var(--radius-control); padding: 4px 9px; font: inherit; cursor: pointer; }
.theater-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 5px 16px;
}
.theater-clock { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; font-size: 12px; }
.theater-clock time { font-weight: 600; }
.clock-status {
  margin-inline: 3px;
  padding-inline-start: 9px;
  border-inline-start: 1px solid #8097ad69;
  color: #ffd1aa;
  white-space: nowrap;
}
.theater-ai-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 0 8px;
  border: 1px solid #95aec477;
  border-radius: 6px;
  background: #d3e7fa12;
  color: #f6f9fc;
  font-weight: 600;
  white-space: nowrap;
  transition: background-color var(--motion-fast);
}
.theater-ai-btn:hover { background: #d3e7fa29; }
.theater-ai-btn:focus-visible { outline-color: #d4e5f6; }
.focus-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
  gap: 10px 24px;
  margin-top: 2px;
}
.focus-copy p { color: #d1dfec; font-size: 13px; font-weight: 560; }
.focus-copy p span { margin-inline-start: 5px; color: #becfe0; font-size: 11px; }
.focus-copy h2 {
  margin-top: 6px;
  font-size: clamp(20px, 2.55cqw, 29px);
  line-height: 1.18;
  font-weight: 750;
  letter-spacing: -.035em;
}
.focus-result { text-align: right; }
.focus-value {
  color: var(--focus-figure);
  font-family: "DIN Alternate", "SF Mono", ui-monospace, monospace;
  font-size: clamp(27px, 3.4cqw, 41px);
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  line-height: .98;
  letter-spacing: -.025em;
  white-space: nowrap;
}
.focus-value small { margin-inline-start: 7px; font: 550 16px system-ui, sans-serif; letter-spacing: 0; }
.focus-compare {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px 12px;
  margin-top: 8px;
  color: #d1dfec;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.focus-compare strong { color: var(--focus-figure); font-weight: 650; }
.theater-error { display: flex; gap: 12px; align-items: center; }

.theater-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  grid-auto-rows: minmax(min-content, 1fr);
  gap: 1px;
  border: 1px solid var(--border);
  border-radius: var(--panel-radius);
  background: var(--border);
  flex: 1;
  min-height: 0;
  overflow: auto;
}
.theater-stage, .theater-scope {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 14px;
  background: var(--surface);
}
.stage-bar, .scope-head {
  display: flex;
  flex: none;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  margin-bottom: 10px;
}
.stage-bar h2, .scope-head h2 { font-size: 16px; font-weight: 700; }
.stage-legend { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 12px; color: var(--muted); }
.stage-legend span { display: inline-flex; align-items: center; gap: 5px; }
.stage-legend .dot { width: 7px; height: 7px; border-radius: 50%; }
.dot.ok { background: var(--status-normal); }
.dot.warn { background: var(--status-warning); }
.dot.crit { background: var(--status-critical); }

.twin-map {
  position: relative;
  flex: 1 0 246px;
  min-height: 246px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 9px;
  background:
    radial-gradient(circle, var(--border-strong) 0.8px, transparent 0.9px) 0 0 / 18px 18px,
    var(--surface-raised);
}
.twin-svg { position: absolute; inset: 0; display: block; width: 100%; min-width: 580px; height: 100%; }
.zone-panel { fill: var(--inset); fill-opacity: .75; stroke: var(--border); stroke-width: 1; }
.zone-lbl { fill: var(--muted); font-size: 15px; font-weight: 650; }
.t-pipe, .t-flow { stroke-linecap: round; stroke-linejoin: round; }
.t-pipe { stroke: var(--border-strong); stroke-width: 3.5; }
.t-flow { stroke-width: 2.5; stroke-dasharray: 6 12; opacity: 0; }
.t-flow.hot, .t-flow.flue { stroke: var(--heat); }
.t-flow.cool { stroke: var(--accent); }
.is-playing .t-flow { opacity: .8; animation: t-pipe-flow 1.3s linear infinite; }
@keyframes t-pipe-flow { from { stroke-dashoffset: 36; } to { stroke-dashoffset: 0; } }

.twin-node { cursor: pointer; outline: none; }
.twin-node > text, .twin-node > circle { pointer-events: none; }
.twin-card { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1.5; transition: fill var(--motion-fast), stroke var(--motion-fast); }
.twin-node:hover .twin-card { stroke: #7f9bb6; }
.twin-node.warning .twin-card { fill: var(--heat-soft); stroke: color-mix(in srgb, var(--heat) 43%, var(--border)); }
.twin-node.critical .twin-card { fill: var(--danger-soft); stroke: color-mix(in srgb, var(--status-critical) 43%, var(--border)); }
.twin-node.selected .twin-card { stroke: var(--accent); stroke-width: 2.5; }
.twin-node:focus-visible .twin-card { stroke: var(--accent-hover); stroke-width: 3; }
.t-name { fill: var(--ink); font-size: 15.5px; font-weight: 650; }
.t-val { fill: var(--accent); font: 650 16px ui-monospace, monospace; }
.t-status { fill: var(--status-normal); }
.twin-node.missing .t-status { fill: var(--muted); }
.twin-node.warning .t-status { fill: var(--status-warning); }
.twin-node.critical .t-status { fill: var(--status-critical); }
.twin-node.warning .t-val { fill: var(--heat); }
.twin-node.critical .t-val { fill: var(--status-critical); }

.device-strip {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
  padding-top: 10px;
  min-height: 46px;
}
.device-name { font-size: 13px; }
.device-readings { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 14px; margin: 0; }
.device-readings > div { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; }
.device-readings dt { font-size: 12px; color: var(--muted); }
.device-readings dd { margin: 0; font-size: 13px; font-weight: 650; white-space: nowrap; }
.device-strip .scope-link { margin-left: auto; }

.win-pills, .speed-group { display: inline-flex; padding: 2px; border-radius: 7px; background: var(--inset); }
.win-pills button, .speed-group button {
  min-height: 26px;
  padding: 3px 7px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--muted);
  font-size: 12px;
  cursor: pointer;
}
.win-pills button[aria-pressed="true"], .speed-group button[aria-pressed="true"] {
  background: var(--surface);
  color: var(--accent);
  font-weight: 650;
  box-shadow: 0 1px 3px #1b25301a;
}

.channel-pickers { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-bottom: 7px; flex: none; }
.channel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 0 8px 6px 10px;
  border-inline-start: 2px solid var(--accent);
  border-radius: 0 7px 7px 0;
  background: var(--surface-raised);
  color: var(--accent);
}
.channel.compare { border-inline-start-color: var(--heat); color: var(--heat); }
.channel select {
  display: block;
  width: 100%;
  min-height: 32px;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: 13px;
  cursor: pointer;
}
.channel-value { display: block; font-size: 13px; font-weight: 650; }
.channel .breached, .device-readings .breached { color: var(--status-critical); }

.scope-chart-box { position: relative; flex: 1 0 224px; min-height: 224px; }
.scope-chart-box > .chart-canvas { position: absolute; inset: 0; }
.scope-actions { display: flex; align-items: center; gap: 8px; min-height: 35px; padding-top: 8px; border-top: 1px solid var(--border); flex: none; }
.correlation { font-size: 12px; color: var(--muted); }
.correlation strong { margin-left: 3px; color: var(--ink); }
.scope-actions .scope-link { margin-left: auto; }
.scope-link { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; font-weight: 600; color: var(--accent); white-space: nowrap; }
.scope-link:hover { text-decoration: underline; text-underline-offset: 3px; }

.playback-deck {
  flex: none;
  min-width: 0;
  padding: 9px 12px;
  border: 1px solid var(--border);
  border-radius: var(--panel-radius);
  background: var(--surface);
}
.deck-controls { display: flex; align-items: center; gap: 12px; min-width: 0; }
.deck-buttons { display: flex; flex: none; align-items: center; gap: 4px; }
.deck-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 34px;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--accent);
  font-size: 13px;
  cursor: pointer;
}
.deck-btn:hover { background: var(--accent-soft); }
.deck-btn.play { background: var(--action); border-color: var(--action); color: #fff; font-weight: 600; }
.deck-btn.play:hover { background: var(--action-hover); }
.alert-picker, .device-strip select {
  min-height: 34px;
  max-width: 100%;
  padding: 4px 6px;
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  background: var(--surface);
  color: var(--ink);
  font-size: 13px;
  cursor: pointer;
}
.alert-picker { width: 100px; flex: none; }
.scrubber-wrap { display: flex; align-items: center; flex: 1; min-width: 0; gap: 8px; font-size: 12px; color: var(--muted); white-space: nowrap; }
.slider-track-box { position: relative; flex: 1; min-width: 0; display: flex; align-items: center; height: 24px; }
.time-slider { width: 100%; accent-color: var(--accent); cursor: pointer; margin: 0; }
.track-marker {
  position: absolute;
  top: 3px;
  transform: translateX(-50%);
  width: 8px;
  height: 8px;
  padding: 0;
  border: 1px solid var(--surface);
  border-radius: 50%;
  background: var(--status-warning);
  cursor: pointer;
}
.track-marker.critical { background: var(--status-critical); }

.mobile-panes { display: none; }
@container replay (max-width: 980px) {
  .mobile-panes { display: flex; flex: none; gap: 6px; }
  .mobile-panes button { min-height: 32px; padding: 4px 10px; border: 1px solid var(--border); border-radius: 7px; background: var(--surface); color: var(--muted); font-size: 13px; cursor: pointer; }
  .mobile-panes button[aria-pressed="true"] { color: var(--accent); border-color: var(--border-strong); background: var(--accent-soft); }
  .show-line .theater-scope, .show-chart .theater-stage { display: none; }
  .theater-grid { grid-template-columns: 1fr; }
}
@container replay (max-width: 720px) {
  .deck-controls { flex-wrap: wrap; gap: 4px 8px; }
  .scrubber-wrap { flex: 0 0 100%; order: 1; }
  .alert-picker { margin-left: auto; }
}
@container replay (max-width: 520px) {
  .theater-head.has-focus { padding: 11px 13px; }
  .focus-body { grid-template-columns: minmax(0, 1fr); }
  .focus-result { text-align: left; }
  .focus-compare { justify-content: flex-start; }
  .device-readings { flex: 0 0 100%; order: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .is-playing .t-flow { animation: none; }
}
</style>
