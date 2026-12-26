<template>
  <main ref="board" class="board" :class="{ 'board-expanded': expanded }">
    <header class="board-header">
      <div class="board-identity">
        <RouterLink class="board-back" to="/homePage">
          <el-icon><ArrowLeft /></el-icon>返回工作台
        </RouterLink>
        <div class="board-brand">
          <ProductMark class="board-mark" />
          <h1>{{ overview?.workshop || "产线大屏" }}</h1>
        </div>
      </div>

      <nav class="board-tabs" aria-label="大屏视图">
        <RouterLink
          v-for="tab in visibleTabs"
          :key="tab.id"
          :to="boardLink(tab.id)"
          :aria-current="view === tab.id ? 'page' : undefined"
        >
          {{ tab.label }}
          <small v-if="tab.id === 'alarms' && overview">{{ alertCounts[""] }}</small>
        </RouterLink>
      </nav>

      <div class="board-tools">
        <button
          v-if="view === 'overview' && devices.length > 1"
          type="button"
          class="tour-btn"
          :aria-pressed="autoTour"
          @click="toggleTour"
        >
          <span v-if="autoTour" class="tour-live-dot" aria-hidden="true" />
          <el-icon v-else><VideoPlay /></el-icon>
          {{ autoTour ? "巡检中 · 暂停" : "自动巡检" }}
        </button>

        <div class="board-theme-slot">
          <ThemeSwitch />
        </div>

        <button type="button" @click="toggleFullscreen">
          <el-icon><FullScreen /></el-icon>
          {{ fullscreen ? "退出全屏" : expanded ? "退出铺满" : "全屏" }}
        </button>
      </div>
    </header>

    <p v-if="loading" class="board-empty" role="status">正在加载产线…</p>
    <div v-else-if="error" class="board-empty" role="alert">
      <span>{{ error }}</span>
      <button type="button" class="board-button" @click="load(true)">重试</button>
    </div>
    <p v-else-if="!devices.length" class="board-empty">当前账号没有可查看的设备。</p>

    <template v-else-if="overview">
      <p v-if="overview.latestReadUnavailable && (view === 'overview' || view === 'devices')" class="board-empty" role="status">
        末次采样读数暂未全部加载，系统会自动重试。
      </p>
      <BoardStage
        v-if="view === 'overview'"
        :overview="overview"
        :code="code"
        :touring="autoTour"
        @select="focusDevice"
      />

      <BoardChannels
        v-else-if="view === 'devices'"
        :devices="devices"
        :code="code"
        @select="locateInStage"
      />

      <BoardHistory
        v-else-if="view === 'history'"
        :overview="overview"
        @locate="locateInStage"
        @focus="focusDevice"
      />

      <section v-else class="board-data" aria-labelledby="board-alert-title">
        <header class="data-heading">
          <div>
            <h2 id="board-alert-title">告警记录</h2>
            <span><AnimatedNumber :value="filteredAlerts.length" :duration="300" /> 条未关闭告警</span>
          </div>
          <div class="table-filters" role="group" aria-label="告警等级">
            <button
              v-for="filter in alertFilters"
              :key="filter.id"
              type="button"
              :aria-pressed="severity === filter.id"
              @click="severity = filter.id"
            >
              {{ filter.label }}
              <small class="mono">{{ alertCounts[filter.id] }}</small>
            </button>
          </div>
        </header>

        <p v-if="!filteredAlerts.length" class="board-empty">该等级暂无未关闭告警。</p>
        <div v-else :key="severity" class="board-table-scroll board-pane-enter" tabindex="0" aria-label="未关闭告警详表">
          <table class="board-table alarm-wide-table">
            <thead>
              <tr>
                <th scope="col">等级</th>
                <th scope="col">告警 / 设备</th>
                <th scope="col">触发时刻</th>
                <th scope="col" class="number">实测 / 阈值</th>
                <th scope="col" class="number">越限幅度</th>
                <th scope="col" class="actions-col">操作</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="alert in filteredAlerts" :key="alert.id">
                <tr :class="{ 'showing-guide': guideId === alert.id }">
                  <td><span class="signal" :class="alert.severity">{{ statusText[alert.severity] }}</span></td>
                  <th scope="row">
                    {{ alert.title }}
                    <small>{{ alert.deviceName }} · {{ alert.deviceCode }}
                      <template v-if="areaByCode[alert.deviceCode]"> · {{ areaByCode[alert.deviceCode] }}</template>
                    </small>
                  </th>
                  <td class="mono"><time :datetime="alert.occurredAt">{{ formatDate(alert.occurredAt) }}</time></td>
                  <td class="number mono">
                    <template v-if="Number.isFinite(alert.value)">{{ formatValue(alert.value) }} {{ alert.unit }}</template>
                    <RouterLink v-else-if="historyCodes.has(alert.deviceCode)" class="link-btn"
                      :to="`/alerts/${encodeURIComponent(alert.id)}`">查看触发读数</RouterLink>
                    <span v-else>仅显示阈值</span>
                    <small>{{ thresholdLabel(alert.direction) }} {{ formatValue(alert.threshold) }} {{ alert.unit }}</small>
                  </td>
                  <td class="number mono" :class="alert.severity === 'critical' ? 'breach-crit' : 'breach'">
                    <template v-if="alert.value !== undefined && Number.isFinite(alert.value)">
                      {{ alert.direction === "above" ? "+" : "−" }}{{ formatValue(Math.abs(alert.value - alert.threshold)) }} {{ alert.unit }}
                    </template>
                    <template v-else>{{ historyCodes.has(alert.deviceCode) ? "详见告警" : "不可用" }}</template>
                  </td>
                  <td class="actions-col">
                    <div class="row-actions">
                      <button
                        v-if="alert.action"
                        type="button"
                        class="link-btn"
                        :aria-expanded="guideId === alert.id"
                        :aria-label="alert.deviceCode + ' ' + alert.title + '核查指引'"
                        @click="guideId = guideId === alert.id ? '' : alert.id"
                      >{{ guideId === alert.id ? "收起" : "指引" }}</button>
                      <button type="button" class="link-btn" @click="locateInStage(alert.deviceCode)">定位</button>
                      <RouterLink :to="`/alerts/${encodeURIComponent(alert.id)}`">详情</RouterLink>
                    </div>
                  </td>
                </tr>
                <tr v-if="guideId === alert.id" class="showing-guide">
                  <td colspan="6" class="guidance-cell"><strong>现场核查指引</strong> {{ alert.action }}</td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </main>
</template>

<script setup lang="ts">
import { ArrowLeft, FullScreen, VideoPlay } from "@element-plus/icons-vue";
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { deviceAllows, errorMessage, getOverview, hasPermission, permission, type Overview } from "../../api/thesis";
import ProductMark from "../../compoents/identity/ProductMark.vue";
import ThemeSwitch from "../../compoents/identity/ThemeSwitch.vue";
import AnimatedNumber from "../../compoents/motion/AnimatedNumber.vue";
import BoardStage from "./BoardStage.vue";
import BoardChannels from "./BoardChannels.vue";
import { formatDate, formatValue, statusText } from "./format";
import { thresholdLabel } from "./metrics";

const BoardHistory = defineAsyncComponent(() => import("./BoardHistory.vue"));
const tabs = [
  { id: "overview", label: "产线" },
  { id: "devices", label: "设备通道" },
  { id: "history", label: "时序明细" },
  { id: "alarms", label: "告警记录" },
] as const;
const visibleTabs = computed(() => tabs.filter(tab => {
  if (tab.id === "history") return hasPermission(permission.telemetry);
  if (tab.id === "alarms") return hasPermission(permission.alarms);
  return true;
}));
const alertFilters = [
  { id: "", label: "全部" },
  { id: "critical", label: "严重" },
  { id: "warning", label: "预警" },
] as const;

type View = (typeof tabs)[number]["id"];
const route = useRoute();
const router = useRouter();
const view = computed<View>(() => visibleTabs.value.find((item) => item.id === route.query.view)?.id ?? "overview");
const boardLink = (id: View) => ({ path: "/visualization", query: id === "overview" ? {} : { view: id } });
const board = ref<HTMLElement>();
const snapshot = ref<Overview>();
const overview = computed(() => {
  const data = snapshot.value;
  if (!data) return;
  const allowed = new Set(data.devices.filter(d => deviceAllows(d, permission.alarms)).map(d => d.code));
  const alerts = hasPermission(permission.alarms) ? data.alerts.filter(alert => allowed.has(alert.deviceCode)) : [];
  return { ...data, alerts };
});
const code = ref("");
const guideId = ref("");
const severity = ref<(typeof alertFilters)[number]["id"]>("");
const loading = ref(true);
const error = ref("");
const fullscreen = ref(false);
const expanded = ref(false);
const autoTour = ref(false);
let tourTimer: ReturnType<typeof setInterval> | undefined;

const devices = computed(() => overview.value?.devices ?? []);
const historyCodes = computed(() => new Set(devices.value
  .filter(d => deviceAllows(d, permission.telemetry)).map(d => d.code)));
const areaByCode = computed(() =>
  Object.fromEntries(devices.value.map((d) => [d.code, d.area])),
);
const openAlerts = computed(() => (overview.value?.alerts ?? []).filter(alert => alert.dispositionStatus !== "resolved"));
const alertCounts = computed(() => {
  const all = openAlerts.value;
  return {
    "": all.length,
    critical: all.filter((a) => a.severity === "critical").length,
    warning: all.filter((a) => a.severity === "warning").length,
  };
});
const filteredAlerts = computed(() =>
  openAlerts.value.filter((alert) => !severity.value || alert.severity === severity.value),
);

let poll: ReturnType<typeof setInterval> | undefined;
let refreshing = false;
function applyOverview(next: Overview) {
  snapshot.value = next;
  if (!next.devices.some((device) => device.code === code.value)) {
    code.value = next.devices[0]?.code ?? "";
  }
  error.value = "";
}

async function refreshOverview() {
  if (document.hidden || refreshing || loading.value) return;
  refreshing = true;
  try {
    applyOverview(await getOverview(true, "board"));
  } catch {
    // Keep the last confirmed snapshot until the next refresh.
  } finally {
    refreshing = false;
  }
}

async function load(force = false) {
  loading.value = true;
  error.value = "";
  try {
    applyOverview(await getOverview(force, "board"));
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    loading.value = false;
  }
}

function stopTour() {
  autoTour.value = false;
  clearInterval(tourTimer);
  tourTimer = undefined;
}

function focusDevice(next: string, manual = true) {
  if (manual) stopTour();
  if (!devices.value.some((device) => device.code === next)) return;
  code.value = next;
}

function toggleTour() {
  if (autoTour.value) {
    stopTour();
    return;
  }
  autoTour.value = true;
  tourTimer = setInterval(() => {
    const at = devices.value.findIndex((device) => device.code === code.value);
    const next = devices.value[(at + 1) % devices.value.length];
    if (next) focusDevice(next.code, false);
  }, 5000);
}

function locateInStage(next: string) {
  focusDevice(next);
  void router.push(boardLink("overview"));
}

function syncFullscreen() {
  fullscreen.value = document.fullscreenElement === board.value;
}

async function toggleFullscreen() {
  if (expanded.value) {
    expanded.value = false;
    return;
  }
  try {
    if (fullscreen.value) {
      await document.exitFullscreen();
      return;
    }
    if (board.value?.requestFullscreen) {
      await board.value.requestFullscreen();
      return;
    }
  } catch {
    if (fullscreen.value) return;
  }
  expanded.value = true;
}

function stopTourWhenHidden() {
  if (document.hidden) stopTour();
}
function exitExpanded(event: KeyboardEvent) {
  if (event.key === "Escape") expanded.value = false;
}

watch(view, stopTour);
watch([view, severity], () => { guideId.value = ""; });
onMounted(() => {
  document.addEventListener("fullscreenchange", syncFullscreen);
  document.addEventListener("visibilitychange", stopTourWhenHidden);
  window.addEventListener("keydown", exitExpanded);
  void load();
  poll = setInterval(refreshOverview, 30_000);
  window.addEventListener("thesis-sampling-updated", refreshOverview);
  window.addEventListener("thesis-business-updated", refreshOverview);
});
onUnmounted(() => {
  clearInterval(poll);
  window.removeEventListener("thesis-sampling-updated", refreshOverview);
  window.removeEventListener("thesis-business-updated", refreshOverview);
  stopTour();
  document.removeEventListener("fullscreenchange", syncFullscreen);
  document.removeEventListener("visibilitychange", stopTourWhenHidden);
  window.removeEventListener("keydown", exitExpanded);
});
</script>

<style src="./board.css"></style>
