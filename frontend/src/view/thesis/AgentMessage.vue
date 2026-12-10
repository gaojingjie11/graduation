<template>
  <article class="chat-turn" :data-turn="task.turn">
    <div class="user-message-row">
      <div class="user-message">
        <span v-if="parsedPrompt.contextLabel" class="user-context-pill mono">{{ parsedPrompt.contextLabel }}</span>
        <p>{{ parsedPrompt.question }}</p>
      </div>
    </div>

    <div class="assistant-message-row">
      <div class="assistant-mark" :class="{ active }">
        <el-icon><Cpu /></el-icon>
      </div>

      <div class="assistant-body">
        <header v-if="!active && task.status !== 'completed' && !task.events.length" class="assistant-label">
          <span class="message-state" :class="task.status">
            <i />{{ labels[task.status] }}
          </span>
        </header>

        <div v-if="active || (task.eventCount ?? task.events.length)" class="thought-chain" :class="{ expanded: chainOpen }">
          <button
            type="button"
            class="thought-summary"
            :aria-expanded="chainOpen"
            @click="chainToggle"
          >
            <span v-if="active" class="chain-spinner" />
            <el-icon v-else class="chain-done-icon" :class="task.status">
              <component :is="task.status === 'completed' ? CircleCheck : Warning" />
            </el-icon>
            <span v-if="active" class="chain-role">{{ actorLabel(activeActor) }}</span>
            <span class="chain-headline">{{ active ? chainHeadline : completedHeadline }}</span>
            <span class="chain-meta mono">
              {{ active ? `${task.events.length} 步` : totalDurationLabel }}
            </span>
            <el-icon class="chain-chevron"><ArrowDown /></el-icon>
          </button>

          <Transition name="chain-reveal">
          <ol v-if="chainOpen && stepEvents.length" class="thought-steps">
            <li v-for="(event, index) in stepEvents" :key="event.id" :class="[event.type, { latest: active && index === stepEvents.length - 1 }]">
              <span class="step-dot" />
              <div class="step-content">
                <div class="step-head">
                  <strong>{{ event.title }}</strong>
                  <span class="step-actor">{{ actorLabel(event.actor) }}</span>
                  <span v-if="event.durationMs !== undefined" class="step-dur mono">{{ (event.durationMs / 1000).toFixed(1) }}s</span>
                </div>
                <p v-if="event.summary" class="step-detail">{{ event.summary }}</p>
              </div>
            </li>
          </ol>
          </Transition>
          <p v-if="chainOpen && chainLoading" class="step-detail" role="status">正在加载协同过程…</p>
          <p v-else-if="chainOpen && chainError" class="step-detail" role="alert">{{ chainError }}</p>
        </div>

        <div v-if="task.result || task.draft" class="chat-markdown" :class="{ streaming: active && !!task.draft && !task.alertReview }"
          v-html="rendered" @click="referenceClick" />
        <div v-else-if="active" class="reply-skeleton" aria-label="正在生成分析结果">
          <span style="width: 78%" />
          <span style="width: 92%" />
          <span style="width: 54%" />
        </div>
        <p v-else-if="!task.error" class="message-note">这一轮没有生成最终回复。</p>

        <p v-if="protectedEvidence" class="protected-evidence">
          <el-icon><Lock /></el-icon>{{ protectedEvidence }}
        </p>
        <AgentActionCards v-if="task.status === 'completed'" :ids="task.proposals ?? []" :navigation="task.navigation ?? []" />
        <!-- Inline Interactive Evidence Preview Card -->
        <div v-if="chartableEvidence.length" class="inline-evidence-wrap">
          <div class="inline-evidence-head">
            <button type="button" class="inline-toggle" :aria-expanded="inlineChartsOpen" @click="inlineChartsOpen = !inlineChartsOpen">
              <el-icon><DataLine /></el-icon>
              <span>采样曲线 · {{ chartableEvidence.length }} 项</span>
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
          <button v-if="!readOnly && ['failed', 'cancelled', 'interrupted'].includes(task.status)" type="button" @click="emit('retry')">
            <el-icon><Refresh /></el-icon>重新提问
          </button>
          <button type="button" @click="emit('inspect', 'sources')">
            <el-icon><Collection /></el-icon>证据 <span class="mono">{{ evidenceCount }}</span>
          </button>
          <button type="button" @click="emit('inspect', 'process')">
            <el-icon><Connection /></el-icon>轨迹
          </button>
          <button
            v-if="cryptoSummary"
            type="button"
            class="crypto-pill mono"
            title="查看完整密码与链路分段耗时明细"
            @click="emit('inspect', 'process')"
          >
            <el-icon><Lock /></el-icon>{{ cryptoSummary }}
          </button>
          <button v-if="task.result" type="button" @click="copy">
            <el-icon><DocumentCopy /></el-icon>{{ copied ? '已复制' : '复制' }}
          </button>
          <span class="action-meta mono">
            <span v-if="task.model" class="model-tag" :title="task.requestedModel ? `原选模型 ${task.requestedModel}` : undefined">
              {{ task.requestedModel ? '备用 · ' : '' }}{{ task.model }}
            </span>
            <time>{{ clock(task.createdAt) }}</time>
          </span>
        </footer>
      </div>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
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
  Lock,
  Warning,
} from '@element-plus/icons-vue';
import { getAgentTask, type AgentEvent, type AgentTask, type TaskStatus } from '../../api/thesis/agent';
import AgentActionCards from './AgentActionCards.vue';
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

const props = defineProps<{ task: AgentTask; readOnly?: boolean }>();
const emit = defineEmits<{ inspect: [tab: 'sources' | 'process', reference?: string]; retry: [] }>();

const labels: Record<TaskStatus, string> = {
  running: '分析中',
  cancelling: '正在停止',
  completed: '已完成',
  failed: '回复失败',
  cancelled: '已停止',
  interrupted: '服务中断',
};

const active = computed(() => ['running', 'cancelling'].includes(props.task.status));
const parsedPrompt = computed(() => {
  const raw = props.task.prompt ?? '';
  const match = raw.match(/^([\s\S]*?)\n\n【工况：([^｜\]]+)｜([\s\S]+)】$/);
  if (!match) return { question: raw, contextLabel: '' };
  return { question: match[1].trim(), contextLabel: match[2].trim() };
});
function actorLabel(actor:string) { return actor==='data' ? '数据专家' : actor==='maintenance' ? '运维专家' : '主控调度'; }
const latestEvent=computed(()=>props.task.events[props.task.events.length-1]);
const activeActor=computed(()=>latestEvent.value?.actor??'coordinator');
const completedHeadline=computed(()=>{
  const included=new Set([...props.task.actors??[], ...stepEvents.value.map(item=>item.actor)]);
  const actors=['coordinator','data','maintenance'].filter(actor=>included.has(actor as AgentEvent['actor'])).map(actorLabel);
  return props.task.status==='completed' && actors.length ? `已协同 ${actors.join(' · ')}` : labels[props.task.status];
});
const protectedEvidence=computed(()=>{
  const evidence=(props.task.evidence??[]).map(item=>item.data as {redacted?:boolean;lockedHighClearanceCount?:number} | undefined);
  const restrictedSamples=evidence.some(item=>item?.redacted);
  const locked=evidence.reduce((sum,item)=>sum+(item?.lockedHighClearanceCount??0),0);
  return [restrictedSamples?'部分诊断仅展示定性结果':'',locked?`${locked} 个规程章节受密级限制`:''].filter(Boolean).join(' · ');
});
const chainOpen = ref(false);
const chainLoading=ref(false);
const chainError=ref('');
const loadedEvents=ref<AgentEvent[]>([]);
const stepEvents=computed(()=>props.task.events.length ? props.task.events : loadedEvents.value);
let chainController:AbortController|undefined;
const inlineChartsOpen = ref(false);

async function chainToggle() {
  chainOpen.value = !chainOpen.value;
  if (!chainOpen.value || stepEvents.value.length || active.value || chainLoading.value) return;
  const controller=new AbortController();
  chainController=controller;
  chainLoading.value=true;
  chainError.value='';
  try {
    loadedEvents.value=(await getAgentTask(props.task.id,controller.signal)).events;
  } catch {
    if (!controller.signal.aborted) chainError.value='协同过程暂时无法读取，收起后可重试。';
  } finally {
    if (!controller.signal.aborted) chainLoading.value=false;
  }
}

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
    if (props.task.thinkingActive) return '正在分析…';
    return props.task.events[props.task.events.length - 1]?.title ?? '正在准备…';
  }
  return labels[props.task.status];
});

const totalDurationLabel = computed(() => {
  const first = props.task.events[0]?.at;
  const last = latestEvent.value?.at;
  const ms = Date.parse(last ?? '') - Date.parse(first ?? '');
  if (ms > 0) return `${(ms / 1000).toFixed(1)}s`;
  const diff = Date.parse(props.task.updatedAt) - Date.parse(props.task.createdAt);
  return diff > 0 && !active.value ? `${(diff / 1000).toFixed(1)}s` : '';
});

const cryptoSummary = computed(() => {
  const t = props.task.timingBreakdown;
  if (!t) return '';
  const keyMs = t.keyIssueMs ?? 0;
  const abeMs = t.abeDecMs ?? 0;
  const aesMs = t.aesDecMs ?? 0;
  if (keyMs <= 0 && abeMs <= 0 && aesMs <= 0) return '';
  const parts: string[] = [];
  if (keyMs > 0) parts.push(`签发 ${keyMs.toFixed(1)} ms`);
  if (abeMs > 0) parts.push(`格 ABE ${abeMs.toFixed(1)} ms`);
  if (aesMs > 0) parts.push(`AES ${aesMs < 1 ? aesMs.toFixed(2) : aesMs.toFixed(1)} ms`);
  return parts.join(' · ');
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
  chainController?.abort();
  if (copyTimer) clearTimeout(copyTimer);
});
</script>

<style scoped>
.protected-evidence { display:flex; align-items:center; gap:6px; padding:6px 8px; border-inline-start:2px solid var(--accent); background:var(--inset); font-size:13px; color:var(--muted); }

.chat-turn { animation: message-arrive 0.24s var(--ease-out); }
.chat-turn + .chat-turn { margin-top: 24px; }

.user-message-row { display: flex; justify-content: flex-end; margin-bottom: 18px; }
.user-message {
  display: flex; flex-direction: column; align-items: flex-start; gap: 6px; max-width: min(82%, 620px); padding: 10px 16px;
  background: var(--inset); border: 1px solid var(--border); border-radius: 18px 18px 4px 18px;
  color: var(--ink); font-size: 14.5px; line-height: 1.7;
}
.user-context-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.6;
}
.user-message p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }

.assistant-message-row { display: flex; align-items: flex-start; gap: 12px; }
.assistant-mark {
  width: 28px; height: 28px; flex: none; display: grid; place-items: center; margin-top: 2px;
  border: 1px solid var(--border); border-radius: 50%; background: var(--surface-raised); color: var(--accent);
}
.assistant-mark.active { border-color: var(--accent); background: var(--accent-soft); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent); }

.assistant-body { flex: 1; min-width: 0; padding: 1px 0 8px; }
.assistant-label {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  margin-bottom: 10px;
}
.assistant-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.assistant-title strong { font-size: 13.5px; font-weight: 700; color: var(--ink); }
.reasoning-badge { padding: 2px 8px; border: 1px solid var(--border-strong); border-radius: 5px; background: var(--accent-soft); color: var(--accent); font-size: 13px; font-weight: 600; }
.message-state { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; font-weight: 600; color: var(--accent); }
.message-state i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.message-state.failed, .message-state.interrupted { color: var(--status-critical); }
.message-state.cancelled { color: var(--muted); }

.thought-chain { margin-bottom: 14px; }
.chain-role { flex:none; max-width:37%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; border-radius:99px; padding:1px 7px; background:var(--accent-soft); color:var(--accent); font-weight:650; }
.chain-reveal-enter-active,.chain-reveal-leave-active { transition: opacity .18s ease, transform .18s ease; }
.chain-reveal-enter-from,.chain-reveal-leave-to { opacity:0; transform:translateY(-4px); }
.thought-summary {
  width: fit-content; max-width:100%; display: flex; align-items: center; gap: 8px; padding: 6px 10px;
  border:1px solid var(--border); border-radius:999px; background:var(--surface-raised); color:var(--ink); font:inherit; font-size:13px; text-align: left; cursor: pointer;
  transition: background 0.15s;
}
.thought-summary:hover { background: var(--accent-soft); }
.thought-summary:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.chain-spinner { width: 12px; height: 12px; flex: none; border: 1.8px solid var(--border-strong); border-top-color: var(--accent); border-radius: 50%; animation: agent-spin 0.85s linear infinite; }
.chain-done-icon { font-size: 14px; color: var(--status-normal); flex: none; }
.chain-done-icon.failed, .chain-done-icon.interrupted { color: var(--status-critical); }
.chain-done-icon.cancelled { color: var(--muted); }
.chain-headline { flex: 1; min-width: 0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chain-meta { font-size: 13px; color: var(--muted); flex: none; }
.chain-chevron { font-size: 13px; color: var(--muted); transition: transform 0.18s ease; }
.thought-chain.expanded .chain-chevron { transform: rotate(180deg); }

.thought-steps { list-style: none; margin: 0; padding: 10px 8px 4px 13px; display: grid; gap: 8px; }
.thought-steps li { position: relative; display: flex; align-items: flex-start; gap: 10px; padding-left: 4px; }
.thought-steps li:not(:last-child)::before { content: ""; position: absolute; left: 7px; top: 14px; bottom: -10px; width: 1px; background: var(--border-strong); }
.step-dot { width: 7px; height: 7px; margin-top: 5px; border-radius: 50%; background: var(--accent); flex: none; z-index: 1; }
.thought-steps li.tool_error .step-dot { background: var(--status-critical); }
.thought-steps li.delegate_start .step-dot, .thought-steps li.delegate_end .step-dot { background: var(--heat); }
.thought-steps li.latest .step-dot { box-shadow: 0 0 0 3px var(--accent-soft); }
.step-content { flex: 1; min-width: 0; }
.step-head { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 13px; }
.step-head strong { font-weight: 600; color: var(--ink); }
.step-actor { padding: 0 5px; border-radius: 4px; background: var(--accent-soft); color: var(--accent); font-size: 13px; font-weight: 600; }
.step-dur { margin-left: auto; font-size: 13px; color: var(--muted); }
.step-detail { margin: 2px 0 0; font-size: 13px; line-height: 1.5; color: var(--muted); white-space: pre-wrap; overflow-wrap: anywhere; }

/* Markdown Typography */
.chat-markdown { color: var(--ink); font-size: 15px; line-height: 1.75; overflow-wrap: anywhere; }
.chat-markdown.streaming > :deep(:last-child:is(p,h1,h2,h3,h4,li,blockquote)::after),
.chat-markdown.streaming:not(:has(> :last-child:is(p,h1,h2,h3,h4,li,blockquote)))::after {
  content: ""; display: inline-block; width: 2px; height: 1em; margin-left: 3px; vertical-align: -2px;
  background: var(--accent); animation: cursor-blink 1.3s ease-in-out infinite;
}
.chat-markdown :deep(p) { margin: 0 0 12px; }
.chat-markdown :deep(p:last-child) { margin-bottom: 0; }
.chat-markdown :deep(h1), .chat-markdown :deep(h2), .chat-markdown :deep(h3), .chat-markdown :deep(h4) {
  color: var(--ink); font-size: 15px; line-height: 1.5; margin: 18px 0 8px; font-weight: 700;
}
.chat-markdown :deep(h1:first-child), .chat-markdown :deep(h2:first-child), .chat-markdown :deep(h3:first-child) { margin-top: 2px; }
.chat-markdown :deep(ul), .chat-markdown :deep(ol) { padding-left: 20px; margin: 8px 0 14px; }
.chat-markdown :deep(li) { margin: 5px 0; }
.chat-markdown :deep(table) { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; margin: 12px 0; font-size: 13px; }
.chat-markdown :deep(th), .chat-markdown :deep(td) { border: 1px solid var(--border); padding: 8px 12px; min-width: 72px; text-align: left; }
.chat-markdown :deep(th) { background: var(--surface-raised); color: var(--ink); font-weight: 650; }
.chat-markdown :deep(pre) { background: var(--surface-raised); border: 1px solid var(--border); border-radius: 8px; padding: 12px; overflow: auto; font-size: 13px; line-height: 1.6; }
.chat-markdown :deep(code) { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 0.9em; padding: 1px 4px; border-radius: 4px; background: var(--inset); }
.chat-markdown :deep(pre code) { padding: 0; background: none; }
.chat-markdown :deep(blockquote) { border-left: 3px solid var(--accent); margin: 12px 0; padding: 4px 0 4px 14px; color: var(--muted); background: var(--surface-raised); }
.chat-markdown :deep(a) { color: var(--accent); }
.chat-markdown :deep(.evidence-reference) {
  display: inline-flex; align-items: center; justify-content: center; min-width: 24px; padding: 0 5px; margin: 0 2px;
  font: 600 13px/1.65 ui-monospace, monospace; vertical-align: 1px; border-radius: 4px;
  border: 1px solid var(--border-strong); background: var(--accent-soft); color: var(--accent); text-decoration: none;
  transition: background 0.15s, border-color 0.15s, transform 0.12s;
}
.chat-markdown :deep(.evidence-reference:hover) { background: var(--rail-raised); border-color: var(--accent); transform: translateY(-1px); }

/* Inline Evidence Charts */
.inline-evidence-wrap { margin-top: 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-raised); overflow: hidden; }
.inline-evidence-head { border-bottom: 1px solid transparent; }
.inline-toggle {
  width: 100%; display: flex; align-items: center; gap: 7px; padding: 8px 12px;
  border: 0; background: transparent; color: var(--ink); font: inherit; font-size: 13px; font-weight: 620; cursor: pointer;
}
.inline-toggle:hover { background: var(--inset); }
.corr-tag { padding: 1px 7px; border-radius: 999px; background: var(--heat-soft); color: var(--heat); font-size: 13px; }
.toggle-arrow { margin-left: auto; color: var(--muted); transition: transform .18s; }
.toggle-arrow.open { transform: rotate(180deg); }
.inline-evidence-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 10px; padding: 0 10px 10px; }
.inline-chart-card { border: 1px solid var(--border); border-radius: 8px; background: var(--surface); padding: 9px 10px; }
.ic-head { display: flex; align-items: center; gap: 7px; margin-bottom: 6px; font-size: 13px; }
.ic-id { padding: 1px 6px; border: 0; border-radius: 4px; background: var(--accent-soft); color: var(--accent); font-size: 13px; font-weight: 700; cursor: pointer; }
.ic-head strong { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--ink); }
.ic-more { border: 0; background: transparent; color: var(--accent); font-size: 13px; font-weight: 600; cursor: pointer; }
.ic-canvas { height: 165px; }

.reply-skeleton { display: grid; gap: 10px; padding: 8px 0 14px; }
.reply-skeleton span { display: block; height: 12px; border-radius: 4px; background: linear-gradient(90deg, var(--inset) 25%, var(--border) 50%, var(--inset) 75%); background-size: 200% 100%; animation: skeleton-shimmer 1.4s ease-in-out infinite; }
.message-error { display: flex; align-items: flex-start; gap: 8px; margin-top: 12px; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--status-critical) 35%, var(--border)); border-radius: 8px; background: var(--danger-soft); color: var(--status-critical); font-size: 13px; line-height: 1.6; }
.message-error.cancelled { color: var(--muted); background: var(--surface-raised); border-color: var(--border); }
.message-error .el-icon { margin-top: 3px; }
.message-note { color: var(--muted); font-size: 13px; }

.message-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 12px; padding-top: 6px; }
.message-actions button {
  display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 8px;
  border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--muted);
  font: inherit; font-size: 12.5px; font-weight: 540; cursor: pointer;
  transition: border-color 0.15s, background 0.15s, color 0.15s;
}
.message-actions button:hover { background: var(--inset); color: var(--ink); }
.message-actions button.crypto-pill {
  border-color: color-mix(in srgb, var(--accent) 24%, var(--border));
  background: color-mix(in srgb, var(--accent-soft) 50%, transparent);
  color: var(--accent);
  font-size: 12.5px;
}
.message-actions button.crypto-pill:hover { border-color: var(--accent); background: var(--accent-soft); color: var(--accent); }
.message-actions .action-meta { margin-left: auto; display: inline-flex; align-items: center; gap: 8px; color: var(--muted); font-size: 12px; }
.message-actions .model-tag { padding: 1px 6px; border-radius: 5px; background: var(--inset); color: var(--muted); font-size: 12px; }

@keyframes message-arrive { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
@keyframes agent-spin { to { transform: rotate(360deg); } }
@keyframes cursor-blink { 0%, 100% { opacity: 1; } 50% { opacity: .25; } }
@keyframes skeleton-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@media (max-width: 600px) {
  .assistant-message-row { gap: 8px; }
  .assistant-mark { width: 26px; height: 26px; border-radius: 6px; }
  .user-message { max-width: 92%; font-size: 14px; padding: 10px 13px; }
  .message-actions button { padding: 5px 7px; font-size: 13px; }
}
@media (prefers-reduced-motion: reduce) {
  .chat-turn,.chain-spinner,.reply-skeleton span,.chat-markdown.streaming::after,.chat-markdown.streaming > :deep(*::after) { animation: none; }
  .chain-reveal-enter-active,.chain-reveal-leave-active { transition: none; }
}
</style>
