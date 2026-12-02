import type { Evidence, Task } from './store.js';

export const SHORT_TERM_TURNS = 5;
const SHORT_TERM_CHARACTERS = 10000;

export interface ConversationContext { text: string; evidence: Evidence[] }
function compact(value: unknown, depth = 0): unknown {
  if (depth > 5) return undefined;
  if (typeof value === 'string') return value.slice(0, 900);
  if (Array.isArray(value)) return value.slice(0, 8).map(item => compact(item, depth + 1));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['series', 'points', 'api_key', 'authorization', 'token'].includes(key.toLowerCase()))
    .map(([key, item]) => [key, compact(item, depth + 1)]));
  return value;
}

export function compactEvidence(item: Evidence, id = item.id): Evidence {
  const data = (compact(item.data) ?? {}) as Record<string, unknown>;
  if (data.kind === 'overview') {
    data.devices = (Array.isArray(data.devices) ? data.devices : []).map((value: Record<string, unknown>) => ({ code: value.code, name: value.name }));
  }
  if (data.kind === 'knowledge' && Array.isArray(data.chunks)) data.chunks = data.chunks.slice(0, 3);
  return { ...item, id, summary: item.summary.slice(0, 240), data: { ...data, evidenceId: id } };
}

export function describeTurn(task: Task) {
  const prefix = `H${task.turn ?? 1}`;
  const evidence = task.evidence.slice(0, 12).map(item => compactEvidence(item, prefix + item.id));
  return {
    turn: task.turn ?? 1, deviceCode: task.deviceCode,
    question: task.prompt.slice(0, 850),
    answer: task.result.replace(/\bE\d+\b/g, id => prefix + id).slice(0, 1700),
    evidence,
  };
}

export function conversationContext(history: Task[]): ConversationContext {
  const blocks: string[] = [], evidence: Evidence[] = [];
  let remaining = SHORT_TERM_CHARACTERS;
  const recent = history.filter(item => item.status === 'completed').slice(-SHORT_TERM_TURNS).reverse();
  for (const task of recent) {
    const { turn, deviceCode, question, answer, evidence: sources } = describeTurn(task);
    const budget = Math.floor(remaining / (recent.length - blocks.length));
    const entry = { turn, deviceCode, question: question.slice(0, 420), answer: answer.slice(0, 680),
      evidence: [] as Pick<Evidence, 'id' | 'title' | 'summary' | 'data'>[] };
    for (const { id, title, summary, data } of sources) {
      const payload = JSON.stringify(data).length <= 640 ? data : { evidenceId: id };
      entry.evidence.push({ id, title: title.slice(0, 90), summary: summary.slice(0, 130), data: payload });
      if (JSON.stringify(entry).length > budget) { entry.evidence.pop(); break; }
    }
    const included = new Set(entry.evidence.map(item => item.id));
    entry.answer = entry.answer.replace(/\bH\d+E\d+\b/g, id => included.has(id) ? id : '（见原轮次）');
    const block = JSON.stringify(entry);
    if (block.length + 1 > remaining) break;
    blocks.unshift(block);
    evidence.unshift(...entry.evidence.map(item => ({ ...sources.find(source => source.id === item.id)!, ...item })));
    remaining -= block.length + 1;
  }
  return { text: blocks.join('\n'), evidence };
}
