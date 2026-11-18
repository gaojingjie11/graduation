<template>
  <header class="page-heading incidents-heading">
    <div><h1>告警中心</h1><p>从越限事件追踪采样，带着证据进入分析。</p></div>
    <div v-if="!listBusy && !listError" class="incident-counts" aria-label="授权范围内的告警数量">
      <span><i class="critical-dot" />严重 <strong>{{ alerts.filter(item => item.severity === 'critical').length }}</strong></span>
      <span><i class="warning-dot" />预警 <strong>{{ alerts.filter(item => item.severity === 'warning').length }}</strong></span>
    </div>
  </header>
  <div class="incident-views" role="group" aria-label="告警视图">
    <el-button :type="alertView === 'list' ? 'primary' : 'default'" size="small" :aria-pressed="alertView === 'list'" @click="alertView = 'list'">告警记录</el-button>
    <el-button :type="alertView === 'detail' ? 'primary' : 'default'" size="small" :aria-pressed="alertView === 'detail'" @click="alertView = 'detail'">事件详情</el-button>
  </div>
  <div class="incident-grid" :class="{ 'show-detail': alertView === 'detail' }">
    <section class="panel incidents-list-panel" v-loading="listBusy">
      <header class="panel-head">
        <div><h2 ref="listHeading" tabindex="-1">告警记录</h2><p class="muted">共 {{ filtered.length }} 条 · UTC+8</p></div>
        <div class="toolbar">
          <el-select v-model="severity" aria-label="筛选告警等级">
            <el-option label="全部等级" value="" />
            <el-option label="严重" value="critical" />
            <el-option label="预警" value="warning" />
          </el-select>
        </div>
      </header>
      <el-alert v-if="listError" :title="listError" type="error" :closable="false" class="error-box" show-icon />
      <el-button v-if="listError" @click="loadAlerts(true)">重新加载</el-button>
      <el-empty v-else-if="!listBusy && !filtered.length" description="当前范围内暂无告警" :image-size="90" />
      <ul v-else ref="listElement" class="alert-list">
        <li v-for="item in filtered" :key="item.id">
          <RouterLink :to="`/alerts/${item.id}`" class="alert-row" :class="[item.severity, { selected: item.id === effectiveID }]" @click="openDetail">
            <div class="row-heading"><strong>{{ item.title }}</strong><el-tag round size="small" :type="statusType[item.severity]">{{ statusText[item.severity] }}</el-tag></div>
            <p>{{ item.deviceName }} · <span class="mono">{{ item.id }}</span></p>
            <div class="row-foot"><small class="mono">{{ formatDate(item.occurredAt) }}</small><el-icon><ArrowRight /></el-icon></div>
          </RouterLink>
        </li>
      </ul>
    </section>
    <section class="panel incident-details-panel" v-loading="detailBusy">
      <header class="panel-head"><h2 ref="detailHeading" tabindex="-1">事件详情</h2><span v-if="detail" class="muted mono">{{ detail.id }}</span></header>
      <div class="incident-detail-scroll">
        <el-alert v-if="detailError" :title="detailError" type="error" :closable="false" class="error-box" show-icon />
        <el-button v-if="detailError" @click="retry++">重新加载详情</el-button>
        <el-empty v-else-if="!detail && !detailBusy" description="请从告警记录中选择事件" :image-size="90" />
        <template v-if="detail">
          <div class="detail-head">
            <el-tag round :type="statusType[detail.severity]">{{ statusText[detail.severity] }}</el-tag>
            <h3>{{ detail.title }}</h3>
            <p class="muted">{{ detail.deviceName }} · {{ formatDate(detail.occurredAt) }}（UTC+8）</p>
          </div>
          <div class="evidence" :class="detail.severity">
            <div><span>触发读数</span><strong class="mono">{{ formatValue(detail.value) }} <small>{{ detail.unit }}</small></strong></div>
            <div><span>{{ detail.direction === "above" ? "上限阈值" : "下限阈值" }}</span><strong class="mono">{{ formatValue(detail.threshold) }} <small>{{ detail.unit }}</small></strong></div>
          </div>
          <p class="muted action">{{ detail.action }}</p>
          <div v-if="timeline.length > 1" class="timeline">
            <h3>同车间事件时间线</h3>
            <ol>
              <li v-for="item in timeline" :key="item.id" :class="{ current: item.id === effectiveID }">
                <span class="mono">{{ formatTick(Date.parse(item.occurredAt)) }}</span>
                <RouterLink :to="`/alerts/${item.id}`" class="section-link" :aria-current="item.id === effectiveID ? 'page' : undefined">{{ item.title }}</RouterLink>
              </li>
            </ol>
          </div>
        </template>
      </div>
      <div v-if="detail" class="detail-actions">
        <RouterLink class="el-button el-button--primary" :to="{ path: '/dataCenter', query: { code: detail.deviceCode, alert: detail.id } }">
          <el-icon><DataLine /></el-icon><span>查看事发趋势</span>
        </RouterLink>
        <RouterLink class="el-button" :to="{ path: '/replay', query: { alert: detail.id } }">
          <el-icon><VideoPlay /></el-icon><span>回放事发时刻</span>
        </RouterLink>
        <RouterLink class="el-button" :to="{
          path: '/agent',
          query: {
            device: detail.deviceCode,
            draft: '1',
            prompt: `针对告警「${detail.title}」（${detail.deviceName} ${detail.deviceCode}，触发时刻 ${formatDate(detail.occurredAt)}，读数 ${formatValue(detail.value)} ${detail.unit}，阈值 ${formatValue(detail.threshold)} ${detail.unit}），分析异常变化过程、关联设备影响及逐项排查步骤。`,
          },
        }"><el-icon><ChatDotRound /></el-icon><span>AI 协同排查</span></RouterLink>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { ArrowRight, ChatDotRound, DataLine, VideoPlay } from "@element-plus/icons-vue";
import { computed, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { errorMessage, getAlert, getAlerts } from "../../api/thesis";
import type { Alert } from "../../api/thesis";
import { formatDate, formatTick, formatValue, statusText, statusType } from "./format";

const route = useRoute();
const alerts = ref<Alert[]>([]);
const detail = ref<Alert>();
const severity = ref("");
const listBusy = ref(false);
const detailBusy = ref(false);
const listError = ref("");
const detailError = ref("");
const retry = ref(0);
const selectedID = computed(() => typeof route.params.id === "string" ? route.params.id : "");
const alertView = ref<"list" | "detail">(selectedID.value ? "detail" : "list");
const listHeading = ref<HTMLHeadingElement>();
const detailHeading = ref<HTMLHeadingElement>();
const listElement = ref<HTMLUListElement>();
let lastOpenedRow: HTMLAnchorElement | undefined;

function openDetail(event: MouseEvent) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (event.currentTarget instanceof HTMLAnchorElement) lastOpenedRow = event.currentTarget;
  alertView.value = "detail";
}

watch(selectedID, (id) => { alertView.value = id ? "detail" : "list"; });
watch(alertView, (view) => {
  if (!window.matchMedia("(max-width: 1040px)").matches) return;
  if (view === "detail") {
    detailHeading.value?.focus();
    return;
  }
  const activeRow = listElement.value?.querySelector<HTMLAnchorElement>(".alert-row.selected");
  const target = lastOpenedRow?.isConnected ? lastOpenedRow : activeRow ?? listHeading.value;
  target?.focus();
}, { flush: "post" });
const filtered = computed(() => alerts.value.filter((item) => !severity.value || item.severity === severity.value));
const effectiveID = computed(() => selectedID.value || filtered.value[0]?.id || "");
const timeline = computed(() => [...alerts.value].sort((first, second) => Date.parse(first.occurredAt) - Date.parse(second.occurredAt)));

async function loadAlerts(force = false) {
  listBusy.value = true;
  listError.value = "";
  try { alerts.value = await getAlerts(force); } catch (cause) { listError.value = errorMessage(cause); }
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
    const result = await getAlert(id, controller.signal);
    if (!controller.signal.aborted) detail.value = result;
  } catch (cause) {
    if (!controller.signal.aborted) detailError.value = errorMessage(cause);
  } finally {
    if (!controller.signal.aborted) detailBusy.value = false;
  }
}, { immediate: true });
onMounted(loadAlerts);
</script>

<style scoped>
.page-heading { flex: none; margin-bottom: 16px; }
.incidents-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.incidents-heading h1 { margin: 0; font-size: clamp(23px, 2.2vw, 29px); line-height: 1.2; font-weight: 700; letter-spacing: -.035em; }
.incidents-heading p { margin-top: 4px; font-size: 12px; }
.incident-counts { display: flex; flex: none; gap: 16px; padding: 9px 13px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface); }
.incident-counts span { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; }
.incident-counts strong { margin-left: 3px; color: var(--ink); font-size: 15px; font-variant-numeric: tabular-nums; }
.incident-counts i { width: 6px; height: 6px; border-radius: 50%; }
.critical-dot { background: var(--el-color-danger); }
.warning-dot { background: var(--el-color-warning); }
.incident-views { display: none; }
.incident-grid { display: grid; grid-template-columns: minmax(280px, .8fr) minmax(0, 1.45fr); grid-template-rows: minmax(0, 1fr); gap: 0; flex: 1; min-height: 0; overflow: hidden; border: 1px solid var(--border); border-radius: 16px; background: var(--surface); }
.incident-grid > .panel { display: flex; flex-direction: column; min-height: 0; padding: 0; overflow: hidden; border: 0; border-radius: 0; box-shadow: none; }
.incident-grid .panel-head { flex: none; min-height: 65px; margin: 0; padding: 13px 18px; border-bottom: 1px solid var(--border); }
.panel-head h2 { font-size: 14px; }
.panel-head .muted { font-size: 11px; }
.incidents-list-panel .panel-head { background: var(--surface-raised); }
.incidents-list-panel .toolbar { width: 120px; }
.incident-grid > .incidents-list-panel { border-right: 1px solid var(--border); }
.alert-list { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; padding: 8px; margin: 0; list-style: none; }
.alert-list li + li { margin-top: 3px; }
.alert-row { display: block; border: 1px solid transparent; border-radius: 9px; padding: 12px; transition: background-color .15s, border-color .15s; }
.alert-row:hover { background: var(--surface-raised); }
.alert-row.selected { border-color: color-mix(in srgb, var(--accent) 25%, var(--border)); background: var(--accent-soft); }
.alert-row:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.row-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; font-size: 13px; line-height: 1.55; }
.row-heading strong { font-weight: 650; }
.row-heading .el-tag { flex: none; }
.alert-row p, .alert-row small { color: var(--muted); font-size: 11px; margin-top: 5px; line-height: 1.5; }
.row-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.row-foot .el-icon { color: var(--muted); font-size: 13px; }
.alert-row.selected .row-foot .el-icon { color: var(--accent); }
.incident-detail-scroll { flex: 1; min-height: 0; padding: 20px 22px; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.detail-head h3 { margin: 12px 0 8px; font-size: clamp(21px, 2.2vw, 28px); font-weight: 700; letter-spacing: -.025em; line-height: 1.3; }
.detail-head p { font-size: 12px; line-height: 1.6; }
.evidence { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; margin: 20px 0 16px; border: 1px solid var(--border); border-radius: 11px; overflow: hidden; }
.evidence div { min-width: 0; padding: 14px 16px; background: var(--surface-raised); }
.evidence div + div { border-left: 1px solid var(--border); }
.evidence span { display: block; color: var(--muted); font-size: 12px; }
.evidence strong { display: block; font-size: clamp(22px, 2.4vw, 32px); margin-top: 7px; font-weight: 650; }
.evidence.critical div:first-child strong { color: var(--el-color-danger); }
.evidence.warning div:first-child strong { color: var(--el-color-warning); }
.evidence small { font-size: 12px; font-weight: 500; }
.action { margin: 0; max-width: 55ch; font-size: 13px; line-height: 1.7; }
.detail-actions { display: flex; flex: none; flex-wrap: wrap; gap: 10px; padding: 14px 22px; border-top: 1px solid var(--border); background: var(--surface); }
.detail-actions .el-button { margin: 0; min-height: 36px; }
.detail-actions .el-icon { margin-right: 5px; }
.timeline { margin-top: 23px; border-top: 1px solid var(--border); padding-top: 18px; }
.timeline h3 { font-size: 13px; font-weight: 650; }
.timeline ol { list-style: none; margin: 12px 0 0; padding: 0; }
.timeline li { padding: 7px 9px; border-radius: 6px; display: flex; align-items: baseline; gap: 12px; font-size: 12px; color: var(--muted); }
.timeline li > span { flex: none; font-size: 11px; }
.timeline li.current { background: var(--accent-soft); color: var(--ink); font-weight: 650; }
.timeline .section-link { font-size: 12px; }
.incident-details-panel > .error-box, .incidents-list-panel > .error-box { margin: 12px; }
@media (max-width: 1040px) {
  .incident-views { display: flex; margin-bottom: 10px; }
  .incident-grid { grid-template-columns: minmax(0, 1fr); }
  .incident-grid > .incidents-list-panel { border-right: 0; }
  .incident-grid:not(.show-detail) .incident-details-panel,
  .incident-grid.show-detail .incidents-list-panel { display: none; }
}
@media (max-width: 600px) {
  .incidents-heading { align-items: flex-start; }
  .incidents-heading p { max-width: 24ch; }
  .incident-counts { gap: 8px; padding: 7px 8px; }
  .incident-counts span { gap: 4px; font-size: 11px; }
  .incident-counts strong { margin-left: 0; }
  .incident-counts i { display: none; }
  .incident-detail-scroll { padding: 15px; }
  .detail-actions { padding: 12px 15px; gap: 8px; }
  .detail-actions .el-button { flex: 1 1 auto; padding-inline: 10px; }
  .evidence div { padding: 12px; }
}
</style>
