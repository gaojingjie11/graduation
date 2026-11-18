<template>
  <div class="theater" v-loading="loading">
    <header class="theater-head">
      <div class="theater-title">
        <span class="theater-badge"><i />时空演进回放</span>
        <div>
          <h1>热轧产线故障演进剧场</h1>
          <p>历史设备采样联动回放 · UTC+8</p>
        </div>
      </div>

      <div class="theater-clock" v-if="currentTime">
        <div class="clock-cell">
          <span>当前回放时刻</span>
          <strong class="mono">{{ formatDate(currentTime) }}</strong>
        </div>
        <div class="clock-cell" :class="currentAnomalyCount ? 'is-hot' : 'is-ok'">
          <span>此刻异常设备</span>
          <strong class="mono">{{ currentAnomalyCount }} / {{ devices.length }} 台</strong>
        </div>
        <RouterLink v-if="aiTarget" class="theater-ai-btn" :to="aiTarget">
          <el-icon><MagicStick /></el-icon>
          <span>带此时段问 AI</span>
          <el-icon><ArrowRight /></el-icon>
        </RouterLink>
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
      <!-- Left: Physics-driven Animated Rolling Line Twin -->
      <section class="theater-stage" aria-label="动态产线孪生舞台">
        <div class="stage-bar">
          <div class="stage-legend">
            <span><i class="dot ok" />正常工况</span>
            <span><i class="dot warn" />预警越限</span>
            <span><i class="dot crit" />严重越限</span>
          </div>
          <span class="stage-progress mono">帧 {{ frameIndex + 1 }} / {{ timeline.length }}</span>
        </div>

        <svg class="twin-svg" viewBox="0 0 980 390" role="img" aria-label="回放产线动态视图">
          <defs>
            <pattern id="replay-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#18273e" stroke-width="0.7" />
            </pattern>
            <radialGradient id="heat-glow" cx="50%" cy="50%" r="55%">
              <stop offset="0%" stop-color="#f97316" stop-opacity="0.55" />
              <stop offset="100%" stop-color="#dc2626" stop-opacity="0" />
            </radialGradient>
            <linearGradient id="slab-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="#fb923c" />
              <stop offset="60%" stop-color="#f59e0b" />
              <stop offset="100%" stop-color="#38bdf8" />
            </linearGradient>
          </defs>

          <rect width="980" height="390" rx="12" fill="#0d1728" />
          <rect width="980" height="390" rx="12" fill="url(#replay-grid)" />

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
            <template v-if="hasDev('FM-01') && hasDev('CLP-01')">
              <path d="M 800 200 H 822" class="t-pipe" />
              <path d="M 800 200 H 822" class="t-flow cool" :style="{ animationDuration: coolDuration }" />
            </template>
          </g>

          <!-- Moving Slab -->
          <g v-if="hasDev('RLT-01')" class="slab-sprite" aria-hidden="true">
            <rect x="-14" y="-4.5" width="28" height="9" rx="3.5" fill="url(#slab-grad)" />
          </g>

          <!-- Intake -->
          <rect x="20" y="152" width="66" height="96" rx="10" fill="#14233b" stroke="#2b4263" stroke-width="1.4" />
          <text x="53" y="196" text-anchor="middle" fill="#eef4fc" font-size="12" font-weight="700">板坯</text>
          <text x="53" y="214" text-anchor="middle" fill="#eef4fc" font-size="12" font-weight="700">上料</text>

          <!-- Dynamic Live Nodes -->
          <g
            v-for="slot in visibleSlots"
            :key="slot.code"
            class="twin-node"
            :class="[frameStatus(slot.code), { selected: selectedCode === slot.code }]"
            tabindex="0"
            role="button"
            @click="selectedCode = slot.code"
            @keydown.enter.prevent="selectedCode = slot.code"
          >
            <!-- Thermal glow scaled to furnace temperature -->
            <rect
              v-if="slot.kind === 'furnace'"
              :x="slot.x - 10"
              :y="slot.y - 10"
              :width="slot.w + 20"
              :height="slot.h + 20"
              rx="15"
              fill="url(#heat-glow)"
              :opacity="furnaceGlowOpacity(slot.code)"
            />

            <rect
              v-if="frameStatus(slot.code) !== 'normal'"
              :x="slot.x - 4"
              :y="slot.y - 4"
              :width="slot.w + 8"
              :height="slot.h + 8"
              rx="12"
              class="breach-ring"
            />

            <rect :x="slot.x" :y="slot.y" :width="slot.w" :height="slot.h" rx="9" class="twin-card" />
            <rect :x="slot.x" :y="slot.y + 4" width="4" :height="slot.h - 8" rx="2" class="twin-bar" />

            <!-- Fan spinner driven by REAL RPM value at current frame -->
            <g v-if="slot.kind === 'fan'" :transform="`translate(${slot.x + slot.w - 22}, ${slot.y + 20})`">
              <circle r="10.5" fill="none" stroke="#314b70" stroke-width="1.3" />
              <g class="rotor" :style="{ animationDuration: fanSpinDuration(slot.code) }">
                <path d="M 0 -7 C 3 -7 4 -2 0 0 C -4 -2 -3 -7 0 -7 Z" class="rotor-blade" />
                <path d="M 7 0 C 7 3 2 4 0 0 C 2 -4 7 -3 7 0 Z" class="rotor-blade" />
                <path d="M 0 7 C -3 7 -4 2 0 0 C 4 2 3 7 0 7 Z" class="rotor-blade" />
                <path d="M -7 0 C -7 -3 -2 -4 0 0 C -2 4 -7 3 -7 0 Z" class="rotor-blade" />
              </g>
            </g>

            <!-- Cooling Water Mist Jets driven by REAL Flow value -->
            <g v-else-if="slot.kind === 'pump'" :transform="`translate(${slot.x + slot.w - 22}, ${slot.y + 20})`">
              <circle r="10" fill="none" stroke="#314b70" stroke-width="1.3" />
              <path d="M 0 -5 C 4 -1 4 3 0 6 C -4 3 -4 -1 0 -5 Z" fill="#38bdf8" :opacity="flowOpacity" />
            </g>

            <text :x="slot.x + 12" :y="slot.y + 19" class="t-code">{{ slot.code }}</text>
            <text :x="slot.x + 12" :y="slot.y + 37" class="t-name">{{ deviceMap[slot.code]?.name }}</text>
            <text :x="slot.x + 12" :y="slot.y + slot.h - 11" class="t-val">{{ framePrimaryText(slot.code) }}</text>
            <text :x="slot.x + slot.w - 10" :y="slot.y + slot.h - 11" text-anchor="end" class="t-stat">
              {{ statusText[frameStatus(slot.code)] }}
            </text>
          </g>
        </svg>

        <!-- Synchronized Per-Device Telemetry Cards at Current Frame -->
        <div class="frame-strip">
          <button
            v-for="device in devices"
            :key="device.code"
            type="button"
            class="frame-chip"
            :class="[frameStatus(device.code), { selected: selectedCode === device.code }]"
            @click="selectedCode = device.code"
          >
            <div class="chip-top">
              <strong>{{ device.name }}</strong>
              <span class="mono">{{ device.code }}</span>
            </div>
            <div class="chip-metrics">
              <span v-for="m in device.metrics" :key="m.key" :class="{ breached: isMetricBreached(m, frameValue(device.code, m.key)) }">
                {{ m.name }}
                <b class="mono">{{ formatMetricVal(frameValue(device.code, m.key)) }} {{ m.unit }}</b>
              </span>
            </div>
          </button>
        </div>
      </section>

      <!-- Right: Dual-Channel Synchronized Oscilloscope + Correlation Lab -->
      <aside class="theater-scope" aria-label="双通道同步波形与关联探测">
        <div class="scope-head">
          <div>
            <h2>同步趋势与相关性</h2>
            <p>观察主光标前后 {{ windowHours }} 小时对齐曲线与相关系数</p>
          </div>
          <div class="win-pills" role="group" aria-label="观察窗宽">
            <button v-for="h in [12, 24, 48]" :key="h" type="button" :aria-pressed="windowHours === h" @click="windowHours = h">
              {{ h }}h
            </button>
          </div>
        </div>

        <div class="channel-pickers">
          <label>
            <span>主通道（左轴）</span>
            <select v-model="leftChannelId" aria-label="选择主通道指标">
              <option v-for="opt in channelOptions" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
            </select>
          </label>
          <label>
            <span>对照通道（右轴）</span>
            <select v-model="rightChannelId" aria-label="选择对照通道指标">
              <option value="">不叠加对照</option>
              <option v-for="opt in channelOptions" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
            </select>
          </label>
        </div>

        <dl class="scope-readouts">
          <div>
            <dt>{{ leftChannel?.shortLabel ?? "主通道" }}</dt>
            <dd class="mono" :class="{ breached: leftBreached }">
              {{ formatMetricVal(leftNow) }} <small>{{ leftChannel?.metric.unit }}</small>
            </dd>
          </div>
          <div v-if="rightChannel">
            <dt>{{ rightChannel.shortLabel }}</dt>
            <dd class="mono" :class="{ breached: rightBreached }">
              {{ formatMetricVal(rightNow) }} <small>{{ rightChannel.metric.unit }}</small>
            </dd>
          </div>
          <div v-if="windowCorrelation !== null">
            <dt>窗口相关性 (r)</dt>
            <dd class="mono corr" :class="{ strong: Math.abs(windowCorrelation) >= 0.7 }">
              {{ windowCorrelation > 0 ? `+${windowCorrelation}` : windowCorrelation }}
            </dd>
          </div>
        </dl>

        <div class="scope-chart-box">
          <ChartCanvas v-if="scopeOption" :option="scopeOption" label="回放同步波形" />
        </div>

        <div v-if="selectedDevice" class="scope-actions">
          <RouterLink class="scope-link" :to="`/device/${encodeURIComponent(selectedDevice.code)}`">
            查看 {{ selectedDevice.name }} 孪生档案 <el-icon><ArrowRight /></el-icon>
          </RouterLink>
          <RouterLink v-if="leftChannel" class="scope-link" :to="{ path: '/dataCenter', query: { code:leftChannel.device.code, metric:leftChannel.metric.key, compare:rightChannelId || undefined, from:timeline[windowBounds.start], to:timeline[windowBounds.end], at:currentTime } }">
            前往数据中心 <el-icon><ArrowRight /></el-icon>
          </RouterLink>
        </div>
      </aside>
    </div>

    <!-- Bottom Playback Scrubber + Alert Chapter Bookmarks -->
    <footer v-if="ready" class="playback-deck" aria-label="回放时间轴控制器">
      <div class="deck-controls">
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

        <div class="chapter-strip" aria-label="告警事件快速定位">
          <span class="chapter-caption">事件定位</span>
          <button
            v-for="alert in alerts"
            :key="alert.id"
            type="button"
            class="chapter-pill"
            :class="[alert.severity, { active: Math.abs(alertFrameIndex(alert) - frameIndex) <= 12 }]"
            :title="`${alert.title} (${formatDate(alert.occurredAt)})`"
            @click="jumpToAlert(alert)"
          >
            <i />{{ alert.deviceCode }} · {{ formatTick(Date.parse(alert.occurredAt)) }}
          </button>
        </div>
      </div>

      <div class="scrubber-wrap">
        <span class="mono">{{ formatDate(timeline[0]) }}</span>
        <div class="slider-track-box">
          <input
            v-model.number="frameIndex"
            type="range"
            class="time-slider"
            :min="0"
            :max="Math.max(0, timeline.length - 1)"
            aria-label="回放时间滑块"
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
        <span class="mono">{{ formatDate(timeline[timeline.length - 1]) }}</span>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { ArrowRight, DArrowLeft, DArrowRight, MagicStick, VideoPause, VideoPlay } from "@element-plus/icons-vue";
import type { EChartsOption, LineSeriesOption } from "echarts";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { errorMessage, getHistory, getOverview } from "../../api/thesis";
import type { Alert, Device, DeviceStatus, Metric, Overview, Point } from "../../api/thesis";
import { formatDate, formatTick, formatValue, statusText } from "./format";
import { evaluatePointStatus, isMetricBreached, pearsonCorrelation } from "./metrics";

interface ChannelOption {
  id: string;
  device: Device;
  metric: Metric;
  label: string;
  shortLabel: string;
}

const route = useRoute();
const overview = ref<Overview>();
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

const slots = [
  { code: "RHF-01", x: 124, y: 96, w: 156, h: 74, kind: "furnace" },
  { code: "RHF-02", x: 124, y: 232, w: 156, h: 74, kind: "furnace" },
  { code: "IDF-01", x: 318, y: 46, w: 160, h: 62, kind: "fan" },
  { code: "IDF-02", x: 318, y: 294, w: 160, h: 62, kind: "fan" },
  { code: "RLT-01", x: 328, y: 164, w: 138, h: 72, kind: "mill" },
  { code: "RM-01", x: 518, y: 164, w: 130, h: 72, kind: "mill" },
  { code: "FM-01", x: 670, y: 164, w: 130, h: 72, kind: "mill" },
  { code: "CLP-01", x: 822, y: 164, w: 132, h: 72, kind: "pump" },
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

function frameStatus(code: string): DeviceStatus {
  const device = deviceMap.value[code];
  if (!device) return "normal";
  return evaluatePointStatus(device.metrics, framePoint(code)?.values);
}

const currentAnomalyCount = computed(() =>
  devices.value.filter((d) => frameStatus(d.code) !== "normal").length,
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

function furnaceGlowOpacity(code: string): number {
  const temp = frameValue(code, "temperature");
  if (temp === undefined) return 0.25;
  return Math.max(0.15, Math.min(1, (temp - 1150) / 140));
}

function fanSpinDuration(code: string): string {
  const rpm = frameValue(code, "rpm") ?? 1400;
  return `${Math.max(0.45, Math.min(5.2, 1600 / Math.max(rpm, 280))).toFixed(2)}s`;
}

function fanFlowDuration(code: string): string {
  const rpm = frameValue(code, "rpm") ?? 1400;
  return `${Math.max(0.8, Math.min(4.2, 2100 / Math.max(rpm, 350))).toFixed(2)}s`;
}

const coolDuration = computed(() => {
  const flow = frameValue("CLP-01", "flow") ?? 780;
  return `${Math.max(0.7, Math.min(2.6, 820 / Math.max(flow, 300))).toFixed(2)}s`;
});

const flowOpacity = computed(() => {
  const flow = frameValue("CLP-01", "flow") ?? 780;
  return Math.max(0.35, Math.min(1, flow / 850));
});

const channelOptions = computed<ChannelOption[]>(() =>
  devices.value.flatMap((device) =>
    device.metrics.map((metric) => ({
      id: `${device.code}:${metric.key}`,
      device,
      metric,
      label: `${device.name} (${device.code}) · ${metric.name} (${metric.unit})`,
      shortLabel: `${device.code} · ${metric.name}`,
    })),
  ),
);

const leftChannel = computed(() => channelOptions.value.find((opt) => opt.id === leftChannelId.value) ?? channelOptions.value[0]);
const rightChannel = computed(() => channelOptions.value.find((opt) => opt.id === rightChannelId.value));
const leftNow = computed(() => leftChannel.value ? frameValue(leftChannel.value.device.code, leftChannel.value.metric.key) : undefined);
const rightNow = computed(() => rightChannel.value ? frameValue(rightChannel.value.device.code, rightChannel.value.metric.key) : undefined);
const leftBreached = computed(() => leftChannel.value ? isMetricBreached(leftChannel.value.metric, leftNow.value) : false);
const rightBreached = computed(() => rightChannel.value ? isMetricBreached(rightChannel.value.metric, rightNow.value) : false);

const windowBounds = computed(() => {
  const total = timeline.value.length;
  if (!total) return { start: 0, end: 0 };
  const halfFrames = Math.round((windowHours.value * 60 / (overview.value?.sampleMinutes || 5)) / 2);
  let start = Math.max(0, frameIndex.value - halfFrames);
  let end = Math.min(total - 1, start + halfFrames * 2);
  start = Math.max(0, end - halfFrames * 2);
  return { start, end };
});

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
  if (!left || !timeline.value.length) return undefined;
  const right = rightChannel.value;
  const { start, end } = windowBounds.value;
  const leftSlice = (historyByCode.value[left.device.code] ?? []).slice(start, end + 1);
  const leftData = leftSlice.map((p) => [Date.parse(p.time), p.values[left.metric.key]]);
  const cursorTime = Date.parse(currentTime.value);

  const series: LineSeriesOption[] = [
    {
      name: `${left.device.code} ${left.metric.name}`,
      type: "line",
      showSymbol: false,
      lineStyle: { width: 2.3, color: "#7aa7ff" },
      itemStyle: { color: "#7aa7ff" },
      areaStyle: {
        color: {
          type: "linear", x: 0, y: 0, x2: 0, y2: 1,
          colorStops: [{ offset: 0, color: "#7aa7ff33" }, { offset: 1, color: "#7aa7ff00" }],
        },
      },
      markLine: {
        silent: true,
        symbol: "none",
        data: [
          {
            xAxis: cursorTime,
            lineStyle: { color: "#ffffff", type: "solid", width: 1.5 },
            label: { show: false },
          },
          ...(left.metric.threshold !== undefined
            ? [{
                yAxis: left.metric.threshold,
                lineStyle: { color: "#f59e0b", type: "dashed" as const, width: 1.2 },
                label: { formatter: `阈值 ${formatValue(left.metric.threshold)}`, color: "#fbbf24", position: "insideEndTop" as const, fontSize: 10 },
              }]
            : []),
        ],
      },
      data: leftData,
    },
  ];

  const yAxes: NonNullable<EChartsOption["yAxis"]> = [
    {
      type: "value",
      name: left.metric.unit,
      scale: true,
      nameGap: 12,
      nameTextStyle: { color: "#9eb2cc", fontSize: 10 },
      axisLabel: { color: "#9eb2cc", fontSize: 10, formatter: formatValue },
      splitLine: { lineStyle: { color: "#1f304a", type: "dashed" } },
    },
  ];

  if (right) {
    const rightSlice = (historyByCode.value[right.device.code] ?? []).slice(start, end + 1);
    yAxes.push({
      type: "value",
      name: right.metric.unit,
      scale: true,
      position: "right",
      nameGap: 12,
      nameTextStyle: { color: "#f59e0b", fontSize: 10 },
      axisLabel: { color: "#f59e0b", fontSize: 10, formatter: formatValue },
      splitLine: { show: false },
    });
    series.push({
      name: `${right.device.code} ${right.metric.name}`,
      type: "line",
      yAxisIndex: 1,
      showSymbol: false,
      lineStyle: { width: 2, color: "#f59e0b" },
      itemStyle: { color: "#f59e0b" },
      data: rightSlice.map((p) => [Date.parse(p.time), p.values[right.metric.key]]),
    });
  }

  return {
    animation: false,
    grid: { top: 34, right: right ? 48 : 16, bottom: 26, left: 48 },
    legend: { top: 0, textStyle: { color: "#b6c7de", fontSize: 11 } },
    tooltip: {
      trigger: "axis",
      renderMode: "richText",
      backgroundColor: "#0e192cf5",
      borderColor: "#355078",
      textStyle: { color: "#f0f5fc", fontSize: 12 },
      formatter: (params) => {
        const list = Array.isArray(params) ? params : [params];
        const first = list[0]?.value;
        const ts = Array.isArray(first) && typeof first[0] === "number" ? first[0] : undefined;
        if (ts === undefined) return "";
        const lines = list.map((item, idx) => {
          const val = item.value;
          const unit = idx === 0 ? left.metric.unit : right?.metric.unit ?? "";
          return Array.isArray(val) && typeof val[1] === "number" ? `${item.seriesName}: ${formatValue(val[1])} ${unit}` : "";
        }).filter(Boolean);
        return [formatDate(ts), ...lines].join("\n");
      },
    },
    xAxis: {
      type: "time",
      axisLabel: { color: "#9eb2cc", fontSize: 10, formatter: formatTick, hideOverlap: true },
      axisLine: { lineStyle: { color: "#2d4363" } },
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
  const prompt = right
    ? `请结合回放窗口（${from} 至 ${to}，焦点时刻 ${currentTime.value}），联合分析 ${left.device.name}（${left.device.code}）的${left.metric.name}与 ${right.device.name}（${right.device.code}）的${right.metric.name}变化时序与统计相关性（观察到窗口相关系数 r=${windowCorrelation.value ?? "待核算"}），区分已观察到的事实和仍待核查的原因。`
    : `请结合回放窗口（${from} 至 ${to}，焦点时刻 ${currentTime.value}），分析 ${left.device.name}（${left.device.code}）的${left.metric.name}越限演进过程与建议核查项。`;
  return {
    path: "/agent",
    query: {
      ...(devices.value.length === 1 || !right || right.device.code === left.device.code ? { device: left.device.code } : {}),
      prompt,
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

async function loadAll(force = false) {
  loadController?.abort();
  const controller = new AbortController();
  loadController = controller;
  loading.value = true;
  error.value = "";
  try {
    const ov = await getOverview(force);
    if (controller.signal.aborted) return;
    overview.value = ov;
    const entries = await Promise.all(
      ov.devices.map(async (device) => {
        const pts = await getHistory(device.code, { from: ov.start, to: ov.end }, controller.signal, force);
        return [device.code, pts] as const;
      }),
    );
    if (controller.signal.aborted) return;
    historyByCode.value = Object.fromEntries(entries);

    // Initialize selection from query or highest-priority incident
    const queryAlertId = typeof route.query.alert === "string" ? route.query.alert : "";
    const queryDevice = typeof route.query.device === "string" ? route.query.device : "";
    const targetAlert = ov.alerts.find((a) => a.id === queryAlertId) ?? ov.alerts.find((a) => a.id === "ALM-002") ?? ov.alerts[0];

    if (queryDevice && ov.devices.some((d) => d.code === queryDevice)) {
      selectedCode.value = queryDevice;
    } else if (targetAlert) {
      selectedCode.value = targetAlert.deviceCode;
      const idx = alertFrameIndex(targetAlert);
      frameIndex.value = Math.max(0, idx);
    } else if (ov.devices[0]) {
      selectedCode.value = ov.devices[0].code;
      frameIndex.value = Math.max(0, Math.floor((entries[0]?.[1].length ?? 1) * 0.85));
    }

    const initial = ov.devices.find(d => d.code === selectedCode.value);
    if (initial) {
      const focusMetric = targetAlert?.deviceCode === initial.code ? targetAlert.metric : initial.metrics[0]?.key;
      leftChannelId.value = initial.code + ':' + (focusMetric ?? '');
      const counterpart = initial.code === 'RHF-01' ? 'IDF-01:rpm' : initial.code === 'IDF-01' ? 'RHF-01:temperature' : '';
      const other = initial.metrics.find(m => m.key !== focusMetric);
      rightChannelId.value = counterpart && hasDev(counterpart.split(':')[0]) ? counterpart : other ? initial.code + ':' + other.key : '';
    }
  } catch (cause) {
    if (!controller.signal.aborted) error.value = errorMessage(cause);
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
}

onMounted(() => void loadAll());
onUnmounted(() => {
  pause();
  loadController?.abort();
});
</script>

<style scoped>
.theater {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  height: 100%;
  gap: 12px;
  padding: clamp(12px, 1.6vw, 20px);
  background: radial-gradient(circle at 50% 0%, #15243c 0%, var(--board-bg) 58%);
  color: var(--board-text);
  overflow: auto;
}
.theater-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex: none;
}
.theater-title { display: flex; align-items: center; gap: 14px; }
.theater-badge {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 10px;
  border: 1px solid #2b456d;
  border-radius: 999px;
  background: #162742;
  color: var(--board-accent);
  font-size: 11px;
  font-weight: 650;
  white-space: nowrap;
}
.theater-badge i { width: 7px; height: 7px; border-radius: 50%; background: #f59e0b; box-shadow: 0 0 8px #f59e0b; }
.theater-title h1 { font-size: clamp(19px, 2vw, 24px); font-weight: 720; letter-spacing: -.025em; }
.theater-title p { margin-top: 2px; font-size: 12px; color: var(--board-muted); }

.theater-clock { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.clock-cell {
  padding: 7px 12px;
  border: 1px solid var(--board-line);
  border-radius: 9px;
  background: var(--board-surface);
}
.clock-cell span { display: block; font-size: 10px; color: var(--board-muted); }
.clock-cell strong { display: block; margin-top: 2px; font-size: 14px; color: var(--board-text); }
.clock-cell.is-hot { border-color: #824426; background: #261816; }
.clock-cell.is-hot strong { color: #fbbf24; }
.clock-cell.is-ok strong { color: #34d399; }
.theater-ai-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 40px;
  padding: 0 14px;
  border-radius: 9px;
  background: #2254b8;
  border: 1px solid #4d7fe0;
  color: #fff;
  font-size: 12.5px;
  font-weight: 650;
  white-space: nowrap;
  transition: background-color .16s, transform .16s;
}
.theater-ai-btn:hover { background: #2b63cf; transform: translateY(-1px); }

.theater-error { display: flex; gap: 12px; align-items: center; }

.theater-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.48fr) minmax(320px, 1fr);
  gap: 12px;
  flex: 1;
  min-height: 0;
}
.theater-stage, .theater-scope {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 13px;
  border: 1px solid var(--board-line);
  border-radius: 13px;
  background: var(--board-surface);
}
.stage-bar { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 8px; flex: none; }
.stage-legend { display: flex; gap: 14px; font-size: 11px; color: var(--board-muted); }
.stage-legend span { display: inline-flex; align-items: center; gap: 5px; }
.stage-legend .dot { width: 7px; height: 7px; border-radius: 50%; }
.dot.ok { background: #34d399; }
.dot.warn { background: #f59e0b; }
.dot.crit { background: #f87171; }
.stage-progress { font-size: 11px; color: var(--board-muted); }

.twin-svg { width: 100%; height: auto; flex: 1; min-height: 220px; border-radius: 10px; border: 1px solid #223452; }
.zone-panel { fill: #122036; stroke: #233754; stroke-width: 1; opacity: 0.72; }
.zone-lbl { fill: #7b96bc; font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; }
.t-pipe { stroke: #253b5a; stroke-width: 5.5; stroke-linecap: round; stroke-linejoin: round; }
.t-flow { stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 8 10; animation: t-pipe-flow 1.3s linear infinite; }
.t-flow.hot { stroke: #f97316; }
.t-flow.flue { stroke: #f59e0b; }
.t-flow.cool { stroke: #38bdf8; }
.slab-sprite { animation: slab-move 5.6s linear infinite; pointer-events: none; }

.twin-node { cursor: pointer; outline: none; }
.twin-node > text, .twin-node > g, .twin-node > rect:not(.twin-card) { pointer-events: none; }
.twin-card { fill: #15253e; stroke: #2f486d; stroke-width: 1.4; transition: stroke .16s; }
.twin-node:hover .twin-card, .twin-node.selected .twin-card { stroke: #7aa7ff; stroke-width: 2.2; }
.twin-bar { fill: #34d399; }
.twin-node.warning .twin-bar { fill: #f59e0b; }
.twin-node.critical .twin-bar { fill: #f87171; }
.breach-ring { fill: none; stroke: #f87171; stroke-width: 1.6; opacity: 0.7; animation: t-pulse 1.8s ease-out infinite; }
.twin-node.warning .breach-ring { stroke: #f59e0b; }
.rotor { transform-box: fill-box; transform-origin: center; animation: t-spin 1.4s linear infinite; }
.rotor-blade { fill: #8da5c8; }
.twin-node.warning .rotor-blade { fill: #fbbf24; }
.t-code { fill: #8ba3c6; font: 600 10px ui-monospace, monospace; }
.t-name { fill: #eef4fc; font-size: 11.5px; font-weight: 700; }
.t-val { fill: #7aa7ff; font: 700 11px ui-monospace, monospace; }
.t-stat { fill: #6ee7b7; font-size: 10px; font-weight: 700; }
.twin-node.warning .t-stat { fill: #fcd34d; }
.twin-node.critical .t-stat { fill: #fca5a5; }

.frame-strip {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  gap: 7px;
  margin-top: 10px;
  flex: none;
}
.frame-chip {
  padding: 7px 9px;
  border: 1px solid #263954;
  border-radius: 8px;
  background: #101b2c;
  color: var(--board-text);
  text-align: left;
  cursor: pointer;
  transition: border-color .15s, background-color .15s;
}
.frame-chip:hover, .frame-chip.selected { border-color: #7aa7ff; background: #192b47; }
.frame-chip.warning { border-left: 3px solid #f59e0b; }
.frame-chip.critical { border-left: 3px solid #f87171; }
.chip-top { display: flex; justify-content: space-between; gap: 6px; font-size: 11.5px; }
.chip-top span { color: var(--board-muted); font-size: 10px; }
.chip-metrics { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 4px; font-size: 10.5px; color: var(--board-muted); }
.chip-metrics b { color: var(--board-text); margin-left: 3px; font-weight: 600; }
.chip-metrics span.breached b { color: #fbbf24; }

.scope-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 10px; flex: none; }
.scope-head h2 { font-size: 15px; font-weight: 700; }
.scope-head p { margin-top: 2px; font-size: 11.5px; color: var(--board-muted); }
.win-pills { display: inline-flex; padding: 2px; border: 1px solid var(--board-line); border-radius: 7px; background: var(--board-inset); }
.win-pills button { padding: 4px 8px; border: 0; border-radius: 5px; background: transparent; color: var(--board-muted); font-size: 11px; cursor: pointer; }
.win-pills button[aria-pressed="true"] { background: #223859; color: #fff; font-weight: 650; }

.channel-pickers { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 10px; flex: none; }
.channel-pickers label span { display: block; font-size: 10.5px; color: var(--board-muted); margin-bottom: 4px; }
.channel-pickers select {
  width: 100%;
  min-height: 32px;
  padding: 4px 8px;
  border: 1px solid #2e4568;
  border-radius: 7px;
  background: #0f1929;
  color: var(--board-text);
  font-size: 12px;
}

.scope-readouts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(105px, 1fr));
  gap: 8px;
  margin: 0 0 10px;
  padding: 9px 10px;
  border: 1px solid #243753;
  border-radius: 9px;
  background: var(--board-inset);
  flex: none;
}
.scope-readouts dt { font-size: 10.5px; color: var(--board-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.scope-readouts dd { margin: 3px 0 0; font-size: 16px; font-weight: 700; color: var(--board-accent); }
.scope-readouts dd small { font-size: 10.5px; color: var(--board-muted); font-weight: 500; }
.scope-readouts dd.breached { color: #f87171; }
.scope-readouts dd.corr { color: var(--board-text); }
.scope-readouts dd.corr.strong { color: #f59e0b; }

.scope-chart-box { flex: 1; min-height: 210px; }
.scope-actions { display: flex; justify-content: space-between; gap: 10px; padding-top: 8px; margin-top: 6px; border-top: 1px solid #223550; flex: none; }
.scope-link { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--board-accent); }
.scope-link:hover { text-decoration: underline; }

.playback-deck {
  flex: none;
  padding: 11px 14px;
  border: 1px solid var(--board-line);
  border-radius: 13px;
  background: var(--board-surface);
  display: grid;
  gap: 10px;
}
.deck-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.deck-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 32px;
  padding: 4px 10px;
  border: 1px solid #304769;
  border-radius: 7px;
  background: #192944;
  color: var(--board-text);
  font-size: 12px;
  cursor: pointer;
}
.deck-btn.play { background: #2254b8; border-color: #4d7fe0; font-weight: 650; }
.speed-group { display: inline-flex; padding: 2px; border: 1px solid var(--board-line); border-radius: 7px; background: var(--board-inset); }
.speed-group button { padding: 4px 8px; border: 0; border-radius: 5px; background: transparent; color: var(--board-muted); font-size: 11px; cursor: pointer; }
.speed-group button[aria-pressed="true"] { background: #233b60; color: #fff; font-weight: 650; }

.chapter-strip { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-left: auto; }
.chapter-caption { font-size: 11px; color: var(--board-muted); }
.chapter-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border: 1px solid #2d4363;
  border-radius: 999px;
  background: #101b2c;
  color: #bfd0e7;
  font-size: 11px;
  cursor: pointer;
  transition: border-color .15s, background-color .15s;
}
.chapter-pill i { width: 6px; height: 6px; border-radius: 50%; background: #f59e0b; }
.chapter-pill.critical i { background: #f87171; }
.chapter-pill:hover, .chapter-pill.active { border-color: #7aa7ff; background: #21375a; color: #fff; }

.scrubber-wrap { display: flex; align-items: center; gap: 12px; font-size: 11px; color: var(--board-muted); }
.slider-track-box { position: relative; flex: 1; display: flex; align-items: center; height: 20px; }
.time-slider { width: 100%; accent-color: #7aa7ff; cursor: pointer; margin: 0; }
.track-marker {
  position: absolute;
  top: 2px;
  transform: translateX(-50%);
  width: 7px;
  height: 7px;
  padding: 0;
  border: 1px solid #0c1422;
  border-radius: 50%;
  background: #f59e0b;
  cursor: pointer;
}
.track-marker.critical { background: #f87171; }

@keyframes t-pipe-flow { from { stroke-dashoffset: 36; } to { stroke-dashoffset: 0; } }
@keyframes t-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
@keyframes t-pulse { 0%, 100% { opacity: 0.72; } 50% { opacity: 0.2; } }
@keyframes slab-move {
  0% { transform: translate(310px, 200px); opacity: 0; }
  10% { opacity: 1; }
  90% { opacity: 1; }
  100% { transform: translate(948px, 200px); opacity: 0; }
}

.mobile-panes{display:none}
@media (max-width: 1080px) {
  .mobile-panes{display:flex;gap:4px}.mobile-panes button{background:var(--board-surface);color:var(--board-muted);border:1px solid var(--board-line);border-radius:5px;padding:4px 10px;cursor:pointer;font-size:12px}.mobile-panes button[aria-pressed=true]{color:white;border-color:#789dc7}
  .show-line .theater-scope,.show-chart .theater-stage{display:none}
  .theater-scope,.theater-stage{overflow:auto}
  .chapter-strip{flex-wrap:nowrap;overflow-x:auto;max-width:100%}.chapter-pill{flex:none}

  .theater-grid { grid-template-columns: 1fr; }
  .chapter-strip { margin-left: 0; }
}
@media (max-width: 640px) {
  .channel-pickers { grid-template-columns: 1fr; }
  .scrubber-wrap > span { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .t-flow, .rotor, .breach-ring, .slab-sprite { animation: none; }
}
</style>
