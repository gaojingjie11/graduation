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
          <div class="title-row">
            <h1 id="twin-title">{{ device.name }}</h1>
            <code class="mono code-pill">{{ device.code }}</code>
            <span class="code-pill">{{ device.area }}<template v-if="device.group"> · {{ device.group.name }}</template></span>
            <span class="asset-state" :class="device.status">{{ statusText[device.status] }}</span>
          </div>
        </div>

        <div class="header-actions">
          <RouterLink v-if="deviceAllows(device, permission.telemetry)" class="action-btn" :to="{ path: '/replay', query: { device: device.code } }">
            <el-icon><VideoPlay /></el-icon>回放
          </RouterLink>
          <RouterLink v-if="deviceAllows(device, permission.telemetry)" class="action-btn" :to="{ path: '/dataCenter', query: { code: device.code, metric: device.metrics[0]?.key } }">
            <el-icon><DataLine /></el-icon>查看趋势
          </RouterLink>
          <RouterLink v-if="deviceAllows(device, permission.analysis)" class="action-btn primary" :to="aiTarget">
            <el-icon><MagicStick /></el-icon>AI 分析
          </RouterLink>
        </div>
      </header>

      <div class="device-sheet">
        <section class="readings" aria-labelledby="readings-title">
          <header class="sheet-head">
            <h2 id="readings-title">运行指标</h2>
            <span v-if="device.updatedAt" class="section-meta">末次采样 {{ formatDate(device.updatedAt) }}</span>
          </header>
          <p v-if="!deviceAllows(device, permission.telemetry)" class="empty-alerts">当前账号没有该设备的历史采样权限。</p>
          <p v-else-if="readingError" class="empty-alerts" role="alert">
            {{ readingError }} <button type="button" class="link-btn" @click="loadDevice(true)">重试</button>
          </p>
          <dl v-else class="readings-strip">
            <div v-for="item in metricCards" :key="item.metric.key" class="instrument-reading">
              <dt>{{ item.metric.name }}</dt>
              <dd v-if="Number.isFinite(item.latest)" class="reading mono" :class="{ 'is-breached': item.breached }">{{ formatValue(item.latest) }} <small>{{ item.metric.unit }}</small></dd>
              <dd v-else class="section-meta">{{ loading ? '读取中' : '暂无采样' }}</dd>
              <dd v-if="item.metric.threshold !== undefined">
                {{ thresholdLabel(item.metric.direction) }} {{ formatValue(item.metric.threshold) }} {{ item.metric.unit }}
              </dd>
            </div>
          </dl>
        </section>

        <section v-if="deviceAllows(device, permission.alarms)" class="alerts-panel" aria-labelledby="incidents-title">
          <header class="sheet-head">
            <h2 id="incidents-title">本机告警记录 <span class="count">{{ deviceAlerts.length }}</span></h2>
            <RouterLink class="section-link" to="/alerts">查看全车间告警</RouterLink>
          </header>
          <p v-if="!deviceAlerts.length" class="empty-alerts">当前采样窗口内暂无本机告警</p>
          <ul v-else class="incident-list">
            <li v-for="alert in deviceAlerts" :key="alert.id" class="incident-row">
              <time :datetime="alert.occurredAt">{{ formatDate(alert.occurredAt) }}</time>
              <div class="incident-body">
                <div class="incident-title"><span class="asset-state" :class="alert.severity">{{ statusText[alert.severity] }}</span><strong>{{ alert.title }}</strong></div>
                <p>{{ alert.action }}</p>
              </div>
              <div class="incident-values"><template v-if="Number.isFinite(alert.value)">触发 <b>{{ formatValue(alert.value) }} {{ alert.unit }}</b> <span class="separator">/</span> </template>阈值 {{ formatValue(alert.threshold) }} {{ alert.unit }}</div>
              <div class="incident-links"><RouterLink :to="`/alerts/${alert.id}`">详情</RouterLink><RouterLink v-if="deviceAllows(device, permission.telemetry)" :to="{ path: '/replay', query: { alert: alert.id } }">回放此刻</RouterLink></div>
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
import { DataLine, MagicStick, VideoPlay } from "@element-plus/icons-vue";
import { activeSession, deviceAllows, errorMessage, getOverview, getRecentTelemetry, permission } from "../../api/thesis";
import type { Alert, Device, Overview } from "../../api/thesis";
import { formatDate, formatValue, statusText } from "./format";
import { isMetricBreached, sampleStatus, thresholdLabel } from "./metrics";

const route = useRoute();
const router = useRouter();
const overview = ref<Overview>();
const loading = ref(true);
const error = ref("");
const readingError = ref("");
let controller: AbortController | undefined;

const code = computed(() => String(route.params.code ?? ""));
const device = computed<Device | undefined>(() => overview.value?.devices.find((item) => item.code === code.value));
const deviceAlerts = computed<Alert[]>(() => (overview.value?.alerts ?? []).filter((item) => item.deviceCode === code.value));

const metricCards = computed(() => {
  const current = device.value;
  if (!current) return [];
  return current.metrics.map((metric) => {
    const latest = current.latest[metric.key];
    return { metric, latest, breached: isMetricBreached(metric, latest) };
  });
});

const aiTarget = computed(() => {
  const current = device.value;
  if (!current) return "/agent";
  const history = deviceAllows(current, permission.telemetry);
  return {
    path: "/agent",
    query: {
      device: current.code,
      ctxLabel: `${current.code} · ${current.name}`,
      ctxSpec: `设备 ${current.name}（${current.code}），${history ? "近期可见采样" : "末次工况"}`,
      prompt: history ? "分析设备近期运行状态，列出越限时刻和核查重点。" : "查看设备末次工况和异常指标。",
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
  readingError.value = "";
  overview.value = undefined;
  try {
    const ov = await getOverview(force, "devices");
    if (currentCtrl.signal.aborted) return;
    overview.value = ov;
    const found = ov.devices.find((d) => d.code === code.value);
    if (!found) {
      error.value = `当前账号无权查看设备「${code.value}」或该设备不存在。`;
      return;
    }
    if (deviceAllows(found, permission.telemetry) && found.metrics.some(m => !Number.isFinite(found.latest[m.key]))) {
      try {
        const points = await getRecentTelemetry(found.code, "ledger", currentCtrl.signal);
        if (currentCtrl.signal.aborted) return;
        const last = points[points.length - 1];
        // Never attach an older sample to a newer snapshot timestamp.
        if (last && Date.parse(last.time) >= Date.parse(found.updatedAt)) {
          const time = Date.parse(last.time);
          const latest = time === Date.parse(found.updatedAt) ? { ...found.latest, ...last.values } : last.values;
          const refreshed = { ...found, updatedAt: last.time, latest, status: sampleStatus(found, time, latest, ov.alerts) };
          overview.value = { ...ov, devices: ov.devices.map(d => d === found ? refreshed : d) };
        } else if (last) {
          readingError.value = "末次采样与设备时间不一致，请刷新后再试。";
        }
      } catch (cause) {
        if (!currentCtrl.signal.aborted) readingError.value = errorMessage(cause);
      }
    }
  } catch (cause) {
    if (!currentCtrl.signal.aborted) error.value = errorMessage(cause);
  } finally {
    if (!currentCtrl.signal.aborted) loading.value = false;
  }
}

watch([code, () => activeSession.value?.accessRevision, () => activeSession.value?.username],
  () => void loadDevice(), { immediate: true });
onUnmounted(() => controller?.abort());
</script>

<style scoped>
.twin-page { min-width: 0; display: grid; align-content: start; gap: 12px; min-height: 240px; }
.twin-error { display: grid; gap: 10px; justify-items: start; }
.error-actions { display: flex; gap: 8px; }
.twin-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 14px; }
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
.action-btn.primary { background: var(--action); border-color: var(--action); color: #fff; }
.action-btn.primary:hover { background: var(--action-hover); color: #fff; }

.twin-header .muted { margin: 3px 0 0; font-size: 12px; }
.device-sheet { min-width: 0; border: 1px solid var(--border); border-radius: var(--panel-radius); background: var(--surface); overflow: hidden; }
.sheet-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px 12px; min-height: 27px; margin-bottom: 7px; }
.sheet-head h2 { font-size: 15px; line-height: 1.35; }
.section-meta, .axis-caption, .separator { color: var(--muted); }
.section-meta, .axis-caption { font-size: 11.5px; }
.readings, .alerts-panel { min-width: 0; padding: 12px 16px; }
.asset-state { display: inline-flex; align-items: center; gap: 5px; color: var(--status-normal); font-size: 12px; }
.asset-state::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.asset-state.warning { color: var(--status-warning); }
.asset-state.critical, .reading.is-breached { color: var(--status-critical); }
.readings-strip { display: flex; flex-wrap: wrap; gap: 7px 20px; margin: 0; }
.instrument-reading { min-width: min(220px, 100%); display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 2px 13px; padding: 5px 14px 6px 0; }
.instrument-reading + .instrument-reading { border-left: 1px solid var(--border); padding-left: 16px; }
.instrument-reading dt { font-size: 13px; font-weight: 580; }
.instrument-reading dd { margin: 0; }
.instrument-reading dd:not(.reading) { grid-column: 1 / -1; font-size: 11px; color: var(--muted); }
.reading { font-size: 21px; font-weight: 680; white-space: nowrap; }
.reading small { font-size: 11px; color: var(--muted); font-weight: 500; }
.empty-alerts { margin: 0; padding: 8px 0; color: var(--muted); font-size: 13px; }
.empty-alerts .link-btn { background: none; border: 0; color: var(--accent); cursor: pointer; font: inherit; }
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
.device-sheet { container: device-sheet / inline-size; }
@container device-sheet (max-width: 630px) {
  .instrument-reading + .instrument-reading { border-left: 0; padding-left: 0; }
  .readings, .alerts-panel { padding: 10px 12px; }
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
