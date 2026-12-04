<template>
  <div class="agent-workbench">
    <main class="conversation-stage" :class="{ 'welcome-stage': showWelcome }">
      <header class="conversation-header">
        <div class="conversation-header-left">
          <div ref="switcherRef" class="conversation-switcher-wrap">
            <button
              ref="switcherTrigger"
              type="button"
              class="conversation-trigger"
              :class="{ 'is-open': switcherOpen }"
              :aria-expanded="switcherOpen"
              aria-haspopup="dialog"
              aria-label="切换历史会话"
              @click="toggleSwitcher"
            >
              <el-icon class="trigger-chat-icon"><ChatLineSquare /></el-icon>
              <strong class="trigger-title">{{ conversation?.title || '新建分析会话' }}</strong>
              <span v-if="selectedId && turns.length" class="trigger-count mono">{{ turns.length }} 轮</span>
              <span v-else-if="conversations.length && !selectedId" class="trigger-count mono">历史 {{ conversations.length }}</span>
              <el-icon class="trigger-caret" :class="{ open: switcherOpen }"><ArrowDown /></el-icon>
            </button>

            <Transition name="switcher-pop">
              <section
                v-if="switcherOpen"
                class="conversation-popover"
                role="dialog"
                aria-label="会话管理"
              >
                <header class="switcher-head">
                  <div class="switcher-tabs" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      :aria-selected="switcherTab === 'active'"
                      @click="switcherTab = 'active'"
                    >
                      历史会话 <em class="mono">{{ conversations.length }}</em>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      :aria-selected="switcherTab === 'trash'"
                      @click="switchToTrash"
                    >
                      最近删除
                    </button>
                  </div>

                  <button
                    v-if="switcherTab === 'active'"
                    type="button"
                    class="icon-button small"
                    :disabled="listLoading"
                    aria-label="刷新会话列表"
                    title="刷新会话列表"
                    @click="refreshList"
                  >
                    <el-icon :class="{ spinning: listLoading }"><Refresh /></el-icon>
                  </button>
                </header>

                <div v-if="switcherTab === 'active'" class="switcher-body" role="tabpanel" aria-label="历史会话">
                  <p v-if="!conversations.length" class="rail-empty">
                    {{ listLoading ? '正在加载会话…' : '暂无历史会话记录' }}
                  </p>
                  <div
                    v-for="item in conversations"
                    :key="item.id"
                    class="conversation-row"
                    :class="{ selected: selectedId === item.id }"
                  >
                    <button
                      type="button"
                      class="conversation-item"
                      :title="item.title"
                      :aria-current="selectedId === item.id ? 'true' : undefined"
                      :disabled="sending"
                      @click="pickConversation(item.id)"
                    >
                      <div class="conversation-title">
                        <el-icon><ChatLineSquare /></el-icon>
                        <strong>{{ item.title }}</strong>
                      </div>
                      <div class="conversation-meta">
                        <span class="mono">{{ dateLabel(item.updatedAt) }}</span>
                        <span v-if="item.lastStatus === 'running' || item.lastStatus === 'cancelling'" class="conversation-running">
                          <i />分析中
                        </span>
                        <span v-else>{{ item.readOnly ? '只读' : `${item.turnCount} 轮` }}</span>
                      </div>
                    </button>
                    <button
                      type="button"
                      class="conversation-delete"
                      :aria-label="'删除会话：' + item.title"
                      title="移至最近删除"
                      :disabled="deleting === item.id || sending"
                      @click="removeConversation(item)"
                    >
                      <el-icon><Delete /></el-icon>
                    </button>
                  </div>
                </div>

                <div v-else v-loading="trashLoading" class="switcher-body trash-body" role="tabpanel" aria-label="最近删除">
                  <el-alert v-if="trashError" :title="trashError" type="error" :closable="false" class="trash-alert">
                    <el-button size="small" @click="loadTrash">重试</el-button>
                  </el-alert>
                  <div v-if="restoredNotice" class="trash-restored">
                    <span>已恢复「{{ restoredNotice.title }}」</span>
                    <button type="button" @click="openRestored(restoredNotice.id)">立即打开 →</button>
                  </div>
                  <p v-if="!trashLoading && !trashError && !deletedConversations.length" class="rail-empty">
                    暂无已删除会话
                  </p>
                  <div v-for="item in deletedConversations" :key="item.id" class="trash-item">
                    <div>
                      <strong>{{ item.title }}</strong>
                      <p class="mono">{{ item.turnCount }} 轮对话 · {{ dateLabel(item.deletedAt || item.updatedAt) }}</p>
                    </div>
                    <el-button
                      size="small"
                      type="primary"
                      plain
                      :loading="restoring === item.id"
                      @click="recoverConversation(item)"
                    >
                      恢复
                    </el-button>
                  </div>
                </div>
              </section>
            </Transition>
          </div>

          <button
            type="button"
            class="header-new-btn"
            :disabled="sending"
            aria-label="新建会话"
            title="开启新的分析会话"
            @click="newConversation"
          >
            <el-icon><EditPen /></el-icon>
            <span>新建会话</span>
          </button>

          <span v-if="deviceCode" class="scope-pill" :title="`当前聚焦设备：${scopeName}`">
            <el-icon><Aim /></el-icon>
            <span>{{ scopeName }}</span>
          </span>
        </div>

        <div class="header-right">
          <span v-if="status" class="model-status" :title="`当前推理模型：${status.model}`">
            <i />
            <span class="mono">{{ status.model }}</span>
          </span>
          <RouterLink class="memory-button subtle-link" to="/operations">
            <el-icon><DocumentChecked /></el-icon>
            <span>运维协同</span>
          </RouterLink>
          <button v-if="selectedId" type="button" class="memory-button" @click="openMemory">
            <span v-if="hasCompressedContext" class="memory-active-dot" />
            <el-icon><Collection /></el-icon>
            <span>会话记忆</span>
          </button>
        </div>
      </header>

      <div v-if="pageError" class="conversation-banner error" role="alert">
        <span>{{ pageError }}</span>
        <button type="button" @click="initialize">重试</button>
      </div>
      <div v-if="streamError" class="conversation-banner" role="status">
        <span>{{ streamError }}</span>
        <button type="button" @click="resumeStream">重新连接</button>
      </div>

      <div ref="messageViewport" class="message-viewport" @scroll="onScroll">
        <div v-if="loading" class="chat-loading" aria-label="正在加载会话">
          <span /><span /><span />
        </div>

        <div v-else-if="!turns.length" class="conversation-welcome">
          <h2>想查什么？</h2>

          <div class="welcome-prompts" aria-label="常用问题">
            <button v-for="item in suggestions" :key="item.title" type="button" @click="useSuggestion(item.prompt, item.deviceCode)">
              <el-icon class="prompt-icon"><component :is="item.icon" /></el-icon>
              <span>{{ item.title }}</span>
              <el-icon class="prompt-go" aria-hidden="true"><Plus /></el-icon>
            </button>
          </div>

          <section v-if="abnormalDevices.length" class="triage-strip" aria-labelledby="triage-title">
            <h3 id="triage-title">异常设备</h3>
            <div class="triage-chips">
              <button
                v-for="item in abnormalDevices"
                :key="item.code"
                type="button"
                class="triage-chip"
                :aria-label="item.name + '，' + statusText[item.status]"
                :title="statusText[item.status] + ' · ' + primaryReading(item)"
                @click="triageDevice(item)"
              >
                <i class="scope-dot" :class="item.status" aria-hidden="true" />
                <span>{{ item.name }}</span>
              </button>
            </div>
          </section>
        </div>

        <div v-else class="conversation-messages" role="log" aria-label="对话消息">
          <AgentMessage
            v-for="task in turns"
            :key="task.id"
            :task="task"
            :read-only="conversation?.readOnly"
            @inspect="(tab, reference) => inspect(task, tab, reference)"
            @retry="retryQuestion(task)"
          />
        </div>
      </div>

      <div ref="composerArea" class="composer-area">
        <button v-if="!atBottom && turns.length" type="button" class="latest-message" @click="scrollLatest(true)">
          <el-icon><Bottom /></el-icon>回到最新
        </button>

        <div v-if="conversation?.readOnly" class="chat-composer chat-read-only">
          <span>此会话保留供查阅。请新建会话，按当前权限继续分析。</span>
          <button type="button" class="send-message" @click="newConversation">新建会话</button>
        </div>

        <div v-else class="chat-composer" :class="{ 'composer-busy': currentTask }">
          <div v-if="attachedContext" class="composer-context-bar">
            <span class="context-chip" :title="attachedContext.spec">
              <el-icon class="context-chip-icon"><Aim /></el-icon>
              <span class="context-chip-label mono">{{ attachedContext.label }}</span>
              <button
                type="button"
                class="context-chip-remove"
                aria-label="移除关联工况"
                @click="attachedContext = undefined"
              >
                ×
              </button>
            </span>
          </div>

          <el-input
            ref="composerInput"
            v-model="question"
            type="textarea"
            :autosize="{ minRows: 2, maxRows: 5 }"
            maxlength="4000"
            resize="none"
            :disabled="sending"
            aria-label="输入分析问题"
            :placeholder="turns.length ? '继续追问…' : '输入分析问题…'"
            @keydown="composerKeydown"
          />

          <div class="chat-composer-bottom">
            <div class="composer-scope">
              <el-select
                :model-value="deviceCode"
                :empty-values="[null, undefined]"
                :disabled="sending || loading"
                aria-label="选择当轮关注范围"
                @change="changeDeviceScope"
              >
                <template #prefix><el-icon><Aim /></el-icon></template>
                <template #header>
                  <span class="scope-menu-hint">只影响本轮分析，默认覆盖全部授权设备</span>
                </template>
                <el-option value="" label="全部授权设备" />
                <el-option v-for="device in analysisDevices" :key="device.code" :value="device.code" :label="`${device.name} (${device.code})`">
                  <span class="scope-option">
                    <i class="scope-dot" :class="device.status" />
                    <span>{{ device.name }}</span>
                    <small class="mono">{{ device.code }}</small>
                  </span>
                </el-option>
              </el-select>
            </div>

            <div class="send-controls">
              <div
                class="reasoning-segmented"
                role="group"
                aria-label="选择思考强度"
                :class="{ disabled: (status && !status.supportsThinking) || !!currentTask || sending }"
              >
                <span class="reasoning-label">思考</span>
                <button
                  v-for="mode in reasoningOptions"
                  :key="mode.value"
                  type="button"
                  :disabled="(status && !status.supportsThinking) || !!currentTask || sending"
                  :aria-pressed="reasoningLevel === mode.value"
                  :aria-label="mode.title"
                  :title="`${mode.title}：${mode.description}`"
                  @click="setReasoning(mode.value)"
                >
                  {{ mode.shortLabel }}
                </button>
              </div>

              <button
                v-if="currentTask"
                type="button"
                class="stop-message"
                :disabled="cancelling || currentTask.status === 'cancelling'"
                aria-label="停止生成"
                @click="cancel"
              >
                <span />停止
              </button>
              <button
                v-else
                type="button"
                class="send-message"
                :disabled="question.trim().length < 2 || sending || loading"
                aria-label="发送消息"
                @click="submit"
              >
                <el-icon v-if="sending" class="spinning"><Loading /></el-icon>
                <el-icon v-else><Top /></el-icon>
                <span>{{ sending ? '发送中' : '发送' }}</span>
              </button>
            </div>
          </div>
        </div>

        <div v-if="!conversation?.readOnly" class="composer-footnote">
          <span>Enter 发送 · Shift + Enter 换行</span>
        </div>
        <p v-if="sendError" class="composer-error" role="alert">{{ sendError }}</p>
      </div>
    </main>

    <AgentMemoryPanel
      v-model="memoryOpen"
      :memory="memory"
      :loading="memoryLoading"
      :error="memoryError"
      @reference="openMemoryReference"
      @retry="openMemory"
    />

    <AgentEvidencePanel
      v-model="panelOpen"
      :docked="dockedEvidence"
      :task="panelTask"
      :loading="panelLoading"
      :error="panelError"
      :focus-id="focusReference"
      :initial-tab="panelTab"
      @retry="retryEvidence"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessageBox } from 'element-plus';
import 'element-plus/es/components/message-box/style/css';
import { useRoute, useRouter } from 'vue-router';
import {
  Aim,
  ArrowDown,
  Bottom,
  ChatLineSquare,
  Collection,
  DataAnalysis,
  DataLine,
  Delete,
  Document,
  DocumentChecked,
  EditPen,
  Loading,
  Refresh,
  Top,
  Plus,
  TrendCharts,
} from '@element-plus/icons-vue';
import { deviceAllows, getDevices, permission, type Device } from '../../api/thesis';
import {
  agentError,
  cancelAgentTask,
  createConversation,
  deleteConversation,
  getAgentStatus,
  getAgentTask,
  getConversation,
  getConversationMemory,
  getConversations,
  getDeletedConversations,
  restoreConversation,
  sendConversationMessage,
  streamAgentTask,
  type AgentConversation,
  type AgentStatus,
  type AgentTask,
  type ConversationMemory,
  type ReasoningLevel,
} from '../../api/thesis/agent';
import { formatValue, statusText } from './format';
import AgentMessage from './AgentMessage.vue';
import AgentMemoryPanel from './AgentMemoryPanel.vue';
import AgentEvidencePanel from './AgentEvidencePanel.vue';

const route = useRoute();
const router = useRouter();
const wideMedia = window.matchMedia('(min-width: 1280px)');
const dockedEvidence = ref(wideMedia.matches);

const conversations = ref<AgentConversation[]>([]);
const conversation = ref<AgentConversation>();
const turns = ref<AgentTask[]>([]);
const devices = ref<Device[]>([]);
const status = ref<AgentStatus>();
const selectedId = ref('');
const question = ref('');
const deviceCode = ref('');
const atBottom = ref(true);
const switcherRef = ref<HTMLElement>();
const switcherTrigger = ref<HTMLButtonElement>();
const switcherOpen = ref(false);
const switcherTab = ref<'active' | 'trash'>('active');

const loading = ref(false);
const listLoading = ref(false);
const sending = ref(false);
const cancelling = ref(false);
const pageError = ref('');
const sendError = ref('');
const streamError = ref('');

const messageViewport = ref<HTMLElement>();
const composerInput = ref<{ focus: () => void }>();
const panelOpen = ref(false);
const panelLoading = ref(false);
const panelError = ref('');
const panelTask = ref<AgentTask>();
const panelTab = ref<'sources' | 'process'>('sources');
const focusReference = ref('');

const reasoningLevel = ref<ReasoningLevel>('medium');
const defaultReasoningOptions: { value: ReasoningLevel; shortLabel: string; title: string; description: string; thinkingBudget: number }[] = [
  { value: 'low', shortLabel: '低', title: '低 · 快速响应', description: '轻量思考，优先响应速度', thinkingBudget: 512 },
  { value: 'medium', shortLabel: '中', title: '中 · 均衡分析', description: '平衡思考深度与响应时间', thinkingBudget: 2048 },
  { value: 'high', shortLabel: '高', title: '高 · 深入分析', description: '增加思考预算，适合复杂根因分析', thinkingBudget: 8192 },
];
const reasoningOptions = computed(() => {
  const profiles = status.value?.reasoningProfiles;
  if (!profiles?.length) return defaultReasoningOptions;
  return defaultReasoningOptions.map((fallback) => {
    const remote = profiles.find((item) => item.value === fallback.value);
    return remote
      ? { ...fallback, title: remote.label, description: remote.description, thinkingBudget: remote.thinkingBudget }
      : fallback;
  });
});

const deleting = ref('');
const restoring = ref('');
const trashLoading = ref(false);
const trashError = ref('');
const deletedConversations = ref<AgentConversation[]>([]);
const restoredNotice = ref<AgentConversation>();

const memoryOpen = ref(false);
const memoryLoading = ref(false);
const memoryError = ref('');
const memory = ref<ConversationMemory>();
const attachedContext = ref<{ label: string; spec: string }>();

let memoryController: AbortController | undefined;
const drafts = new Map<string, string>();
let stopped = false;
let ready = false;
let selection = 0;
let streamVersion = 0;
let selectionController: AbortController | undefined;
let streamController: AbortController | undefined;
let panelController: AbortController | undefined;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let renderFrame = 0;

const active = (task: AgentTask) => ['running', 'cancelling'].includes(task.status);
const currentTask = computed(() => turns.value.find(active));
const showWelcome = computed(() => !turns.value.length && !loading.value && !conversation.value?.readOnly);
const composerArea = ref<HTMLElement>();
watch(showWelcome, async (welcome, previous) => {
  if (welcome || !previous || !turns.value.length || !composerArea.value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const composer = composerArea.value;
  const initial = composer.getBoundingClientRect().top;
  await nextTick();
  const offset = initial - composer.getBoundingClientRect().top;
  if (Math.abs(offset) > 8) composer.animate([{ transform: `translateY(${offset}px)` }, { transform: 'translateY(0)' }],
    { duration: 240, easing: 'cubic-bezier(.2,.7,.2,1)' });
});
const hasCompressedContext = computed(() => Boolean(turns.value[turns.value.length - 1]?.context?.archivedTurnCount));
const analysisDevices = computed(() => devices.value.filter((device) => deviceAllows(device, permission.analysis)));
const abnormalDevices = computed(() => analysisDevices.value.filter((device) => device.status !== 'normal'));
const scopeName = computed(() => {
  const code = deviceCode.value;
  return analysisDevices.value.find((device) => device.code === code)?.name
    || devices.value.find((device) => device.code === code)?.name
    || code
    || '全部授权设备';
});

const suggestions = computed(() => {
  const list = analysisDevices.value;
  const has = (code: string) => list.some((d) => d.code === code);
  if (has('RHF-01') && has('IDF-01') && has('RM-01')) {
    return [
      {
        title: '查看产线异常',
        prompt: '总结授权设备的末次状态与历史告警，区分仍处于异常的设备和曾越限但已恢复正常的设备。',
        icon: DataAnalysis,
        deviceCode: undefined as string | undefined,
      },
      {
        title: '对比炉温与风机转速',
        prompt: '分析1号加热炉炉温升高与1号引风机降速的关系。请查询历史采样并计算相关系数，区分观测事实和待验证原因。',
        icon: TrendCharts,
        deviceCode: undefined,
      },
      {
        title: '追查粗轧过载',
        prompt: '查询粗轧机组（RM-01）在监测时段内的主电机电流与轧制力变化，定位越限时段、峰值及恢复后工况。',
        icon: DataLine,
        deviceCode: 'RM-01',
      },
      {
        title: '查找风机排查依据',
        prompt: '结合采样、告警及运维知识，分析1号引风机转速异常，给出候选原因和逐项验证步骤。',
        icon: Document,
        deviceCode: 'IDF-01',
      },
    ];
  }

  const primary = list[0];
  if (!primary) {
    return [
      {
        title: '查看授权设备告警',
        prompt: '总结当前账号授权设备的末次状态与历史告警。',
        icon: DataAnalysis,
        deviceCode: undefined as string | undefined,
      },
    ];
  }
  const m0 = primary.metrics[0];
  const m1 = primary.metrics[1];
  return [
    {
      title: `${primary.name}运行总览`,
      prompt: `总结 ${primary.name}（${primary.code}）的监测时间窗、末次读数、安全阈值裕度与历史告警情况。`,
      icon: DataAnalysis,
      deviceCode: primary.code,
    },
    ...(m0
      ? [{
          title: `${m0.name}全周期趋势稳定性`,
          prompt: `查询 ${primary.name}（${primary.code}）的${m0.name}完整 7 天采样统计（最高、最低、均值与是否越限），给出曲线运行结论。`,
          icon: DataLine,
          deviceCode: primary.code,
        }]
      : []),
    ...(m0 && m1
      ? [{
          title: `${m0.name}与${m1.name}工况关联`,
          prompt: `对齐比较 ${primary.name}（${primary.code}）的${m0.name}与${m1.name}历史序列，计算皮尔逊相关系数并解释两指标关系。`,
          icon: TrendCharts,
          deviceCode: primary.code,
        }]
      : []),
    {
      title: '查找巡检依据',
      prompt: `结合本项目运维知识手册与 ${primary.name}（${primary.code}）采样数据，整理常规巡检重点与待核查事项。`,
      icon: Document,
      deviceCode: primary.code,
    },
  ];
});

function primaryReading(device: Device): string {
  const metric = device.metrics[0];
  if (!metric) return '';
  return `${formatValue(device.latest[metric.key])} ${metric.unit}`;
}

function triageDevice(device: Device) {
  if (sending.value || currentTask.value) return;
  const metricText = device.metrics[0]?.name ?? '运行状态';
  useSuggestion(`分析 ${device.name}（${device.code}）的${metricText}变化趋势，核对越限时间与排查建议。`, device.code);
}

const dateLabel = (value: string) =>
  new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric' }).format(
    new Date(value),
  );

function toggleSwitcher() {
  switcherOpen.value = !switcherOpen.value;
  if (switcherOpen.value) switcherTab.value = 'active';
}

function closeOnOutside(event: PointerEvent) {
  if (switcherOpen.value && event.target instanceof Node && !switcherRef.value?.contains(event.target)) {
    switcherOpen.value = false;
  }
}

function closeOnEscape(event: KeyboardEvent) {
  if (event.key === 'Escape' && !event.defaultPrevented && switcherOpen.value) {
    switcherOpen.value = false;
    switcherTrigger.value?.focus();
  }
}

function pickConversation(id: string) {
  if (sending.value) return;
  switcherOpen.value = false;
  switcherTrigger.value?.focus();
  if (id !== selectedId.value) void selectConversation(id);
}

function syncWideMedia(event: MediaQueryListEvent) {
  dockedEvidence.value = event.matches;
}

function haltStream() {
  streamVersion++;
  streamController?.abort();
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
}

function rememberDraft() {
  drafts.set(selectedId.value, question.value);
}

async function updateRoute(id: string) {
  if (stopped || route.path !== '/agent' || route.query.conversation === (id || undefined)) return;
  const query = { ...route.query };
  if (id) query.conversation = id;
  else delete query.conversation;
  await router.replace({ path: '/agent', query });
}

async function refreshList() {
  listLoading.value = true;
  try {
    const list = await getConversations();
    if (!stopped) {
      conversations.value = list;
      const current = list.find((item) => item.id === selectedId.value);
      if (current && conversation.value?.id === current.id) conversation.value = current;
    }
  } catch (error) {
    if (!stopped) pageError.value = agentError(error);
  } finally {
    listLoading.value = false;
  }
}

async function initialize() {
  pageError.value = '';
  try {
    const [connection, assets] = await Promise.all([getAgentStatus(), getDevices()]);
    if (stopped) return;
    status.value = connection;
    devices.value = assets;
    if (analysisDevices.value.length === 1 && !deviceCode.value) {
      deviceCode.value = analysisDevices.value[0].code;
    }
    const savedLevel = localStorage.getItem('industrial-reasoning:' + connection.username);
    if (savedLevel && ['low', 'medium', 'high'].includes(savedLevel)) {
      reasoningLevel.value = savedLevel as ReasoningLevel;
    }
    await refreshList();
    if (stopped || route.path !== '/agent') return;
    ready = true;
    const presetPrompt = typeof route.query.prompt === 'string' ? route.query.prompt.trim() : '';
    const presetDevice = typeof route.query.device === 'string' ? route.query.device : '';
    const presetCtxLabel = typeof route.query.ctxLabel === 'string' ? route.query.ctxLabel.trim() : '';
    const presetCtxSpec = typeof route.query.ctxSpec === 'string' ? route.query.ctxSpec.trim() : '';
    if (!route.query.conversation && presetPrompt) {
      const draftOnly = route.query.draft === '1';
      if (presetDevice && analysisDevices.value.some((d) => d.code === presetDevice)) {
        deviceCode.value = presetDevice;
      }
      if (presetCtxLabel && presetCtxSpec) {
        attachedContext.value = { label: presetCtxLabel, spec: presetCtxSpec };
      }
      question.value = presetPrompt;
      await router.replace({ path: '/agent' });
      if (stopped || route.path !== '/agent') return;
      if (draftOnly) await nextTick(() => composerInput.value?.focus());
      else void submit();
      return;
    }
    const routeId = typeof route.query.conversation === 'string' ? route.query.conversation : '';
    const canOpenRecent = !sending.value && !question.value && !deviceCode.value;
    const id = routeId || selectedId.value || (canOpenRecent ? conversations.value[0]?.id : undefined);
    if (id) await selectConversation(id, false);
  } catch (error) {
    if (!stopped) pageError.value = agentError(error);
  }
}

async function selectConversation(id: string, navigate = true) {
  if (sending.value) return;
  rememberDraft();
  const version = ++selection;
  haltStream();
  selectionController?.abort();
  panelController?.abort();
  memoryController?.abort();
  memoryOpen.value = false;
  panelOpen.value = false;
  selectedId.value = id;
  turns.value = [];
  attachedContext.value = undefined;
  conversation.value = conversations.value.find((item) => item.id === id);
  deviceCode.value = authorizedFocus(conversation.value?.deviceCode);
  question.value = drafts.get(id) || '';
  sendError.value = '';
  streamError.value = '';
  loading.value = true;
  const controller = new AbortController();
  selectionController = controller;
  if (navigate) void updateRoute(id);
  try {
    const data = await getConversation(id, controller.signal);
    if (stopped || version !== selection) return;
    conversation.value = data.conversation;
    deviceCode.value = authorizedFocus(data.conversation.deviceCode);
    turns.value = data.turns;
    loading.value = false;
    atBottom.value = true;
    await scrollLatest();
    const running = turns.value.find(active);
    if (running) listen(running.id);
  } catch (error) {
    if (!controller.signal.aborted && !stopped) pageError.value = agentError(error);
  } finally {
    if (version === selection) loading.value = false;
  }
}

function newConversation() {
  switcherOpen.value = false;
  rememberDraft();
  selection++;
  haltStream();
  selectionController?.abort();
  panelController?.abort();
  selectedId.value = '';
  conversation.value = undefined;
  turns.value = [];
  attachedContext.value = undefined;
  question.value = drafts.get('') || '';
  deviceCode.value = '';
  loading.value = false;
  sendError.value = '';
  streamError.value = '';
  pageError.value = '';
  memoryOpen.value = false;
  memoryController?.abort();
  panelOpen.value = false;
  void updateRoute('');
  void nextTick(() => composerInput.value?.focus());
}

function changeDeviceScope(code: string) {
  deviceCode.value = code;
}

function authorizedFocus(code?: string) {
  return code && analysisDevices.value.some((device) => device.code === code) ? code : '';
}

function upsert(task: AgentTask) {
  const index = turns.value.findIndex((item) => item.id === task.id);
  if (index >= 0) turns.value[index] = task;
  else turns.value.push(task);
  if (panelTask.value?.id === task.id) panelTask.value = task;
}

function listen(id: string) {
  haltStream();
  const version = streamVersion;
  const controller = new AbortController();
  streamController = controller;
  streamError.value = '';
  let draftFrame=0;
  let draftText='';
  const cancelDraft=()=>{
    cancelAnimationFrame(draftFrame);
    draftFrame=0;
  };
  controller.signal.addEventListener('abort',cancelDraft,{once:true});
  void streamAgentTask(id, controller.signal, (event) => {
    if (stopped || version !== streamVersion) return;
    if (event.type === 'snapshot') {
      cancelDraft();
      upsert(event.task);
      scheduleScroll();
      return;
    }
    draftText=event.text;
    if (!draftFrame) draftFrame=requestAnimationFrame(()=>{
      draftFrame=0;
      const task=turns.value.find(item=>item.id===id);
      if (task && active(task)) task.draft=draftText;
      scheduleScroll();
    });
  })
    .then(() => {
      if (stopped || controller.signal.aborted || version !== streamVersion) return;
      if (turns.value.some((item) => item.id === id && active(item))) throw new Error('消息连接已断开，正在恢复…');
      streamError.value = '';
      void refreshList();
    })
    .catch((error) => {
      if (stopped || controller.signal.aborted || version !== streamVersion) return;
      streamError.value = agentError(error);
      reconnectTimer = setTimeout(() => listen(id), 2500);
    });
}

function resumeStream() {
  if (currentTask.value) listen(currentTask.value.id);
}

async function submit() {
  const text = question.value.trim();
  if (sending.value || currentTask.value || conversation.value?.readOnly || text.length < 2) return;
  if (!status.value) {
    sendError.value = '分析服务尚未连接成功，请稍候或点击上方重试。';
    return;
  }
  sending.value = true;
  sendError.value = '';
  let createdId = '';
  try {
    if (!selectedId.value) {
      const created = await createConversation(deviceCode.value);
      createdId = created.id;
      conversation.value = created;
      selectedId.value = created.id;
      await updateRoute(created.id);
    }
    const outboundText = attachedContext.value
      ? `${text}\n\n【工况：${attachedContext.value.label}｜${attachedContext.value.spec}】`
      : text;
    const task = await sendConversationMessage(selectedId.value, outboundText, reasoningLevel.value, deviceCode.value);
    if (stopped) return;
    upsert(task);
    question.value = '';
    attachedContext.value = undefined;
    drafts.delete(selectedId.value);
    drafts.delete('');
    atBottom.value = true;
    await scrollLatest();
    listen(task.id);
    void refreshList();
  } catch (error) {
    if (createdId) {
      void deleteConversation(createdId).catch(() => {});
      selectedId.value = '';
      conversation.value = undefined;
      void updateRoute('');
    }
    sendError.value = agentError(error);
  } finally {
    sending.value = false;
    void nextTick(() => composerInput.value?.focus());
  }
}

async function cancel() {
  if (!currentTask.value || cancelling.value) return;
  cancelling.value = true;
  try {
    upsert(await cancelAgentTask(currentTask.value.id));
  } catch (error) {
    sendError.value = agentError(error);
  } finally {
    cancelling.value = false;
  }
}

function composerKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void submit();
  }
}

function useSuggestion(prompt: string, scopedDevice?: string) {
  if (sending.value || currentTask.value) return;
  attachedContext.value = undefined;
  if (scopedDevice && analysisDevices.value.some((d) => d.code === scopedDevice)) {
    deviceCode.value = scopedDevice;
  } else if (analysisDevices.value.length > 1 && scopedDevice === undefined) {
    deviceCode.value = '';
  }
  question.value = prompt;
  void nextTick(() => composerInput.value?.focus());
}

function setReasoning(value: ReasoningLevel) {
  if ((status.value && !status.value.supportsThinking) || currentTask.value || sending.value) return;
  reasoningLevel.value = value;
  if (status.value) localStorage.setItem('industrial-reasoning:' + status.value.username, value);
}

async function removeConversation(item: AgentConversation) {
  try {
    await ElMessageBox.confirm('会话将移至最近删除，可随时恢复。正在进行的分析会停止。', '删除会话', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning',
    });
  } catch {
    return;
  }
  deleting.value = item.id;
  try {
    await deleteConversation(item.id);
    drafts.delete(item.id);
    if (selectedId.value === item.id) newConversation();
    await refreshList();
  } catch (error) {
    pageError.value = agentError(error);
  } finally {
    deleting.value = '';
  }
}

function switchToTrash() {
  if (switcherTab.value === 'trash') return;
  switcherTab.value = 'trash';
  void loadTrash();
}

async function loadTrash() {
  if (trashLoading.value) return;
  trashLoading.value = true;
  trashError.value = '';
  restoredNotice.value = undefined;
  try {
    deletedConversations.value = await getDeletedConversations();
  } catch (error) {
    trashError.value = agentError(error);
  } finally {
    trashLoading.value = false;
  }
}

async function recoverConversation(item: AgentConversation) {
  restoring.value = item.id;
  try {
    await restoreConversation(item.id);
    deletedConversations.value = deletedConversations.value.filter((row) => row.id !== item.id);
    restoredNotice.value = item;
    await refreshList();
  } catch (error) {
    trashError.value = agentError(error);
  } finally {
    restoring.value = '';
  }
}

function openRestored(id: string) {
  restoredNotice.value = undefined;
  pickConversation(id);
}

async function openMemory() {
  if (!selectedId.value) return;
  memoryOpen.value = true;
  memoryLoading.value = true;
  memoryError.value = '';
  memory.value = undefined;
  memoryController?.abort();
  const controller = new AbortController();
  memoryController = controller;
  try {
    const result = await getConversationMemory(selectedId.value, controller.signal);
    if (!controller.signal.aborted) memory.value = result;
  } catch (error) {
    if (!controller.signal.aborted) memoryError.value = agentError(error);
  } finally {
    if (!controller.signal.aborted) memoryLoading.value = false;
  }
}

function openMemoryReference(id: string) {
  memoryOpen.value = false;
  const task = turns.value[turns.value.length - 1];
  if (task) void inspect(task, 'sources', id);
}

function retryQuestion(task: AgentTask) {
  if (!currentTask.value && !sending.value) {
    question.value = task.prompt;
    void submit();
  }
}

function onScroll() {
  const el = messageViewport.value;
  if (el) atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight <= 80;
}

async function scrollLatest(smooth = false) {
  atBottom.value = true;
  await nextTick();
  const el = messageViewport.value;
  if (el) el.scrollTo({top:el.scrollHeight, behavior:smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant'});
}

function scheduleScroll() {
  if (!renderFrame) {
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0;
      if (atBottom.value) void scrollLatest();
    });
  }
}

async function inspect(task: AgentTask, tab: 'sources' | 'process', reference?: string) {
  if (!reference && tab === 'sources' && !(task.evidenceCount ?? task.evidence.length)) {
    reference = task.result.match(/\b(?:H\d+)?E\d+\b/)?.[0];
  }
  const match = reference?.match(/^H(\d+)(E\d+)$/);
  const source = match ? turns.value.find((item) => item.turn === Number(match[1])) : task;
  focusReference.value = match ? match[2] : reference || '';
  panelTab.value = tab;
  panelOpen.value = true;
  panelError.value = '';
  panelController?.abort();
  const controller = new AbortController();
  panelController = controller;
  if (!source) {
    panelTask.value = undefined;
    panelError.value = '未找到该引用对应的历史轮次';
    return;
  }
  panelTask.value = source;
  panelLoading.value = true;
  try {
    const full = await getAgentTask(source.id, controller.signal);
    if (!stopped && !controller.signal.aborted) {
      panelTask.value = full;
      upsert(full);
    }
  } catch (error) {
    if (!controller.signal.aborted) panelError.value = agentError(error);
  } finally {
    if (!controller.signal.aborted) panelLoading.value = false;
  }
}

function retryEvidence() {
  if (panelTask.value) void inspect(panelTask.value, panelTab.value, focusReference.value);
}

watch(
  () => route.query.conversation,
  (id) => {
    // Leaving the analysis page also clears the query parameter.
    if (route.path !== '/agent' || !ready || sending.value) return;
    if (typeof id === 'string' && id !== selectedId.value) void selectConversation(id, false);
    else if (id === undefined && selectedId.value) newConversation();
  },
);

onMounted(() => {
  document.addEventListener('pointerdown', closeOnOutside);
  document.addEventListener('keydown', closeOnEscape);
  wideMedia.addEventListener('change', syncWideMedia);
  void initialize();
});

onBeforeUnmount(() => {
  stopped = true;
  document.removeEventListener('pointerdown', closeOnOutside);
  document.removeEventListener('keydown', closeOnEscape);
  wideMedia.removeEventListener('change', syncWideMedia);
  haltStream();
  selectionController?.abort();
  panelController?.abort();
  memoryController?.abort();
  if (renderFrame) cancelAnimationFrame(renderFrame);
});
</script>

<style scoped src="./agent-chat.css"></style>
