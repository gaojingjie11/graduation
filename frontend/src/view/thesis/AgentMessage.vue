<template>
  <article ref="turnRoot" class="chat-turn" :data-turn="task.turn" :data-task-id="task.id" tabindex="-1">
    <div class="user-message-row">
      <div class="user-message">
        <details v-if="parsedPrompt.contextLabel" class="user-context">
          <summary class="user-context-pill" title="查看引用工况">
            {{ parsedPrompt.contextLabel }} <el-icon><ArrowDown /></el-icon>
          </summary>
          <p>{{ parsedPrompt.context }}</p>
        </details>
        <p>{{ parsedPrompt.question }}</p>
      </div>
    </div>

    <div class="assistant-message-row">
      <div class="assistant-mark" :class="{ active }">
        <el-icon><Cpu /></el-icon>
      </div>

      <div class="assistant-body">
        <header v-if="!active && task.status !== 'completed' && !(task.eventCount ?? task.events.length)" class="assistant-label">
          <span class="message-state" :class="task.status">
            <i />{{ labels[task.status] }}
          </span>
        </header>

        <div v-if="hasEvents || showIndex || task.turn" class="thought-chain" :class="{ 'reading-tools': longReply }">
          <button v-if="task.turn" type="button" class="turn-start" :class="{ 'is-inspecting': inspecting }" :title="parsedPrompt.question"
            :aria-label="'回到第 ' + task.turn + ' 轮提问'" @click="readFromStart">第 {{ task.turn }} 轮</button>
          <button v-if="hasEvents"
            type="button"
            class="thought-summary"
            :class="{ 'is-active': inspecting && inspectTab === 'process' }"
            title="查看执行过程和耗时"
            @click="emit('inspect', 'process')"
          >
            <span v-if="active" class="chain-spinner" />
            <el-icon v-else class="chain-done-icon" :class="task.status">
              <component :is="task.status === 'completed' ? CircleCheck : Warning" />
            </el-icon>
            <span v-if="active" class="chain-role">{{ actorLabel(activeActor) }}</span>
            <span class="chain-headline" :aria-live="active ? 'polite' : undefined">{{ active ? chainHeadline : completedHeadline }}</span>
            <span v-if="active && elapsed" class="chain-meta mono" aria-hidden="true">{{ elapsed }}</span>
            <span v-else-if="!active" class="chain-meta mono">{{ totalDurationLabel }}</span>
            <el-icon class="chain-chevron"><ArrowRight /></el-icon>
          </button>
          <button v-if="longReply && evidenceCount" type="button" class="reading-sources"
            :class="{ 'is-active': inspecting && inspectTab === 'sources' }"
            @click="emit('inspect', 'sources')"><el-icon><Collection /></el-icon>证据 {{ evidenceCount }}</button>
          <label v-if="showIndex" class="reply-picker section-picker">
            段落 <span class="mono">{{ reply.sections.length }}</span><el-icon><ArrowDown /></el-icon>
            <select aria-label="跳转到本轮回答段落" @change="jumpToSection">
              <option value="" disabled selected>跳转到段落</option>
              <option v-for="(title, index) in reply.sections" :key="index" :value="index">{{ title }}</option>
            </select>
          </label>
        </div>

        <div v-if="task.result || task.draft" class="chat-markdown" :class="{ streaming: active && !!task.draft && !task.alertReview }"
          v-html="reply.html" @click="referenceClick" />
        <div v-else-if="active" class="progress-line" :class="{ paused: disconnected || task.status === 'cancelling' }">
          <span v-if="evidenceCount">已取得 {{ evidenceCount }} 条证据</span>
          <span v-else-if="task.events.length">已记录 {{ task.events.length }} 个执行事件</span>
        </div>
        <p v-else-if="!task.error" class="message-note">这一轮没有生成最终回复。</p>

        <details v-if="coverage" class="coverage-details">
          <summary>
            <el-icon><DataLine /></el-icon>
            采样覆盖 · {{ coverage.rows.length }} 项
            <span v-if="coverage.gap">{{ coverage.gap }}</span>
            <el-icon class="toggle-arrow"><ArrowDown /></el-icon>
          </summary>
          <p>{{ coverage.period || '各项采样时段' }}（UTC+8）</p>
          <div class="coverage-table" role="region" aria-label="采样覆盖明细" tabindex="0">
            <table>
              <thead>
                <tr><th>指标与依据</th><th>覆盖（分钟）</th><th>缺测（分钟）</th><th v-if="coverage.hasAlignment">对齐点</th></tr>
              </thead>
              <tbody>
                <tr v-for="(row, i) in coverage.rows" :key="i">
                  <td>
                    {{ row.label }}
                    <button type="button" class="ic-id" :aria-label="'查看证据 ' + citationLabel(row.id)"
                      @click="emit('inspect', 'sources', row.id)">{{ citationLabel(row.id) }}</button>
                    <small v-if="!coverage.period">{{ row.period }}</small>
                  </td>
                  <td>{{ row.covered }}</td><td>{{ row.missing }}</td>
                  <td v-if="coverage.hasAlignment">{{ row.aligned ?? '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>

        <p v-if="protectedEvidence" class="protected-evidence">
          <el-icon><Lock /></el-icon>{{ protectedEvidence }}
        </p>
        <AgentActionCards v-if="task.status === 'completed'" :ids="task.proposals ?? []" :navigation="task.navigation ?? []" />
        <!-- Inline Interactive Evidence Preview Card -->
        <div v-if="chartableEvidence.length" ref="chartWrap" class="inline-evidence-wrap">
          <div class="inline-evidence-head">
            <button type="button" class="inline-toggle" :aria-expanded="inlineChartsOpen" @click="toggleCharts">
              <el-icon><DataLine /></el-icon>
              <span>采样曲线 · {{ chartableEvidence.length }} 项</span>
              <el-icon class="toggle-arrow" :class="{ open: inlineChartsOpen }"><ArrowDown /></el-icon>
            </button>
            <div v-if="inlineChartsOpen && chartPages > 1" class="chart-pager" role="group" aria-label="曲线翻页">
              <button type="button" :disabled="chartPage === 0" aria-label="上一组曲线" @click="chartPage--"><el-icon><ArrowLeft /></el-icon></button>
              <span aria-live="polite">{{ chartPage + 1 }} / {{ chartPages }}</span>
              <button type="button" :disabled="chartPage + 1 >= chartPages" aria-label="下一组曲线" @click="chartPage++"><el-icon><ArrowRight /></el-icon></button>
            </div>
          </div>
          <div v-if="inlineChartsOpen" class="inline-evidence-grid">
            <div v-for="entry in visibleCharts" :key="entry.item.id" class="inline-chart-card">
              <div class="ic-head">
                <button type="button" class="ic-id mono" @click="emit('inspect', 'sources', entry.item.id)">
                  {{ entry.item.id }}
                </button>
                <strong :title="entry.item.title">{{ entry.item.title }}</strong>
                <span v-if="entry.correlation != null" class="corr-tag mono">r = {{ entry.correlation }}</span>
                <button type="button" class="ic-more" @click="emit('inspect', 'sources', entry.item.id)">核对详情</button>
              </div>
              <div class="ic-canvas">
                <EvidenceChart :option="entry.option" :label="entry.item.title" />
              </div>
            </div>
          </div>
        </div>

        <div v-if="task.error" class="message-error" :class="{ cancelled: task.status === 'cancelled' }">
          <el-icon><Warning /></el-icon>
          <span>{{ task.error }}</span>
        </div>

        <footer v-if="!active || task.evidence.length" class="message-actions">
          <button v-if="!readOnly && latest && task.status==='interrupted' && task.resumable" type="button" @click="emit('resume')">
            继续只读分析
          </button>
          <button v-if="!readOnly && ['failed', 'cancelled', 'interrupted'].includes(task.status)" type="button" @click="emit('retry')">
            <el-icon><Refresh /></el-icon>重新提问
          </button>
          <button v-if="evidenceCount" type="button" :class="{ 'is-active': inspecting && inspectTab === 'sources' }" @click="emit('inspect', 'sources')">
            <el-icon><Collection /></el-icon>证据 <span class="mono">{{ evidenceCount }}</span>
          </button>
          <button v-if="history.length === 1" type="button" @click="emit('inspect', 'sources', history[0])">
            <el-icon><Collection /></el-icon>{{ citationLabel(history[0]) }}
          </button>
          <label v-else-if="history.length" class="reply-picker">
            历史引用 <span class="mono">{{ history.length }}</span><el-icon><ArrowDown /></el-icon>
            <select aria-label="查看历史引用" @change="openHistory">
              <option value="" disabled selected>选择历史证据</option>
              <option v-for="id in history" :key="id" :value="id">{{ citationLabel(id) }}</option>
            </select>
          </label>
          <button v-if="task.eventCount || task.events.length || task.timingBreakdown" type="button"
            :class="{ 'is-active': inspecting && inspectTab === 'process' }"
            :title="cryptoSummary || '查看执行过程'" @click="emit('inspect', 'process')">
            <el-icon><Connection /></el-icon>执行过程
            <el-icon v-if="cryptoSummary" aria-label="含密码耗时"><Lock /></el-icon>
          </button>
          <button v-if="!active && task.result?.length > 450" type="button" @click="readFromStart">
            <el-icon><Top /></el-icon>本轮开头
          </button>
          <button v-if="task.result" type="button" @click="copy">
            <el-icon><DocumentCopy /></el-icon>{{ copied ? '已复制' : '复制' }}
          </button>
          <span class="action-meta mono">
            <span v-if="task.modelRequests?.total === 0" class="model-tag" title="本轮未调用模型">{{ evidenceCount ? '直接查证' : '直接回复' }}</span>
            <span v-else-if="task.model" class="model-tag" :title="task.requestedModel ? `原选模型 ${task.requestedModel}` : undefined">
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
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { citationLabel, renderReply } from './agentMarkdown';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Top,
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
import type { AgentTask, TaskStatus } from '../../api/thesis/agent';
import AgentActionCards from './AgentActionCards.vue';
import { actorLabel, promptParts } from './agentPresentation';
import { coverageAppendix } from './agentCoverage';
import { buildEvidenceChartOption, EvidenceChart, hasEvidenceChart } from './evidenceChart';

const props = defineProps<{
  task: AgentTask;
  readOnly?: boolean;
  latest?: boolean;
  disconnected?: boolean;
  inspecting?: boolean;
  inspectTab?: 'sources' | 'process';
}>();
const emit = defineEmits<{ inspect: [tab: 'sources' | 'process', reference?: string, origin?: HTMLElement]; resume: []; retry: [] }>();

const labels: Record<TaskStatus, string> = {
  running: '分析中',
  cancelling: '正在停止',
  completed: '已完成',
  failed: '回复失败',
  cancelled: '已停止',
  interrupted: '服务中断',
};

const active = computed(() => ['running', 'cancelling'].includes(props.task.status));
const elapsed = ref('');
watch(active, (running, _, onCleanup) => {
  if (!running) return;
  const start = Date.parse(props.task.createdAt);
  const tick = () => {
    const seconds = Math.floor((Date.now() - start) / 1000);
    elapsed.value = seconds > 0 ? seconds + ' s' : '';
  };
  tick();
  const timer = setInterval(tick, 1000);
  onCleanup(() => clearInterval(timer));
}, { immediate: true });

const parsedPrompt = computed(() => promptParts(props.task.prompt || ''));
const turnRoot = ref<HTMLElement>();
function readFromStart() {
  turnRoot.value?.focus({ preventScroll: true });
  turnRoot.value?.scrollIntoView({ block: 'start' });
}
const latestEvent=computed(()=>props.task.events[props.task.events.length-1]);
const activeActor=computed(()=>latestEvent.value?.actor??'coordinator');
const completedHeadline = computed(() => {
  const included = new Set([...(props.task.actors ?? []), ...props.task.events.map(item => item.actor)]);
  const actors = (['coordinator', 'data', 'maintenance'] as const).filter(actor => included.has(actor)).map(actorLabel);
  return props.task.status==='completed' && actors.length ? actors.join(' · ') : labels[props.task.status];
});
const protectedEvidence=computed(()=>{
  const evidence=(props.task.evidence??[]).map(item=>item.data as {kind?:string;redacted?:boolean;lockedHighClearanceCount?:number} | undefined);
  const restrictedSamples=evidence.some(item=>item?.redacted && item.kind !== 'alarms');
  const locked=evidence.reduce((sum,item)=>sum+(item?.lockedHighClearanceCount??0),0);
  return [restrictedSamples?'部分诊断仅展示定性结果':'',locked?`${locked} 个规程章节受密级限制`:''].filter(Boolean).join(' · ');
});
const inlineChartsOpen = ref(false);
const chartWrap = ref<HTMLElement>();
async function toggleCharts() {
  inlineChartsOpen.value = !inlineChartsOpen.value;
  if (!inlineChartsOpen.value) return;
  await nextTick();
  const wrap = chartWrap.value;
  const viewport = wrap?.closest('.message-viewport');
  if (wrap && viewport && wrap.getBoundingClientRect().bottom > viewport.getBoundingClientRect().bottom) {
    wrap.scrollIntoView({ block: wrap.offsetHeight > viewport.clientHeight ? 'start' : 'nearest' });
  }
}

const chartableEvidence = computed(() => props.task.evidence.filter(hasEvidenceChart));
const chartPage = ref(0);
const chartsPerPage = 2;
const chartPages = computed(() => Math.ceil(chartableEvidence.value.length / chartsPerPage));
watch(chartPages, count => {
  if (chartPage.value >= count) chartPage.value = 0;
  if (!count) inlineChartsOpen.value = false;
});
const visibleCharts = computed(() => {
  const start = chartPage.value * chartsPerPage;
  return chartableEvidence.value.slice(start, start + chartsPerPage).flatMap(item => {
    const option = buildEvidenceChartOption(item);
    const { correlation } = item.data as { correlation?: number };
    return option ? [{ item, option, correlation }] : [];
  });
});

const evidenceCount = computed(() => props.task.evidenceCount ?? props.task.evidence.length);
const hasEvents = computed(() => active.value || (props.task.eventCount ?? props.task.events.length) > 0);

const chainHeadline = computed(() => {
  if (props.task.status === 'cancelling') return '正在停止…';
  if (props.disconnected) return '等待重新连接…';
  if (props.task.thinkingActive) return '正在分析问题…';
  if (props.task.draft) return '正在整理回答…';
  if (latestEvent.value?.type === 'thinking_end') return '正在整理依据…';
  return latestEvent.value?.title || '正在准备…';
});

const totalDurationLabel = computed(() => {
  const total = props.task.timingBreakdown?.totalMs;
  if (total && total > 0) return total < 1000 ? Math.round(total) + ' ms' : (total / 1000).toFixed(1) + ' s';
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

const coverage = computed(() => props.task.status === 'completed' && props.task.result
  ? coverageAppendix(props.task.result) : undefined);
const reply = computed(() => renderReply(coverage.value?.body || props.task.result || props.task.draft || ''));
const longReply = computed(() => !active.value && (props.task.result?.length > 450 || reply.value.sections.length >= 3));
const showIndex = computed(() => longReply.value && reply.value.sections.length >= 2);
const history = computed(() => {
  const ids = new Set(reply.value.history);
  for (const row of coverage.value?.rows ?? []) if (row.id.startsWith('H')) ids.add(row.id);
  return [...ids];
});

function jumpToSection(event: Event) {
  const select = event.target as HTMLSelectElement;
  const target = turnRoot.value?.querySelectorAll<HTMLElement>('.chat-markdown [data-section]')[Number(select.value)];
  select.value = '';
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: 'start' });
}

function openHistory(event: Event) {
  const select = event.target as HTMLSelectElement;
  emit('inspect', 'sources', select.value);
  select.value = '';
}

function referenceClick(event: MouseEvent) {
  const link = (event.target as HTMLElement).closest<HTMLElement>('[data-evidence]');
  if (link) {
    event.preventDefault();
    emit('inspect', 'sources', link.dataset.evidence, link);
  }
}

const clock = (value: string) =>
  new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' }).format(
    new Date(value),
  );

async function copy() {
  try {
    await navigator.clipboard.writeText(props.task.result);
    clearTimeout(copyTimer);
    copied.value = true;
    copyTimer = setTimeout(() => {
      copied.value = false;
    }, 1800);
  } catch {
    copied.value = false;
    ElMessage.warning('无法访问剪贴板，请选中回答后手动复制。');
  }
}

onBeforeUnmount(() => {
  if (copyTimer) clearTimeout(copyTimer);
});
</script>

<style scoped>
.protected-evidence { display:flex; align-items:center; gap:6px; padding:6px 8px; border-inline-start:2px solid var(--accent); background:var(--inset); font-size:13px; color:var(--muted); }

.chat-turn { scroll-margin-top: 18px; outline: none; animation: message-arrive 0.24s var(--ease-out); }
.chat-turn + .chat-turn { margin-top: 32px; padding-top: 24px; border-top: 1px solid var(--border); }

.user-message-row { display: flex; justify-content: flex-end; margin-bottom: 18px; }
.user-message {
  display: flex; flex-direction: column; align-items: flex-start; gap: 6px; max-width: min(82%, 620px); padding: 10px 16px;
  background: var(--inset); border: 1px solid var(--border); border-radius: 18px 18px 4px 18px;
  color: var(--ink); font-size: 14.5px; line-height: 1.7;
}
.user-context { max-width: 100%; overflow-wrap: anywhere; }
.user-context summary::-webkit-details-marker { display: none; }
.user-context[open] .el-icon { transform: rotate(180deg); }
.user-context > p { margin: 8px 0; padding-bottom: 10px; border-bottom: 1px solid var(--border-strong); font-size: 13px; color: var(--muted); }
.user-context-pill {
  cursor: pointer;
  gap: 6px;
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

.thought-chain { display: flex; align-items: center; gap: 6px; margin-bottom: 12px; }
.thought-chain > :first-child { margin-left: -6px; }
.turn-start, .reading-sources {
  display: inline-flex; flex: none; align-items: center; gap: 5px; font-size: 12.5px; color: var(--muted);
  cursor: pointer; background: transparent; border: 0; border-radius: 6px; padding: 6px;
  transition: background 0.15s, color 0.15s;
}
.turn-start { font-weight: 600; font-variant-numeric: tabular-nums; }
.turn-start.is-inspecting, .reading-sources.is-active, .thought-summary.is-active {
  background: var(--accent-soft); color: var(--accent);
}
.reading-sources { margin-left: auto; }
.reading-sources + .section-picker { margin-left: 0; }
.turn-start:hover, .reading-sources:hover { background: var(--accent-soft); color: var(--accent); }
@media (min-width: 901px) {
  .reading-tools {
    position: sticky; top: 0; z-index: 2; padding-block: 5px; margin-top: -5px;
    background: color-mix(in srgb, var(--surface) 94%, transparent);
    backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
    border-bottom: 1px solid var(--border);
  }
  .reading-tools ~ .chat-markdown :deep([data-section]),
  .reading-tools ~ .chat-markdown :deep(a),
  .reading-tools ~ .inline-evidence-wrap { scroll-margin-top: 54px; }
}
@media (max-width: 900px) {
  .reading-sources { display: none; }
  .reading-sources + .section-picker { margin-left: auto; }
}
.reply-picker { position: relative; display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 8px; border-radius: 7px; color: var(--muted); font-size: 12.5px; font-weight: 540; }
.reply-picker:hover, .reply-picker:focus-within { color: var(--ink); background: var(--inset); }
.reply-picker:focus-within { outline: 2px solid var(--accent); }
.reply-picker select { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer; }
.section-picker { margin-left: auto; flex: none; }
.chain-role { flex:none; max-width:37%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; border-radius:99px; padding:1px 7px; background:var(--accent-soft); color:var(--accent); font-weight:650; }
.thought-summary {
  width: fit-content; min-width: 0; max-width:100%; display: flex; align-items: center; gap: 8px; padding: 6px;
  border:0; border-radius:6px; background:transparent; color:var(--muted); font:inherit; font-size:13px; text-align: left; cursor: pointer;
  transition: background 0.15s, color 0.15s;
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

/* Markdown Typography */
.chat-markdown { color: var(--ink); font-size: 15px; line-height: 1.78; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.chat-markdown.streaming > :deep(:last-child:is(p,h1,h2,h3,h4,li,blockquote)::after),
.chat-markdown.streaming:not(:has(> :last-child:is(p,h1,h2,h3,h4,li,blockquote)))::after {
  content: ""; display: inline-block; width: 2px; height: 1em; margin-left: 3px; vertical-align: -2px;
  background: var(--accent); animation: cursor-blink 1.3s ease-in-out infinite;
}
.chat-markdown :deep(p) { margin: 0 0 12px; }
.chat-markdown :deep(p:last-child) { margin-bottom: 0; }
.chat-markdown :deep(.report-heading), .chat-markdown :deep(h1), .chat-markdown :deep(h2), .chat-markdown :deep(h3), .chat-markdown :deep(h4) {
  color: var(--ink); font-size: 16px; line-height: 1.5; margin: 22px 0 8px; font-weight: 660;
}
.chat-markdown :deep([data-section]) { scroll-margin-top: 24px; }
.chat-markdown :deep([data-section]:focus) { outline: none; color: var(--accent); }
.chat-markdown :deep([data-section]:first-child) { font-size: 18px; margin: 2px 0 8px; }
.chat-markdown :deep(h3:not(:first-child)), .chat-markdown :deep(h4:not(:first-child)) { font-size: 15px; margin: 18px 0 6px; }
.chat-markdown :deep(ol > li::marker) { color: var(--accent); font-weight: 650; }
.chat-markdown :deep(ul > li::marker) { color: var(--muted); }
.chat-markdown :deep(li > p) { margin-bottom: 6px; }
.chat-markdown :deep(table tbody tr:hover) { background: var(--surface-raised); }
.chat-markdown :deep(table :is(th, td):first-child) {
  min-width: 88px; max-width: 38vw;
}
.chat-markdown :deep(h1:first-child), .chat-markdown :deep(h2:first-child), .chat-markdown :deep(h3:first-child) { margin-top: 2px; }
.chat-markdown :deep(ul), .chat-markdown :deep(ol) { padding-left: 20px; margin: 8px 0 14px; }
.chat-markdown :deep(li) { margin: 5px 0; }
.chat-markdown :deep(.reply-table) { overflow-x: auto; max-width: 100%; margin: 14px 0 18px; scrollbar-width: thin; border: 1px solid var(--border); border-radius: 10px; }
.chat-markdown :deep(tbody tr:last-child td) { border-bottom: 0; }
.chat-markdown :deep(tbody td:first-child) { font-weight: 550; }
.chat-markdown :deep(table) { width: 100%; font-variant-numeric: tabular-nums; border-collapse: collapse; font-size: 13.5px; line-height: 1.65; }
.chat-markdown :deep(.reply-table:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
.chat-markdown :deep(th), .chat-markdown :deep(td) { border-bottom: 1px solid var(--border); padding: 9px 12px; min-width: 94px; text-align: left; vertical-align: top; }
.chat-markdown :deep(th) { background: var(--surface-raised); color: var(--ink); font-weight: 650; }
.chat-markdown :deep(pre) { background: var(--surface-raised); border: 1px solid var(--border); border-radius: 8px; padding: 12px; overflow: auto; font-size: 13px; line-height: 1.6; }
.chat-markdown :deep(code) { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 0.9em; padding: 1px 4px; border-radius: 4px; background: var(--inset); }
.chat-markdown :deep(pre code) { padding: 0; background: none; }
.chat-markdown :deep(blockquote) { border-left: 3px solid var(--accent); margin: 12px 0; padding: 4px 0 4px 14px; color: var(--muted); background: var(--surface-raised); }
.chat-markdown :deep(a) { color: var(--accent); }
.chat-markdown :deep(.evidence-reference) {
  display: inline-flex; align-items: center; justify-content: center; min-width: 24px; padding: 1px 5px; margin: 0 3px;
  font: 600 12px/1.5 ui-monospace, monospace; vertical-align: 1px; border-radius: 4px;
  border: 1px solid transparent; background: var(--accent-soft); color: var(--accent); text-decoration: none;
  transition: background 0.15s, border-color 0.15s, transform 0.12s;
}
.chat-markdown :deep([data-evidence^="H"]) { font-family: inherit; white-space: nowrap; border-color: var(--border-strong); background: var(--surface-raised); }
.chat-markdown :deep(.evidence-reference:hover) { background: var(--rail-raised); border-color: var(--accent); transform: translateY(-1px); }
.chat-markdown :deep(.evidence-reference[data-reading]),
.chat-markdown :deep(.evidence-reference[data-reading-flash]) {
  background: var(--accent-soft); border-color: var(--accent); color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.chat-markdown :deep(.evidence-reference[data-reading-flash]) {
  animation: reading-flash 0.55s ease-out 2;
}

/* The model answer and the copy action keep their original evidence references. */
.coverage-details { margin-top: 14px; border-top: 1px solid var(--border); font-size: 13px; }
.coverage-details summary {
  display: flex; align-items: center; gap: 7px; padding: 8px 12px; cursor: pointer; font-weight: 620; flex-wrap: wrap;
}
.coverage-details summary::-webkit-details-marker { display: none; }
.coverage-details summary:hover { background: var(--inset); }
.coverage-details summary span { color: var(--heat); font-weight: 550; }
.coverage-details[open] .toggle-arrow { transform: rotate(180deg); }
.coverage-details > p { margin: 4px 12px 8px; color: var(--muted); }
.coverage-details + .inline-evidence-wrap { margin-top: 0; }
.coverage-table { overflow-x: auto; }
.coverage-table table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.coverage-table :is(th, td) { border-bottom: 1px solid var(--border); padding: 7px 12px; text-align: right; white-space: nowrap; }
.coverage-table :is(th, td):first-child { text-align: left; }
.coverage-table th { color: var(--muted); font-weight: 550; background: var(--surface-raised); }
.coverage-table small { display: block; color: var(--muted); }

/* Inline Evidence Charts */
.inline-evidence-wrap { margin-top: 14px; border-top: 1px solid var(--border); }
.inline-evidence-head { display: flex; align-items: center; }
.chart-pager { display: flex; align-items: center; gap: 4px; white-space: nowrap; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.chart-pager button { display: grid; place-items: center; height: 32px; width: 32px; border: 0; border-radius: 6px; cursor: pointer; color: var(--accent); background: transparent; }
.chart-pager button:disabled { color: var(--muted); opacity: .45; cursor: default; }
.chart-pager button:enabled:hover { background: var(--inset); }
.inline-toggle {
  flex: 1; display: flex; align-items: center; gap: 7px; padding: 8px 12px;
  border: 0; background: transparent; color: var(--ink); font: inherit; font-size: 13px; font-weight: 620; cursor: pointer;
}
.inline-toggle:hover { background: var(--inset); }
.corr-tag { padding: 1px 7px; border-radius: 999px; background: var(--heat-soft); color: var(--heat); font-size: 13px; }
.toggle-arrow { margin-left: auto; color: var(--muted); transition: transform .18s; }
.toggle-arrow.open { transform: rotate(180deg); }
.inline-evidence-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 18px; padding: 0 0 10px; }
.inline-chart-card { min-width: 0; padding: 9px 0; }
.ic-head { display: flex; align-items: center; gap: 7px; margin-bottom: 6px; font-size: 13px; }
.ic-id { padding: 1px 6px; border: 0; border-radius: 4px; background: var(--accent-soft); color: var(--accent); font-size: 13px; font-weight: 700; cursor: pointer; }
.ic-head strong { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--ink); }
.ic-more { border: 0; background: transparent; color: var(--accent); font-size: 13px; font-weight: 600; cursor: pointer; }
.ic-canvas { height: 165px; }

.progress-line {
  display: flex; align-items: center; gap: 10px; min-height: 20px;
  font-size: 12.5px; color: var(--muted);
}
.progress-line::before {
  content: ''; width: min(32%, 120px); height: 3px; border-radius: 4px;
  background: linear-gradient(90deg, var(--border) 12%, var(--accent) 50%, var(--border) 88%);
  background-size: 200% 100%; animation: skeleton-shimmer 1.8s ease-in-out infinite;
}
.progress-line.paused::before { background: var(--border); animation: none; }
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
.message-actions button.is-active { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.message-actions .action-meta { margin-left: auto; display: inline-flex; align-items: center; gap: 8px; color: var(--muted); font-size: 12px; }
.message-actions .model-tag { padding: 1px 0; color: var(--muted); font-size: 12px; }

@keyframes message-arrive { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
@keyframes reading-flash { 0%, 100% { box-shadow: 0 0 0 3px var(--accent-soft); } 50% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--accent) 26%, transparent); } }
@keyframes agent-spin { to { transform: rotate(360deg); } }
@keyframes cursor-blink { 0%, 100% { opacity: 1; } 50% { opacity: .25; } }
@keyframes skeleton-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
@media (max-width: 600px) {
  .assistant-message-row { gap: 8px; }
  .assistant-mark { display: none; }
  .message-actions .action-meta { width: 100%; margin: 4px 8px 0; justify-content: space-between; }
  .chat-markdown :deep(td), .chat-markdown :deep(th) { padding: 8px; }
  .user-message { max-width: 92%; font-size: 14px; padding: 10px 13px; }
  .message-actions button { padding: 5px 7px; font-size: 13px; }
}
@media (prefers-reduced-motion: reduce) {
  .chat-turn,.chain-spinner,.progress-line::before,.chat-markdown.streaming::after,.chat-markdown.streaming > :deep(*::after) { animation: none; }
}
</style>
