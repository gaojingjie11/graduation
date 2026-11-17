<template>
  <el-drawer
    :model-value="modelValue"
    size="min(510px, 100vw)"
    class="agent-evidence-drawer"
    append-to-body
    @update:model-value="emit('update:modelValue', $event)"
  >
    <template #header>
      <div class="evidence-heading">
        <span>分析依据</span>
        <h2>数据有出处，过程可回看</h2>
      </div>
    </template>

    <div v-loading="loading" class="evidence-body">
      <el-alert v-if="error" :title="error" type="error" :closable="false" class="drawer-alert" />
      <el-button v-if="error" text @click="emit('retry')">重新加载</el-button>

      <template v-if="task">
        <div class="evidence-task">
          <span class="mono">第 {{ task.turn ?? 1 }} 轮分析</span>
          <p>{{ task.prompt }}</p>
        </div>

        <div class="evidence-tabs" role="tablist" aria-label="分析依据分类">
          <button type="button" role="tab" :aria-selected="tab === 'sources'" @click="tab = 'sources'">
            证据 <span class="mono">{{ task.evidence.length }}</span>
          </button>
          <button type="button" role="tab" :aria-selected="tab === 'process'" @click="tab = 'process'">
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
                <p class="chart-caption">展示工具返回的抽样趋势；统计值基于完整采样。</p>
              </template>
              <div v-if="knowledgeChunks(item).length" class="knowledge-chunks">
                <section v-for="chunk in knowledgeChunks(item)" :key="chunk.id">
                  <strong>{{ chunk.title }}</strong>
                  <p>{{ chunk.text }}</p>
                  <small class="mono">{{ chunk.id }}</small>
                </section>
              </div>
              <RouterLink
                v-if="safeLink(item.url)"
                class="source-link"
                :to="item.url!"
                @click="emit('update:modelValue', false)"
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
                <span>{{ event.actor === 'maintenance' ? '运维专业 Agent' : '主控 Agent' }}</span>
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
  </el-drawer>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { ArrowDown, ArrowRight } from '@element-plus/icons-vue';
import type { EChartsOption } from 'echarts';
import ChartCanvas from '../../compoents/AsyncDataEcharts/ChartCanvas.vue';
import type { AgentEvidence, AgentTask } from '../../api/thesis/agent';
import { formatDate, formatTick, formatValue } from './format';

const props = defineProps<{
  modelValue: boolean;
  task?: AgentTask;
  loading: boolean;
  error: string;
  focusId?: string;
  initialTab: 'sources' | 'process';
}>();
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; retry: [] }>();
const tab = ref(props.initialTab);

watch(
  () => [props.modelValue, props.initialTab, props.focusId],
  () => {
    if (props.modelValue) tab.value = props.initialTab;
  },
);

const safeLink = (value?: string) => !!value && /^\/(homePage|dataCenter|alerts|device)(\?|\/|$)/.test(value);
const clock = (value: string) =>
  new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(value));

type Samples = { metric: string; unit: string; deviceCode: string; series: { time: string; value: number }[] };

function chartOption(item: AgentEvidence): EChartsOption | undefined {
  const data = item.data as { kind?: string; left?: Samples; right?: Samples } & Samples;
  const series =
    data.kind === 'history'
      ? [data]
      : data.kind === 'comparison' && data.left && data.right
        ? [data.left, data.right]
        : [];
  if (!series.length || !series.every((value) => Array.isArray(value.series) && value.series.length)) return;
  return {
    animation: false,
    color: ['#275d98', '#c26b27'],
    grid: { left: 48, right: series.length > 1 ? 48 : 18, top: 38, bottom: 28 },
    tooltip: {
      trigger: 'axis',
      renderMode: 'richText',
      backgroundColor: '#1b293a',
      borderColor: '#334b68',
      textStyle: { color: '#f3f7fc', fontSize: 12 },
      formatter: (params) => {
        const items = Array.isArray(params) ? params : [params];
        const first = items[0]?.value;
        const timeVal = Array.isArray(first) ? first[0] : undefined;
        if (typeof timeVal !== 'number' && typeof timeVal !== 'string') return '';
        const header = formatDate(typeof timeVal === 'number' ? timeVal : Date.parse(timeVal));
        const lines = items.flatMap((entry, idx) => {
          const sample = entry.value;
          const unit = series[idx]?.unit ?? '';
          return Array.isArray(sample) && typeof sample[1] === 'number'
            ? [`${entry.seriesName}  ${formatValue(sample[1])} ${unit}`.trim()]
            : [];
        });
        return [header, ...lines].join('\n');
      },
    },
    legend: { top: 0, textStyle: { fontSize: 11, color: '#526275' } },
    xAxis: {
      type: 'time',
      axisLabel: { fontSize: 10, color: '#526275', formatter: formatTick, hideOverlap: true },
      axisLine: { lineStyle: { color: '#cbd8e6' } },
      splitLine: { show: false },
    },
    yAxis: series.map((value, index) => ({
      type: 'value',
      scale: true,
      name: value.unit,
      position: index ? 'right' : 'left',
      axisLabel: { fontSize: 10, color: '#526275' },
      nameTextStyle: { fontSize: 10, color: '#526275' },
      splitLine: { show: index === 0, lineStyle: { color: '#e2ebf3', type: 'dashed' } },
    })),
    series: series.map((value, index) => ({
      name: `${value.deviceCode} · ${value.unit}`,
      type: 'line',
      yAxisIndex: index,
      showSymbol: false,
      smooth: false,
      lineStyle: { width: 2 },
      data: value.series.map((row) => [Date.parse(row.time), row.value]),
    })),
  };
}

function knowledgeChunks(item: AgentEvidence) {
  const chunks = (item.data as { chunks?: { id: string; title: string; text?: string; content?: string }[] })?.chunks;
  return Array.isArray(chunks) ? chunks.map((value) => ({ ...value, text: value.text ?? value.content ?? '' })) : [];
}
</script>

<style scoped>
.evidence-heading > span { font-size: 11px; color: #526275; letter-spacing: 0.08em; font-weight: 600; }
.evidence-heading h2 { color: #1b293a; font-size: 18px; margin-top: 4px; font-weight: 700; }
.evidence-body { min-height: 160px; }
.drawer-alert { margin-bottom: 10px; }
.evidence-task { padding: 12px 14px; border: 1px solid #dbe4ee; border-radius: 10px; background: #f3f7fc; }
.evidence-task > span { color: #526275; font-size: 11px; }
.evidence-task p { font-size: 13px; line-height: 1.65; margin-top: 4px; color: #1b293a; }

.evidence-tabs { display: flex; gap: 4px; padding: 4px; margin: 14px 0; border-radius: 9px; background: #eef3fa; border: 1px solid #dbe4ee; }
.evidence-tabs button { flex: 1; cursor: pointer; border: 1px solid transparent; border-radius: 6px; padding: 7px 12px; color: #526275; background: transparent; font: inherit; font-size: 12.5px; transition: background 0.15s, color 0.15s; }
.evidence-tabs button[aria-selected='true'] { color: #275d98; background: #fff; border-color: #cbd9e8; font-weight: 650; box-shadow: 0 1px 3px rgba(27, 41, 58, 0.06); }

.source-stack { display: grid; gap: 10px; }
.source-card { border: 1px solid #d5e0ec; border-radius: 10px; background: #fff; overflow: hidden; transition: border-color 0.16s, box-shadow 0.16s; }
.source-card:hover { border-color: #9cb9d6; }
.source-card.focused { border-color: #275d98; box-shadow: 0 0 0 3px rgba(39, 93, 152, 0.12); }
.source-card > summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 9px; padding: 12px 14px; background: #f8fafd; }
.source-card summary::-webkit-details-marker { display: none; }
.source-card summary strong { flex: 1; font-size: 12.5px; line-height: 1.5; color: #1b293a; }
.source-card summary .el-icon { color: #64748b; font-size: 13px; transition: transform 0.16s; }
.source-card[open] > summary .el-icon { transform: rotate(180deg); }
.expand-source-label { font-size: 10.5px; color: #275d98; border: 1px solid #cbd9e8; border-radius: 4px; padding: 1px 6px; background: #fff; }
.source-card[open] .expand-source-label { display: none; }
.source-number { background: #eaf2fb; color: #275d98; font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 4px; }

.source-content { padding: 12px 14px 14px; border-top: 1px solid #edf2f7; }
.source-content > p { font-size: 12.5px; line-height: 1.7; color: #364b61; }
.source-origin { display: block; font-size: 11px; color: #64748b; margin-top: 6px; }
.evidence-chart { height: 210px; margin-top: 14px; }
.source-content .chart-caption { font-size: 11px; color: #64748b; margin: 6px 0 10px; }

.source-link { display: inline-flex; gap: 5px; align-items: center; font-size: 12px; font-weight: 600; color: #275d98; border: 1px solid #bfd4eb; background: #edf4fc; border-radius: 6px; padding: 5px 10px; margin-top: 10px; }
.source-link:hover { background: #dceafb; }

.source-raw { margin-top: 12px; border-top: 1px solid #edf2f7; padding-top: 10px; color: #526275; font-size: 11.5px; }
.source-raw > summary { cursor: pointer; border: 1px solid #dbe4ee; border-radius: 6px; padding: 6px 10px; background: #f8fafd; color: #475f78; }
.source-raw pre { max-height: 280px; overflow: auto; font: 11px/1.55 ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; margin: 8px 0 0; padding: 10px; background: #f3f7fc; border: 1px solid #e2eaf3; border-radius: 8px; }

.knowledge-chunks section { margin-top: 12px; padding: 10px 12px; border: 1px solid #e2eaf3; border-radius: 8px; background: #f8fafd; }
.knowledge-chunks strong { font-size: 12.5px; color: #1b293a; }
.knowledge-chunks p { font-size: 12px; line-height: 1.75; margin: 5px 0; white-space: pre-wrap; color: #364b61; }
.knowledge-chunks small { font-size: 10.5px; color: #64748b; }

.agent-event-list { list-style: none; padding: 6px 0 0; margin: 0; }
.agent-event-list li { display: flex; gap: 12px; padding: 0 0 18px; position: relative; }
.agent-event-list li:not(:last-child)::before { content: ''; position: absolute; left: 4px; top: 10px; bottom: 0; width: 1px; background: #dbe4ee; }
.agent-event-list li > i { width: 9px; height: 9px; flex: none; margin-top: 5px; border: 2px solid #cbd9e8; border-radius: 50%; background: #275d98; z-index: 1; }
.agent-event-list li.tool_error > i { background: #a33f35; }
.agent-event-list li.delegate_start > i, .agent-event-list li.delegate_end > i { background: #a05d13; }
.agent-event-list li > div { flex: 1; min-width: 0; }
.agent-event-list header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px; }
.agent-event-list strong { font-size: 12.5px; color: #1b293a; }
.agent-event-list header span, .agent-event-list time { font-size: 11px; color: #64748b; }
.agent-event-list p { font-size: 12px; line-height: 1.65; overflow-wrap: anywhere; color: #364b61; margin: 4px 0; white-space: pre-wrap; }
.evidence-empty { font-size: 13px; line-height: 1.7; color: #64748b; padding: 14px 0; }
</style>
