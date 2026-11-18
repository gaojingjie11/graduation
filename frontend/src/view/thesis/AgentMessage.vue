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
            <span v-if="task.turn" class="turn-pill">第 {{ task.turn }} 轮</span>
            <span v-if="task.reasoningLevel" class="reasoning-badge">
              {{ reasoningLabels[task.reasoningLevel] }}推理
            </span>
          </div>
          <span v-if="task.status !== 'completed'" class="message-state" :class="task.status">
            <i />{{ labels[task.status] }}
          </span>
        </header>

        <!-- Multi-Agent Live Pipeline Strip -->
        <div v-if="active || task.events.length" class="agent-flow-strip" :class="{ running: active }" aria-label="多智能体协同流程">
          <template v-for="(stage, idx) in pipelineStages" :key="stage.id">
            <div class="flow-pill" :class="stage.state">
              <i />
              <span>{{ stage.label }}</span>
            </div>
            <span v-if="idx < pipelineStages.length - 1" class="flow-connector" :class="{ lit: stage.state === 'done' || stage.state === 'active' }" />
          </template>
        </div>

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

        <!-- Inline Interactive Evidence Preview Card -->
        <div v-if="chartableEvidence.length" class="inline-evidence-wrap">
          <div class="inline-evidence-head">
            <button type="button" class="inline-toggle" @click="inlineChartsOpen = !inlineChartsOpen">
              <el-icon><DataLine /></el-icon>
              <span>内嵌采样趋势证据 · {{ chartableEvidence.length }} 项</span>
              <span v-if="featuredCorrelation !== null" class="corr-tag mono">
                r = {{ featuredCorrelation > 0 ? `+${featuredCorrelation}` : featuredCorrelation }}
              </span>
              <el-icon class="toggle-arrow" :class="{ open: inlineChartsOpen }"><ArrowDown /></el-icon>
            </button>
          </div>
          <div v-if="inlineChartsOpen" class="inline-evidence-grid">
            <div v-for="entry in chartableEvidence" :key="entry.item.id" class="inline-chart-card">
              <div class="ic-head">
                <button type="button" class="ic-id mono" @click="emit('inspect', 'sources', entry.item.id)">
                  {{ entry.item.id }}
                </button>
                <strong>{{ entry.item.title }}</strong>
                <button type="button" class="ic-more" @click="emit('inspect', 'sources', entry.item.id)">核对详情</button>
              </div>
              <div class="ic-canvas">
                <ChartCanvas :option="entry.option" :label="entry.item.title" />
              </div>
            </div>
          </div>
        </div>

        <div v-if="task.error" class="message-error" :class="{ cancelled: task.status === 'cancelled' }">
          <el-icon><Warning /></el-icon>
          <span>{{ task.error }}</span>
        </div>

        <footer v-if="!active || task.evidence.length" class="message-actions">
          <button v-if="['failed', 'cancelled', 'interrupted'].includes(task.status)" type="button" @click="emit('retry')">
            <el-icon><Refresh /></el-icon>重新提问
          </button>
          <button type="button" @click="emit('inspect', 'sources')">
            <el-icon><Collection /></el-icon>同屏对照依据 <span class="mono">{{ evidenceCount }}</span>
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
  DataLine,
  DocumentCopy,
  Refresh,
  Warning,
} from '@element-plus/icons-vue';
import type { AgentTask, TaskStatus } from '../../api/thesis/agent';
import ChartCanvas from '../../compoents/AsyncDataEcharts/ChartCanvas.vue';
import { extractChartableEvidence } from './evidenceChart';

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
const inlineChartsOpen = ref(true);

watch(active, (isActive, wasActive) => {
  if (wasActive && !isActive && userToggled.value === undefined) {
    userToggled.value = false;
  }
});

function chainToggle() {
  userToggled.value = !chainOpen.value;
}

const pipelineStages = computed(() => {
  const events = props.task.events ?? [];
  const hasTools = events.some((e) => e.tool || e.type.startsWith('tool'));
  const hasMaint = events.some((e) => e.actor === 'maintenance' || e.type === 'delegate_start' || e.type === 'delegate_end');
  const done = props.task.status === 'completed';

  const stageState = (condDone: boolean, condActive: boolean) =>
    done || condDone ? 'done' : condActive ? 'active' : 'idle';

  return [
    { id: 'coord', label: '主控调度', state: stageState(events.length > 0, active.value && !events.length) },
    { id: 'mcp', label: 'MCP 采样取证', state: stageState(hasTools && (hasMaint || done || !!props.task.draft), active.value && hasTools && !hasMaint) },
    { id: 'expert', label: '运维专家协审', state: stageState(done && hasMaint, active.value && hasMaint) },
    { id: 'verify', label: '引用核验', state: done ? 'done' : active.value && (props.task.draft || props.task.thinkingActive) ? 'active' : 'idle' },
  ];
});

const chartableEvidence = computed(() => extractChartableEvidence(props.task.evidence ?? []).slice(0, 2));
const featuredCorrelation = computed(() => {
  const item = chartableEvidence.value.find((entry) => entry.correlation !== undefined && entry.correlation !== null);
  return item?.correlation ?? null;
});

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
.chat-turn { animation: message-arrive 0.24s var(--ease-out); }
.chat-turn + .chat-turn { margin-top: 24px; }

.user-message-row { display: flex; justify-content: flex-end; margin-bottom: 14px; }
.user-message {
  display: flex; align-items: flex-start; gap: 10px; max-width: min(82%, 640px); padding: 11px 16px;
  background: var(--accent); border: 1px solid var(--accent-hover); border-radius: 16px 16px 4px 16px;
  color: #f8fbff; font-size: 13.5px; line-height: 1.7; box-shadow: 0 4px 12px #2254b824;
}
.user-message p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.user-turn-tag { flex: none; margin-top: 2px; padding: 1px 6px; border-radius: 4px; background: rgba(255, 255, 255, 0.16); color: #dce8ff; font-size: 10px; }

.assistant-message-row { display: flex; align-items: flex-start; gap: 12px; }
.assistant-mark {
  width: 32px; height: 32px; flex: none; display: grid; place-items: center;
  border: 1px solid #cbd7eb; border-radius: 9px; background: #fff; color: var(--accent);
}
.assistant-mark.active { border-color: #7ea3eb; background: var(--accent-soft); box-shadow: 0 0 0 3px #2254b81f; }

.assistant-body {
  flex: 1; min-width: 0; padding: 15px 18px 11px;
  background: #ffffff; border: 1px solid var(--border); border-radius: 4px 16px 16px 16px;
  box-shadow: 0 4px 14px #15213206;
}
.assistant-label {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding-bottom: 10px; margin-bottom: 12px; border-bottom: 1px solid #edf2f8;
}
.assistant-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.assistant-title strong { font-size: 13.5px; font-weight: 700; color: var(--ink); }
.turn-pill { padding: 1px 7px; border-radius: 4px; background: var(--surface-raised); color: var(--muted); font-size: 10.5px; }
.reasoning-badge { padding: 2px 8px; border: 1px solid #ccd9f2; border-radius: 5px; background: var(--accent-soft); color: var(--accent); font-size: 11px; font-weight: 600; }
.message-state { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 600; color: var(--accent); }
.message-state i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.message-state.failed, .message-state.interrupted { color: var(--status-critical); }
.message-state.cancelled { color: var(--muted); }

/* Live Multi-Agent Collaboration Flow Strip */
.agent-flow-strip {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
  margin-bottom: 10px; padding: 7px 10px; border: 1px solid #e3ebf5; border-radius: 9px; background: #f8fafd;
}
.flow-pill {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 2px 8px; border-radius: 999px; border: 1px solid #d7e1ef; background: #fff;
  color: #6b7b92; font-size: 11px; font-weight: 550; transition: all .2s;
}
.flow-pill i { width: 6px; height: 6px; border-radius: 50%; background: #bac7d9; }
.flow-pill.done { border-color: #bfd6f8; background: var(--accent-soft); color: var(--accent); font-weight: 620; }
.flow-pill.done i { background: var(--accent); }
.flow-pill.active { border-color: #e69567; background: var(--heat-soft); color: #b94c19; font-weight: 650; }
.flow-pill.active i { background: var(--heat); animation: node-pulse 1.2s ease-in-out infinite; }
.flow-connector { width: 16px; height: 1.5px; background: #d4dfec; flex: none; }
.flow-connector.lit { background: linear-gradient(90deg, var(--accent), var(--heat)); }

/* Inline ThoughtChain */
.thought-chain { margin-bottom: 14px; border: 1px solid #dfe7f2; border-radius: 9px; background: var(--surface-raised); overflow: hidden; }
.thought-summary {
  width: 100%; display: flex; align-items: center; gap: 8px; padding: 8px 12px;
  border: 0; background: transparent; color: var(--ink); font: inherit; font-size: 12px; text-align: left; cursor: pointer;
  transition: background 0.15s;
}
.thought-summary:hover { background: #edf2fa; }
.chain-spinner { width: 12px; height: 12px; flex: none; border: 1.8px solid #c3d5f3; border-top-color: var(--accent); border-radius: 50%; animation: agent-spin 0.85s linear infinite; }
.chain-done-icon { font-size: 14px; color: var(--status-normal); flex: none; }
.chain-done-icon.failed, .chain-done-icon.interrupted { color: var(--status-critical); }
.chain-done-icon.cancelled { color: var(--muted); }
.chain-headline { flex: 1; min-width: 0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chain-meta { font-size: 11px; color: var(--muted); flex: none; }
.chain-chevron { font-size: 12px; color: var(--muted); transition: transform 0.18s ease; }
.thought-chain.expanded .chain-chevron { transform: rotate(180deg); }

.thought-steps { list-style: none; margin: 0; padding: 6px 12px 10px 18px; border-top: 1px solid #e6edf5; display: grid; gap: 8px; }
.thought-steps li { position: relative; display: flex; align-items: flex-start; gap: 10px; padding-left: 4px; }
.thought-steps li:not(:last-child)::before { content: ""; position: absolute; left: 7px; top: 14px; bottom: -10px; width: 1px; background: #d4e0ef; }
.step-dot { width: 7px; height: 7px; margin-top: 5px; border-radius: 50%; background: var(--accent); flex: none; z-index: 1; }
.thought-steps li.tool_error .step-dot { background: var(--status-critical); }
.thought-steps li.delegate_start .step-dot, .thought-steps li.delegate_end .step-dot { background: var(--heat); }
.thought-steps li.latest .step-dot { box-shadow: 0 0 0 3px #2254b828; }
.step-content { flex: 1; min-width: 0; }
.step-head { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 12px; }
.step-head strong { font-weight: 600; color: var(--ink); }
.step-actor { padding: 0 5px; border-radius: 4px; background: var(--accent-soft); color: var(--accent); font-size: 10px; font-weight: 600; }
.step-dur { margin-left: auto; font-size: 11px; color: var(--muted); }
.step-detail { margin: 2px 0 0; font-size: 11.5px; line-height: 1.5; color: var(--muted); white-space: pre-wrap; overflow-wrap: anywhere; }

/* Markdown Typography */
.chat-markdown { color: var(--ink); font-size: 14px; line-height: 1.78; overflow-wrap: anywhere; }
.chat-markdown.streaming::after {
  content: ""; display: inline-block; width: 2px; height: 1em; margin-left: 3px; vertical-align: -2px;
  background: var(--accent); animation: cursor-blink 0.9s steps(2) infinite;
}
.chat-markdown :deep(p) { margin: 0 0 12px; }
.chat-markdown :deep(p:last-child) { margin-bottom: 0; }
.chat-markdown :deep(h1), .chat-markdown :deep(h2), .chat-markdown :deep(h3), .chat-markdown :deep(h4) {
  color: var(--ink); font-size: 15px; line-height: 1.5; margin: 18px 0 8px; font-weight: 700;
}
.chat-markdown :deep(h1:first-child), .chat-markdown :deep(h2:first-child), .chat-markdown :deep(h3:first-child) { margin-top: 2px; }
.chat-markdown :deep(ul), .chat-markdown :deep(ol) { padding-left: 20px; margin: 8px 0 14px; }
.chat-markdown :deep(li) { margin: 5px 0; }
.chat-markdown :deep(table) { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; margin: 12px 0; font-size: 12.5px; }
.chat-markdown :deep(th), .chat-markdown :deep(td) { border: 1px solid var(--border); padding: 8px 12px; min-width: 72px; text-align: left; }
.chat-markdown :deep(th) { background: var(--surface-raised); color: var(--ink); font-weight: 650; }
.chat-markdown :deep(pre) { background: var(--surface-raised); border: 1px solid var(--border); border-radius: 8px; padding: 12px; overflow: auto; font-size: 12px; line-height: 1.6; }
.chat-markdown :deep(code) { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 0.9em; padding: 1px 4px; border-radius: 4px; background: #eff3f9; }
.chat-markdown :deep(pre code) { padding: 0; background: none; }
.chat-markdown :deep(blockquote) { border-left: 3px solid var(--accent); margin: 12px 0; padding: 4px 0 4px 14px; color: var(--muted); background: var(--surface-raised); }
.chat-markdown :deep(a) { color: var(--accent); }
.chat-markdown :deep(.evidence-reference) {
  display: inline-flex; align-items: center; justify-content: center; min-width: 24px; padding: 0 5px; margin: 0 2px;
  font: 600 11px/1.65 ui-monospace, monospace; vertical-align: 1px; border-radius: 4px;
  border: 1px solid #bfd1f1; background: var(--accent-soft); color: var(--accent); text-decoration: none;
  transition: background 0.15s, border-color 0.15s, transform 0.12s;
}
.chat-markdown :deep(.evidence-reference:hover) { background: #dbe6fb; border-color: var(--accent); transform: translateY(-1px); }

/* Inline Evidence Charts */
.inline-evidence-wrap { margin-top: 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-raised); overflow: hidden; }
.inline-evidence-head { border-bottom: 1px solid transparent; }
.inline-toggle {
  width: 100%; display: flex; align-items: center; gap: 7px; padding: 8px 12px;
  border: 0; background: transparent; color: var(--ink); font: inherit; font-size: 12px; font-weight: 620; cursor: pointer;
}
.inline-toggle:hover { background: #edf2fa; }
.corr-tag { padding: 1px 7px; border-radius: 999px; background: var(--heat-soft); color: #b94c19; font-size: 11px; }
.toggle-arrow { margin-left: auto; color: var(--muted); transition: transform .18s; }
.toggle-arrow.open { transform: rotate(180deg); }
.inline-evidence-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 10px; padding: 0 10px 10px; }
.inline-chart-card { border: 1px solid var(--border); border-radius: 8px; background: #fff; padding: 9px 10px; }
.ic-head { display: flex; align-items: center; gap: 7px; margin-bottom: 6px; font-size: 12px; }
.ic-id { padding: 1px 6px; border: 0; border-radius: 4px; background: var(--accent-soft); color: var(--accent); font-size: 10.5px; font-weight: 700; cursor: pointer; }
.ic-head strong { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--ink); }
.ic-more { border: 0; background: transparent; color: var(--accent); font-size: 11px; font-weight: 600; cursor: pointer; }
.ic-canvas { height: 165px; }

.reply-skeleton { display: grid; gap: 10px; padding: 8px 0 14px; }
.reply-skeleton span { display: block; height: 12px; border-radius: 4px; background: linear-gradient(90deg, #edf2f7 25%, #e2eaf3 50%, #edf2f7 75%); background-size: 200% 100%; animation: skeleton-shimmer 1.4s ease-in-out infinite; }
.message-error { display: flex; align-items: flex-start; gap: 8px; margin-top: 12px; padding: 10px 12px; border: 1px solid #ebc9c5; border-radius: 8px; background: #fdf3f2; color: #a33f35; font-size: 12.5px; line-height: 1.6; }
.message-error.cancelled { color: var(--muted); background: var(--surface-raised); border-color: var(--border); }
.message-error .el-icon { margin-top: 3px; }
.message-note { color: var(--muted); font-size: 12.5px; }

.message-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 14px; padding-top: 10px; border-top: 1px solid #edf2f7; }
.message-actions button {
  display: inline-flex; align-items: center; gap: 5px; padding: 5px 9px;
  border: 1px solid var(--border); border-radius: 6px; background: var(--surface-raised); color: #3e526b;
  font: inherit; font-size: 11.5px; font-weight: 550; cursor: pointer;
  transition: border-color 0.15s, background 0.15s, color 0.15s;
}
.message-actions button:hover { border-color: #9bb8e8; background: var(--accent-soft); color: var(--accent); }
.message-actions time { margin-left: auto; color: var(--muted); font-size: 11px; }

@keyframes message-arrive { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
@keyframes agent-spin { to { transform: rotate(360deg); } }
@keyframes node-pulse { 0%, 100% { opacity: 0.45; transform: scale(0.95); } 50% { opacity: 1; transform: scale(1.2); } }
@keyframes cursor-blink { 0%, 100% { opacity: 1; } 50% { opacity: 0; } }
@keyframes skeleton-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@media (max-width: 600px) {
  .assistant-message-row { gap: 8px; }
  .assistant-mark { width: 26px; height: 26px; border-radius: 6px; }
  .assistant-body { padding: 12px 13px 9px; }
  .user-message { max-width: 92%; font-size: 13px; padding: 10px 13px; }
  .chat-markdown { font-size: 13.5px; }
  .message-actions button { padding: 5px 7px; font-size: 11px; }
}
</style>
