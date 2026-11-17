import type { Evidence, Task } from './store.js';
import type { ConversationMemory } from './memory.js';

export interface ConversationContext { text: string; evidence: Evidence[] }
function compact(value: unknown, depth = 0): unknown {
  if (depth > 5) return undefined;
  if (Array.isArray(value)) return value.slice(0, 12).map((item) => compact(item, depth + 1));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['series', 'points', 'api_key', 'authorization', 'token'].includes(key.toLowerCase()))
    .map(([key, item]) => [key, compact(item, depth + 1)]));
  return value;
}
export function compactEvidence(item: Evidence, id = item.id): Evidence {
  const data = compact(item.data) as Record<string, unknown>;
  if (data.kind === 'overview') {
    data.devices = (Array.isArray(data.devices) ? data.devices : []).map((value: Record<string, unknown>) => ({ code: value.code, name: value.name }));
  }
  if (data.kind === 'knowledge' && Array.isArray(data.chunks)) data.chunks = data.chunks.slice(0, 3).map((value: Record<string, unknown>) => ({ ...value, content: String(value.content ?? '').slice(0, 700) }));
  return { ...item, id, data: { ...data, evidenceId: id } };
}
export function conversationContext(history: Task[], memory?: ConversationMemory): ConversationContext {
  const blocks: string[] = [];
  const evidence: Evidence[] = [];
  let remaining = 16000;
  if (memory) {
    const entry = JSON.stringify({ compressedThroughTurn: memory.throughTurn, conversationSummary: memory.summary,
      evidence: memory.evidence.map(({ id, title, summary, data }) => ({ id, title, summary, data })) });
    if (entry.length < 12000) { blocks.push(entry); evidence.push(...memory.evidence); remaining -= entry.length; }
  }
  const recent: string[] = [];
  const recentEvidence: Evidence[] = [];
  for (const task of history.filter((item) => item.status === 'completed').slice(-6).reverse()) {
    const prefix = `H${task.turn ?? 1}`;
    const refs = task.evidence.map((item) => compactEvidence(item, prefix + item.id));
    const result = task.result.replace(/\bE\d+\b/g, (id) => prefix + id).slice(0, 3200);
    const block = JSON.stringify({ turn: task.turn, deviceCode: task.deviceCode, question: task.prompt.slice(0, 1500), answer: result,
      evidence: refs.map(({ id, title, summary, data }) => ({ id, title, summary, data })) });
    // Preserve whole turns so references never point to omitted evidence.
    if (block.length > remaining) continue;
    recent.unshift(block); recentEvidence.unshift(...refs); remaining -= block.length;
  }
  return { text: [...blocks, ...recent].join('\n'), evidence: [...evidence, ...recentEvidence] };
}
