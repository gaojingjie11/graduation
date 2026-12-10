import type { ModelConfig } from './config.js';
export type ReasoningLevel = 'low' | 'medium' | 'high';
export const reasoningProfiles = {
  low: { label: '低', description: '轻量思考，优先响应速度', thinkingBudget: 512, maxTokens: 2048, toolCalls: 12, requests: 8, modelIdleSeconds: 15, timeoutSeconds: 120 },
  medium: { label: '中', description: '均衡思考，适合常规分析', thinkingBudget: 2048, maxTokens: 4096, toolCalls: 24, requests: 12, modelIdleSeconds: 25, timeoutSeconds: 180 },
  high: { label: '高', description: '深入思考，适合复杂排查', thinkingBudget: 8192, maxTokens: 6144, toolCalls: 36, requests: 16, modelIdleSeconds: 35, timeoutSeconds: 300 },
} as const;
export function isReasoningLevel(value: unknown): value is ReasoningLevel { return typeof value === 'string' && Object.hasOwn(reasoningProfiles, value); }
export type ThinkingMode = 'effort' | 'budget' | 'none';
const deepSeekEffort = { low: 'low', medium: 'high', high: 'max' } as const;
const usesThinkingEffort = (model: ModelConfig) => /^deepseek-v4\.1-flash(?:-|$)/.test(model.model);
export function supportsTokenThinkingBudget(model: ModelConfig) {
  return /^(?:qwen(?:3(?:\.\d+)?)?-(?:flash|plus|max)|deepseek-v3\.2)(?:-|$)/.test(model.model);
}
export function supportsThinking(model: ModelConfig) { return supportsTokenThinkingBudget(model) || usesThinkingEffort(model); }
export function thinkingMode(model: ModelConfig): ThinkingMode {
  if (usesThinkingEffort(model)) return 'effort';
  if (supportsTokenThinkingBudget(model)) return 'budget';
  return 'none';
}
export function reasoningPayload(payload: unknown, model: ModelConfig, level: ReasoningLevel, forcedTool?: string, worker = false, conciseAnswer = false) {
  if (!payload || typeof payload !== 'object') return payload;
  const result = { ...payload } as Record<string, unknown>;
  const profile = reasoningProfiles[level];
  delete result.reasoning_effort;
  delete result.thinking_budget;
  delete result.enable_thinking;
  result.max_tokens = worker ? Math.min(profile.maxTokens, 3072) : profile.maxTokens;
  if (supportsThinking(model)) {
    result.enable_thinking = !forcedTool && !conciseAnswer;
    if (result.enable_thinking) {
      if (usesThinkingEffort(model)) result.reasoning_effort = deepSeekEffort[level];
      else result.thinking_budget = worker ? Math.max(256, Math.floor(profile.thinkingBudget / 2)) : profile.thinkingBudget;
    }
  }
  if (forcedTool) result.tool_choice = { type: 'function', function: { name: forcedTool } };
  return result;
}
