<template>
  <section class="atlas" aria-label="热轧产线时序工作区">
    <div class="scene-pane">
      <WorkshopMap
        :devices="framed"
        :alerts="pastAlerts"
        :selected-code="code"
        @select="
          (value) => {
            chooseDevice(value);
            saveFocus();
          }
        "
      />
    </div>
    <aside v-if="device" class="inspector" aria-label="所选设备读数">
      <header>
        <code class="mono">{{ device.code }}</code>
        <span class="state" :class="readingState">
          <i />{{ readingState === "missing" ? "无采样" : statusText[readingState] }}
        </span>
      </header>
      <h2>{{ device.name }}</h2>
      <div class="measurements" aria-label="焦点时刻读数">
        <button
          v-for="m in device.metrics"
          :key="m.key"
          type="button"
          :aria-pressed="metric?.key === m.key"
          :class="{ breached: isMetricBreached(m, point?.values[m.key]) }"
          @click="
            metricKey = m.key;
            saveFocus();
          "
        >
          <span>{{ m.name }}</span>
          <strong>
            {{ displayReading(m.key) }}
            <small>{{ m.unit }}</small>
          </strong>
        </button>
      </div>
      <div v-if="metric?.threshold !== undefined" class="limit">
        <span>{{ isUpperBoundMetric(metric.key) ? "上限" : "下限" }} <b>{{ formatValue(metric.threshold) }} {{ metric.unit }}</b></span>
        <strong v-if="breachDetail">{{ breachDetail }}</strong>
      </div>
      <div class="inspector-links">
        <RouterLink v-if="context" :to="{ path: '/dataCenter', query: context }">查看趋势</RouterLink>
        <RouterLink
          v-if="context && metric"
          :to="{ path: '/agent', query: { device: code, draft: '1', prompt: analysisPrompt } }"
        >
          AI 分析
        </RouterLink>
      </div>
    </aside>
    <footer class="time-dock">
      <header>
        <button
          v-if="times.length > 1"
          class="play-control"
          type="button"
          :aria-pressed="playing"
          :aria-label="playing ? '暂停时间轴' : '播放时间轴'"
          @click="togglePlayback"
        >
          <span aria-hidden="true">{{ playing ? "Ⅱ" : "▶" }}</span>
        </button>
        <span v-if="time" class="time-label">所选时刻</span>
        <time v-if="time" class="mono" :datetime="time">
          {{ formatDate(time).slice(5) }}
        </time>
        <select v-if="incidents.length" aria-label="定位告警时刻" value="" @change="jumpIncident">
          <option value="">定位告警</option>
          <option v-for="a in incidents" :key="a.id" :value="a.id">
            {{ formatDate(a.occurredAt).slice(5) }} · {{ a.deviceName }}
          </option>
        </select>
      </header>
      <div v-if="times.length" class="trace">
        <svg viewBox="0 0 600 32" preserveAspectRatio="none" aria-hidden="true">
          <path
            :d="trace"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            vector-effect="non-scaling-stroke"
          />
        </svg>
        <input
          v-model.number="index"
          type="range"
          min="0"
          :max="times.length - 1"
          step="1"
          @input="pausePlayback"
          @change="saveFocus"
          aria-label="选择采样时刻"
          :aria-valuetext="time && formatDate(time)"
        />
      </div>
      <div v-if="failures.length" class="load-note" role="status">
        未取得 {{ failures.join("、") }} 采样
        <button @click="retry++">重新读取</button>
      </div>
      <div v-else-if="!times.length" role="status">{{ loading ? "正在读取采样…" : "当前授权范围暂无采样" }}</div>
      <div v-if="times.length" class="axis">
        <span>{{ formatTick(times[0]) }}</span>
        <span>{{ metric?.name }} · {{ overview.sampleMinutes }} 分钟 / 点</span>
        <span>{{ formatTick(times[times.length - 1]) }}</span>
      </div>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { getHistory, type Overview, type Point } from "../../api/thesis";
import { formatDate, formatTick, formatValue, statusText } from "../thesis/format";
import { evaluatePointStatus, isMetricBreached, isUpperBoundMetric } from "../thesis/metrics";
import WorkshopMap from "./WorkshopMap.vue";

const route = useRoute(),
  router = useRouter();
const props = defineProps<{ overview: Overview }>();
const code = ref(""),
  metricKey = ref(""),
  index = ref(0),
  retry = ref(0);
const loading = ref(true),
  failures = ref<string[]>([]);
const records = shallowRef(new Map<string, Map<number, Point>>());
const times = shallowRef<number[]>([]);
const playing = ref(false);
let playbackTimer: ReturnType<typeof setInterval> | undefined;
function pausePlayback() {
  clearInterval(playbackTimer);
  playbackTimer = undefined;
  playing.value = false;
}
function togglePlayback() {
  if (playing.value) {
    pausePlayback();
    saveFocus();
    return;
  }
  if (times.value.length < 2) return;
  if (index.value === times.value.length - 1) index.value = 0;
  playing.value = true;
  playbackTimer = setInterval(() => {
    index.value++;
    if (index.value >= times.value.length - 1) {
      pausePlayback();
      saveFocus();
    }
  }, 320);
}
onBeforeUnmount(pausePlayback);
const device = computed(() => props.overview.devices.find((d) => d.code === code.value));
const metric = computed(() => device.value?.metrics.find((m) => m.key === metricKey.value));
const timestamp = computed(() => times.value[index.value]);
const time = computed(() => (timestamp.value === undefined ? "" : new Date(timestamp.value).toISOString()));
const point = computed(() => records.value.get(code.value)?.get(timestamp.value));
const readingState = computed(() =>
  device.value && point.value ? evaluatePointStatus(device.value.metrics, point.value.values) : "missing",
);
const pastAlerts = computed(() =>
  props.overview.alerts.filter((a) => Date.parse(a.occurredAt) <= timestamp.value),
);
const incidents = computed(() =>
  props.overview.alerts.filter((a) => records.value.get(a.deviceCode)?.has(Date.parse(a.occurredAt))),
);
const framed = computed(() =>
  props.overview.devices.map((d) => {
    const sample = records.value.get(d.code)?.get(timestamp.value);
    return {
      ...d,
      updatedAt: sample?.time ?? "",
      latest: sample?.values ?? {},
      status: evaluatePointStatus(d.metrics, sample?.values),
    };
  }),
);
const breachDetail = computed(() => {
  const selected = metric.value;
  const value = selected ? point.value?.values[selected.key] : undefined;
  if (!selected || selected.threshold === undefined || value === undefined || !isMetricBreached(selected, value)) return "";
  const delta = formatValue(Math.abs(value - selected.threshold));
  return `${isUpperBoundMetric(selected.key) ? "超出" : "低于"} ${delta} ${selected.unit}`.trim();
});
function chooseDevice(value: string) {
  const found = props.overview.devices.find((d) => d.code === value);
  if (!found) return;
  code.value = value;
  if (!found.metrics.some((m) => m.key === metricKey.value)) metricKey.value = found.metrics[0]?.key ?? "";
}
function saveFocus() {
  if (!time.value || route.path !== "/homePage") return;
  void router.replace({
    path: route.path,
    query: { ...route.query, code: code.value, metric: metricKey.value, at: time.value },
  });
}
function displayReading(key: string) {
  const value = point.value?.values[key];
  return value === undefined || !Number.isFinite(value) ? "—" : formatValue(value);
}
function jumpIncident(event: Event) {
  pausePlayback();
  const select = event.target as HTMLSelectElement;
  const incident = incidents.value.find((a) => a.id === select.value);
  select.value = "";
  if (!incident) return;
  const position = times.value.indexOf(Date.parse(incident.occurredAt));
  if (position < 0) return;
  chooseDevice(incident.deviceCode);
  metricKey.value = incident.metric;
  index.value = position;
  saveFocus();
}
const context = computed(() => {
  if (!point.value || !metric.value) return;
  const radius = 3 * 60 * 60 * 1000;
  const from = Math.max(times.value[0], timestamp.value - radius);
  const to = Math.min(times.value[times.value.length - 1], timestamp.value + radius);
  return {
    code: code.value,
    metric: metric.value.key,
    at: time.value,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
  };
});
const analysisPrompt = computed(() => {
  const c = context.value;
  return c
    ? "请查询" +
        device.value?.name +
        "（" +
        c.code +
        "）的" +
        metric.value?.name +
        "。采样窗口 " +
        c.from +
        " 至 " +
        c.to +
        "，关注 " +
        c.at +
        " 的读数，说明越限情况并列出需要核查的原因。"
    : "";
});
// Keep local peaks visible when reducing a week of readings to a narrow strip.
const trace = computed(() => {
  const samples = records.value.get(code.value),
    key = metricKey.value;
  if (!samples || !key || !times.value.length) return "";
  const readings = times.value.map((t) => samples.get(t)?.values[key]);
  const finite = readings.filter((n): n is number => n !== undefined && Number.isFinite(n));
  if (!finite.length) return "";
  const low = Math.min(...finite),
    high = Math.max(...finite);
  const y = (n: number) => (high === low ? 16 : 30 - ((n - low) / (high - low)) * 28).toFixed(1);
  const step = Math.max(1, Math.ceil(readings.length / 300));
  const parts: string[] = [];
  let connected = false;
  for (let i = 0; i < readings.length; i += step) {
    const chunk = readings.slice(i, i + step).filter((n): n is number => n !== undefined && Number.isFinite(n));
    if (!chunk.length) {
      connected = false;
      continue;
    }
    const x = ((i / Math.max(1, readings.length - 1)) * 600).toFixed(1);
    parts.push((connected ? "L" : "M") + x + " " + y(Math.min(...chunk)) + "L" + x + " " + y(Math.max(...chunk)));
    connected = chunk.length === Math.min(step, readings.length - i);
  }
  return parts.join("");
});
watch(
  [() => props.overview, retry],
  async ([ov, attempt], _previous, cleanup) => {
    const controller = new AbortController();
    cleanup(() => controller.abort());
    loading.value = true;
    const previousTime = timestamp.value;
    if (!ov.devices.some((d) => d.code === code.value)) {
      chooseDevice(ov.devices.find((d) => d.code === route.query.code)?.code ?? ov.devices[0]?.code ?? "");
      const linkedMetric = device.value?.metrics.find((m) => m.key === route.query.metric);
      if (linkedMetric) metricKey.value = linkedMetric.key;
    }
    const settled = await Promise.allSettled(
      ov.devices.map((d) => getHistory(d.code, { from: ov.start, to: ov.end }, controller.signal, attempt > 0)),
    );
    if (controller.signal.aborted) return;
    const next = new Map<string, Map<number, Point>>(),
      union = new Set<number>(),
      unavailable: string[] = [];
    settled.forEach((result, i) => {
      const id = ov.devices[i].code;
      if (result.status === "rejected") {
        unavailable.push(id);
        return;
      }
      const series = new Map<number, Point>();
      result.value.forEach((p) => {
        const t = Date.parse(p.time);
        if (Number.isFinite(t)) {
          series.set(t, p);
          union.add(t);
        }
      });
      next.set(id, series);
    });
    records.value = next;
    times.value = [...union].sort((a, b) => a - b);
    const prior = times.value.indexOf(
      previousTime ?? (typeof route.query.at === "string" ? Date.parse(route.query.at) : NaN),
    );
    index.value = prior < 0 ? Math.max(0, times.value.length - 1) : prior;
    failures.value = unavailable;
    loading.value = false;
  },
  { immediate: true },
);
</script>

<style scoped>
.atlas {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(210px, 22%, 290px);
  grid-template-rows: minmax(0, 1fr) auto;
  min-width: 0;
  min-height: 0;
}
.scene-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: #e6e9e7;
}
.time-dock header,
.inspector header,
.limit {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.inspector-links a,
.load-note button {
  color: var(--accent);
  font-size: 12px;
  font-weight: 650;
}
.inspector-links a {
  padding: 4px 8px;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  background: var(--surface);
}
.scene-pane :deep(.workshop-map) {
  border-radius: 0;
  flex: 1;
  height: auto;
}
.inspector {
  min-width: 0;
  min-height: 0;
  overflow: auto;
  border-left: 1px solid var(--border);
  padding: clamp(10px, 1.1vw, 18px);
  background: linear-gradient(160deg, #f3f6f9, #f7f8f4 76%);
}
html.dark .scene-pane { background: var(--inset); }
html.dark .inspector { background: linear-gradient(160deg, var(--surface-raised), var(--surface) 76%); }
.inspector code,
.axis,
.time-dock time,
.measurements strong,
.limit b {
  font-variant-numeric: tabular-nums;
}
.inspector code {
  color: var(--accent);
  font:
    600 12px ui-monospace,
    monospace;
  letter-spacing: 0.06em;
}
.inspector h2 {
  font-size: clamp(16px, 1.5vw, 20px);
  line-height: 1.3;
  margin: 10px 0 5px;
}
.state {
  font-size: 11px;
  font-weight: 650;
}
.state.normal {
  color: var(--status-normal);
}
.state.warning {
  color: var(--status-warning);
}
.state.critical {
  color: var(--status-critical);
}
.measurements {
  display: grid;
  gap: 5px;
  margin: 14px 0 10px;
}
.measurements button {
  border: 1px solid transparent;
  border-left: 3px solid transparent;
  padding: 7px 9px;
  background: transparent;
  color: var(--muted);
  text-align: left;
  cursor: pointer;
  border-radius: 2px 7px 7px 2px;
  transition: border-color var(--motion-fast), background-color var(--motion-fast);
}
.measurements button:hover {
  background: var(--surface-raised);
}
.measurements button[aria-pressed="true"] {
  border-color: var(--border-strong);
  border-left-color: var(--accent);
  background: var(--surface);
}
.measurements button.breached[aria-pressed="true"] { border-left-color: var(--status-critical); background: var(--danger-soft); }
.measurements span,
.measurements strong {
  display: block;
}
.measurements span,
.limit {
  font-size: 11px;
}
.measurements strong {
  font: 700 clamp(19px, 2vw, 28px) "DIN Alternate", "SF Mono", ui-monospace, monospace;
  white-space: nowrap;
  color: var(--ink);
}
.measurements .breached strong { color: var(--status-critical); }
.measurements small {
  font-size: 12px;
  color: var(--muted);
}
.limit {
  border-top: 1px solid var(--border);
  padding-top: 8px;
  color: var(--muted);
}
.limit strong { color: var(--status-critical); font-weight: 650; }
.inspector-links {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 12px;
}
.time-dock {
  grid-column: 1/-1;
  background: var(--surface-raised);
  border-top: 1px solid var(--border);
  padding: 10px 18px;
  font-size: 12px;
  min-width: 0;
}
.play-control {
  cursor: pointer;
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 26px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--accent);
  font-size: 10px;
  white-space: nowrap;
}
.play-control[aria-pressed="true"] {
  color: #fff;
  border-color: var(--accent);
  background: var(--action);
}
.play-control span { font-size: 9px; }
.time-dock header { justify-content: flex-start; gap: 10px; }
.time-dock time { color: var(--ink); font-weight: 550; }
.time-label { color: var(--muted); font-size: 11px; }
.time-dock select {
  margin-left: auto;
  max-width: 30%;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--muted);
  font-size: 11.5px;
  padding: 4px 8px;
}
.trace {
  position: relative;
  height: 30px;
  margin: 6px 0 2px;
  background: repeating-linear-gradient(90deg, transparent 0 calc(12.5% - 1px), var(--border) calc(12.5% - 1px) 12.5%);
  color: var(--accent);
}
.trace svg,
.trace input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
}
.trace input {
  appearance: none;
  background: transparent;
  cursor: ew-resize;
}
.trace input::-webkit-slider-thumb {
  appearance: none;
  height: 33px;
  width: 5px;
  border-radius: 2px;
  background: var(--accent);
  box-shadow: 0 0 0 1px var(--surface);
}
.trace input::-moz-range-thumb {
  height: 30px;
  width: 5px;
  border: 0;
  background: var(--accent);
}
.axis {
  display: flex;
  justify-content: space-between;
  gap: 4px;
  color: var(--muted);
  font-size: 10px;
}
.load-note button {
  cursor: pointer;
}
@container (max-width:720px) {
  .atlas {
    grid-template-columns: 1fr;
    grid-template-rows: minmax(0, 1fr) auto auto;
  }
  .inspector {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 10px;
    padding: 6px 10px;
    border-left: 0;
    border-top: 1px solid var(--border);
  }
  .inspector header,
  .limit {
    display: none;
  }
  .inspector h2 {
    font-size: 13px;
    margin: 0;
  }
  .measurements {
    display: flex;
    margin: 0;
  }
  .measurements button {
    padding: 3px 6px;
  }
  .measurements strong {
    font-size: 15px;
  }
  .measurements span {
    font-size: 10px;
  }
  .inspector-links {
    margin: 0;
    gap: 4px;
  }
  .inspector-links a {
    font-size: 10px;
    padding: 3px;
  }
  .time-dock {
    padding: 6px 10px;
  }
  .time-dock select {
    max-width: 26%;
  }
}
@container (max-width: 480px) {
  .time-dock header {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 2px 7px;
  }
  .time-label {
    grid-column: 1;
  }
  .time-dock header time {
    grid-column: 1;
    grid-row: 2;
    font-size: 11px;
    white-space: nowrap;
  }
  .time-dock .play-control {
    grid-column: 2;
    grid-row: 1/3;
  }
  .time-dock select {
    grid-column: 3;
    grid-row: 1/3;
    width: 88px;
    max-width: 100%;
  }
}
</style>
