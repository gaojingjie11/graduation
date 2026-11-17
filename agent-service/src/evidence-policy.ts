import type { Task } from './store.js';
import type { ConversationContext } from './context.js';

export function evidenceRequest(prompt = '') {
  const lookup = /查询|继续查|再查|补查|调取|拉取|查一下|查下|检索|计算|对比|比较/.test(prompt);
  const contextOnly = !lookup && /总结|摘要|整理|归纳|复述|解释|刚才.*(?:什么|哪个|哪台|说)|上一轮.*(?:结论|结果)/.test(prompt);
  const history = !contextOnly && /历史|同期|采样|曲线|趋势|首次越限/.test(prompt);
  const metrics = [
    [/烟道静压|烟道压力|\bpressure\b/i, 'pressure'], [/炉温|均热段温度|\btemperature\b/i, 'temperature'],
    [/转速|\brpm\b/i, 'rpm'], [/电流|\bcurrent\b/i, 'current'], [/频率|\bfrequency\b/i, 'frequency'], [/流量|\bflow\b/i, 'flow'],
  ] as const;
  return { contextOnly, metrics: history ? metrics.filter(([pattern]) => pattern.test(prompt)).map(([, metric]) => metric) : [],
    trend: !contextOnly && /变化|趋势|曲线|相关系数|关联分析/.test(prompt),
    correlation: !contextOnly && /相关系数|计算.*相关|关联分析/.test(prompt) };
}
export function hasMetricEvidence(task: Task, metric: string, minimumSamples = 1) {
  return task.evidence.some((item) => {
    const data = item.data as { metric?: string; sampleCount?: number; alignedSamples?: number; left?: { metric?: string }; right?: { metric?: string } };
    return (item.tool === 'query_metric_history' && data.metric === metric && (data.sampleCount ?? 1) >= minimumSamples) ||
      (item.tool === 'compare_metrics' && [data.left?.metric, data.right?.metric].includes(metric) && (data.alignedSamples ?? 2) >= minimumSamples);
  });
}
// Application evidence requirements constrain tool selection; Pi still generates parameters and executes the loop.
export function requiredEvidenceTool(task: Task, history: ConversationContext): string | undefined {
  const request = evidenceRequest(task.prompt);
  if (request.contextOnly && history.evidence.length) return;
  if (!task.evidence.some((item) => item.tool === 'get_overview')) return 'get_overview';
  if (request.correlation && !task.evidence.some((item) => item.tool === 'compare_metrics')) return 'compare_metrics';
  if (request.metrics.some((metric) => !hasMetricEvidence(task, metric, request.trend ? 2 : 1))) return 'query_metric_history';
}
