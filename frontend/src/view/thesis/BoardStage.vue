<template>
  <section class="board-stage" :class="{ 'single-rail': rails.length === 1 }" aria-label="三维巡检">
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
      />
      <div class="stage-stamp">
        <span>{{ frameTime === undefined ? "末次工况" : "采样回放" }}</span>
        <time v-if="frameISO" class="mono" :datetime="frameISO">{{ formatTick(Date.parse(frameISO)) }}</time>
      </div>
      <div class="stage-camera" role="group" aria-label="产线镜头">
        <button type="button" class="board-button" :aria-pressed="camera === 'line'" @click="setCamera('line')">全景</button>
        <button type="button" class="board-button" :aria-pressed="camera === 'top'" @click="setCamera('top')">俯视</button>
        <button type="button" class="board-button" :aria-pressed="camera === 'device'" :disabled="!code" @click="setCamera('device')">近景</button>
        <button type="button" class="board-button" :aria-pressed="hallShown" title="显示或隐藏厂房屋架" @click="toggleHall">屋架</button>
      </div>
    </div>

    <section
      v-for="rail in rails"
      :key="rail.side"
      class="stage-rail"
      :class="'rail-' + rail.side"
      :aria-label="rail.label"
    >
      <div
        v-for="(device, idx) in rail.devices"
        :key="device.code"
        class="stage-asset"
        :class="[
          device.updatedAt ? 'is-' + device.status : '',
          { 'is-selected': code === device.code },
        ]"
        :style="{ '--item-idx': idx }"
      >
        <button
          type="button"
          class="stage-asset-pick"
          :aria-pressed="code === device.code"
          @click="pickStation(device.code)"
        >
          <span class="stage-asset-top">
            <code>{{ device.code }}</code>
            <span v-if="device.updatedAt" class="signal" :class="device.status">{{ statusText[device.status] }}</span>
            <span v-else class="stage-no-sample">无采样</span>
          </span>
          <strong>{{ device.name }}</strong>
          <small v-if="frameTime !== undefined && !deviceAllows(device, permission.telemetry)" class="stage-no-sample">末次工况</small>
          <span class="stage-metrics">
            <span v-for="metric in device.metrics" :key="metric.key" class="stage-metric">
              <span class="stage-metric-label">{{ metric.name }}</span>
              <span
                class="stage-metric-value mono"
                :class="{
                  breach: isMetricBreached(metric, device.latest[metric.key]) && device.status !== 'critical',
                  'breach-crit': isMetricBreached(metric, device.latest[metric.key]) && device.status === 'critical',
                }"
              >
                <AnimatedNumber
                  v-if="Number.isFinite(device.latest[metric.key])"
                  :value="device.latest[metric.key]"
                  :duration="playing ? 200 : 300"
                  :delay="(rail.side === 'right' ? 220 : 180) + idx * 26"
                  :decimals="2"
                />
                <template v-else>—</template>
                <small>{{ metric.unit }}</small>
              </span>
            </span>
          </span>
        </button>
      </div>
    </section>

    <section class="stage-brief" aria-label="产线摘要">
      <div class="stage-health">
        <h2>设备状态</h2>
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
        <h2>未关闭告警</h2>
        <RouterLink v-if="latestAlert" :to="`/alerts/${encodeURIComponent(latestAlert.id)}`" class="stage-incident-link">
          <span class="signal" :class="latestAlert.severity">{{ latestAlert.title }}</span>
          <el-icon><ArrowRight /></el-icon>
        </RouterLink>
        <time v-if="latestAlert" class="mono" :datetime="latestAlert.occurredAt">{{ formatTick(Date.parse(latestAlert.occurredAt)) }} · {{ latestAlert.deviceName }}</time>
        <p v-else>该采样时刻前暂无未关闭告警</p>
      </div>
    </section>

    <footer class="stage-footer">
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
      <div v-if="activeDevice" class="stage-links">
        <span class="active-station-hint">{{ activeDevice.name }}</span>
        <RouterLink :to="`/device/${encodeURIComponent(activeDevice.code)}`">设备档案</RouterLink>
        <RouterLink v-if="deviceAllows(activeDevice, permission.telemetry)" :to="historyLink">查看趋势</RouterLink>
      </div>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { ArrowRight, VideoPause, VideoPlay } from "@element-plus/icons-vue";
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { deviceAllows, getHistory, hasPermission, permission, type Alert, type Device, type Overview } from "../../api/thesis";
import AnimatedNumber from "../../compoents/motion/AnimatedNumber.vue";
import WorkshopMap from "../homePage/WorkshopMap.vue";
import type { CameraView } from "../homePage/steelScene";
import { formatTick, statusText } from "./format";
import { evaluatePointStatus, isMetricBreached } from "./metrics";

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
    if (!deviceAllows(device, permission.telemetry) || !records.value.has(device.code)) return device;
    const data = records.value.get(device.code)?.get(time);
    return {
      ...device,
      latest: data ?? {},
      updatedAt: data ? frameISO.value : "",
      status: evaluatePointStatus(device.metrics, data),
    };
  });
});
const rails = computed(() => {
  const split = Math.ceil(snapshots.value.length / 2);
  return [
    { side: "left", label: "产线左侧设备", devices: snapshots.value.slice(0, split) },
    { side: "right", label: "产线右侧设备", devices: snapshots.value.slice(split) },
  ].filter((rail) => rail.devices.length);
});
const activeDevice = computed(() => snapshots.value.find((device) => device.code === props.code));
const health = computed(() => {
  const counts = { normal: 0, warning: 0, critical: 0, missing: 0 };
  for (const device of snapshots.value) counts[device.updatedAt ? device.status : "missing"]++;
  return (["normal", "warning", "critical", "missing"] as const)
    .filter((key) => counts[key])
    .map((key) => ({ key, count: counts[key], label: key === "missing" ? "无采样" : statusText[key] }));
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
  let latestTime = -Infinity;
  for (const alert of props.overview.alerts) {
    const time = Date.parse(alert.occurredAt);
    if (time <= cutoff && time > latestTime) {
      latest = alert;
      latestTime = time;
    }
  }
  return latest;
});
const historyLink = computed(() => ({
  path: "/dataCenter",
  query: {
    code: props.code,
    metric: activeDevice.value?.metrics[0]?.key,
    at: frameISO.value,
  },
}));

function setCamera(next: CameraView) {
  camera.value = next;
  workshop.value?.setCamera(next);
}

function toggleHall() {
  hallShown.value = !hallShown.value;
  workshop.value?.setHall(hallShown.value);
}

function pickStation(nextCode: string) {
  emit("select", nextCode);
}

function focusArea(area: string, firstCode: string) {
  emit("select", activeDevice.value?.area === area ? props.code : firstCode);
  setCamera("device");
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
