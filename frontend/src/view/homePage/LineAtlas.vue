<template>
  <section class="atlas" :class="{ 'inspector-collapsed': inspectorCollapsed }" aria-label="热轧产线三维空间舞台">
    <div class="scene-pane">
      <WorkshopMap
        ref="mapRef"
        immersive
        :devices="framed"
        :alerts="pastAlerts"
        :selected-code="code"
        @select="
          (value) => {
            chooseDevice(value);
            inspectorCollapsed = false;
            saveFocus();
          }
        "
      />
    </div>

    <span v-if="preview && !overview.devices.length" class="preview-badge">工艺示意 · 未接入授权数据</span>

    <!-- Single Clean Right-Side Equipment Inspector (Smooth 1fr/0fr + Explicit Width Interpolation) -->
    <aside
      v-if="device"
      class="inspector glass-island"
      :class="{ 'has-state-badge': readingState !== 'normal' }"
      aria-label="所选设备读数"
    >
      <header class="inspector-head">
        <div
          class="inspector-id"
          :role="inspectorCollapsed ? 'button' : undefined"
          :tabindex="inspectorCollapsed ? 0 : undefined"
          @click="inspectorCollapsed && (inspectorCollapsed = false)"
          @keydown.enter="inspectorCollapsed && (inspectorCollapsed = false)"
        >
          <span class="state-dot" :class="readingState" aria-hidden="true" />
          <code class="mono">{{ device.code }}</code>
          <span v-if="readingState !== 'normal'" class="state-text" :class="readingState">
            {{ device.previewOnly ? "仅展示" : readingState === "missing" ? "无采样" : statusText[readingState] }}
          </span>
        </div>
        <button
          type="button"
          class="collapse-btn"
          :aria-expanded="!inspectorCollapsed"
          :aria-label="inspectorCollapsed ? '展开设备读数面板' : '收起设备读数面板'"
          @click="inspectorCollapsed = !inspectorCollapsed"
        >
          <el-icon class="collapse-chevron"><ArrowRight /></el-icon>
        </button>
      </header>

      <div class="inspector-body" :inert="inspectorCollapsed">
        <div class="inspector-body-inner">
          <h2>{{ device.name }}</h2>
          <p v-if="currentReading && point" class="reading-source">末次工况 · {{ formatDate(point.time) }}</p>

          <p v-if="device.previewOnly" class="preview-hint">工艺模型展示，尚无该设备的数据访问权限。</p>
          <div v-else class="measurements" aria-label="焦点时刻读数">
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
              <span class="m-label">{{ m.name }}</span>
              <strong class="instrument-num">
                <AnimatedNumber
                  v-if="point && Number.isFinite(point.values[m.key])"
                  :key="device.code"
                  :value="point.values[m.key]"
                  :duration="playing ? 150 : 320"
                  :decimals="2"
                />
                <template v-else>—</template>
                <small>{{ m.unit }}</small>
              </strong>
            </button>
          </div>

          <div v-if="metric?.threshold !== undefined" class="limit">
            <span>{{ thresholdLabel(metric.direction) }} <b class="mono">{{ formatValue(metric.threshold) }} {{ metric.unit }}</b></span>
            <strong v-if="breachDetail">{{ breachDetail }}</strong>
          </div>

          <div class="inspector-links">
            <RouterLink v-if="context" :to="{ path: '/dataCenter', query: context }">趋势</RouterLink>
            <button v-else type="button" class="restricted-link" @click="denyDeviceAction('趋势')">趋势</button>
            <RouterLink v-if="deviceAllows(device, permission.analysis)" class="ai-link" :to="aiTarget">AI 诊断</RouterLink>
            <button v-else type="button" class="restricted-link ai-link" @click="denyDeviceAction('AI 诊断')">AI 诊断</button>
          </div>
        </div>
      </div>
    </aside>

    <!-- Slimmed Bottom Waveform Scrubber -->
    <footer v-if="times.length || processStages.length > 1 || hasReadableHistory" class="time-dock glass-island" :class="{ 'preview-dock': preview && !overview.devices.length }" :aria-label="preview && !overview.devices.length ? '工序定位' : '产线时间轴'">
      <div v-if="times.length || processStages.length > 1" class="dock-row">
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

        <time v-if="time" class="dock-time mono" :datetime="time">
          {{ formatDate(time).slice(5) }}
        </time>

        <div v-if="times.length" class="trace">
          <svg viewBox="0 0 600 26" preserveAspectRatio="none" aria-hidden="true">
            <path
              :d="trace"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              vector-effect="non-scaling-stroke"
            />
          </svg>
          <input
            v-model.number="index"
            type="range"
            min="0"
            :max="times.length - 1"
            step="1"
            aria-label="选择采样时刻"
            :aria-valuetext="time && formatDate(time)"
            @input="pausePlayback"
            @change="saveFocus"
          />
        </div>

        <nav v-if="processStages.length > 1" class="stage-pills" aria-label="工序定位">
          <button
            v-for="stage in processStages"
            :key="stage.label"
            type="button"
            :aria-pressed="stage.codes.includes(code)"
            @click="jumpStage(stage.codes)"
          >
            {{ stage.label }}
          </button>
        </nav>

        <select v-if="incidents.length" class="incident-select" aria-label="定位告警时刻" value="" @change="jumpIncident">
          <option value="">{{ incidents.length }} 条可定位告警</option>
          <option v-for="a in incidents" :key="a.id" :value="a.id">
            {{ formatDate(a.occurredAt).slice(5) }} · {{ a.deviceName }}
          </option>
        </select>
      </div>

      <div v-if="failures.length" class="load-note" role="status">
        未取得 {{ failures.join("、") }} 采样
        <button type="button" @click="retry++">重试</button>
      </div>
      <div v-else-if="!times.length && hasReadableHistory" class="dock-empty" role="status">
        {{ loading ? "正在同步采样…" : "暂无采样" }}
      </div>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { ArrowRight } from "@element-plus/icons-vue";
import { ElMessage } from "element-plus";
import "element-plus/es/components/message/style/css";
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { deviceAllows, getHistory, permission, type Device, type LinePreview, type Overview, type Point } from "../../api/thesis";
import AnimatedNumber from "../../compoents/motion/AnimatedNumber.vue";
import { formatDate, formatValue, statusText } from "../thesis/format";
import { sampleStatus, isMetricBreached, thresholdLabel } from "../thesis/metrics";
import WorkshopMap from "./WorkshopMap.vue";

const route = useRoute(),
  router = useRouter();
const props = defineProps<{ overview: Overview; preview?: LinePreview }>();
const mapRef = ref<InstanceType<typeof WorkshopMap>>();
const inspectorCollapsed = ref(false);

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

const sequence = [
  { label: "加热", codes: ["RHF-01", "RHF-02", "IDF-01", "IDF-02"] },
  { label: "输送", codes: ["RLT-01", "HPP-01"] },
  { label: "粗轧", codes: ["RM-01", "HYD-01"] },
  { label: "精轧", codes: ["FM-01"] },
  { label: "冷却", codes: ["CLP-01"] },
];
const sceneDevices = computed<Device[]>(() => {
  const authorized = new Map(props.overview.devices.map(device => [device.code, device]));
  const models = (props.preview?.devices ?? []).map(model => authorized.get(model.code) ?? {
    ...model, previewOnly: true, permissions: [], metrics: [], latest: {}, updatedAt: "", status: "normal" as const,
  });
  const modeled = new Set(models.map(device => device.code));
  return [...models, ...props.overview.devices.filter(device => !modeled.has(device.code))];
});
const processStages = computed(() => {
  const allowed = new Set(sceneDevices.value.map((d) => d.code));
  return sequence
    .map((s) => ({ ...s, codes: s.codes.filter((id) => allowed.has(id)) }))
    .filter((s) => s.codes.length);
});

function jumpStage(codes: string[]) {
  void mapRef.value?.locateStage(codes);
}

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
  }, 280);
}
onBeforeUnmount(pausePlayback);

const device = computed(() => sceneDevices.value.find((d) => d.code === code.value));
const metric = computed(() => device.value?.metrics.find((m) => m.key === metricKey.value));
const timestamp = computed(() => times.value[index.value]);
const time = computed(() => (timestamp.value === undefined ? "" : new Date(timestamp.value).toISOString()));
const hasReadableHistory = computed(() => props.overview.devices.some(d => deviceAllows(d, permission.telemetry)));
function sampleFor(d: Overview["devices"][number]) {
  if (!deviceAllows(d, permission.telemetry) || timestamp.value === undefined || !records.value.has(d.code)) return;
  return records.value.get(d.code)?.get(timestamp.value);
}
const currentReading = computed(() => !!device.value && (
  !deviceAllows(device.value, permission.telemetry) || timestamp.value === undefined || !records.value.has(device.value.code)
));
const point = computed(() => {
  const current = device.value;
  if (!current) return;
  if (currentReading.value) return current.updatedAt ? { time: current.updatedAt, values: current.latest } : undefined;
  return sampleFor(current);
});
const readingState = computed(() =>
  device.value && point.value && Object.values(point.value.values).some(Number.isFinite)
    ? sampleStatus(device.value, Date.parse(point.value.time), point.value.values, props.overview.alerts)
    : "missing",
);
const pastAlerts = computed(() =>
  timestamp.value === undefined ? props.overview.alerts : props.overview.alerts.filter((a) => Date.parse(a.occurredAt) <= timestamp.value),
);
const incidents = computed(() =>
  props.overview.alerts.filter((a) => records.value.get(a.deviceCode)?.has(Date.parse(a.occurredAt))),
);
const framed = computed(() =>
  sceneDevices.value.map((d) => {
    if (!deviceAllows(d, permission.telemetry) || timestamp.value === undefined || !records.value.has(d.code)) return d;
    const sample = sampleFor(d);
    return {
      ...d,
      updatedAt: sample?.time ?? "",
      latest: sample?.values ?? {},
      status: sample ? sampleStatus(d, Date.parse(sample.time), sample.values, props.overview.alerts) : d.status,
    };
  }),
);
const breachDetail = computed(() => {
  const selected = metric.value;
  const value = selected ? point.value?.values[selected.key] : undefined;
  if (!selected || selected.threshold === undefined || value === undefined || !isMetricBreached(selected, value)) return "";
  const delta = formatValue(Math.abs(value - selected.threshold));
  return `${selected.direction === "above" ? "超" : "低"} ${delta} ${selected.unit}`.trim();
});

function chooseDevice(value: string) {
  const found = sceneDevices.value.find((d) => d.code === value);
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
function jumpIncident(event: Event) {
  pausePlayback();
  const select = event.target as HTMLSelectElement;
  const incident = incidents.value.find((a) => a.id === select.value);
  select.value = "";
  if (!incident) return;
  const position = times.value.indexOf(Date.parse(incident.occurredAt));
  if (position < 0) return;
  chooseDevice(incident.deviceCode);
  inspectorCollapsed.value = false;
  metricKey.value = incident.metric;
  index.value = position;
  saveFocus();
}
const context = computed(() => {
  if (!device.value || !deviceAllows(device.value, permission.telemetry) || !metric.value) return;
  if (currentReading.value || !point.value) return { code: code.value, metric: metric.value.key, at: "", from: "", to: "" };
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
function denyDeviceAction(action: string) {
  ElMessage.warning(`当前账号没有 ${device.value?.code ?? ""} 的${action}权限，可在运维协同申请授权。`);
}
const aiTarget = computed(() => {
  const c = context.value;
  if (!c?.at || !metric.value) return {
    path: "/agent",
    query: { device: code.value, draft: "1", prompt: "请分析这台设备最近一次授权可见的运行工况。" },
  };
  return {
    path: "/agent",
    query: {
      device: code.value,
      draft: "1",
      origin: "trend",
      ctxLabel: `${c.code} · ${metric.value.name} · ${formatDate(c.at).slice(5)}`,
      ctxSpec: `请查询${device.value?.name}（${c.code}）的${metric.value.name}，采样窗口 ${c.from} 至 ${c.to}，关注 ${c.at} 的读数`,
      prompt: "说明该时刻前后的越限情况并列出待核查原因",
    },
  };
});

const trace = computed(() => {
  const samples = records.value.get(code.value),
    key = metricKey.value;
  if (!samples || !key || !times.value.length) return "";
  const readings = times.value.map((t) => samples.get(t)?.values[key]);
  const finite = readings.filter((n): n is number => n !== undefined && Number.isFinite(n));
  if (!finite.length) return "";
  const low = Math.min(...finite),
    high = Math.max(...finite);
  const y = (n: number) => (high === low ? 13 : 24 - ((n - low) / (high - low)) * 22).toFixed(1);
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
  () => route.query.code,
  (next) => {
    if (typeof next === "string" && next && next !== code.value) {
      chooseDevice(next);
      inspectorCollapsed.value = false;
      void mapRef.value?.locateStage([next]);
    }
  },
);

watch(
  [() => props.overview, sceneDevices, retry],
  async ([ov, displayDevices, attempt], _previous, cleanup) => {
    const controller = new AbortController();
    cleanup(() => controller.abort());
    loading.value = true;
    const previousTime = timestamp.value;
    if (!displayDevices.some((d) => d.code === code.value)) {
      chooseDevice(displayDevices.find((d) => d.code === route.query.code)?.code ?? displayDevices[0]?.code ?? "");
      const linkedMetric = device.value?.metrics.find((m) => m.key === route.query.metric);
      if (linkedMetric) metricKey.value = linkedMetric.key;
    }
    const readable = ov.devices.filter(d => deviceAllows(d, permission.telemetry));
    const settled = await Promise.allSettled(
      readable.map((d) => getHistory(d.code, { from: ov.start, to: ov.end }, controller.signal, attempt > 0)),
    );
    if (controller.signal.aborted) return;
    const next = new Map<string, Map<number, Point>>(),
      union = new Set<number>(),
      unavailable: string[] = [];
    settled.forEach((result, i) => {
      const id = readable[i].code;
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
.reading-source { margin: -2px 0 10px; color: var(--muted); font-size: 11px; }
.atlas {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.scene-pane {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
}
.scene-pane :deep(.workshop-map) {
  flex: 1;
  height: 100%;
}

/* Single Clean Top-Right Inspector (Continuous Width + Grid-Row Collapse) */
.inspector {
  position: absolute;
  top: 14px;
  right: 14px;
  z-index: 4;
  width: 238px;
  max-height: calc(100% - 96px);
  overflow: hidden;
  padding: 12px 14px;
  border-radius: 14px;
  transition:
    width 300ms cubic-bezier(0.22, 1, 0.36, 1),
    padding 300ms cubic-bezier(0.22, 1, 0.36, 1),
    border-radius 300ms cubic-bezier(0.22, 1, 0.36, 1);
}
.atlas.inspector-collapsed .inspector {
  width: 114px;
  padding: 6px 9px 6px 11px;
  border-radius: 12px;
}
.atlas.inspector-collapsed .inspector.has-state-badge {
  width: 148px;
}

.inspector-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  white-space: nowrap;
}
.inspector-id {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.atlas.inspector-collapsed .inspector-id {
  cursor: pointer;
}

.inspector-body {
  display: grid;
  grid-template-rows: 1fr;
  opacity: 1;
  transform: translateY(0);
  transition:
    grid-template-rows 300ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 200ms ease,
    transform 300ms cubic-bezier(0.22, 1, 0.36, 1);
}
.atlas.inspector-collapsed .inspector-body {
  grid-template-rows: 0fr;
  opacity: 0;
  transform: translateY(-4px);
}
.inspector-body-inner {
  width: 210px;
  min-height: 0;
  overflow: hidden;
}
.state-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--muted);
}
.state-dot.normal { background: var(--status-normal); }
.state-dot.warning { background: var(--status-warning); }
.state-dot.critical { background: var(--status-critical); }

.inspector code {
  color: var(--muted);
  font-size: 11px;
  font-weight: 600;
}
.state-text {
  font-size: 11px;
  font-weight: 620;
  color: var(--muted);
}
.state-text.warning { color: var(--status-warning); }
.state-text.critical { color: var(--status-critical); }

.collapse-btn {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  transition: background-color 150ms, color 150ms;
}
.collapse-btn:hover {
  background: var(--inset);
  color: var(--ink);
}
.collapse-chevron {
  transition: transform 300ms cubic-bezier(0.22, 1, 0.36, 1);
}
.atlas.inspector-collapsed .collapse-chevron {
  transform: rotate(180deg);
}

.inspector h2 {
  font-size: 15px;
  font-weight: 660;
  letter-spacing: -0.02em;
  line-height: 1.3;
  margin: 6px 0 9px;
  color: var(--ink);
}

.measurements {
  display: grid;
  gap: 5px;
  margin-bottom: 9px;
}
.measurements button {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 10px;
  border: 1px solid transparent;
  border-left: 2px solid transparent;
  border-radius: 4px 8px 8px 4px;
  background: color-mix(in srgb, var(--surface) 55%, transparent);
  color: var(--muted);
  text-align: left;
  cursor: pointer;
  transition: border-color 150ms, background-color 150ms;
}
.measurements button:hover {
  background: var(--surface);
}
.measurements button[aria-pressed="true"] {
  border-color: var(--border-strong);
  border-left-color: var(--accent);
  background: var(--surface);
}
.measurements button.breached[aria-pressed="true"] {
  border-left-color: var(--status-critical);
  background: var(--danger-soft);
}
.m-label {
  font-size: 11px;
}
.measurements strong {
  font-size: 22px;
  font-weight: 680;
  line-height: 1.12;
  color: var(--ink);
  white-space: nowrap;
}
.measurements .breached strong {
  color: var(--status-critical);
}
.measurements small {
  margin-left: 3px;
  font-family: system-ui, sans-serif;
  font-size: 11px;
  font-weight: 500;
  color: var(--muted);
}

.limit {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 7px;
  border-top: 1px solid color-mix(in srgb, var(--border) 80%, transparent);
  font-size: 11px;
  color: var(--muted);
}
.limit b { color: var(--ink); font-weight: 600; }
.limit strong { color: var(--status-critical); font-weight: 640; }

.inspector-links {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-top: 9px;
}
.inspector-links a, .inspector-links .restricted-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 29px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font-size: 12px;
  font-weight: 580;
  transition: border-color 150ms, background-color 150ms, color 150ms;
}
.inspector-links a:hover, .inspector-links .restricted-link:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.inspector-links .ai-link {
  border-color: var(--action);
  background: var(--action);
  color: #ffffff;
}
.inspector-links .ai-link:hover {
  background: var(--action-hover);
}

/* Single-Row Slim Bottom Time Dock */
.time-dock {
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 14px;
  z-index: 4;
  max-width: 720px;
  margin-inline: auto;
  padding: 7px 12px;
  border-radius: 13px;
  font-size: 12px;
}

.time-dock.preview-dock { width: max-content; max-width: calc(100% - 32px); }

.dock-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.play-control {
  cursor: pointer;
  display: inline-grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: none;
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  background: var(--surface);
  color: var(--accent);
  font-size: 10px;
  transition: background-color 150ms, color 150ms;
}
.play-control[aria-pressed="true"] {
  color: #ffffff;
  border-color: var(--action);
  background: var(--action);
}
.dock-time {
  color: var(--ink);
  font-size: 12px;
  font-weight: 640;
  white-space: nowrap;
}

.trace {
  position: relative;
  flex: 1;
  min-width: 120px;
  height: 24px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--inset) 70%, transparent);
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
  height: 22px;
  width: 3.5px;
  border-radius: 2px;
  background: var(--accent);
  box-shadow: 0 0 0 1.5px var(--surface);
}
.trace input::-moz-range-thumb {
  height: 22px;
  width: 3.5px;
  border: 0;
  border-radius: 2px;
  background: var(--accent);
}

.stage-pills {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  padding: 2px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--inset) 82%, transparent);
  flex: none;
}
.stage-pills button {
  padding: 3px 7px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--muted);
  font-size: 11px;
  font-weight: 540;
  cursor: pointer;
  transition: background-color 140ms, color 140ms;
}
.stage-pills button:hover {
  color: var(--ink);
}
.stage-pills button[aria-pressed="true"] {
  background: var(--surface);
  color: var(--accent);
  font-weight: 640;
}

.incident-select {
  flex: none;
  max-width: 126px;
  height: 26px;
  padding: 0 7px;
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  background: var(--surface);
  color: var(--ink);
  font-size: 11px;
  cursor: pointer;
}

.load-note,
.dock-empty {
  font-size: 11px;
  color: var(--muted);
}
.load-note button {
  margin-left: 6px;
  border: 0;
  background: transparent;
  color: var(--accent);
  font-weight: 640;
  cursor: pointer;
}

@media (max-width: 1040px) {
  .atlas {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(340px, 1fr) auto auto;
    gap: 10px;
    padding: 12px;
  }
  .scene-pane {
    position: relative;
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid var(--border);
  }
  .inspector,
  .atlas.inspector-collapsed .inspector,
  .atlas.inspector-collapsed .inspector.has-state-badge,
  .time-dock {
    position: static;
    width: 100%;
    max-width: none;
    max-height: none;
    padding: 12px 14px;
  }
  .atlas.inspector-collapsed .inspector-body {
    grid-template-rows: 1fr;
    opacity: 1;
    transform: none;
  }
  .inspector-body-inner {
    width: 100%;
  }
  .collapse-btn {
    display: none;
  }
  .measurements {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .stage-pills { display: none; }
  .preview-dock .stage-pills { display: flex; flex-wrap: wrap; }
  .measurements { grid-template-columns: 1fr; }
  .time-dock { padding: 8px 10px; }
  .dock-row { gap: 7px; flex-wrap: wrap; }
  .trace { min-width: 54px; }
  .incident-select { max-width: 108px; min-width: 0; }
}
.preview-badge {
  position: absolute; left: 16px; bottom: 16px; z-index: 2;
  padding: 6px 10px; border: 1px solid var(--border); border-radius: 7px;
  background: var(--surface); color: var(--muted); font-size: 12px; pointer-events: none;
}
@media (max-width: 760px) { .preview-badge { left: 12px; bottom: auto; top: 100px; } }
.preview-hint { margin: 8px 0 16px; color: var(--muted); line-height: 1.6; font-size: 13px; }
.inspector-links .restricted-link { font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
</style>
