<template>
  <article class="chat-turn" :data-turn="task.turn">
    <div class="user-message-row">
      <div class="user-message">
        <span class="user-turn-tag mono">#{{ task.turn ?? 1 }}</span>
        <p>{{ task.prompt }}</p>
      </div>
    </div>

    <div class="assistant-message-row">
      <div class="assistant-mark" :class="{ active }">
        <el-icon><Cpu /></el-icon>
      </div>

      <div class="assistant-body">
        <header class="assistant-label">
          <div class="assistant-title">
            <strong>工业分析助手</strong>
            <span v-if="task.turn" class="turn-pill mono">Turn {{ task.turn }}</span>
            <span v-if="task.reasoningLevel" class="reasoning-badge">
              {{ reasoningLabels[task.reasoningLevel] }}思考
              <template v-if="task.thinkingBudget"> · {{ task.thinkingBudget }}</template>
            </span>
          </div>
          <span v-if="task.status !== 'completed'" class="message-state" :class="task.status">
            <i />{{ labels[task.status] }}
          </span>
        </header>

        <!-- Inline ThoughtChain execution timeline -->
        <div v-if="active || task.events.length" class="thought-chain" :class="{ expanded: chainOpen }">
          <button
            type="button"
            class="thought-summary"
            :aria-expanded="chainOpen"
            @click="chainToggle"
          >
            <span v-if="active" class="chain-spinner" />
            <el-icon v-else class="chain-done-icon" :class="task.status"><CircleCheck /></el-icon>
            <span class="chain-headline">{{ chainHeadline }}</span>
            <span class="chain-meta mono">
              <template v-if="totalDurationLabel">{{ totalDurationLabel }} · </template>
              {{ task.events.length }} 步
            </span>
            <el-icon class="chain-chevron"><ArrowDown /></el-icon>
          </button>

          <ol v-if="chainOpen" class="thought-steps">
            <li v-for="(event, index) in task.events" :key="event.id" :class="[event.type, { latest: active && index === task.events.length - 1 }]">
              <span class="step-dot" />
              <div class="step-content">
                <div class="step-head">
                  <strong>{{ event.title }}</strong>
                  <span class="step-actor">{{ event.actor === 'maintenance' ? '运维专家' : '主控' }}</span>
                  <span v-if="event.durationMs !== undefined" class="step-dur mono">{{ (event.durationMs / 1000).toFixed(1) }}s</span>
                </div>
                <p v-if="event.summary" class="step-detail">{{ event.summary }}</p>
              </div>
            </li>
          </ol>
        </div>

        <div
          v-if="task.result || task.draft"
          class="chat-markdown"
          :class="{ streaming: active }"
          v-html="rendered"
          @click="referenceClick"
        />
        <div v-else-if="active" class="reply-skeleton" aria-label="正在生成分析结果">
          <span style="width: 78%" />
          <span style="width: 92%" />
          <span style="width: 54%" />
        </div>
        <p v-else-if="!task.error" class="message-note">这一轮没有生成最终回复。</p>

        <div v-if="task.error" class="message-error" :class="{ cancelled: task.status === 'cancelled' }">
          <el-icon><Warning /></el-icon>
          <span>{{ task.error }}</span>
        </div>

        <footer v-if="!active || task.evidence.length" class="message-actions">
          <button v-if="['failed', 'cancelled', 'interrupted'].includes(task.status)" type="button" @click="emit('retry')">
            <el-icon><Refresh /></el-icon>重新提问
          </button>
          <button type="button" @click="emit('inspect', 'sources')">
            <el-icon><Collection /></el-icon>依据 <span class="mono">{{ evidenceCount }}</span>
          </button>
          <button type="button" @click="emit('inspect', 'process')">
            <el-icon><Connection /></el-icon>完整轨迹
          </button>
          <button v-if="task.result" type="button" @click="copy">
            <el-icon><DocumentCopy /></el-icon>{{ copied ? '已复制' : '复制' }}
          </button>
          <time class="mono">{{ clock(task.createdAt) }}</time>
        </footer>
      </div>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import MarkdownIt from 'markdown-it';
import {
  ArrowDown,
  CircleCheck,
  Collection,
  Connection,
  Cpu,
  DocumentCopy,
  Refresh,
  Warning,
} from '@element-plus/icons-vue';
import type { AgentTask, TaskStatus } from '../../api/thesis/agent';

const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true });
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content);
markdown.inline.ruler.before('link', 'evidence', (state, silent) => {
  const match = state.src.slice(state.pos).match(/^\[((?:H\d+)?E\d+)\]/);
  if (!match) return false;
  if (!silent) {
    const open = state.push('link_open', 'a', 1);
    open.attrs = [
      ['href', `#evidence-${match[1]}`],
      ['data-evidence', match[1]],
      ['class', 'evidence-reference'],
    ];
    state.push('text', '', 0).content = match[1];
    state.push('link_close', 'a', -1);
  }
  state.pos += match[0].length;
  return true;
});

const props = defineProps<{ task: AgentTask }>();
const emit = defineEmits<{ inspect: [tab: 'sources' | 'process', reference?: string]; retry: [] }>();

const labels: Record<TaskStatus, string> = {
  running: '分析中',
  cancelling: '正在停止',
  completed: '已完成',
  failed: '回复失败',
  cancelled: '已停止',
  interrupted: '服务中断',
};
const reasoningLabels = { low: '快速', medium: '均衡', high: '深度' };

const active = computed(() => ['running', 'cancelling'].includes(props.task.status));
const userToggled = ref<boolean | undefined>(undefined);
const chainOpen = computed(() => userToggled.value ?? active.value);

watch(active, (isActive, wasActive) => {
  if (wasActive && !isActive && userToggled.value === undefined) {
    userToggled.value = false;
  }
});

function chainToggle() {
  userToggled.value = !chainOpen.value;
}

const evidenceCount = computed(() => {
  const explicit = props.task.evidenceCount ?? props.task.evidence.length;
  if (explicit) return explicit;
  return new Set((props.task.result || '').match(/\b(?:H\d+)?E\d+\b/g) ?? []).size;
});

const chainHeadline = computed(() => {
  if (active.value) {
    if (props.task.thinkingActive) return '正在进行深度推理与综合研判…';
    return props.task.events[props.task.events.length - 1]?.title ?? '正在调度工具与查询授权数据…';
  }
  if (props.task.status === 'completed') return '已完成数据取证与诊断推理';
  return `${labels[props.task.status]} · 点击展开执行轨迹`;
});

const totalDurationLabel = computed(() => {
  const ms = props.task.events.reduce((sum, item) => sum + (item.durationMs ?? 0), 0);
  if (ms > 0) return `${(ms / 1000).toFixed(1)}s`;
  const diff = Date.parse(props.task.updatedAt) - Date.parse(props.task.createdAt);
  return diff > 0 && !active.value ? `${(diff / 1000).toFixed(1)}s` : '';
});

const copied = ref(false);
let copyTimer: ReturnType<typeof setTimeout> | undefined;

const rendered = computed(() =>
  markdown.render((props.task.result || props.task.draft || '').replace(/<br\s*\/?>/gi, ' · ')),
);

function referenceClick(event: MouseEvent) {
  const link = (event.target as HTMLElement).closest('[data-evidence]');
  if (link) {
    event.preventDefault();
    emit('inspect', 'sources', link.getAttribute('data-evidence') ?? undefined);
  }
}

const clock = (value: string) =>
  new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' }).format(
    new Date(value),
  );

async function copy() {
  try {
    await navigator.clipboard.writeText(props.task.result);
    copied.value = true;
    copyTimer = setTimeout(() => {
      copied.value = false;
    }, 1800);
  } catch {
    copied.value = false;
  }
}

onBeforeUnmount(() => {
  if (copyTimer) clearTimeout(copyTimer);
});
</script>

<style scoped>
.chat-turn {
  animation: message-arrive 0.22s ease-out;
}
.chat-turn + .chat-turn {
  margin-top: 26px;
}

.user-message-row {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 16px;
}
.user-message {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  max-width: min(82%, 640px);
  padding: 11px 16px;
  background: #214168;
  border: 1px solid #1b3657;
  border-radius: 12px 12px 3px 12px;
  color: #f8fbff;
  font-size: 13.5px;
  line-height: 1.7;
  box-shadow: 0 2px 8px rgba(27, 41, 58, 0.12);
}
.user-message p {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.user-turn-tag {
  flex: none;
  margin-top: 2px;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.14);
  color: #c7dcf3;
  font-size: 10px;
}

.assistant-message-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.assistant-mark {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid #cedbe8;
  border-radius: 8px;
  background: #f4f8fc;
  color: #275d98;
}
.assistant-mark.active {
  border-color: #6b9dd2;
  background: #eaf2fb;
  box-shadow: 0 0 0 3px rgba(39, 93, 152, 0.12);
}

.assistant-body {
  flex: 1;
  min-width: 0;
  padding: 14px 18px 10px;
  background: #ffffff;
  border: 1px solid #dbe4ee;
  border-radius: 4px 12px 12px 12px;
  box-shadow: 0 1px 3px rgba(27, 41, 58, 0.04);
}
.assistant-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding-bottom: 10px;
  margin-bottom: 12px;
  border-bottom: 1px solid #edf2f7;
}
.assistant-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.assistant-title strong {
  font-size: 13.5px;
  font-weight: 700;
  color: #1b293a;
}
.turn-pill {
  padding: 1px 6px;
  border-radius: 4px;
  background: #f1f5f9;
  color: #526275;
  font-size: 10px;
}
.reasoning-badge {
  padding: 2px 7px;
  border: 1px solid #d0dfee;
  border-radius: 5px;
  background: #f0f6fc;
  color: #275d98;
  font-size: 11px;
  font-weight: 600;
}
.message-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 600;
  color: #275d98;
}
.message-state i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.message-state.failed,
.message-state.interrupted {
  color: #a33f35;
}
.message-state.cancelled {
  color: #526275;
}

/* Inline ThoughtChain */
.thought-chain {
  margin-bottom: 14px;
  border: 1px solid #e1e9f2;
  border-radius: 8px;
  background: #f8fafd;
  overflow: hidden;
}
.thought-summary {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 0;
  background: transparent;
  color: #364b61;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s;
}
.thought-summary:hover {
  background: #eef4fb;
}
.chain-spinner {
  width: 12px;
  height: 12px;
  flex: none;
  border: 1.8px solid #c3d6ea;
  border-top-color: #275d98;
  border-radius: 50%;
  animation: agent-spin 0.85s linear infinite;
}
.chain-done-icon {
  font-size: 14px;
  color: #2b7251;
  flex: none;
}
.chain-done-icon.failed,
.chain-done-icon.interrupted {
  color: #a33f35;
}
.chain-done-icon.cancelled {
  color: #64748b;
}
.chain-headline {
  flex: 1;
  min-width: 0;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chain-meta {
  font-size: 11px;
  color: #64748b;
  flex: none;
}
.chain-chevron {
  font-size: 12px;
  color: #64748b;
  transition: transform 0.18s ease;
}
.thought-chain.expanded .chain-chevron {
  transform: rotate(180deg);
}

.thought-steps {
  list-style: none;
  margin: 0;
  padding: 4px 12px 10px 18px;
  border-top: 1px solid #e6edf5;
  display: grid;
  gap: 8px;
}
.thought-steps li {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding-left: 4px;
}
.thought-steps li:not(:last-child)::before {
  content: "";
  position: absolute;
  left: 7px;
  top: 14px;
  bottom: -10px;
  width: 1px;
  background: #d5e1ee;
}
.step-dot {
  width: 7px;
  height: 7px;
  margin-top: 5px;
  border-radius: 50%;
  background: #275d98;
  flex: none;
  z-index: 1;
}
.thought-steps li.tool_error .step-dot {
  background: #a33f35;
}
.thought-steps li.delegate_start .step-dot,
.thought-steps li.delegate_end .step-dot {
  background: #a05d13;
}
.thought-steps li.latest .step-dot {
  box-shadow: 0 0 0 3px rgba(39, 93, 152, 0.2);
}
.step-content {
  flex: 1;
  min-width: 0;
}
.step-head {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  font-size: 12px;
}
.step-head strong {
  font-weight: 600;
  color: #1b293a;
}
.step-actor {
  padding: 0 5px;
  border-radius: 4px;
  background: #e9f0f8;
  color: #365779;
  font-size: 10px;
}
.step-dur {
  margin-left: auto;
  font-size: 11px;
  color: #64748b;
}
.step-detail {
  margin: 2px 0 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: #526275;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* Markdown Typography */
.chat-markdown {
  color: #1e2d3d;
  font-size: 14px;
  line-height: 1.78;
  overflow-wrap: anywhere;
}
.chat-markdown.streaming::after {
  content: "";
  display: inline-block;
  width: 2px;
  height: 1em;
  margin-left: 3px;
  vertical-align: -2px;
  background: #275d98;
  animation: cursor-blink 0.9s steps(2) infinite;
}
.chat-markdown :deep(p) {
  margin: 0 0 12px;
}
.chat-markdown :deep(p:last-child) {
  margin-bottom: 0;
}
.chat-markdown :deep(h1),
.chat-markdown :deep(h2),
.chat-markdown :deep(h3),
.chat-markdown :deep(h4) {
  color: #1b293a;
  font-size: 15px;
  line-height: 1.5;
  margin: 18px 0 8px;
  font-weight: 700;
}
.chat-markdown :deep(h1:first-child),
.chat-markdown :deep(h2:first-child),
.chat-markdown :deep(h3:first-child) {
  margin-top: 2px;
}
.chat-markdown :deep(ul),
.chat-markdown :deep(ol) {
  padding-left: 20px;
  margin: 8px 0 14px;
}
.chat-markdown :deep(li) {
  margin: 5px 0;
}
.chat-markdown :deep(table) {
  display: block;
  max-width: 100%;
  overflow-x: auto;
  border-collapse: collapse;
  margin: 12px 0;
  font-size: 12.5px;
}
.chat-markdown :deep(th),
.chat-markdown :deep(td) {
  border: 1px solid #dbe4ee;
  padding: 8px 12px;
  min-width: 72px;
  text-align: left;
}
.chat-markdown :deep(th) {
  background: #f3f7fc;
  color: #364b61;
  font-weight: 650;
}
.chat-markdown :deep(pre) {
  background: #f3f7fc;
  border: 1px solid #dce5ef;
  border-radius: 8px;
  padding: 12px;
  overflow: auto;
  font-size: 12px;
  line-height: 1.6;
}
.chat-markdown :deep(code) {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 0.9em;
  padding: 1px 4px;
  border-radius: 4px;
  background: #f1f5f9;
}
.chat-markdown :deep(pre code) {
  padding: 0;
  background: none;
}
.chat-markdown :deep(blockquote) {
  border-left: 3px solid #275d98;
  margin: 12px 0;
  padding: 4px 0 4px 14px;
  color: #526275;
  background: #f8fafd;
}
.chat-markdown :deep(a) {
  color: #275d98;
}
.chat-markdown :deep(.evidence-reference) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  padding: 0 5px;
  margin: 0 2px;
  font: 600 11px/1.65 ui-monospace, monospace;
  vertical-align: 1px;
  border-radius: 4px;
  border: 1px solid #bfd4eb;
  background: #eaf2fb;
  color: #275d98;
  text-decoration: none;
  transition: background 0.15s, border-color 0.15s, transform 0.12s;
}
.chat-markdown :deep(.evidence-reference:hover) {
  background: #d7e7f9;
  border-color: #7ca7d6;
  transform: translateY(-1px);
}

.reply-skeleton {
  display: grid;
  gap: 10px;
  padding: 8px 0 14px;
}
.reply-skeleton span {
  display: block;
  height: 12px;
  border-radius: 4px;
  background: linear-gradient(90deg, #edf2f7 25%, #e2eaf3 50%, #edf2f7 75%);
  background-size: 200% 100%;
  animation: skeleton-shimmer 1.4s ease-in-out infinite;
}

.message-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid #ebc9c5;
  border-radius: 8px;
  background: #fdf3f2;
  color: #9e3f35;
  font-size: 12.5px;
  line-height: 1.6;
}
.message-error.cancelled {
  color: #526275;
  background: #f4f7fa;
  border-color: #dbe4ee;
}
.message-error .el-icon {
  margin-top: 3px;
}
.message-note {
  color: #64748b;
  font-size: 12.5px;
}

.message-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid #edf2f7;
}
.message-actions button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border: 1px solid #dbe4ee;
  border-radius: 6px;
  background: #f8fafd;
  color: #425a72;
  font: inherit;
  font-size: 11.5px;
  font-weight: 550;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s, color 0.15s;
}
.message-actions button:hover {
  border-color: #96b7db;
  background: #edf4fc;
  color: #275d98;
}
.message-actions time {
  margin-left: auto;
  color: #7d8fa2;
  font-size: 11px;
}

@keyframes message-arrive {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes agent-spin {
  to { transform: rotate(360deg); }
}
@keyframes cursor-blink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0; }
}
@keyframes skeleton-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

@media (max-width: 600px) {
  .assistant-message-row { gap: 8px; }
  .assistant-mark { width: 26px; height: 26px; border-radius: 6px; }
  .assistant-body { padding: 12px 13px 9px; }
  .user-message { max-width: 92%; font-size: 13px; padding: 10px 13px; }
  .chat-markdown { font-size: 13.5px; }
  .message-actions button { padding: 5px 7px; font-size: 11px; }
}
</style>
