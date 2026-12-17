<template>
  <section class="board-stage" :class="{ 'single-rail': rails.length === 1, 'rails-hidden': !showDevices }" aria-label="三维巡检">
    <div class="stage-map-wrap">
      <WorkshopMap
        ref="workshop"
        class="stage-map"
        :devices="snapshots"
        :alerts="overview.alerts"
        :selected-code="code"
        screen
        immersive
        hide-controls
        @select="emit('select', $event)"
        @preview="previewCode = $event"
      />
      <div class="stage-stamp">
        <span>{{ frameTime === undefined ? "末次工况" : "采样回放" }}</span>
        <time v-if="frameISO" class="mono" :datetime="frameISO">{{ formatTick(Date.parse(frameISO)) }}</time>
      </div>
      <div v-if="workshop?.mode === '3d'" class="stage-camera" role="group" aria-label="产线镜头">
        <button type="button" class="board-button" :aria-pressed="camera === 'line'" @click="setCamera('line')">{{ snapshots.length <= 4 ? "适配" : "全景" }}</button>
        <button v-if="snapshots.length <= 4" type="button" class="board-button" :aria-pressed="camera === 'wide'" @click="setCamera('wide')">全景</button>
        <button type="button" class="board-button" :aria-pressed="camera === 'top'" @click="setCamera('top')">俯视</button>
        <button type="button" class="board-button" :aria-pressed="camera === 'device'" :disabled="!code" @click="setCamera('device')">近景</button>
        <button type="button" class="board-button hall-toggle" :aria-pressed="hallShown" title="显示或隐藏厂房屋架" @click="toggleHall">屋架</button>
        <button type="button" class="board-button" :aria-pressed="workshop.allLabels"
          title="关闭时只标注选中、悬停和越限设备" @click="workshop.allLabels = !workshop.allLabels">全部标注</button>
        <button type="button" class="board-button" :aria-pressed="workshop.motion"
          title="工艺动画仅作示意，动作速度和节拍不代表现场实测" @click="workshop.motion = !workshop.motion">工艺动画</button>
      </div>
    </div>

    <section
      v-for="rail in rails"
      v-show="showDevices"
      :key="rail.side"
      class="stage-rail"
      :class="'rail-' + rail.side"
      :aria-label="rail.label"
    >
      <button
        v-for="({ device, metric, status }, idx) in rail.devices"
        :key="device.code"
        type="button"
        class="stage-asset"
        :class="['is-' + status, { 'is-preview': previewCode === device.code }]"
        :style="{ '--item-idx': idx }"
        :aria-pressed="code === device.code"
        :title="device.code + ' · ' + device.name"
        @pointerenter="$event.pointerType !== 'touch' && workshop?.preview(device.code)"
        @pointerleave="workshop?.preview('')"
        @focus="($event.target as HTMLElement).matches(':focus-visible') && workshop?.preview(device.code)"
        @blur="workshop?.preview('')"
        @click="emit('select', device.code)"
      >
        <span class="stage-asset-top">
          <strong>{{ device.name }}</strong>
          <span v-if="status !== 'missing'" class="signal" :class="status">
            <span :class="{ 'visually-hidden': status === 'normal' }">{{ statusText[status] }}</span>
          </span>
        </span>
        <span v-if="metric && status !== 'missing'" class="stage-metric">
          <span class="stage-metric-label">{{ metric.name }}</span>
          <span class="stage-metric-value mono" :class="{ 'is-breached': isMetricBreached(metric, device.latest[metric.key]) }">
            {{ formatValue(device.latest[metric.key]) }}<small>{{ metric.unit }}</small>
          </span>
        </span>
        <span v-else class="stage-no-sample">
          {{ frameTime !== undefined && !deviceAllows(device, permission.telemetry) ? "无回放权限" : "无采样" }}
        </span>
      </button>
    </section>

    <section class="stage-brief" aria-label="产线摘要">
      <div class="stage-health">
        <div class="stage-health-title">
          <h2>设备状态</h2>
          <button v-if="nextBreach" type="button" :title="'定位 ' + nextBreach.name" @click="locate(nextBreach.code)">
            {{ breaches.length > 1 ? "下一台越限" : "定位越限" }} <el-icon><Aim /></el-icon>
          </button>
        </div>
        <div class="stage-health-bar" aria-hidden="true">
          <span v-for="state in health" :key="state.key" :class="state.key" :style="{ flexGrow: state.count }" />
        </div>
        <div class="stage-health-key">
          <span v-for="state in health" :key="state.key" class="signal" :class="state.key">
            <strong><AnimatedNumber :value="state.count" :duration="playing ? 180 : 300" :delay="250" /></strong> {{ state.label }}
          </span>
        </div>
      </div>

      <nav v-if="areas.length > 1" class="stage-areas" aria-label="工段定位">
        <h2>工段定位</h2>
        <div class="stage-area-path">
          <button
            v-for="area in areas"
            :key="area.name"
            type="button"
            :aria-pressed="activeDevice?.area === area.name"
            @click="focusArea(area.name, area.code)"
          >
            {{ area.name }}
          </button>
        </div>
      </nav>

      <div v-if="hasPermission(permission.alarms)" class="stage-incident">
        <div class="stage-incident-title">
          <h2>{{ latestAlert?.deviceCode === code ? code : '全线' }} · 未关闭告警</h2>
          <button v-if="latestAlert" type="button" :aria-label="'定位告警设备 ' + latestAlert.deviceName"
            @click="locate(latestAlert.deviceCode)">定位 <el-icon><Aim /></el-icon></button>
        </div>
        <RouterLink v-if="latestAlert" :to="`/alerts/${encodeURIComponent(latestAlert.id)}`" class="stage-incident-link">
          <span class="signal" :class="latestAlert.severity">{{ latestAlert.title }}</span>
          <el-icon><ArrowRight /></el-icon>
        </RouterLink>
        <time v-if="latestAlert" class="mono" :datetime="latestAlert.occurredAt">
          {{ formatTick(Date.parse(latestAlert.occurredAt)) }} · {{ latestAlert.deviceName }}
        </time>
        <p v-else>该采样时刻前暂无未关闭告警</p>
      </div>
    </section>

    <footer class="stage-footer">
      <button type="button" class="board-button stage-list-toggle" :aria-expanded="showDevices" @click="showDevices = !showDevices">
        <el-icon><component :is="showDevices ? Fold : Expand" /></el-icon>
        {{ showDevices ? "收起列表" : "展开列表" }}
      </button>
      <div v-if="replayDevices.length" class="stage-player">
        <button type="button" class="board-button" :disabled="loading" :aria-pressed="playing" @click="togglePlayback">
          <el-icon><component :is="playing ? VideoPause : VideoPlay" /></el-icon>
          {{ loading ? "读取采样…" : playing ? "暂停回放" : "近 3h 回放" }}
        </button>
        <input
          v-if="timeline.length > 1"
          aria-label="选择回放采样时刻"
          :aria-valuetext="frameISO ? formatTick(Date.parse(frameISO)) : ''"
          type="range"
          min="0"
          :max="timeline.length - 1"
          :value="frame ?? timeline.length - 1"
          @input="seek"
        />
        <button v-if="frame !== undefined" type="button" class="stage-latest" @click="restoreLatest">回到末次</button>
        <span v-if="failure" class="stage-player-error" role="status">{{ failure }}</span>
      </div>
      <div v-if="activeDevice" class="stage-links" :class="{ 'is-critical': activeDevice.status === 'critical' }">
        <strong class="active-station-hint">{{ activeDevice.code }} · {{ activeDevice.name }}</strong>
        <span v-for="metric in activeDevice.metrics" :key="metric.key" class="stage-reading">
          {{ metric.name }}
          <b v-if="Number.isFinite(activeDevice.latest[metric.key])" class="mono" :class="{ 'is-breached': isMetricBreached(metric, activeDevice.latest[metric.key]) }">
            {{ formatValue(activeDevice.latest[metric.key]) }} {{ metric.unit }}
          </b>
          <b v-else>—</b>
          <span v-if="isMetricBreached(metric, activeDevice.latest[metric.key])" class="stage-limit">
            {{ thresholdLabel(metric.direction) }} {{ formatValue(metric.threshold) }} {{ metric.unit }}
          </span>
        </span>
        <RouterLink v-if="deviceAllows(activeDevice, pagePermission('/device'))"
          :to="`/device/${encodeURIComponent(activeDevice.code)}`">设备档案</RouterLink>
        <RouterLink v-if="deviceAllows(activeDevice, permission.telemetry) && deviceAllows(activeDevice, pagePermission('/dataCenter'))"
          :to="historyLink">查看趋势</RouterLink>
      </div>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { Aim, ArrowRight, Expand, Fold, VideoPause, VideoPlay } from "@element-plus/icons-vue";
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { deviceAllows, getHistory, hasPermission, pagePermission, permission, type Alert, type Device, type Overview } from "../../api/thesis";
import AnimatedNumber from "../../compoents/motion/AnimatedNumber.vue";
import WorkshopMap from "../homePage/WorkshopMap.vue";
import type { CameraView } from "../homePage/steelScene";
import { formatTick, formatValue, statusText } from "./format";
import { featuredMetric, sampleStatus, isMetricBreached, thresholdLabel } from "./metrics";

const props = defineProps<{ overview: Overview; code: string; touring?: boolean }>();
const emit = defineEmits<{ select: [code: string] }>();
const sampleWindowMs = 3 * 60 * 60 * 1000;
const workshop = ref<InstanceType<typeof WorkshopMap>>();
const camera = ref<CameraView>("line");
const hallShown = ref(true);
const loading = ref(false);
const failure = ref("");
const playing = ref(false);
const frame = ref<number>();
const timeline = shallowRef<number[]>([]);
const records = shallowRef(new Map<string, Map<number, Record<string, number>>>());
let timer: ReturnType<typeof setInterval> | undefined;
let request: AbortController | undefined;

const frameTime = computed(() => (frame.value === undefined ? undefined : timeline.value[frame.value]));
const frameISO = computed(() =>
  frameTime.value === undefined ? props.overview.end : new Date(frameTime.value).toISOString(),
);
const replayDevices = computed(() => props.overview.devices.filter(device => deviceAllows(device, permission.telemetry)));
const snapshots = computed<Device[]>(() => {
  const time = frameTime.value;
  if (time === undefined) return props.overview.devices;
  return props.overview.devices.map((device) => {
    // A missing frame must never inherit a reading from a later batch.
    const data = deviceAllows(device, permission.telemetry) ? records.value.get(device.code)?.get(time) : undefined;
    return {
      ...device,
      latest: data ?? {},
      updatedAt: data ? frameISO.value : "",
      status: data ? sampleStatus(device, time, data, props.overview.alerts) : device.status,
    };
  });
});
const showDevices = ref(true);
const previewCode = ref("");
watch(showDevices, () => workshop.value?.preview(""));
const stations = computed(() => snapshots.value.map(device => {
  const metric = featuredMetric(device);
  const status = device.updatedAt && metric && Number.isFinite(device.latest[metric.key])
    ? device.status : "missing" as const;
  return { device, metric, status };
}));
const rails = computed(() => {
  const items = stations.value;
  const split = Math.ceil(items.length / 2);
  return [
    { side: "left", label: "产线左侧设备", devices: items.slice(0, split) },
    { side: "right", label: "产线右侧设备", devices: items.slice(split) },
  ].filter((rail) => rail.devices.length);
});
const activeDevice = computed(() => snapshots.value.find((device) => device.code === props.code));
const breaches = computed(() => stations.value
  .filter(item => item.status === "critical" || item.status === "warning")
  .map(item => item.device)
  .sort((a, b) => Number(b.status === "critical") - Number(a.status === "critical")));
const nextBreach = computed(() => {
  const list = breaches.value;
  if (!list.length) return;
  const current = camera.value === "device" ? list.findIndex(device => device.code === props.code) : -1;
  return list[(current + 1) % list.length];
});
const health = computed(() => {
  const counts = { normal: 0, warning: 0, critical: 0, missing: 0 };
  for (const item of stations.value) counts[item.status]++;
  return (["normal", "warning", "critical", "missing"] as const)
    .filter((key) => counts[key])
    .map((key) => ({ key, count: counts[key], label: key === "missing" ? "无读数" : statusText[key] }));
});
const areas = computed(() => {
  const firstDeviceByArea = new Map<string, string>();
  for (const device of props.overview.devices) {
    if (!firstDeviceByArea.has(device.area)) firstDeviceByArea.set(device.area, device.code);
  }
  return [...firstDeviceByArea].map(([name, code]) => ({ name, code }));
});
const latestAlert = computed(() => {
  const cutoff = frameTime.value ?? Date.parse(props.overview.end);
  let latest: Alert | undefined;
  let selected: Alert | undefined;
  for (const alert of props.overview.alerts) {
    const time = Date.parse(alert.occurredAt);
    if (alert.dispositionStatus === "resolved" || !(time <= cutoff)) continue;
    if (!latest || time > Date.parse(latest.occurredAt)) latest = alert;
    if (alert.deviceCode === props.code && (!selected || time > Date.parse(selected.occurredAt))) selected = alert;
  }
  return selected ?? latest;
});
const historyLink = computed(() => {
  const device = activeDevice.value;
  const metric = device && featuredMetric(device);
  // Carry the displayed replay window. A live snapshot opens the last 12 hours
  // ending at this device's reading, even when another station has newer data.
  const times = timeline.value;
  const replay = frameTime.value !== undefined;
  const at = replay ? frameISO.value : device?.updatedAt || props.overview.end;
  const end = replay ? times[times.length - 1] : Date.parse(at);
  const start = replay ? times[0] : Math.max(Date.parse(props.overview.start), end - 12 * 3_600_000);
  const bounds = Number.isFinite(start) && Number.isFinite(end) && start <= end
    ? { from: new Date(start).toISOString(), to: new Date(end).toISOString() } : {};
  return { path: "/dataCenter", query: { code: props.code, metric: metric?.key, at, ...bounds } };
});

function setCamera(next: CameraView) {
  camera.value = next;
  workshop.value?.setCamera(next);
}

function toggleHall() {
  hallShown.value = !hallShown.value;
  workshop.value?.setHall(hallShown.value);
}

async function locate(code: string) {
  emit("select", code);
  // Let selection and any tour cancellation reach the map before flying in.
  await nextTick();
  if (props.code === code && workshop.value?.mode === "3d") setCamera("device");
}

function focusArea(area: string, firstCode: string) {
  void locate(activeDevice.value?.area === area ? props.code : firstCode);
}

// Smoothly engage station close-up fly-through when Auto-Tour starts, pull back to overview when stopped
watch(
  () => props.touring,
  (active, wasActive) => {
    if (active) {
      setCamera("device");
    } else if (wasActive && camera.value === "device") {
      setCamera("line");
    }
  },
);

function pause() {
  clearInterval(timer);
  timer = undefined;
  playing.value = false;
}
function restoreLatest() {
  pause();
  frame.value = undefined;
}
function seek(event: Event) {
  pause();
  frame.value = Number((event.currentTarget as HTMLInputElement).value);
}
async function loadPlayback() {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  loading.value = true;
  failure.value = "";
  const to = props.overview.end;
  const from = new Date(Math.max(Date.parse(props.overview.start), Date.parse(to) - sampleWindowMs)).toISOString();
  try {
    const results = await Promise.allSettled(
      replayDevices.value.map(async (device) => {
        const points = await getHistory(device.code, { from, to }, controller.signal);
        const samples = new Map(
          points.flatMap((point) => {
            const time = Date.parse(point.time);
            return Number.isFinite(time) ? ([[time, point.values] as const]) : [];
          }),
        );
        return [device.code, samples] as const;
      }),
    );
    if (controller.signal.aborted) return;
    const available = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    records.value = new Map(available);
    timeline.value = [...new Set(available.flatMap(([, values]) => [...values.keys()]))].sort(
      (first, second) => first - second,
    );
    if (!timeline.value.length) failure.value = "没有可播放的采样，可重试";
    else if (results.some((result) => result.status === "rejected")) failure.value = "部分设备的采样暂不可用";
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
}
async function togglePlayback() {
  if (loading.value || !replayDevices.value.length) return;
  if (playing.value) {
    pause();
    return;
  }
  if (!timeline.value.length) await loadPlayback();
  if (!timeline.value.length || request?.signal.aborted || document.hidden) return;
  const last = timeline.value.length - 1;
  if (frame.value === undefined || frame.value >= last) frame.value = 0;
  if (last === 0) return;
  playing.value = true;
  timer = setInterval(() => {
    frame.value = (frame.value ?? 0) + 1;
    if (frame.value >= last) pause();
  }, 950);
}
function handleVisibility() {
  if (document.hidden) pause();
}
onMounted(() => document.addEventListener("visibilitychange", handleVisibility));
onUnmounted(() => {
  document.removeEventListener("visibilitychange", handleVisibility);
  request?.abort();
  pause();
});
</script>
