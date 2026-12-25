<template>
  <div v-loading="loading" class="evidence-body">
    <div v-if="error" class="evidence-error-box" role="alert">
      <p>{{ error }}</p>
      <button v-if="task" type="button" class="evidence-retry-btn" @click="emit('retry')">重新加载</button>
    </div>

    <template v-if="task && !error">
      <div :key="task.id" class="evidence-task">
        <span v-if="prompt.contextLabel">{{ prompt.contextLabel }}</span>
        <details v-if="prompt.context || prompt.question.length > 44">
          <summary>{{ prompt.question.slice(0, 44) }}{{ prompt.question.length > 44 ? '…' : '' }}</summary>
          <p v-if="prompt.question.length > 44">{{ prompt.question }}</p>
          <p v-if="prompt.context">{{ prompt.context }}</p>
        </details>
        <p v-else>{{ prompt.question }}</p>
      </div>

      <div ref="tabs" class="evidence-tabs" role="group" aria-label="分析依据分类">
        <button type="button" :aria-pressed="tab === 'sources'" @click="emit('update:tab', 'sources')">
          证据 <span class="mono">{{ task.evidenceCount ?? task.evidence.length }}</span>
        </button>
        <button type="button" :aria-pressed="tab === 'process'" @click="emit('update:tab', 'process')">
          执行过程 <span class="mono">{{ task.eventCount ?? task.events.length }}</span>
        </button>
        <span v-if="showTurnBadge && task.turn" class="source-turn">第 {{ task.turn }} 轮</span>
      </div>

      <div v-if="tab === 'sources'" ref="sources" class="source-stack">
        <p v-if="!loading && focusId && !task.evidence.some(item => item.id === focusId)" class="evidence-empty" role="status">
          本轮没有可查看的 {{ focusId }} 证据。
        </p>
        <p v-else-if="!loading && !task.evidence.length" class="evidence-empty">
          {{ running ? "等待工具返回证据。" : "本轮没有单独保存的证据。" }}
        </p>
        <section v-for="item in task.evidence" :key="item.id" class="source-card">
          <button type="button" class="source-toggle" :aria-expanded="openId === item.id"
            @click="openId = openId === item.id ? '' : item.id">
            <span class="source-number mono">{{ item.id }}</span>
            <span class="source-name">
              <strong>{{ item.title }}</strong>
              <small v-if="duplicateTitles.has(item.title) && openId !== item.id">{{ item.summary }}</small>
            </span>
            <el-icon><ArrowDown /></el-icon>
          </button>
          <div v-if="!loading && openId === item.id" class="source-content">
            <p>{{ item.summary }}</p>
            <div class="source-meta">
              <span class="source-origin">{{ item.source }}</span>
              <button v-if="mentionLabels?.has(item.id)" type="button" class="locate-mention"
                :aria-label="item.id + ' ' + mentionLabels.get(item.id)" @click="emit('locate', item.id)">
                <el-icon><Aim /></el-icon>
                {{ mentionLabels.get(item.id) }}
              </button>
            </div>
            <template v-if="chartOption">
              <div class="evidence-chart">
                <EvidenceChart :option="chartOption" :label="item.title + '采样趋势'" />
              </div>
              <p class="chart-caption">曲线展示抽样点，统计值使用完整采样。</p>
            </template>
            <div v-if="knowledgeChunks(item).length" class="knowledge-chunks">
              <section v-for="chunk in knowledgeChunks(item)" :key="chunk.id">
                <strong>{{ chunk.title }}</strong>
                <p>{{ chunk.text }}</p>
                <small class="mono">{{ chunk.id }}</small>
              </section>
            </div>
            <RouterLink
              v-if="sourceLink(item)"
              class="source-link"
              :to="sourceLink(item)!"
              @click="emit('navigate', item.id)"
            >
              {{ sourceLink(item)?.startsWith('/dataCenter?') ? '查看详细趋势' : '查看平台来源' }} <el-icon><ArrowRight /></el-icon>
            </RouterLink>
            <div v-if="item.data != null" class="source-raw">
              <button type="button" :aria-expanded="showRaw" @click="showRaw = !showRaw">
                {{ showRaw ? "收起原始数据" : "查看原始数据" }}
              </button>
              <pre v-if="showRaw">{{ JSON.stringify(item.data, null, 2) }}</pre>
            </div>
          </div>
        </section>
      </div>

      <div v-else class="process-stack">
        <section v-if="timing" class="timing-card" aria-label="分段耗时明细">
          <header class="timing-head">
            <strong>总耗时 <span class="mono">{{ formatDuration(timing.totalMs) }}</span></strong>
            <span v-if="cryptoShare !== null" class="timing-crypto-badge mono" :title="`格 CP-ABE 与 AES-GCM 解密合计 ${formatDuration(cryptoTotalMs)}`">
              密码 {{ formatDuration(cryptoTotalMs) }} · {{ cryptoShare.toFixed(2) }}%
            </span>
          </header>
          <div class="timing-bar" aria-hidden="true">
            <span v-for="seg in timingSegments" :key="seg.key" :class="seg.tone" :style="{ flexGrow: Math.max(seg.ms, 0.001) }" :title="`${seg.label} ${formatDuration(seg.ms)}`" />
          </div>
          <details :key="task.id" class="timing-detail">
            <summary>
              <span v-if="longest">{{ longest.label }}用时最长 · {{ formatDuration(longest.ms) }}</span>
              <span v-else>分段耗时</span>
              <span>明细 <el-icon><ArrowDown /></el-icon></span>
            </summary>
            <dl class="timing-grid">
              <div v-if="task.context?.selectedTurns">
                <dt>载入历史</dt>
                <dd>{{ task.context.selectedTurns.length ? '第 ' + task.context.selectedTurns.join('、') + ' 轮' : '无' }}</dd>
              </div>
              <div v-if="task.modelRequests">
                <dt>模型请求次数</dt>
                <dd class="mono">{{ task.modelRequests.total }}</dd>
              </div>
              <div v-for="seg in timingSegments" :key="seg.key">
                <dt><i :class="seg.tone" />{{ seg.label }}</dt>
                <dd class="mono">{{ formatDuration(seg.ms) }}</dd>
              </div>
            </dl>
          </details>
        </section>

        <div v-if="condensed.length < task.events.length || issues.length" class="trace-switch" role="group" aria-label="筛选执行事件">
          <button type="button" :aria-pressed="traceView === 'key'" @click="traceView = 'key'">关键步骤 {{ condensed.length }}</button>
          <button v-if="issues.length" type="button" class="trace-issues" :aria-pressed="traceView === 'issues'"
            @click="traceView = 'issues'">异常 {{ issues.length }}</button>
          <button v-if="condensed.length < task.events.length" type="button" :aria-pressed="traceView === 'all'"
            @click="traceView = 'all'">全部 {{ task.events.length }}</button>
        </div>
        <ol v-if="task.events.length" class="agent-event-list" :class="{ compact: traceView !== 'all' }">
          <li v-for="event in visibleEvents" :key="event.id" :class="event.type">
            <i />
            <div>
              <header>
                <strong>{{ event.title }}</strong>
                <span>{{ actorLabel(event.actor) }}</span>
              </header>
              <button v-if="event.summary && evidenceIds.has(event.summary)" type="button" class="trace-source"
                @click="showSource(event.summary)">查看证据 {{ event.summary }} <el-icon><ArrowRight /></el-icon></button>
              <p v-else-if="event.summary">{{ event.summary }}</p>
              <time class="mono" :datetime="event.at" :title="clock(event.at)">
                <span class="event-clock" :class="{ 'has-duration': event.durationMs !== undefined }">{{ clock(event.at) }}</span>
                <span v-if="event.durationMs !== undefined">{{ formatDuration(event.durationMs) }}</span>
              </time>
            </div>
          </li>
        </ol>
        <p v-else-if="!loading" class="evidence-empty">{{ running ? "等待执行事件。" : "本轮没有执行记录。" }}</p>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { actorLabel, eventDuration as formatDuration, keyEvents, promptParts } from "./agentPresentation";
import { Aim, ArrowDown, ArrowRight } from "@element-plus/icons-vue";
import type { AgentEvidence, AgentTask } from "../../api/thesis/agent";
import { buildEvidenceChartOption, EvidenceChart } from "./evidenceChart";

const props = defineProps<{
  task?: AgentTask;
  loading: boolean;
  error: string;
  focusId?: string;
  mentionLabels?: Map<string, string>;
  showTurnBadge?: boolean;
  tab: "sources" | "process";
}>();

const emit = defineEmits<{ "update:tab": [tab: "sources" | "process"]; retry: []; navigate: [id: string]; locate: [id: string] }>();

const tabs = ref<HTMLElement>();
const sources = ref<HTMLElement>();
const openId = ref("");
const showRaw = ref(false);
const traceView = ref<"key" | "issues" | "all">("key");
const running = computed(() => ["running", "cancelling"].includes(props.task?.status ?? ""));
const prompt = computed(() => promptParts(props.task?.prompt ?? ""));
const condensed = computed(() => keyEvents(props.task?.events ?? []));
const issues = computed(() => props.task?.events.filter(event => event.type === "tool_error") ?? []);
const visibleEvents = computed(() => {
  if (traceView.value === "issues") return issues.value;
  if (traceView.value === "all") return props.task?.events ?? [];
  return condensed.value;
});
const evidenceIds = computed(() => new Set(props.task?.evidence.map(item => item.id)));
const duplicateTitles = computed(() => {
  const seen = new Set<string>(), repeated = new Set<string>();
  for (const item of props.task?.evidence ?? []) {
    if (seen.has(item.title)) repeated.add(item.title);
    seen.add(item.title);
  }
  return repeated;
});
function showSource(id: string) {
  openId.value = id;
  emit("update:tab", "sources");
}
const chartOption = computed(() => {
  if (!openId.value || props.tab !== "sources") return;
  const item = props.task?.evidence.find(entry => entry.id === openId.value);
  return item && buildEvidenceChartOption(item);
});

watch([() => props.task?.id, () => props.focusId, () => props.loading], () => {
  traceView.value = "key";
  showRaw.value = false;
  const items = props.task?.evidence ?? [];
  openId.value = props.focusId || (items.length === 1 ? items[0].id : "");
}, { immediate: true });

watch([openId, () => props.tab, () => props.task?.id, () => props.loading], async () => {
  showRaw.value = false;
  if (props.loading) return;
  await nextTick();
  const panel = tabs.value?.closest<HTMLElement>(".docked-scroll, .el-drawer__body");
  if (!panel) return;
  const target = sources.value?.querySelector<HTMLElement>('.source-toggle[aria-expanded="true"]');
  if (!target) {
    if (props.tab === "process" || !panel.contains(document.activeElement)) panel.scrollTop = 0;
    return;
  }
  const offset = target.getBoundingClientRect().top - panel.getBoundingClientRect().top;
  const inset = (tabs.value?.offsetHeight ?? 0) + 12;
  if (offset < inset || offset > panel.clientHeight / 2) panel.scrollTop += offset - inset;
}, { immediate: true });

const timing = computed(() => props.task?.timingBreakdown);
const timingSegments = computed(() => {
  const t = timing.value;
  if (!t) return [];
  const all = [
    { key: "llm", label: "模型请求", ms: t.llmMs, tone: "seg-llm" },
    { key: "mcp", label: "MCP 传输", ms: t.mcpTransportMs, tone: "seg-mcp" },
    { key: "storage", label: "密文存储", ms: t.storageMs, tone: "seg-storage" },
    { key: "issue", label: "密钥签发", ms: t.keyIssueMs ?? 0, tone: "seg-crypto" },
    { key: "abe", label: "格 ABE 解密及通信", ms: t.abeDecMs, tone: "seg-crypto" },
    { key: "aes", label: "AES-GCM", ms: t.aesDecMs, tone: "seg-aes" },
    { key: "other", label: "编排核验", ms: t.otherMs, tone: "seg-other" },
  ];
  return all.filter((seg) => seg.ms > 0 || seg.key === "abe" || seg.key === "llm");
});
const longest = computed(() => [...timingSegments.value].filter(seg => seg.ms > 0).sort((a, b) => b.ms - a.ms)[0]);
const cryptoTotalMs = computed(() => {
  const t = timing.value;
  if (!t) return 0;
  return (t.keyIssueMs ?? 0) + t.abeDecMs + t.aesDecMs;
});
const cryptoShare = computed(() => {
  const t = timing.value;
  if (!t || t.totalMs <= 0) return null;
  return cryptoTotalMs.value > 0 ? (cryptoTotalMs.value / t.totalMs) * 100 : null;
});
const safeLink = (value?: string) => !!value && /^\/(homePage|dataCenter|alerts|device|replay|operations)(\?|\/|$)/.test(value);
interface RecordedChannel {
  deviceCode?:string; metric?:string; from?:string; to?:string; firstBreach?:{time?:string};
}
function sourceLink(item:AgentEvidence) {
  const data = item.data as (RecordedChannel & {kind?:string; left?:RecordedChannel;right?:RecordedChannel}) | null;
  const left = data?.kind === 'comparison' ? data.left : data?.kind === 'history' ? data : undefined;
  if (left && typeof left.deviceCode === 'string' && typeof left.metric === 'string' && left.from && left.to) {
    const query = new URLSearchParams({code:left.deviceCode, metric:left.metric, from:left.from, to:left.to});
    if (left.firstBreach?.time) query.set('at',left.firstBreach.time);
    if (data?.right?.deviceCode && data.right.metric) query.set('compare',data.right.deviceCode+':'+data.right.metric);
    return '/dataCenter?'+query.toString();
  }
  return safeLink(item.url) ? item.url : undefined;
}
const clock = (value: string) =>
  new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(value));



function knowledgeChunks(item: AgentEvidence) {
  const chunks = (item.data as { chunks?: { id: string; title: string; text?: string; content?: string }[] })?.chunks;
  return Array.isArray(chunks) ? chunks.map((value) => ({ ...value, text: value.text ?? value.content ?? "" })) : [];
}
</script>

<style scoped>
.evidence-body { min-height: 160px; }
.evidence-error-box {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  margin-bottom: 12px; padding: 10px 12px; border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--status-critical) 32%, var(--border));
  background: var(--danger-soft); color: var(--status-critical); font-size: 13px; line-height: 1.55;
}
.evidence-error-box p { margin: 0; flex: 1; min-width: 0; }
.evidence-retry-btn {
  flex: none; padding: 4px 10px; border-radius: 6px; font: inherit; font-size: 12.5px; font-weight: 600;
  border: 1px solid color-mix(in srgb, var(--status-critical) 35%, var(--border));
  background: var(--surface); color: var(--status-critical); cursor: pointer;
}
.evidence-retry-btn:hover { background: var(--inset); }
.evidence-task { color: var(--ink); line-height: 1.55; overflow-wrap: anywhere; font-size: 13.5px; }
.evidence-task > span { color: var(--muted); font-size: 12px; }
.evidence-task p, .evidence-task details { margin: 4px 0 0; }
.evidence-task details p { color: var(--muted); white-space: pre-wrap; }
.evidence-task summary { cursor: pointer; }
.evidence-tabs {
  display: flex; align-items: stretch; gap: 20px; margin: 10px 0 4px; position: sticky; top: 0; z-index: 3;
  background: var(--surface); border-bottom: 1px solid var(--border);
}
.evidence-tabs button, .source-toggle, .trace-switch button, .source-raw button {
  border: 0; color: var(--muted); background: transparent; cursor: pointer; font: inherit; font-size: 13px; padding: 0;
}
.evidence-tabs button { padding: 10px 2px; border-bottom: 2px solid transparent; }
.evidence-tabs button[aria-pressed="true"] { color: var(--accent); border-color: currentColor; font-weight: 650; }
.source-turn { align-self: center; margin-left: auto; color: var(--muted); font-size: 12px; }
.source-stack { min-width: 0; }
.source-card:has(.source-toggle[aria-expanded="true"]) .source-number { background: var(--accent); color: var(--el-color-white); }
.source-toggle:hover { background: var(--inset); }
.evidence-body :is(button, summary):focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.source-card { border-bottom: 1px solid var(--border); }
.source-toggle { display: flex; align-items: center; gap: 10px; padding: 13px 4px; text-align: left; width: 100%; }
.source-name { flex: 1; min-width: 0; }
.source-name small { display: block; margin-top: 3px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; font-size: 12px; }
.source-toggle strong { color: var(--ink); font-size: 13.5px; font-weight: 550; line-height: 1.5; overflow-wrap: anywhere; }
.source-toggle:hover strong, .source-toggle[aria-expanded="true"] strong { color: var(--accent); }
.source-toggle[aria-expanded="true"] .el-icon { transform: rotate(180deg); }
.source-number { background: var(--accent-soft); color: var(--accent); font-size: 12px; font-weight: 700; padding: 2px 6px; border-radius: 4px; }

.source-content { padding: 0 4px 16px; overflow-wrap: anywhere; }
.source-content > p { margin: 0; font-size: 13.5px; line-height: 1.7; color: var(--el-text-color-regular); }
.source-meta { display: flex; gap: 4px 10px; align-items: center; flex-wrap: wrap; margin-top: 6px; }
.source-origin { font-size: 12.5px; color: var(--muted); }
.locate-mention, .trace-source {
  display: inline-flex; align-items: center; gap: 4px; border: 0; font: inherit; font-size: 12.5px;
  padding: 4px 0; background: transparent; color: var(--accent); cursor: pointer;
}
.locate-mention { margin-left: auto; }
.locate-mention:hover, .trace-source:hover { text-decoration: underline; text-underline-offset: 3px; }
.evidence-chart { height: 210px; margin-top: 14px; }
.source-content .chart-caption { font-size: 12.5px; color: var(--muted); margin: 6px 0 10px; }

.source-link { display: inline-flex; gap: 5px; align-items: center; font-size: 13px; font-weight: 600; color: var(--accent); border: 1px solid var(--border-strong); background: var(--accent-soft); border-radius: 6px; padding: 5px 10px; margin-top: 10px; text-decoration: none; }
.source-link:hover { background: var(--rail-raised); }

.source-raw { margin-top: 10px; }
.source-raw button { color: var(--accent); min-height: 26px; }
.trace-switch { display: flex; flex-wrap: wrap; gap: 6px; }
.trace-switch button { padding: 6px 9px; border-radius: 7px; font-size: 12.5px; font-variant-numeric: tabular-nums; }
.trace-switch button:hover { background: var(--inset); }
.trace-switch button[aria-pressed="true"] { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.trace-switch .trace-issues, .agent-event-list .tool_error strong { color: var(--status-critical); }
.trace-switch .trace-issues[aria-pressed="true"] { background: color-mix(in srgb, var(--status-critical) 10%, transparent); color: var(--status-critical); }
.source-raw pre { max-height: 280px; overflow: auto; font: 12px/1.55 ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; margin: 8px 0 0; padding: 10px; background: var(--surface-raised); border: 1px solid var(--border); border-radius: 8px; }

.knowledge-chunks section { margin-top: 16px; padding-left: 12px; border-left: 2px solid var(--border-strong); }
.knowledge-chunks strong { font-size: 13.5px; color: var(--ink); }
.knowledge-chunks p { font-size: 13px; line-height: 1.75; margin: 5px 0; white-space: pre-wrap; color: var(--el-text-color-regular); }
.knowledge-chunks small { font-size: 12px; color: var(--muted); }

.process-stack { display: grid; grid-template-columns: minmax(0,1fr); gap: 12px; padding-top: 10px; }
.timing-card { padding: 6px 0 14px; border-bottom: 1px solid var(--border); display: grid; gap: 10px; }
.timing-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 13px; color: var(--muted); }
.timing-head strong { color: var(--ink); font-size: 13.5px; }
.timing-crypto-badge {
  padding: 2px 7px; border-radius: 999px; font-size: 12px; font-weight: 600;
  background: var(--accent-soft); color: var(--accent);
}
.timing-bar { display: flex; gap: 2px; height: 8px; border-radius: 999px; overflow: hidden; background: var(--inset); }
.timing-bar span { min-width: 3px; border-radius: 2px; }
.timing-head strong span { font-size: 17px; margin-left: 4px; }
.timing-detail summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12.5px; color: var(--muted); line-height: 1.6; cursor: pointer; }
.timing-detail summary::-webkit-details-marker { display: none; }
.timing-detail summary span:last-child { display: inline-flex; align-items: center; gap: 4px; flex: none; color: var(--accent); }
.timing-detail[open] .el-icon { transform: rotate(180deg); }
.timing-grid { display: grid; gap: 9px; margin: 14px 0 2px; font-size: 13px; }
.timing-grid div { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.timing-grid dt { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); }
.timing-grid dt i { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.timing-grid dd { white-space: nowrap; margin: 0; color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }
.seg-llm { background: var(--accent); }
.seg-mcp { background: #6b8fae; }
.seg-storage { background: #7f9bb2; }
.seg-crypto { background: var(--heat); }
.seg-aes { background: var(--status-normal); }
.seg-other { background: var(--border-strong); }

.agent-event-list { list-style: none; padding: 6px 0 0; margin: 0; }
.agent-event-list li { display: flex; gap: 12px; padding: 0 0 13px; position: relative; }
.agent-event-list li:not(:last-child)::before { content: ""; position: absolute; left: 4px; top: 10px; bottom: 0; width: 1px; background: var(--border); }
.agent-event-list li > i { width: 9px; height: 9px; flex: none; margin-top: 5px; border: 2px solid var(--border-strong); border-radius: 50%; background: var(--accent); z-index: 1; }
.agent-event-list li.tool_error > i { background: var(--status-critical); }
.agent-event-list li.delegate_start > i, .agent-event-list li.delegate_end > i { background: var(--heat); }
.agent-event-list li > div { flex: 1; min-width: 0; }
.agent-event-list header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px; }
.agent-event-list strong { font-size: 13px; color: var(--ink); overflow-wrap: anywhere; }
.agent-event-list header span, .agent-event-list time { font-size: 12.5px; color: var(--muted); }
.event-clock.has-duration::after { content: " · "; }
.compact li > div { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 0 10px; }
.compact header { justify-content: start; align-items: baseline; }
.compact :is(p, .trace-source) { grid-row: 2; grid-column: 1 / -1; justify-self: start; max-width: 100%; }
.compact time { white-space: nowrap; }
.compact .event-clock.has-duration { display: none; }
.agent-event-list p { font-size: 13px; line-height: 1.65; overflow-wrap: anywhere; color: var(--el-text-color-regular); margin: 4px 0; white-space: pre-wrap; }
.evidence-empty { font-size: 13.5px; line-height: 1.7; color: var(--muted); padding: 14px 0; }
@media (max-width: 360px) {
  .evidence-tabs { gap: 10px; }
  .timing-head { flex-wrap: wrap; }
}
</style>
