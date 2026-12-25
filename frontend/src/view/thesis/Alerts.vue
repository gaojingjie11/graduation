<template>
  <div class="incident-grid" :class="{ 'show-detail': detailOpen }" aria-label="告警">
    <section class="incident-list" aria-label="告警记录" :aria-busy="listBusy">
      <div class="incident-filters-bar">
        <header class="incident-inbox-head">
          <h1>告警记录</h1>
          <el-select v-model="disposition" class="disposition-filter" aria-label="告警处理状态">
            <el-option label="未关闭" value="active" />
            <el-option label="已关闭" value="resolved" />
            <el-option label="全部状态" value="all" />
          </el-select>
          <RouterLink to="/profile#alert-email">通知设置</RouterLink>
        </header>
        <el-input v-model="query" :prefix-icon="Search" clearable placeholder="设备、告警编号或标题" aria-label="搜索告警" />
        <div class="incident-filters" role="group" aria-label="告警等级">
          <button v-for="filter in filters" :key="filter.key" :ref="filter.key === '' ? captureFilter : undefined"
            type="button" :aria-pressed="severity === filter.key" @click="selectSeverity(filter.key)">
            {{ filter.label }} <span class="mono">{{ listError || (listBusy && !alerts.length) ? '—' : counts[filter.key] }}</span>
          </button>
        </div>
        <LiveSamplingControl v-if="hasPermission(permission.manage)" compact />
      </div>
      <WorkspaceState v-if="listError" error :title="listError" @action="loadAlerts(true)" />
      <WorkspaceState v-else-if="listBusy && !alerts.length" busy title="正在读取告警记录" />
      <WorkspaceState v-else-if="!filtered.length" :filtered="hasFilters"
        :title="hasFilters ? '没有匹配的告警' : '暂无未关闭告警'" action-label="重置筛选"
        @action="query = ''; severity = ''; disposition = 'active'" />
      <ul v-else ref="listElement" class="alert-list">
        <li v-for="item in filtered" :key="item.id">
          <RouterLink :to="'/alerts/' + encodeURIComponent(item.id)" class="alert-row"
            :aria-current="item.id === effectiveID ? 'true' : undefined" @click="openDetail">
            <i class="incident-dot" :class="item.severity" aria-hidden="true" />
            <span><strong>{{ item.title }}</strong><small>{{ item.deviceCode }} · {{ formatTick(Date.parse(item.occurredAt)) }} · {{ alertState(item) }}</small></span>
            <span class="event-value mono" :class="item.severity">
              <template v-if="item.value !== undefined">{{ formatValue(item.value) }} <small>{{ item.unit }}</small></template>
              <template v-else><small>阈值</small> {{ formatValue(item.threshold) }} <small>{{ item.unit }}</small></template>
            </span>
          </RouterLink>
        </li>
      </ul>
    </section>

    <section ref="detailElement" class="incident-details" aria-label="告警详情" :aria-busy="detailBusy">
      <button type="button" class="incident-back" @click="detailOpen = false"><el-icon><Back /></el-icon>告警记录</button>
      <WorkspaceState v-if="detailBusy" busy title="正在读取告警详情" />
      <WorkspaceState v-else-if="detailError" error :title="detailError" @action="retry++" />
      <p v-else-if="!detail && !listBusy && !listError && filtered.length" class="incident-message">请选择告警。</p>
      <template v-if="detail">
        <header class="event-head">
          <div>
            <div class="event-status">
              <span class="event-severity" :class="detail.severity"><i class="incident-dot" :class="detail.severity" aria-hidden="true" />{{ detail.severity === "critical" ? "严重" : "预警" }}</span>
              <span class="event-disposition" :class="detail.dispositionStatus">{{ alertState(detail) }}</span>
              <span class="mono">{{ detail.id }}</span>
              <button type="button" class="copy-link" @click="copyAlertLink(detail.id)">复制链接</button>
            </div>
            <h2 ref="detailHeading" tabindex="-1">{{ detail.title }}</h2>
            <p class="event-meta">{{ detail.deviceName }} · {{ detail.deviceCode }} <time :datetime="detail.occurredAt">{{ formatDate(detail.occurredAt) }}</time></p>
          </div>
          <div class="event-actions">
            <RouterLink
              v-if="detail.workorderId && canReadWorkorder"
              class="linked-order"
              :to="{ path: '/operations', query: { tab: 'workorders', q: detail.workorderId } }"
            >查看工单 {{ detail.workorderId }}</RouterLink>
            <RouterLink
              v-if="canCreateWorkorder"
              :to="{ path: '/operations', query: { tab: 'workorders', create: '1', device: detail.deviceCode, alert: detail.id, title: detail.title } }"
            >{{ detail.workorderId && canReadWorkorder ? "另建工单" : "创建工单" }}</RouterLink>
            <button v-if="canCloseAlert && detail.dispositionStatus !== 'resolved'" type="button"
              :disabled="closing" @click="confirmCloseAlert(detail)">关闭告警</button>
            <RouterLink v-if="agentTarget" class="analysis-action" :to="agentTarget">AI 分析</RouterLink>
          </div>
        </header>
        <WorkspaceState v-if="devicesFailed" compact error title="设备权限核对失败，部分操作暂不可用" @action="loadDevices(true)" />
        <div class="event-trigger">
          <div>
            <span class="event-label">触发读数</span>
            <strong v-if="triggerReading !== undefined" class="mono" :class="detail.severity">{{ formatValue(triggerReading) }} <small>{{ detail.unit }}</small></strong>
            <p v-else class="trigger-reading-state" role="status">{{ triggerReadingState }}</p>
          </div>
          <dl>
            <div><dt>{{ thresholdLabel(detail.direction) }}</dt><dd class="mono">{{ formatValue(detail.threshold) }} {{ detail.unit }}</dd></div>
            <div v-if="triggerReading !== undefined"><dt>{{ detail.direction === "above" ? "超出" : "偏低" }}</dt><dd class="mono">{{ formatValue(Math.abs(triggerReading - detail.threshold)) }} {{ detail.unit }}</dd></div>
            <div v-if="windowReading">
              <dt>窗口末值 · {{ formatTick(windowReading.at) }}</dt>
              <dd class="mono">{{ formatValue(windowReading.value) }} {{ detail.unit }}
                <span :class="windowReading.breached ? 'still-breached' : 'within-limit'">
                  {{ windowReading.breached ? '仍越限' : '已回到阈值内' }}
                </span>
              </dd>
            </div>
          </dl>
        </div>
        <section v-if="canReadHistory" class="event-chart" aria-label="越限过程">
          <header>
            <h3>越限过程</h3>
            <span>{{ eventWindow }}{{ eventWindow ? "（UTC+8）" : "" }}</span>
            <RouterLink :to="{ path: '/replay', query: { alert: detail.id } }">回放</RouterLink>
            <RouterLink :to="{ path: '/dataCenter', query: { code: detail.deviceCode, alert: detail.id } }">详细趋势</RouterLink>
          </header>
          <p v-if="eventNote" class="event-coverage">{{ eventNote }}</p>
          <ChartCanvas v-if="chart" class="incident-plot" :option="chart" :label="detail.deviceName + '告警趋势'" />
          <WorkspaceState v-else-if="chartBusy" busy title="正在读取采样" />
          <WorkspaceState v-else-if="chartError" error :title="chartError" @action="chartRetry++" />
          <WorkspaceState v-else title="该时段没有采样" />
        </section>
        <section class="event-note" aria-label="现场核查">
          <h3>现场核查</h3><p>{{ detail.action }}</p>
          <p v-if="detail.dispositionStatus === 'resolved' && detail.dispositionNote">关闭原因　{{ detail.dispositionNote }}</p>
        </section>
      </template>
    </section>
  </div>
</template>

<script setup lang="ts">
import { Back, Search } from "@element-plus/icons-vue";
import { ElMessage, ElMessageBox } from "element-plus";
import "element-plus/es/components/message-box/style/css";
import type { EChartsOption } from "echarts";
import { computed, onMounted, onUnmounted, ref, type ComponentPublicInstance, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { deviceAllows, errorMessage, getAlert, getAlerts, getDevices, getHistory, hasPermission, permission, type Alert, type Device, type Point } from "../../api/thesis";
import { closeAlert } from "../../api/thesis/actions";
import LiveSamplingControl from "./LiveSamplingControl.vue";
import WorkspaceState from "./WorkspaceState.vue";
import { usePageReturn } from "./usePageReturn";
import { sampleLine } from "./sampleLine";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import { thresholdVisualMap } from "../../compoents/AsyncDataEcharts/thresholdVisualMap";
import { alertState, formatDate, formatTick, formatValue } from "./format";
import { isMetricBreached, thresholdLabel } from "./metrics";

type Filter = "" | Alert["severity"];
const filters: { key: Filter; label: string }[] = [{ key: "", label: "全部" }, { key: "critical", label: "严重" }, { key: "warning", label: "预警" }];
const route = useRoute();
const router = useRouter();
const alerts = ref<Alert[]>([]);
const detail = ref<Alert>();
const devices = ref<Device[]>([]);
const devicesPending = ref(true);
const devicesFailed = ref(false);
const eventDevice = computed(() => devices.value.find(device => device.code === detail.value?.deviceCode));
const canReadHistory = computed(() => !!eventDevice.value && deviceAllows(eventDevice.value, permission.telemetry));
const canCreateWorkorder = computed(() => !!eventDevice.value && deviceAllows(eventDevice.value, permission.workorders));
const canReadWorkorder = computed(() => !!eventDevice.value &&
  (canCreateWorkorder.value || deviceAllows(eventDevice.value, permission.workorderRead)));
const canCloseAlert = computed(() => !!eventDevice.value && deviceAllows(eventDevice.value, permission.alarmClose));
const closing = ref(false);
const points = ref<Point[]>([]);
const severity = ref<Filter>("");
const disposition = ref<"active" | "resolved" | "all">(route.params.id ? "all" : "active");
let alertTimer: ReturnType<typeof setInterval> | undefined;
const listBusy = ref(false);
const detailBusy = ref(false);
const chartBusy = ref(false);
const listError = ref("");
const detailError = ref("");
const chartError = ref("");
const retry = ref(0);
const chartRetry = ref(0);
const triggerReading = computed(() => {
  const event = detail.value;
  if (!event) return;
  if (typeof event.value === "number" && Number.isFinite(event.value)) return event.value;
  if (!canReadHistory.value) return;
  const at = Date.parse(event.occurredAt);
  const sample = points.value.find((point) => Date.parse(point.time) === at);
  const reading = sample?.values[event.metric];
  return typeof reading === "number" && Number.isFinite(reading) ? reading : undefined;
});
const triggerReadingState = computed(() => {
  if (devicesPending.value) return "正在核对采样权限…";
  if (devicesFailed.value) return "触发采样暂不可用";
  if (!canReadHistory.value) return "触发采样需要该设备的历史采样权限";
  if (chartBusy.value) return "正在读取触发采样…";
  if (chartError.value) return "触发采样暂不可用";
  return "触发时刻没有该指标的采样";
});
const selectedID = computed(() => typeof route.params.id === "string" ? route.params.id : "");
const detailOpen = ref(Boolean(selectedID.value));
const detailHeading = ref<HTMLHeadingElement>();
const listElement = ref<HTMLUListElement>();
let firstFilter: HTMLButtonElement | undefined;
function captureFilter(element: Element | ComponentPublicInstance | null) {
  firstFilter = element instanceof HTMLButtonElement ? element : undefined;
}

const query = ref("");
const detailElement = ref<HTMLElement>();
let listPosition = 0;
const saved = usePageReturn(() => ({
  query: query.value, severity: severity.value, disposition: disposition.value,
  open: detailOpen.value, selected: effectiveID.value,
  listTop: listElement.value?.clientHeight ? listElement.value.scrollTop : listPosition, detailTop: detailElement.value?.scrollTop ?? 0,
}));
if (saved) {
  query.value = saved.query;
  severity.value = saved.severity;
  disposition.value = saved.disposition;
  detailOpen.value = saved.open;
}
const hasFilters = computed(() => Boolean(query.value.trim() || severity.value || disposition.value !== "active"));
const byDisposition = computed(() => {
  const term = query.value.trim().toLowerCase();
  return alerts.value.filter(item => {
    if (disposition.value !== "all" && (item.dispositionStatus === "resolved") !== (disposition.value === "resolved")) return false;
    return !term || [item.id, item.deviceCode, item.deviceName, item.title].some(text => text.toLowerCase().includes(term));
  });
});
const counts = computed(() => ({
  "": byDisposition.value.length,
  critical: byDisposition.value.filter((item) => item.severity === "critical").length,
  warning: byDisposition.value.filter((item) => item.severity === "warning").length,
}));
const filtered = computed(() => byDisposition.value.filter((item) => !severity.value || item.severity === severity.value));
const restoredID = ref<string>();
restoredID.value = saved?.selected;
const effectiveID = computed<string>(() => selectedID.value ||
  (restoredID.value && filtered.value.some(item => item.id === restoredID.value) ? restoredID.value : filtered.value[0]?.id) || "");
if (saved) {
  listPosition = saved.listTop;
  const stopDetail = watch([detail, devicesPending, chartBusy], ([item, pending, busy]) => {
    if (!item || pending || busy) return;
    if (detailElement.value && item.id === saved.selected) detailElement.value.scrollTop = saved.detailTop;
    stopDetail();
  }, { flush: "post" });
}
watch([listElement, detailOpen], ([list, open]) => {
  if (!list) return;
  if (open && !list.clientHeight) return;
  if (listPosition) list.scrollTop = listPosition;
  listPosition = 0;
}, { flush: "post" });
function selectSeverity(value: Filter) {
  severity.value = value;
}
function openDetail(event: MouseEvent) {
  if (listElement.value) listPosition = listElement.value.scrollTop;
  if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) detailOpen.value = true;
}
watch(selectedID, (id) => { restoredID.value = undefined; detailOpen.value = Boolean(id); });
watch([detailOpen, detail], ([open], [wasOpen]) => {
  if (!window.matchMedia("(max-width: 900px)").matches) return;
  if (open) detailHeading.value?.focus();
  else if (wasOpen) (listElement.value?.querySelector<HTMLElement>("[aria-current]") ?? firstFilter)?.focus({ preventScroll: true });
}, { flush: "post" });

async function copyAlertLink(id: string) {
  const target = router.resolve("/alerts/" + encodeURIComponent(id));
  try {
    await navigator.clipboard.writeText(new URL(target.href, window.location.origin).href);
    ElMessage.success("告警链接已复制");
  } catch {
    ElMessage.error("无法复制，打开告警后可从地址栏复制链接");
  }
}

const agentTarget = computed(() => {
  const event = detail.value;
  if (!event || !eventDevice.value || !deviceAllows(eventDevice.value, permission.analysis)) return;
  return { path: "/agent", query: {
    device: event.deviceCode, draft: "1", alertId: event.id,
    ctxLabel: event.deviceCode + " · " + formatTick(Date.parse(event.occurredAt)),
    ctxSpec: [
      `告警「${event.title}」`, `${event.deviceName} ${event.deviceCode}`,
      `触发时刻 ${formatDate(event.occurredAt)}`, `阈值 ${event.threshold} ${event.unit}`,
      ...(typeof event.value === "number" && Number.isFinite(event.value) ? [`读数 ${event.value} ${event.unit}`] : []),
    ].join("，") + `｜告警编号 ${event.id}`,
    prompt: canReadHistory.value ? "分析异常变化过程、关联设备影响及排查步骤" : "根据授权告警和末次工况，归纳需要核查的问题。",
  } };
});

async function confirmCloseAlert(event: Alert) {
  if (closing.value) return;
  closing.value = true;
  try {
    const { value } = await ElMessageBox.prompt("请填写现场核实后的关闭原因。", "关闭告警", {
      confirmButtonText: "确认关闭",
      cancelButtonText: "取消",
      inputType: "textarea",
      inputPlaceholder: "例如：已现场核实运行指标恢复正常，相关工单处理完成",
      inputValidator: (value: string) => {
        if (!value?.trim()) return "请填写关闭原因";
        return new TextEncoder().encode(value).length <= 3000 || "关闭原因过长";
      },
    });
    const result = await closeAlert(event.id, value.trim());
    if (detail.value?.id === event.id) {
      detail.value.dispositionStatus = result.status;
      detail.value.dispositionNote = result.note;
      if (disposition.value === "active") disposition.value = "all";
    }
    ElMessage.success("告警已关闭");
    window.dispatchEvent(new Event("thesis-business-updated"));
  } catch (cause) {
    if (cause !== "cancel" && cause !== "close") ElMessage.error(errorMessage(cause));
  } finally {
    closing.value = false;
  }
}

async function loadDevices(force = false) {
  devicesPending.value = true;
  devicesFailed.value = false;
  try {
    devices.value = await getDevices(force);
  } catch {
    devices.value = [];
    devicesFailed.value = true;
  } finally {
    devicesPending.value = false;
  }
}

async function loadAlerts(force: boolean | "poll" = false) {
  listBusy.value = true;
  listError.value = "";
  try {
    alerts.value = await getAlerts(force);
  } catch (cause) {
    listError.value = errorMessage(cause);
  }
  finally { listBusy.value = false; }
}
watch([effectiveID, retry], async ([id], _, onCleanup) => {
  detail.value = undefined;
  detailError.value = "";
  detailBusy.value = Boolean(id);
  if (!id) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const event = await getAlert(id, controller.signal);
    if (!controller.signal.aborted) detail.value = event;
  } catch (cause) {
    if (!controller.signal.aborted) detailError.value = errorMessage(cause);
  } finally {
    if (!controller.signal.aborted) detailBusy.value = false;
  }
}, { immediate: true });

watch([detail, chartRetry, canReadHistory], async ([event, retryCount, permitted], [, previousRetry], onCleanup) => {
  points.value = [];
  chartError.value = "";
  chartBusy.value = Boolean(event && permitted);
  if (!event || !permitted) return;
  const at = Date.parse(event.occurredAt);
  const half = 3 * 60 * 60 * 1000;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const rows = await getHistory(event.deviceCode, {
      from: new Date(at - half).toISOString(), to: new Date(at + half).toISOString(),
    }, controller.signal, retryCount !== previousRetry);
    if (!controller.signal.aborted) points.value = rows;
  } catch (cause) {
    if (!controller.signal.aborted) chartError.value = errorMessage(cause);
  } finally {
    if (!controller.signal.aborted) chartBusy.value = false;
  }
});

const eventLine = computed(() => sampleLine(points.value, detail.value?.metric ?? ""));
const windowReading = computed(() => {
  const event = detail.value;
  const series = eventLine.value.samples;
  const last = series[series.length - 1];
  if (!event || !canReadHistory.value || chartBusy.value || !last || last[0] <= Date.parse(event.occurredAt)) return;
  return { at: last[0], value: last[1], breached: isMetricBreached(event, last[1]) };
});
const eventWindow = computed(() => {
  const rows = eventLine.value.samples;
  if (!rows.length) return "";
  return rows.length === 1 ? formatDate(rows[0][0]) : formatTick(rows[0][0]) + " 至 " + formatTick(rows[rows.length - 1][0]);
});
const eventNote = computed(() => {
  const { samples, gaps } = eventLine.value;
  if (!detail.value || !samples.length) return "";
  const trigger = Date.parse(detail.value.occurredAt);
  const notes = [];
  if (samples[0][0] >= trigger) notes.push("缺少告警前采样");
  if (samples[samples.length - 1][0] <= trigger) notes.push("告警后暂无采样，恢复情况待核实");
  if (gaps.length) notes.push("窗口内采样中断 " + gaps.length + " 段");
  return notes.join(" · ");
});

const chart = computed<EChartsOption | undefined>(() => {
  const event = detail.value;
  if (!event) return;
  const rows = eventLine.value.samples;
  if (!rows.length) return;
  const occurredAt = Date.parse(event.occurredAt);
  const trigger = triggerReading.value;
  const vals = rows.map(([, v]) => v);
  const low = Math.min(...vals, event.threshold);
  const high = Math.max(...vals, event.threshold);
  const color = event.severity === "critical" ? "#c44949" : "#b57738";
  return {
    animationDuration: 320,
    color: ["#3b6284"],
    visualMap: thresholdVisualMap(event.threshold, { min: low, max: high }, event.direction, {
      normal: "#3b6284",
      breached: color,
    }),
    grid: { top: 34, right: 20, left: 8, bottom: 8, containLabel: true },
    tooltip: {
      trigger: "axis",
      renderMode: "richText",
      backgroundColor: "#192431",
      borderColor: "#334659",
      textStyle: { color: "#edf2f7", fontSize: 12 },
      formatter: (items) => {
        const first = Array.isArray(items) ? items[0] : items;
        const val = first?.value;
        if (!Array.isArray(val) || typeof val[0] !== "number" || typeof val[1] !== "number" || !Number.isFinite(val[1])) return "";
        return `${formatDate(val[0])}\n${formatValue(val[1])} ${event.unit}`;
      },
    },
    xAxis: { type: "time", splitNumber: 4, axisLabel: { formatter: formatTick, hideOverlap: true, color: "#6e7d8f" }, axisLine: { lineStyle: { color: "#dfe5ec" } } },
    yAxis: { type: "value", scale: true, name: event.unit, nameTextStyle: { color: "#6e7d8f" }, axisLabel: { color: "#6e7d8f", formatter: formatValue }, splitLine: { lineStyle: { color: "#e5ecf5", type: "dashed" } } },
    series: [{
      type: "line",
      data: eventLine.value.data,
      connectNulls: false,
      ...eventLine.value.symbols,
      lineStyle: { width: 2.2 },
      areaStyle: {
        color: {
          type: "linear", x: 0, y: 0, x2: 0, y2: 1,
          colorStops: [{ offset: 0, color: "rgba(59, 98, 132, 0.13)" }, { offset: 1, color: "rgba(59, 98, 132, 0.01)" }],
        },
      },
      markLine: {
        silent: true, symbol: "none", lineStyle: { color, type: "dashed", width: 1.2 },
        label: { color, formatter: thresholdLabel(event.direction) + " " + formatValue(event.threshold) + " " + event.unit, position: "insideEndTop" },
        data: [{ yAxis: event.threshold }],
      },
      markPoint: {
        symbol: "circle", symbolSize: 9, itemStyle: { color, borderColor: "#ffffff", borderWidth: 1.5 }, label: { show: false },
        data: trigger === undefined ? [] : [{ name: "告警触发", coord: [occurredAt, trigger] }],
      },
    }],
  };
});
function refreshAlerts() {
  if (!listBusy.value && !document.hidden) void loadAlerts(true);
}
watch([disposition, query, severity], () => {
  restoredID.value = undefined;
  listPosition = 0;
  if (listElement.value) listElement.value.scrollTop = 0;
  if (selectedID.value && !filtered.value.some((item) => item.id === selectedID.value)) void router.replace("/alerts");
});
watch(alerts, (list) => {
  const refreshed = list.find((item) => item.id === detail.value?.id);
  if (refreshed && detail.value) {
    detail.value.dispositionStatus = refreshed.dispositionStatus;
    detail.value.dispositionNote = refreshed.dispositionNote;
    detail.value.workorderId = refreshed.workorderId;
  }
});
onMounted(() => {
  void loadAlerts(true);
  alertTimer = setInterval(() => {
    if (!listBusy.value && !document.hidden) void loadAlerts("poll");
  }, 30_000);
  window.addEventListener("thesis-business-updated", refreshAlerts);
  window.addEventListener("thesis-sampling-updated", refreshAlerts);
  void loadDevices();
});
onUnmounted(() => {
  clearInterval(alertTimer);
  window.removeEventListener("thesis-business-updated", refreshAlerts);
  window.removeEventListener("thesis-sampling-updated", refreshAlerts);
});
</script>

<style scoped>
.disposition-filter { width: 105px; margin-right: auto; }
.incident-grid {
  display: grid;
  grid-template-columns: minmax(295px, .66fr) minmax(380px, 1.34fr);
  flex: 1;
  min-height: 0;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--panel-radius);
  box-shadow: none;
  overflow: hidden;
}
.incident-list, .incident-details { min-width: 0; min-height: 0; overflow: auto; scrollbar-width: thin; }
.incident-list { display: flex; flex-direction: column; border-right: 1px solid var(--border); }
.incident-filters-bar {
  flex: none;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--surface-raised) 68%, var(--surface));
}
.incident-filters + .sampling-control { margin-top: 10px; }
.incident-inbox-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.incident-inbox-head h1 { margin: 0; font-size: 17px; }
.incident-inbox-head a { color: var(--accent); font-size: 13px; }
.incident-inbox-head a:hover { text-decoration: underline; text-underline-offset: 3px; }
.incident-filters {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin-top: 10px;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--surface);
}
.incident-filters button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  justify-content: center;
  padding: 0 4px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--muted);
  font-size: 13px;
  font-weight: 560;
  cursor: pointer;
  transition: background-color 150ms ease, color 150ms ease;
}
.incident-filters button:hover { color: var(--ink); }
.incident-filters button[aria-pressed="true"] {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 640;
}
.incident-filters button span { font-size: 12px; opacity: 0.85; }
.alert-list { overflow: auto; flex: 1; min-height: 88px; padding: 6px; margin: 0; list-style: none; }
.alert-row {
  display: grid; grid-template-columns: 7px minmax(0, 1fr) max-content; align-items: start; gap: 8px; padding: 13px 10px;
  border-radius: 10px; margin-block: 2px; color: var(--ink);
}
.alert-row:hover { background: var(--surface-raised); }
.alert-row[aria-current] { background: var(--accent-soft); box-shadow: inset 3px 0 var(--accent); }
.alert-row strong { display: block; color: var(--ink); font-size: 14px; line-height: 1.4; font-weight: 620; }
.alert-row small { display: block; margin-top: 5px; color: var(--muted); font-size: 12px; }
.incident-dot { width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--status-warning); }
.alert-row .incident-dot { margin-top: 6px; }
.incident-dot.critical { background: var(--status-critical); }
.event-value { text-align: right; font-size: 13px; font-weight: 640; white-space: nowrap; }
.event-value small { display: inline; font-weight: 450; }
.event-value.critical, .event-trigger strong.critical { color: var(--status-critical); }
.event-value.warning, .event-trigger strong.warning { color: var(--status-warning); }
.incident-details { display: flex; flex-direction: column; padding: clamp(14px, 2vw, 26px); }
.event-head { display: flex; align-items: start; justify-content: space-between; gap: 10px 16px; flex-wrap: wrap; }
.event-status, .event-meta { display: flex; align-items: center; gap: 7px 10px; flex-wrap: wrap; color: var(--muted); font-size: 13.5px; }
.event-status { margin-bottom: 7px; }
.event-disposition { border-left: 1px solid var(--border-strong); padding-left: 10px; font-weight: 600; color: var(--ink); }
.event-disposition.investigating { color: var(--accent); }
.event-disposition.resolved { color: var(--muted); }
.event-trigger .within-limit { color: var(--status-normal); }
.event-trigger .still-breached { color: var(--status-critical); }
.event-trigger dd span { margin-left: 4px; font-size: 12px; }
.event-meta { margin: 6px 0 0; }
.event-severity { display: inline-flex; align-items: center; gap: 6px; font-weight: 640; color: var(--status-warning); }
.event-severity.critical { color: var(--status-critical); }
.event-head h2 { font-size: clamp(19px, 2.6vw, 29px); font-weight: 670; line-height: 1.25; }
.event-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.event-actions a, .event-actions button, .incident-back {
  display: inline-flex; align-items: center; gap: 6px; min-height: 34px; padding: 0 12px; border: 1px solid var(--border-strong); border-radius: var(--radius-control);
  background: var(--surface); color: var(--ink); font-size: 13px; font-weight: 560; box-shadow: var(--specular-card), 0 1px 2px rgba(20, 32, 46, 0.04);
  transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;
}
.event-actions button { cursor: pointer; }
.event-actions .linked-order { color: var(--accent); background: var(--accent-soft); font-weight: 650; }
.event-actions a:hover, .event-actions button:hover, .incident-back:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
.event-actions .analysis-action { color: #ffffff; border-color: transparent; background: var(--active-grad); box-shadow: var(--active-shadow); }
.event-actions .analysis-action:hover { color: #ffffff; opacity: 0.94; background: var(--active-grad); }
.event-trigger { display: flex; align-items: end; flex-wrap: wrap; gap: 10px 27px; margin: clamp(16px, 3vw, 29px) 0 12px; }
.event-trigger strong { display: block; font-weight: 670; font-size: clamp(34px, 5vw, 57px); line-height: 1.08; letter-spacing: -.045em; }
.event-trigger strong small { color: var(--muted); font-size: 15px; font-weight: 500; letter-spacing: 0; }
.trigger-reading-state { margin: 6px 0 1px; font-size: 14px; color: var(--muted); }
.event-label, .event-trigger dt { color: var(--muted); font-size: 13px; }
.event-trigger dl { display: flex; flex-wrap: wrap; gap: 10px 24px; margin: 0; padding-bottom: 2px; }
.event-trigger dd { margin: 3px 0 0; font-size: 13px; font-weight: 620; }
.event-chart {
  flex: 1; display: flex; flex-direction: column; min-height: 200px; margin-top: 7px; padding-top: 11px; border-top: 1px solid var(--border);
}
.event-coverage { font-size: 13px; line-height: 1.5; margin: 6px 0 0; color: var(--muted); }
.event-chart header { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; }
.event-chart header span { margin-right: auto; }
.event-chart header a, .copy-link { font: inherit; font-size: 13px; color: var(--accent); }
.copy-link { cursor: pointer; background: none; padding: 0; border: 0; }
.event-chart header a:hover, .copy-link:hover { text-decoration: underline; }
.event-chart h3, .event-note h3 { font-size: 13px; font-weight: 650; }
.event-chart header span { color: var(--muted); font-size: 13px; }
.event-chart .incident-plot { flex: 1; height: auto; min-height: 155px; }
.event-note { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: baseline; padding-top: 12px; border-top: 1px solid var(--border); }
.event-note h3 { flex: none; }
.event-note p { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.55; }
.incident-message { padding: 16px; color: var(--muted); font-size: 14px; }
.incident-message button { border: 0; background: none; color: var(--accent); cursor: pointer; margin-left: 8px; }
.incident-back { display: none; }
@media (max-width: 900px) {
  .incident-grid { display: flex; }
  .incident-list, .incident-details { width: 100%; }
  .alert-list { min-height: 110px; }
  .incident-list { border-right: 0; }
  .incident-details, .show-detail .incident-list { display: none; }
  .show-detail .incident-details { display: flex; }
  .incident-back { display: inline-flex; width: max-content; margin-bottom: 14px; cursor: pointer; }
  .event-trigger dl { gap: 12px; }
}
</style>
