<template>
  <section ref="opsPage" class="ops-page" aria-label="运维协同工作台" v-loading="loading" element-loading-text="正在读取协同记录" :aria-busy="loading">
    <header class="workspace-toolbar">
      <div class="workspace-tabs" role="group" aria-label="运维协同模块">
        <button
          v-for="item in navTabs"
          :key="item.key"
          type="button"
          :aria-pressed="tab === item.key"
          @click="switchTab(item.key)"
        >
          <span>{{ item.label }}</span>
          <em class="mono">{{ item.badge }}</em>
        </button>
      </div>

      <div class="ops-toolbar">
        <el-input
          v-model.trim="keyword"
          clearable
          class="ops-search"
          :placeholder="searchPlaceholder"
          aria-label="搜索协同记录"
        >
          <template #prefix>
            <el-icon><Search /></el-icon>
          </template>
        </el-input>

        <el-select
          v-if="tab === 'workorders'"
          v-model="workorderFilter"
          class="ops-filter"
          aria-label="筛选工单状态"
        >
          <el-option value="all" label="全部状态" />
          <el-option value="open" label="待处理" />
          <el-option value="in_progress" label="处理中" />
          <el-option value="closed" label="已完成" />
        </el-select>

        <el-select
          v-else-if="tab === 'notices'"
          v-model="noticeFilter"
          class="ops-filter"
          aria-label="筛选通报级别"
        >
          <el-option value="all" label="全部级别" />
          <el-option value="important" label="重要" />
          <el-option value="warning" label="提醒" />
          <el-option value="info" label="通知" />
        </el-select>

        <el-select
          v-else
          v-model="requestFilter"
          class="ops-filter"
          aria-label="筛选审批状态"
        >
          <el-option value="all" label="全部申请" />
          <el-option value="pending" label="待审批" />
          <el-option value="approved" label="已通过" />
          <el-option value="rejected" label="已拒绝" />
        </el-select>

        <button type="button" class="sys-btn" :disabled="loading" @click="loadAll">
          <el-icon><Refresh /></el-icon>
          <span>刷新</span>
        </button>

        <button v-if="canCreateCurrent" type="button" class="sys-btn primary" @click="openCreator">
          <el-icon><Plus /></el-icon>
          <span>{{ createButtonLabel }}</span>
        </button>
      </div>
    </header>

    <div v-if="error" class="surface-sheet ops-error" role="alert">
      <span>{{ error }}</span>
      <button type="button" class="sys-btn" @click="loadAll">重试</button>
    </div>

    <div v-else class="ops-body">
      <p v-if="tab !== 'workorders'" class="ops-guide">{{ tabGuide }}</p>

      <!-- ==================== TAB 1: WORKORDERS ==================== -->
      <div v-if="tab === 'workorders'" class="surface-sheet">
        <WorkspaceState v-if="!loading && !filteredWorkorders.length" :filtered="hasFilters" @action="clearFilters"
          :title="hasFilters ? '没有匹配的检修工单' : '暂无检修工单'" />
        <div v-else class="card-stream">
          <article v-for="item in filteredWorkorders" :key="item.id" class="ops-card workorder-card">
            <div class="workorder-row">
              <div class="ops-card-main">
                <div class="workorder-heading">
                  <span class="pill state" :class="item.status || 'open'">{{ statusLabels[item.status || "open"] }}</span>
                  <h3 class="ops-card-title">{{ item.title }}</h3>
                </div>
                <div class="ops-card-meta workorder-meta">
                  <span class="mono">{{ item.id }}</span>
                  <span v-if="item.deviceCode">{{ deviceLabel(item.deviceCode) }}</span>
                  <span v-if="(item.status === 'open' || item.status === 'in_progress') && (item.priority === 'urgent' || item.priority === 'high')"
                    class="order-priority" :class="item.priority">{{ priorityLabels[item.priority] }}优先级</span>
                </div>
              </div>
              <div class="ops-card-actions">
                <button type="button" class="sys-btn order-detail-btn"
                  :aria-expanded="expandedOrder === item.id"
                  :aria-controls="expandedOrder === item.id ? 'order-detail-' + item.id : undefined"
                  @click="expandedOrder = expandedOrder === item.id ? '' : item.id">
                  {{ expandedOrder === item.id ? "收起详情" : "查看详情" }}
                  <el-icon aria-hidden="true"><ArrowDown /></el-icon>
                </button>
                <template v-if="item.deviceCode && canManageDeviceWorkorder(item.deviceCode)">
                  <button v-for="next in nextWorkorderTransitions(item.status || 'open')" :key="next.status"
                    type="button" class="sys-btn" :class="{ primary: next.primary }"
                    :disabled="actingId === item.id" @click="transitionWorkorder(item, next.status)">
                    {{ next.label }}
                  </button>
                </template>
              </div>
            </div>
            <section v-if="expandedOrder === item.id" :id="'order-detail-' + item.id" class="workorder-detail" aria-label="检修工单详情">
              <dl class="workorder-facts">
                <div><dt>优先级</dt><dd>{{ priorityLabels[item.priority || "medium"] }}</dd></div>
                <div v-if="item.deviceCode"><dt>设备</dt><dd>
                  <RouterLink :to="`/device/${encodeURIComponent(item.deviceCode)}`" class="meta-link">{{ deviceLabel(item.deviceCode) }}</RouterLink>
                </dd></div>
                <div v-if="item.groupId"><dt>负责组</dt><dd>{{ groupLabel(item.groupId, item.groupName) }}</dd></div>
                <div v-if="item.createdBy"><dt>发起人</dt><dd>{{ item.createdBy }}</dd></div>
                <div v-if="item.updatedAt || item.createdAt"><dt>更新时间</dt><dd>
                  <time class="mono">{{ formatTime(item.updatedAt || item.createdAt) }}</time>
                </dd></div>
                <div v-if="item.alertId && visibleAlertStates.has(item.alertId)"><dt>关联告警</dt><dd>
                  <RouterLink :to="`/alerts/${encodeURIComponent(item.alertId)}`" class="meta-link mono">
                    {{ item.alertId }} · {{ visibleAlertStates.get(item.alertId) }}
                  </RouterLink>
                </dd></div>
              </dl>
              <div v-if="item.summary">
                <h4>工单说明</h4>
                <p class="ops-card-summary">{{ item.summary }}</p>
              </div>
              <div v-if="item.checklist?.length">
                <h4>核查清单 <span class="mono">{{ item.checklist.length }} 项</span></h4>
                <ol class="checklist-row" aria-label="核查清单">
                  <li v-for="(step, index) in item.checklist" :key="index">{{ step }}</li>
                </ol>
              </div>
              <div v-if="item.completionNote">
                <h4>处理结果</h4>
                <p class="ops-card-summary">{{ item.completionNote }}</p>
              </div>
              <RouterLink v-if="item.deviceCode && analyzableOrders.has(item.deviceCode)" class="meta-link order-analysis-link"
                :to="{ path: '/agent', query: { device: item.deviceCode, draft: '1', origin: 'order',
                  ctxLabel: item.deviceCode + ' · ' + item.id, ctxSpec: '设备 ' + item.deviceCode + '，检修工单编号 ' + item.id,
                  prompt: '查一下这张工单的处理状态和已有处理记录。' } }">AI 分析<el-icon aria-hidden="true"><ArrowRight /></el-icon></RouterLink>
            </section>
          </article>
        </div>
      </div>

      <!-- ==================== TAB 2: SHIFT NOTICES ==================== -->
      <div v-else-if="tab === 'notices'" class="surface-sheet">
        <WorkspaceState v-if="!loading && !filteredNotices.length" :filtered="hasFilters" @action="clearFilters"
          :title="hasFilters ? '没有匹配的班次通报' : '暂无班次通报'" />
        <div v-else class="card-stream">
          <article v-for="item in filteredNotices" :key="item.id" class="ops-card">
            <div class="ops-card-main">
              <div class="ops-card-head">
                <span class="pill severity" :class="item.severity || 'info'">
                  {{ severityLabels[item.severity || "info"] }}
                </span>
                <strong class="ops-card-title">{{ item.title }}</strong>
                <span class="pill scope-pill">
                  {{ item.groupId ? groupLabel(item.groupId, item.groupName) : "全车间" }}
                </span>
              </div>
              <p class="ops-card-summary">{{ item.content }}</p>
              <div class="ops-card-meta">
                <span v-if="item.author">发布人 {{ item.author }}</span>
                <time v-if="item.createdAt" class="mono">{{ formatTime(item.createdAt) }}</time>
              </div>
            </div>
          </article>
        </div>
      </div>

      <!-- ==================== TAB 3: ACCESS COLLABORATION REQUESTS ==================== -->
      <div v-else class="surface-sheet">
        <WorkspaceState v-if="!loading && !filteredRequests.length" :filtered="hasFilters" @action="clearFilters"
          :title="hasFilters ? '没有匹配的协查申请' : '暂无协查申请'" />
        <div v-else class="card-stream">
          <article v-for="item in filteredRequests" :key="item.id" class="ops-card">
            <div class="ops-card-main">
              <div class="ops-card-head">
                <span class="pill state" :class="item.status || 'pending'">
                  {{ requestStateLabels[item.status || "pending"] }}
                </span>
                <strong class="ops-card-title">
                  {{ item.requester }} 申请「{{ roleLabel(item.roleId || "", item.roleName) }}」
                </strong>
                <span class="pill scope-pill">
                  {{
                    item.deviceCode
                      ? deviceLabel(item.deviceCode)
                      : item.groupId
                        ? groupLabel(item.groupId, item.groupName)
                        : "设备范围"
                  }}
                </span>
                <span class="mono ops-id">#{{ item.id }}</span>
              </div>
              <p class="ops-card-summary">{{ item.reason }}</p>
              <div class="ops-card-meta">
                <time v-if="item.createdAt" class="mono">申请时间 {{ formatTime(item.createdAt) }}</time>
                <span v-if="item.reviewedBy">审批人 {{ item.reviewedBy }}</span>
                <time v-if="item.reviewedAt" class="mono">审批时间 {{ formatTime(item.reviewedAt) }}</time>
              </div>
            </div>

            <div v-if="isAdmin && item.status === 'pending'" class="ops-card-actions">
              <button
                type="button"
                class="sys-btn"
                :disabled="actingId === item.id"
                @click="handleReview(item.id, 'rejected')"
              >
                驳回
              </button>
              <button
                type="button"
                class="sys-btn primary"
                :disabled="actingId === item.id"
                @click="handleReview(item.id, 'approved')"
              >
                批准授权
              </button>
            </div>
          </article>
        </div>
      </div>
    </div>

    <!-- ==================== DRAWER CREATOR ==================== -->
    <el-drawer
      v-model="drawerOpen"
      :title="drawerTitle"
      size="min(520px, 100vw)"
      :close-on-click-modal="false"
      :close-on-press-escape="!submitting"
      :show-close="!submitting"
      append-to-body
    >
      <form id="ops-creator" class="creator-form" :aria-busy="submitting" @submit.prevent="submitForm">

        <template v-if="tab === 'workorders'">
          <label class="field-block">
            <span>目标设备</span>
            <el-select v-model="workorderForm.deviceCode" placeholder="选择具备派单权限的设备">
              <el-option
                v-for="dev in manageableDevices"
                :key="dev.code"
                :value="dev.code"
                :label="`${dev.name} (${dev.code})`"
              />
            </el-select>
          </label>

          <label class="field-block">
            <span>优先级</span>
            <el-select v-model="workorderForm.priority">
              <el-option value="urgent" label="紧急（立即停机或联锁核查）" />
              <el-option value="high" label="高（当班优先处理）" />
              <el-option value="medium" label="中（计划内检修）" />
              <el-option value="low" label="低（常规跟踪观察）" />
            </el-select>
          </label>

          <label v-if="deviceAlerts.length" class="field-block">
            <span>关联越限告警（可选）</span>
            <el-select v-model="workorderForm.alertId" clearable placeholder="不关联具体告警">
              <el-option
                v-for="al in deviceAlerts"
                :key="al.id"
                :value="al.id"
                :label="`${al.title} (${al.id})`"
              />
            </el-select>
          </label>

          <div v-if="linkedOrder" class="linked-order-note" role="status">
            <span>该告警已关联工单 <strong>{{ linkedOrder.id }}</strong> · {{ statusLabels[linkedOrder.status || "open"] }}</span>
            <button type="button" class="link-btn" @click="showLinkedOrder(linkedOrder.id)">查看已有工单</button>
          </div>
          <label class="field-block">
            <span>工单标题</span>
            <el-input v-model.trim="workorderForm.title" maxlength="100" placeholder="例如：核查 1 号加热炉烟道挡板执行器反馈" />
          </label>

          <label class="field-block">
            <span>故障现象与检修要求</span>
            <el-input
              v-model.trim="workorderForm.summary"
              type="textarea"
              :rows="4"
              maxlength="800"
              placeholder="详细描述异常时间窗、观测指标表现与现场检修要求…"
            />
          </label>

          <label class="field-block">
            <span class="checklist-label">现场核查步骤（可选）
              <small :class="{ 'over-limit': checklist.length > maxSteps }">每行一条 · {{ checklist.length }} / {{ maxSteps }}</small>
            </span>
            <small v-if="checklist.length > maxSteps" class="over-limit" role="alert">
              请合并或删减 {{ checklist.length - maxSteps }} 条后再提交。
            </small>
            <el-input
              v-model="workorderForm.checklistText"
              :aria-invalid="checklist.length > maxSteps"
              type="textarea"
              :rows="4"
              placeholder="检查步进梁水封槽液位&#10;复核热电偶接线盒冷端补偿"
            />
          </label>
        </template>

        <template v-else-if="tab === 'notices'">
          <label class="field-block">
            <span>发布范围</span>
            <el-select v-model="noticeForm.scopeKey" placeholder="选择通报覆盖班组">
              <el-option v-if="isAdmin" value="all" label="全车间（所有班组可见）" />
              <el-option
                v-for="grp in manageableGroups"
                :key="grp.id"
                :value="`group:${grp.id}`"
                :label="`设备组 · ${grp.name}`"
              />
            </el-select>
          </label>

          <label class="field-block">
            <span>通报级别</span>
            <el-select v-model="noticeForm.severity">
              <el-option value="important" label="重要（重点工艺与联锁事项）" />
              <el-option value="warning" label="提醒（参数波动关注）" />
              <el-option value="info" label="通知（常规交接班记录）" />
            </el-select>
          </label>

          <label class="field-block">
            <span>通报标题</span>
            <el-input v-model.trim="noticeForm.title" maxlength="100" placeholder="例如：夜班加热炉与引风机联锁点检提醒" />
          </label>

          <label class="field-block">
            <span>通报正文</span>
            <el-input
              v-model.trim="noticeForm.content"
              type="textarea"
              :rows="5"
              maxlength="1200"
              placeholder="填写当班运行工况、待跟进风险点与下班次注意事项…"
            />
          </label>
        </template>

        <template v-else>
          <div class="field-block">
            <span>申请粒度</span>
            <div class="admin-switch full-width" role="group" aria-label="选择申请粒度">
              <button
                type="button"
                :aria-pressed="requestForm.targetKind === 'group'"
                @click="requestForm.targetKind = 'group'"
              >
                按设备组申请
              </button>
              <button
                type="button"
                :aria-pressed="requestForm.targetKind === 'device'"
                @click="requestForm.targetKind = 'device'"
              >
                按单台设备申请
              </button>
            </div>
          </div>

          <label v-if="requestForm.targetKind === 'group'" class="field-block">
            <span>目标设备组</span>
            <el-select v-model="requestForm.groupId" placeholder="选择要协查的设备组">
              <el-option
                v-for="grp in availableRequestGroups"
                :key="grp.id"
                :value="grp.id"
                :label="grp.name"
              />
            </el-select>
          </label>

          <label v-else class="field-block">
            <span>目标单机设备</span>
            <el-select v-model="requestForm.deviceCode" placeholder="选择要协查的具体设备">
              <el-option
                v-for="dev in requestOptions?.devices ?? []"
                :key="dev.code"
                :value="dev.code"
                :label="`${dev.name} (${dev.code}) · ${dev.area}`"
              />
            </el-select>
          </label>

          <label class="field-block">
            <span>申请角色</span>
            <el-select v-model="requestForm.roleId" placeholder="选择需要授予的角色">
              <el-option
                v-for="role in availableRequestRoles"
                :key="role.id"
                :value="role.id"
                :label="role.name"
              />
            </el-select>
          </label>

          <label class="field-block">
            <span>协查原因与排查场景</span>
            <el-input
              v-model.trim="requestForm.reason"
              type="textarea"
              :rows="4"
              maxlength="800"
              placeholder="说明跨组或单机协查原因，例如：排查 1 号加热炉温升与烟气引风机转速耦合异常，需临时读取烟气组采样与联锁规程…"
            />
          </label>
        </template>

      </form>
      <template #footer>
        <p v-if="formError" role="alert" class="drawer-feedback">{{ formError }}</p>
        <footer class="drawer-actions">
          <button type="button" class="sys-btn" :disabled="submitting" @click="drawerOpen = false">取消</button>
          <button type="submit" form="ops-creator" class="sys-btn primary"
            :disabled="submitting || (tab === 'workorders' && checklist.length > maxSteps)">
            {{ submitting ? "提交中…" : submitLabel }}
          </button>
        </footer>
      </template>
    </el-drawer>
  </section>
</template>

<script setup lang="ts">
import { canReadOrders } from "./agentSuggestions";
import { usePageReturn } from "./usePageReturn";
import WorkspaceState from "./WorkspaceState.vue";
import { ElMessage, ElMessageBox } from "element-plus";
import "element-plus/es/components/message-box/style/css";
import "element-plus/es/components/message/style/css";
import { ArrowDown, ArrowRight, Plus, Refresh, Search } from "@element-plus/icons-vue";
import { computed, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  activeSession,
  deviceAllows,
  errorMessage,
  getAlerts,
  getDevices,
  getSession,
  hasPermission,
  permission,
  type Alert,
  type Device,
} from "../../api/thesis";
import {
  createWorkorder,
  getAccessRequestOptions,
  getBusinessRecords,
  publishNotice,
  reviewAccessRequest,
  submitAccessRequest,
  updateWorkorderStatus,
  type AccessRequestOptions,
  type BusinessRecord,
  type NoticeSeverity,
  type WorkorderPriority,
  type WorkorderStatus,
} from "../../api/thesis/actions";
import { alertState } from "./format";
import { deviceLabel, groupLabel, roleLabel } from "./displayLabels";

type OpsTab = "workorders" | "notices" | "requests";

const route = useRoute();
const router = useRouter();

function parseTab(raw: unknown): OpsTab {
  if (raw === "notices" || raw === "requests") return raw;
  return "workorders";
}

const tab = ref<OpsTab>(parseTab(route.query.tab));
const loading = ref(false);
const error = ref("");
const keyword = ref(typeof route.query.q === "string" ? route.query.q : "");
const workorderFilter = ref<"all" | WorkorderStatus>("all");
const noticeFilter = ref<"all" | NoticeSeverity>("all");
const requestFilter = ref<"all" | "pending" | "approved" | "rejected">("all");

const expandedOrder = ref("");
const opsPage = ref<HTMLElement>();
const previousList = usePageReturn(() => ({
  keyword: keyword.value, orders: workorderFilter.value, notices: noticeFilter.value,
  requests: requestFilter.value, top: opsPage.value?.scrollTop ?? 0,
  expanded: expandedOrder.value,
}));
if (previousList) {
  keyword.value = previousList.keyword;
  workorderFilter.value = previousList.orders;
  noticeFilter.value = previousList.notices;
  requestFilter.value = previousList.requests;
  expandedOrder.value = previousList.expanded;
  const stop = watch(loading, busy => {
    if (busy || error.value || !opsPage.value) return;
    opsPage.value.scrollTop = previousList.top;
    stop();
  }, { flush: "post" });
}
const filters = { workorders: workorderFilter, notices: noticeFilter, requests: requestFilter };
const hasFilters = computed(() => !!keyword.value || filters[tab.value].value !== "all");
function clearFilters() {
  keyword.value = "";
  filters[tab.value].value = "all";
  if (route.query.q) void router.replace({ query: { ...route.query, q: undefined } });
}

const workorders = ref<BusinessRecord[]>([]);
const notices = ref<BusinessRecord[]>([]);
const requests = ref<BusinessRecord[]>([]);
const devices = ref<Device[]>([]);
const alerts = ref<Alert[]>([]);
const requestOptions = ref<AccessRequestOptions>();
const actingId = ref("");

const drawerOpen = ref(false);
const submitting = ref(false);
const formError = ref("");

const workorderForm = reactive({
  deviceCode: "",
  priority: "high" as WorkorderPriority,
  alertId: "",
  title: "",
  summary: "",
  checklistText: "",
});

const maxSteps = 12;
const checklist = computed(() => workorderForm.checklistText.split("\n").map(line => line.trim()).filter(Boolean));
watch(() => workorderForm.deviceCode, () => {
  // Clear the old link before a deep link can supply its own alert.
  workorderForm.alertId = "";
}, { flush: "sync" });

const noticeForm = reactive({
  scopeKey: "",
  severity: "info" as NoticeSeverity,
  title: "",
  content: "",
});

const requestForm = reactive({
  targetKind: "group" as "group" | "device",
  groupId: "",
  deviceCode: "",
  roleId: "",
  reason: "",
});

const priorityLabels: Record<string, string> = { urgent: "紧急", high: "高", medium: "中", low: "低" };
const statusLabels: Record<string, string> = { open: "待处理", in_progress: "处理中", resolved: "已完成", closed: "已完成" };
const severityLabels: Record<string, string> = { important: "重要", warning: "提醒", info: "通知" };
const requestStateLabels: Record<string, string> = { pending: "待审批", approved: "已通过", rejected: "已拒绝" };

const timeFmt = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
function formatTime(value?: string): string {
  if (!value) return "";
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? timeFmt.format(ms) : "";
}

const granular = computed(() => activeSession.value?.granularAccess === true);
const canReadWorkorders = computed(() => !granular.value || hasPermission(permission.workorderRead) || hasPermission(permission.workorders));
const canReadNotices = computed(() => !granular.value || hasPermission(permission.noticeRead) || hasPermission(permission.noticePublish) || isAdmin.value);
const canRequest = computed(() => !granular.value || hasPermission(permission.accessRequest) || isAdmin.value);
const isAdmin = computed(() => hasPermission(permission.manage));
const analyzableOrders = computed(() => new Set(devices.value
  .filter(d => deviceAllows(d, permission.analysis) && canReadOrders(d)).map(d => d.code)));
const manageableDevices = computed(() =>
  devices.value.filter((d) => deviceAllows(d, permission.workorders)),
);
const manageableGroups = computed(() => {
  const seen = new Map<string, string>();
  for (const dev of devices.value.filter((device) => deviceAllows(device, granular.value ? permission.noticePublish : permission.workorders))) {
    if (dev.group?.id && !seen.has(dev.group.id)) {
      seen.set(dev.group.id, dev.group.name);
    }
  }
  for (const row of requestOptions.value?.groupRoles ?? []) {
    if (isAdmin.value && !seen.has(row.groupId)) {
      seen.set(row.groupId, row.groupName);
    }
  }
  return [...seen.entries()].map(([id, name]) => ({ id, name }));
});

const availableRequestGroups = computed(() => {
  const seen = new Map<string, string>();
  for (const item of requestOptions.value?.groupRoles ?? []) {
    if (!seen.has(item.groupId)) seen.set(item.groupId, item.groupName);
  }
  return [...seen.entries()].map(([id, name]) => ({ id, name }));
});

const availableRequestRoles = computed(() => {
  const seen = new Map<string, string>();
  for (const item of requestOptions.value?.groupRoles ?? []) {
    if (!seen.has(item.roleId)) seen.set(item.roleId, item.roleName);
  }
  return [...seen.entries()].map(([id, name]) => ({ id, name }));
});

const visibleAlertStates = computed(() => new Map(alerts.value.map(alert => [alert.id, alertState(alert)])));
const deviceAlerts = computed(() =>
  alerts.value.filter((a) => a.deviceCode === workorderForm.deviceCode),
);
const linkedOrder = computed(() => {
  const alert = deviceAlerts.value.find(a => a.id === workorderForm.alertId);
  if (!alert || !canReadWorkorders.value) return;
  const matches = workorders.value.filter(w => w.deviceCode === alert.deviceCode && w.alertId === alert.id);
  return matches.find(w => w.status === "open" || w.status === "in_progress")
    ?? matches.find(w => w.id === alert.workorderId) ?? matches[0];
});
function showLinkedOrder(id: string) {
  drawerOpen.value = false;
  workorderFilter.value = "all";
  keyword.value = id;
  void router.replace({ path: "/operations", query: { tab: "workorders", q: id } });
}

const pendingRequestCount = computed(() => requests.value.filter((r) => r.status === "pending").length);
const navTabs = computed(() => [
  { key: "workorders" as const, label: "检修工单", badge: workorders.value.length, available: canReadWorkorders.value },
  { key: "notices" as const, label: "班次通报", badge: notices.value.length, available: canReadNotices.value },
  {
    key: "requests" as const,
    label: "协查申请",
    available: canRequest.value,
    badge: pendingRequestCount.value > 0 ? `${pendingRequestCount.value} 待办` : requests.value.length,
  },
].filter((item) => item.available));

watch([tab, navTabs], () => {
  if (!navTabs.value.some((item) => item.key === tab.value) && navTabs.value[0]) switchTab(navTabs.value[0].key);
}, { immediate: true });

const canCreateCurrent = computed(() => {
  if (tab.value === "workorders") return manageableDevices.value.length > 0;
  if (tab.value === "notices") return isAdmin.value || manageableGroups.value.length > 0;
  return true;
});

const createButtonLabel = computed(() => {
  if (tab.value === "workorders") return "新建检修工单";
  if (tab.value === "notices") return "发布班次通报";
  return "发起协查申请";
});

const drawerTitle = computed(() => createButtonLabel.value);
const submitLabel = computed(() => ({
  workorders: "创建工单", notices: "发布通报", requests: "提交申请",
})[tab.value]);

const searchPlaceholder = computed(() => {
  if (tab.value === "workorders") return "工单号、告警号、设备或标题";
  if (tab.value === "notices") return "搜索通报标题、正文或发布人…";
  return "搜索申请人、角色、设备组或原因…";
});

const tabGuide = computed(() => {
  if (tab.value === "notices") {
    return "组内通报仅对有该组设备查看权限的成员可见。全车间通报对全员可见。";
  }
  return "可按设备组或单台设备申请协查权限，管理员批准后生效。";
});

function matchesKeyword(parts: Array<string | undefined>): boolean {
  const kw = keyword.value.trim().toLowerCase();
  if (!kw) return true;
  return parts.some((part) => part?.toLowerCase().includes(kw));
}

const filteredWorkorders = computed(() =>
  workorders.value.filter((item) => {
    if (workorderFilter.value !== "all" && item.status !== workorderFilter.value) return false;
    return matchesKeyword([item.id, item.alertId && visibleAlertStates.value.has(item.alertId) ? item.alertId : undefined, item.title, item.summary, item.deviceCode, deviceLabel(item.deviceCode || ""), item.groupName]);
  }).sort((a, b) => Number(a.status === "closed") - Number(b.status === "closed")),
);

const filteredNotices = computed(() =>
  notices.value.filter((item) => {
    if (noticeFilter.value !== "all" && item.severity !== noticeFilter.value) return false;
    return matchesKeyword([item.title, item.content, item.author, item.groupName]);
  }),
);

const filteredRequests = computed(() =>
  requests.value.filter((item) => {
    if (requestFilter.value !== "all" && item.status !== requestFilter.value) return false;
    return matchesKeyword([
      item.id,
      item.requester,
      item.roleName,
      item.groupName,
      item.deviceCode,
      deviceLabel(item.deviceCode || ""),
      item.reason,
    ]);
  }),
);

function canManageDeviceWorkorder(code: string): boolean {
  const found = devices.value.find((d) => d.code === code);
  return found ? deviceAllows(found, permission.workorders) : false;
}

function nextWorkorderTransitions(status: string): Array<{ status: WorkorderStatus; label: string; primary?: boolean }> {
  if (status === "open") return [{ status: "in_progress", label: "开始处理", primary: true }];
  if (status === "in_progress") return [{ status: "closed", label: "完成工单", primary: true }];
  return [];
}

function switchTab(next: OpsTab) {
  if (tab.value === next) return;
  tab.value = next;
  keyword.value = "";
  if (route.query.tab !== next) {
    void router.replace({ path: "/operations", query: { ...route.query, tab: next, q: undefined } });
  }
}

watch(
  () => route.query.tab,
  (next) => {
    const parsed = parseTab(next);
    if (parsed !== tab.value) tab.value = parsed;
  },
);

watch(
  () => route.query.q,
  (next) => {
    keyword.value = typeof next === "string" ? next : "";
  },
);

function applyRouteCreateIntent() {
  if (route.query.create !== "1") return;
  if (tab.value === "workorders" && manageableDevices.value.length > 0) {
    openCreator();
    const deviceParam = typeof route.query.device === "string" ? route.query.device : "";
    const alertParam = typeof route.query.alert === "string" ? route.query.alert : "";
    const titleParam = typeof route.query.title === "string" ? route.query.title.trim() : "";
    if (deviceParam && manageableDevices.value.some((d) => d.code === deviceParam)) {
      workorderForm.deviceCode = deviceParam;
    }
    if (alertParam) {
      const matchedAlert = alerts.value.find((a) => a.id === alertParam && a.deviceCode === workorderForm.deviceCode);
      if (matchedAlert) {
        workorderForm.alertId = matchedAlert.id;
        workorderForm.priority = matchedAlert.severity === "critical" ? "urgent" : "high";
        workorderForm.summary = `响应越限告警「${matchedAlert.title}」（${matchedAlert.id}），请现场核查设备工况：${matchedAlert.action}`;
      }
    }
    if (titleParam) {
      workorderForm.title = `排查处理：${titleParam}`.slice(0, 100);
    }
  }
  const cleaned: Record<string, string> = { tab: tab.value };
  if (typeof route.query.q === "string" && route.query.q) cleaned.q = route.query.q;
  void router.replace({ path: "/operations", query: cleaned });
}

async function loadAll() {
  loading.value = true;
  error.value = "";
  try {
    const [woList, noticeList, reqList, opts, devList, alertList] = await Promise.all([
      canReadWorkorders.value ? getBusinessRecords("workorders") : [],
      canReadNotices.value ? getBusinessRecords("notices") : [],
      canRequest.value ? getBusinessRecords("access-requests") : [],
      canRequest.value || isAdmin.value ? getAccessRequestOptions() : undefined,
      hasPermission(permission.assets) ? getDevices(true).catch(() => [] as Device[]) : Promise.resolve([] as Device[]),
      hasPermission(permission.alarms) ? getAlerts(true).catch(() => [] as Alert[]) : Promise.resolve([] as Alert[]),
    ]);
    workorders.value = woList;
    notices.value = noticeList;
    requests.value = reqList;
    requestOptions.value = opts;
    devices.value = devList;
    alerts.value = alertList;
    applyRouteCreateIntent();
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    loading.value = false;
  }
}

function openCreator() {
  formError.value = "";
  if (tab.value === "workorders") {
    workorderForm.deviceCode = manageableDevices.value[0]?.code ?? "";
    workorderForm.priority = "high";
    workorderForm.alertId = "";
    workorderForm.title = "";
    workorderForm.summary = "";
    workorderForm.checklistText = "";
  } else if (tab.value === "notices") {
    noticeForm.scopeKey = isAdmin.value
      ? "all"
      : manageableGroups.value[0]
        ? `group:${manageableGroups.value[0].id}`
        : "";
    noticeForm.severity = "info";
    noticeForm.title = "";
    noticeForm.content = "";
  } else {
    requestForm.targetKind = "group";
    requestForm.groupId = availableRequestGroups.value[0]?.id ?? "";
    requestForm.deviceCode = requestOptions.value?.devices[0]?.code ?? "";
    requestForm.roleId = availableRequestRoles.value[0]?.id ?? "";
    requestForm.reason = "";
  }
  drawerOpen.value = true;
}

async function submitForm() {
  if (submitting.value) return;
  formError.value = "";
  submitting.value = true;
  try {
    if (tab.value === "workorders") {
      if (!workorderForm.deviceCode || !workorderForm.title || !workorderForm.summary) {
        formError.value = "请选择目标设备并填写工单标题与检修要求";
        return;
      }
      if (checklist.value.length > maxSteps) return;
      if (workorderForm.alertId && !deviceAlerts.value.some(item => item.id === workorderForm.alertId)) {
        formError.value = "关联告警已不可用，请重新选择设备或告警。";
        return;
      }
      await createWorkorder({
        deviceCode: workorderForm.deviceCode,
        ...(workorderForm.alertId ? { alertId: workorderForm.alertId } : {}),
        title: workorderForm.title,
        summary: workorderForm.summary,
        priority: workorderForm.priority,
        ...(checklist.value.length ? { checklist: checklist.value } : {}),
      });
      ElMessage.success("检修工单已创建");
    } else if (tab.value === "notices") {
      if (!noticeForm.scopeKey || !noticeForm.title || !noticeForm.content) {
        formError.value = "请选择发布范围并填写通报标题与正文";
        return;
      }
      const groupId = noticeForm.scopeKey.startsWith("group:") ? noticeForm.scopeKey.slice(6) : undefined;
      await publishNotice({
        ...(groupId ? { groupId } : {}),
        title: noticeForm.title,
        content: noticeForm.content,
        severity: noticeForm.severity,
      });
      ElMessage.success("班次通报已发布");
    } else {
      const target =
        requestForm.targetKind === "group"
          ? { groupId: requestForm.groupId }
          : { deviceCode: requestForm.deviceCode };
      if ((!target.groupId && !target.deviceCode) || !requestForm.roleId || !requestForm.reason) {
        formError.value = "请选择申请目标、角色并填写协查原因";
        return;
      }
      await submitAccessRequest({
        ...target,
        roleId: requestForm.roleId,
        reason: requestForm.reason,
      });
      ElMessage.success("协查权限申请已提交，等待管理员审批");
    }
    drawerOpen.value = false;
    window.dispatchEvent(new Event("thesis-business-updated"));
    await loadAll();
  } catch (cause) {
    formError.value = errorMessage(cause);
  } finally {
    submitting.value = false;
  }
}

async function transitionWorkorder(item: BusinessRecord, nextStatus: WorkorderStatus) {
  if (!item.deviceCode || actingId.value) return;
  actingId.value = item.id;
  try {
    let note: string | undefined;
    if (nextStatus === "closed") {
      const { value } = await ElMessageBox.prompt("请简要填写处理结果。", "完成工单", {
        confirmButtonText: "确认完成",
        cancelButtonText: "取消",
        inputType: "textarea",
        inputPlaceholder: "例如：已核查现场执行器与传感器反馈并复位，运行参数恢复正常",
        inputValidator: (value: string) => {
          if (!value?.trim()) return "请填写处理结果";
          return new TextEncoder().encode(value).length <= 3000 || "处理结果过长";
        },
      });
      note = value.trim();
    }
    await updateWorkorderStatus(item.id, item.deviceCode, nextStatus, note);
    ElMessage.success(`工单已更新为「${statusLabels[nextStatus]}」`);
    window.dispatchEvent(new Event("thesis-business-updated"));
    await loadAll();
  } catch (cause) {
    if (cause !== "cancel" && cause !== "close") ElMessage.error(errorMessage(cause));
  } finally {
    actingId.value = "";
  }
}

async function handleReview(id: string, decision: "approved" | "rejected") {
  if (actingId.value) return;
  actingId.value = id;
  try {
    await reviewAccessRequest(id, decision);
    await getSession(true).catch(() => {});
    window.dispatchEvent(new Event("thesis-business-updated"));
    ElMessage.success(decision === "approved" ? "已批准协查授权" : "已驳回该协查申请");
    await loadAll();
  } catch (cause) {
    ElMessage.error(errorMessage(cause));
  } finally {
    actingId.value = "";
  }
}

function onExternalRefresh() {
  void loadAll();
}

onMounted(() => {
  void loadAll();
  window.addEventListener("thesis-business-updated", onExternalRefresh);
});
onUnmounted(() => {
  window.removeEventListener("thesis-business-updated", onExternalRefresh);
});
</script>

<style scoped>
.ops-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  flex: 1;
  min-height: 0;
  gap: 14px;
  color: var(--ink);
  overflow-y: auto;
  padding-bottom: 16px;
}


.admin-switch {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 38px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: var(--specular-card);
}
.admin-switch.full-width {
  display: grid;
  grid-template-columns: 1fr 1fr;
}
.admin-switch button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 14px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 13.5px;
  font-weight: 560;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 150ms ease, color 150ms ease;
}
.admin-switch button:hover {
  color: var(--ink);
}
.admin-switch button[aria-pressed="true"] {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 660;
}
.admin-switch button em {
  font-style: normal;
  font-size: 12.5px;
  opacity: 0.82;
}

.ops-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.ops-search {
  width: 220px;
}
.ops-filter {
  width: 132px;
}

.sys-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 14px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-control);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 13.5px;
  font-weight: 560;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;
}
.sys-btn:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
.sys-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.sys-btn.primary {
  border-color: var(--action);
  background: var(--action);
  color: #ffffff;
  box-shadow: var(--specular-button);
}
.sys-btn.primary:hover:not(:disabled) {
  border-color: var(--action-hover);
  background: var(--action-hover);
  color: #ffffff;
}

.ops-guide {
  margin: 0;
  padding: 0 2px;
  color: var(--muted);
  font-size: 13.5px;
  line-height: 1.55;
}

.ops-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.surface-sheet {
  border: 1px solid var(--border);
  border-radius: var(--panel-radius);
  background: var(--surface);
}

.ops-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  color: var(--status-critical);
  font-size: 14px;
}


.card-stream {
  display: flex;
  flex-direction: column;
}

.ops-card {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 18px;
  border-bottom: 1px solid var(--border);
}
.ops-card:last-child {
  border-bottom: 0;
}

.ops-card-main {
  flex: 1;
  overflow-wrap: anywhere;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ops-card-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
}

.ops-card-title {
  font-size: 15px;
  font-weight: 650;
  color: var(--ink);
}

.ops-id {
  font-size: 13px;
  color: var(--muted);
}

.ops-card-summary {
  margin: 0;
  color: var(--ink);
  font-size: 14px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.workorder-card { display: block; padding-block: 14px; }
.workorder-row { display: flex; align-items: center; gap: 12px 18px; }
.workorder-heading { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 10px; }
.workorder-heading h3 { margin: 0; line-height: 1.45; }
.workorder-meta { line-height: 1.4; }
.workorder-card .order-detail-btn { color: var(--ink); box-shadow: none; }
.order-detail-btn[aria-expanded="true"] .el-icon { transform: rotate(180deg); }
.workorder-detail {
  display: grid;
  gap: 16px;
  margin-top: 14px;
  padding: 16px;
  border-radius: var(--radius-control);
  background: var(--surface-raised);
  border: 1px solid var(--border);
  font-size: 13px;
}
.workorder-detail h4 { margin: 0 0 5px; color: var(--ink); font-size: 13px; font-weight: 650; }
.workorder-detail h4 span { margin-left: 4px; color: var(--muted); font-weight: 500; }
.workorder-detail .ops-card-summary { max-width: 82ch; }
.workorder-facts { display: flex; flex-wrap: wrap; gap: 12px 24px; margin: 0; }
.workorder-facts div { min-width: 84px; }
.workorder-facts dt { margin-bottom: 3px; color: var(--muted); }
.workorder-facts dd { margin: 0; overflow-wrap: anywhere; }
.order-analysis-link { display: inline-flex; align-items: center; gap: 4px; justify-self: start; }
.checklist-row { margin: 4px 0 0; padding-left: 22px; display: grid; gap: 6px; line-height: 1.6; }
.checklist-row li::marker { color: var(--muted); font-variant-numeric: tabular-nums; }

.ops-card-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 14px;
  color: var(--muted);
  font-size: 13px;
}
.meta-link {
  color: var(--accent);
  font-weight: 560;
  text-decoration: none;
}
.meta-link:hover {
  text-decoration: underline;
}

.ops-card-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  flex: none;
}

.pill {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 620;
  border: 1px solid var(--border);
  background: var(--surface-raised);
  color: var(--ink);
}
.order-priority.urgent { color: var(--status-critical); font-weight: 650; }
.order-priority.high { color: var(--heat); font-weight: 600; }
.pill.severity.important,
.pill.state.rejected {
  color: var(--status-critical);
  background: var(--danger-soft);
  border-color: color-mix(in srgb, var(--status-critical) 32%, var(--border));
}
.pill.severity.warning,
.pill.state.pending,
.pill.state.open {
  color: var(--heat);
  background: color-mix(in srgb, var(--heat) 14%, var(--surface));
  border-color: color-mix(in srgb, var(--heat) 32%, var(--border));
}
.pill.state.in_progress,
.pill.severity.info,
.pill.scope-pill {
  color: var(--accent);
  background: var(--accent-soft);
  border-color: color-mix(in srgb, var(--accent) 28%, var(--border));
}
.pill.state.resolved,
.pill.state.approved {
  color: var(--status-normal);
  background: color-mix(in srgb, var(--status-normal) 14%, var(--surface));
  border-color: color-mix(in srgb, var(--status-normal) 30%, var(--border));
}
.pill.state.closed {
  color: var(--muted);
}

.linked-order-note .link-btn {
  border: 0;
  background: none;
  color: var(--accent);
  cursor: pointer;
  padding: 4px 0;
  font: inherit;
  font-weight: 600;
}
.linked-order-note .link-btn:hover { text-decoration: underline; }
.linked-order-note {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--accent-soft);
  font-size: 13px;
}
.creator-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.field-block {
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 13.5px;
  font-weight: 560;
  color: var(--ink);
}

.checklist-label { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px; }
.checklist-label small { color: var(--muted); font-size: 12px; font-weight: 450; }
.field-block .over-limit { color: var(--status-critical); }
@media (max-width: 760px) {
  .ops-toolbar { width: 100%; }
  .ops-filter { flex: 1 1 110px; }
  .admin-switch button { padding-inline: 6px; }
  .ops-card {
    flex-direction: column;
    align-items: stretch;
    padding: 15px;
    gap: 12px;
  }
  .ops-card-main { flex: none; }
  .ops-card-head { gap: 8px; }
  .ops-card-title { order: 1; flex-basis: 100%; line-height: 1.5; }
  .ops-card-actions { justify-content: flex-end; }
  .ops-card-actions:empty { display: none; }
  .workorder-row { flex-direction: column; align-items: stretch; }
  .workorder-row .ops-card-actions { justify-content: flex-start; }
  .workorder-heading h3 { flex: 1 1 170px; order: 0; }
  .workorder-detail { padding: 12px; }
  .ops-card-meta { gap: 6px 12px; line-height: 1.5; }
  .scope-pill { height: auto; min-height: 24px; }
  .ops-search {
    width: 100%;
  }
}
</style>
