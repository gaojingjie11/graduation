<template>
  <div v-loading="loading" class="evidence-body">
    <el-alert v-if="error" :title="error" type="error" :closable="false" class="drawer-alert" />
    <el-button v-if="error" text @click="emit('retry')">重新加载</el-button>

    <template v-if="task">
      <div class="evidence-task">
        <span class="mono">第 {{ task.turn ?? 1 }} 轮分析</span>
        <p>{{ task.prompt }}</p>
      </div>

      <div class="evidence-tabs" role="tablist" aria-label="分析依据分类">
        <button type="button" role="tab" :aria-selected="tab === 'sources'" @click="emit('update:tab', 'sources')">
          证据 <span class="mono">{{ task.evidence.length }}</span>
        </button>
        <button type="button" role="tab" :aria-selected="tab === 'process'" @click="emit('update:tab', 'process')">
          执行过程 <span class="mono">{{ task.events.length }}</span>
        </button>
      </div>

      <div v-if="tab === 'sources'" class="source-stack">
        <p v-if="!task.evidence.length" class="evidence-empty">工具返回后，数据和知识来源会显示在这里。</p>
        <details
          v-for="item in task.evidence"
          :key="item.id"
          class="source-card"
          :class="{ focused: focusId === item.id }"
          :open="focusId === item.id || task.evidence.length === 1"
        >
          <summary>
            <span class="source-number mono">{{ item.id }}</span>
            <strong>{{ item.title }}</strong>
            <small class="expand-source-label">查看</small>
            <el-icon><ArrowDown /></el-icon>
          </summary>
          <div class="source-content">
            <p>{{ item.summary }}</p>
            <span class="source-origin">{{ item.source }}</span>
            <template v-if="chartOption(item)">
              <div class="evidence-chart">
                <ChartCanvas :option="chartOption(item)!" :label="item.title + '采样趋势'" />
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
              @click="emit('navigate')"
            >
              查看平台来源 <el-icon><ArrowRight /></el-icon>
            </RouterLink>
            <details class="source-raw">
              <summary>原始证据数据</summary>
              <pre>{{ JSON.stringify(item.data, null, 2) }}</pre>
            </details>
          </div>
        </details>
      </div>

      <ol v-else class="agent-event-list">
        <li v-for="event in task.events" :key="event.id" :class="event.type">
          <i />
          <div>
            <header>
              <strong>{{ event.title }}</strong>
              <span>{{ event.actor === 'maintenance' ? '运维专家 Agent' : '主控 Agent' }}</span>
            </header>
            <p v-if="event.summary">{{ event.summary }}</p>
            <time class="mono">
              {{ clock(event.at) }}
              <span v-if="event.durationMs !== undefined"> · {{ (event.durationMs / 1000).toFixed(1) }}s</span>
            </time>
          </div>
        </li>
        <p v-if="!task.events.length" class="evidence-empty">等待执行事件。</p>
      </ol>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ArrowDown, ArrowRight } from "@element-plus/icons-vue";
import ChartCanvas from "../../compoents/AsyncDataEcharts/ChartCanvas.vue";
import type { AgentEvidence, AgentTask } from "../../api/thesis/agent";
import { buildEvidenceChartOption } from "./evidenceChart";

defineProps<{
  task?: AgentTask;
  loading: boolean;
  error: string;
  focusId?: string;
  tab: "sources" | "process";
}>();

const emit = defineEmits<{ "update:tab": [tab: "sources" | "process"]; retry: []; navigate: [] }>();

const safeLink = (value?: string) => !!value && /^\/(homePage|dataCenter|alerts|device|replay)(\?|\/|$)/.test(value);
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

const chartOption = (item: AgentEvidence) => buildEvidenceChartOption(item);

function knowledgeChunks(item: AgentEvidence) {
  const chunks = (item.data as { chunks?: { id: string; title: string; text?: string; content?: string }[] })?.chunks;
  return Array.isArray(chunks) ? chunks.map((value) => ({ ...value, text: value.text ?? value.content ?? "" })) : [];
}
</script>

<style scoped>
.evidence-body { min-height: 160px; }
.drawer-alert { margin-bottom: 10px; }
.evidence-task { padding: 12px 14px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-raised); }
.evidence-task > span { color: var(--muted); font-size: 11px; }
.evidence-task p { font-size: 13px; line-height: 1.65; margin-top: 4px; color: var(--ink); }

.evidence-tabs { display: flex; gap: 4px; padding: 4px; margin: 14px 0; border-radius: 9px; background: var(--surface-raised); border: 1px solid var(--border); }
.evidence-tabs button { flex: 1; cursor: pointer; border: 1px solid transparent; border-radius: 6px; padding: 7px 12px; color: var(--muted); background: transparent; font: inherit; font-size: 12.5px; transition: background 0.15s, color 0.15s; }
.evidence-tabs button[aria-selected="true"] { color: var(--accent); background: var(--surface); border-color: #c8d7f5; font-weight: 650; box-shadow: 0 1px 3px #1521320d; }

.source-stack { display: grid; gap: 10px; }
.source-card { border: 1px solid var(--border); border-radius: 10px; background: var(--surface); overflow: hidden; transition: border-color 0.16s, box-shadow 0.16s; }
.source-card:hover { border-color: #9bb8e8; }
.source-card.focused { border-color: var(--accent); box-shadow: 0 0 0 3px #2254b81f; }
.source-card > summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 9px; padding: 12px 14px; background: var(--surface-raised); }
.source-card summary::-webkit-details-marker { display: none; }
.source-card summary strong { flex: 1; font-size: 12.5px; line-height: 1.5; color: var(--ink); }
.source-card summary .el-icon { color: var(--muted); font-size: 13px; transition: transform 0.16s; }
.source-card[open] > summary .el-icon { transform: rotate(180deg); }
.expand-source-label { font-size: 10.5px; color: var(--accent); border: 1px solid #c8d7f5; border-radius: 4px; padding: 1px 6px; background: var(--surface); }
.source-card[open] .expand-source-label { display: none; }
.source-number { background: var(--accent-soft); color: var(--accent); font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 4px; }

.source-content { padding: 12px 14px 14px; border-top: 1px solid #edf2f7; }
.source-content > p { font-size: 12.5px; line-height: 1.7; color: var(--el-text-color-regular); }
.source-origin { display: block; font-size: 11px; color: var(--muted); margin-top: 6px; }
.evidence-chart { height: 210px; margin-top: 14px; }
.source-content .chart-caption { font-size: 11px; color: var(--muted); margin: 6px 0 10px; }

.source-link { display: inline-flex; gap: 5px; align-items: center; font-size: 12px; font-weight: 600; color: var(--accent); border: 1px solid #bfd1f1; background: var(--accent-soft); border-radius: 6px; padding: 5px 10px; margin-top: 10px; }
.source-link:hover { background: var(--rail-raised); }

.source-raw { margin-top: 12px; border-top: 1px solid #edf2f7; padding-top: 10px; color: var(--muted); font-size: 11.5px; }
.source-raw > summary { cursor: pointer; border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; background: var(--surface-raised); color: var(--ink); }
.source-raw pre { max-height: 280px; overflow: auto; font: 11px/1.55 ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; margin: 8px 0 0; padding: 10px; background: var(--surface-raised); border: 1px solid var(--border); border-radius: 8px; }

.knowledge-chunks section { margin-top: 12px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-raised); }
.knowledge-chunks strong { font-size: 12.5px; color: var(--ink); }
.knowledge-chunks p { font-size: 12px; line-height: 1.75; margin: 5px 0; white-space: pre-wrap; color: var(--el-text-color-regular); }
.knowledge-chunks small { font-size: 10.5px; color: var(--muted); }

.agent-event-list { list-style: none; padding: 6px 0 0; margin: 0; }
.agent-event-list li { display: flex; gap: 12px; padding: 0 0 18px; position: relative; }
.agent-event-list li:not(:last-child)::before { content: ""; position: absolute; left: 4px; top: 10px; bottom: 0; width: 1px; background: var(--border); }
.agent-event-list li > i { width: 9px; height: 9px; flex: none; margin-top: 5px; border: 2px solid #cbd9e8; border-radius: 50%; background: var(--accent); z-index: 1; }
.agent-event-list li.tool_error > i { background: var(--status-critical); }
.agent-event-list li.delegate_start > i, .agent-event-list li.delegate_end > i { background: var(--heat); }
.agent-event-list li > div { flex: 1; min-width: 0; }
.agent-event-list header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px; }
.agent-event-list strong { font-size: 12.5px; color: var(--ink); }
.agent-event-list header span, .agent-event-list time { font-size: 11px; color: var(--muted); }
.agent-event-list p { font-size: 12px; line-height: 1.65; overflow-wrap: anywhere; color: var(--el-text-color-regular); margin: 4px 0; white-space: pre-wrap; }
.evidence-empty { font-size: 13px; line-height: 1.7; color: var(--muted); padding: 14px 0; }
</style>
