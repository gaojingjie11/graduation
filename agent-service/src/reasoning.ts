import { deepSeekBackupModel, deepSeekModel, type ModelConfig } from './config.js';
import type { Task } from './store.js';
export type ReasoningLevel = 'low' | 'medium' | 'high';
export const reasoningProfiles = {
  low: { label: '轻度', description: '先给结论和必要依据', maxTokens: 2048, toolCalls: 12, requests: 8, modelIdleSeconds: 15, timeoutSeconds: 120, explanationMs: 6500 },
  medium: { label: '均衡', description: '核对关键证据，说明判断依据', maxTokens: 4096, toolCalls: 24, requests: 12, modelIdleSeconds: 25, timeoutSeconds: 180, explanationMs: 12000 },
  high: { label: '深入', description: '对照多种原因，核查反例和缺口', maxTokens: 6144, toolCalls: 36, requests: 16, modelIdleSeconds: 35, timeoutSeconds: 300, explanationMs: 22000 },
} as const;
export const responseGuidance = {
  low: '优先简短作答，先给结论和必要依据。完成用户要求的全部核查，保留关键风险与缺测说明，不扩展无关调查。',
  medium: '先给结论，再简要说明关键依据和仍需核实的条件。',
  high: '复杂问题要检查反例、时间顺序及其他可能的解释，说明证据能支持到哪一步。简单问题仍简短作答。',
};

// Thinking effort controls analysis. The user's request controls presentation.
export function answerStyle(prompt:string) {
  const question=prompt.split('【工况',1)[0];
  if (/详细|展开|逐条|完整|所有明细|全部列出|报告|长文|逐项|每一条|写一|润色|翻译|改写/u.test(question)) return '按用户要求的范围和格式展开，避免重复事实。';
  const brief=/简短|简要|一句话|两句话|再短点|只说|只要结论|直接说|简单说/u.test(question);
  const complex=/分析|对比|比较|过程|影响|排查|交接|复盘|诊断|为什么|原因|步骤|怎么办/u.test(question);
  const target=brief ? '尽量在80字内' : complex ? '通常不超过350字，列出至多3条重点' : '通常不超过150字，用一到三句话';
  return '第一句直接回答，'+target+'。已展示的数据不要再抄一遍，不加套话。采样只描述截至末点的观测。禁止外推当前状态或窗口外是否恢复。单点越限不代表持续一个采样周期。先说明能否定因，证据不足时只给一个可验证的核查动作。不得省略子问题、关键风险、权限与数据缺口或证据引用。';
}

export function isReasoningLevel(value: unknown): value is ReasoningLevel { return typeof value === 'string' && Object.hasOwn(reasoningProfiles, value); }
const efforts = new Map<string, Record<ReasoningLevel, string>>([
  [deepSeekModel, { low: 'low', medium: 'high', high: 'max' }],
  [deepSeekBackupModel, { low: 'low', medium: 'high', high: 'max' }],
]);
export function supportsThinking(model: ModelConfig) { return efforts.has(model.model); }
export function thinkingMode(model: ModelConfig) { return supportsThinking(model) ? 'effort' : 'none'; }
export function reasoningPayload(payload: unknown, model: ModelConfig, level: ReasoningLevel, forcedTool?: string, worker = false, conciseAnswer = false) {
  if (!payload || typeof payload !== 'object') return payload;
  const result = { ...payload } as Record<string, unknown>;
  const profile = reasoningProfiles[level];
  delete result.reasoning_effort;
  delete result.thinking_budget;
  delete result.enable_thinking;
  const limit = worker ? Math.min(profile.maxTokens, 3072) : profile.maxTokens;
  result.max_tokens = typeof result.max_tokens === 'number' && result.max_tokens > 0
    ? Math.min(result.max_tokens, limit) : limit;
  const effort = efforts.get(model.model);
  if (effort) {
    result.enable_thinking = !forcedTool && !conciseAnswer;
    if (result.enable_thinking) result.reasoning_effort = effort[level];
  }
  if (forcedTool) result.tool_choice = { type: 'function', function: { name: forcedTool } };
  return result;
}

// Persist only request settings and counts. A received thinking event is tracked separately.
export function recordModelRequest(task: Task, payload: unknown) {
  const request = payload as Record<string, unknown>;
  const trace = task.modelRequests ??= { total: 0, thinking: 0 };
  trace.total++;
  if (!request?.enable_thinking) return;
  trace.thinking++;
  if (typeof request.reasoning_effort === 'string') trace.effort = request.reasoning_effort;
}

export function reasoningSummary(task: Task) {
  const trace = task.modelRequests;
  if (!trace?.total) return task.evidence.length ? '直接查证，未调用模型' : '直接回复，未调用模型';
  if (!trace.thinking) return '模型请求 ' + trace.total + ' 次，均为非思考模式';
  const level = task.reasoningLevel ? reasoningProfiles[task.reasoningLevel].label : '标准';
  const setting = trace.effort ?? '';
  return level + ' · ' + setting + ' · ' + trace.thinking + '/' + trace.total + ' 次模型请求启用思考';
}
