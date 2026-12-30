import type { AgentTask } from './agent';

export type AgentStreamEvent = { type: 'snapshot'; task: AgentTask } | { type: 'draft'; text: string };
export class AgentStreamError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
const resync = () => new AgentStreamError('消息流已中断，正在重新同步…', 0);

// The initial snapshot replaces any local state, even when reconnecting to a
// different process. Never append text onto a frame with a missing predecessor.
export async function readAgentStream(id: string, body: ReadableStream<Uint8Array>,
    emit: (event: AgentStreamEvent) => void, cursor = { lastId: 0 }, onActivity?: () => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let task: AgentTask | undefined;
  let buffer = '';
  let sequenced = false;
  const consume = (block: string) => {
    const lines = block.split(/\r?\n/);
    const kind = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
    const text = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!text) return;
    const data = JSON.parse(text);
    if (kind === 'access_stopped') throw new AgentStreamError(data.message || '账号或授权已变更，任务已停止',403);
    const raw = lines.find(line => line.startsWith('id:'))?.slice(3).trim();
    if (raw !== undefined) {
      const seq = Number(raw);
      if (!Number.isSafeInteger(seq) || seq < 1) throw resync();
      if (sequenced && seq <= cursor.lastId) return;
      if (sequenced && seq !== cursor.lastId + 1 && kind!=='snapshot') throw resync();
      cursor.lastId = seq;
      sequenced = true;
    } else if (sequenced && !(task?.sequence && (kind==='answer.delta' || kind==='answer.section'))) throw resync();
    if (kind === 'snapshot') {
      if (data.id !== id || !Array.isArray(data.events) || !Array.isArray(data.evidence)) throw resync();
      task = data as AgentTask;
      emit({ type:'snapshot', task });
      return;
    }
    if (!task) throw resync();
    if (kind === 'progress') {
      if (!sequenced || !Array.isArray(data.events) || !Array.isArray(data.evidence)) throw resync();
      task = { ...task, ...data.fields, events:task.events.concat(data.events), evidence:task.evidence.concat(data.evidence) };
      if (task!.id !== id) throw resync();
      emit({ type:'snapshot', task:task! });
    } else if (kind === 'draft' || kind === 'answer.delta' || kind === 'answer.section') {
      if (typeof data.text !== 'string' || (kind !== 'draft' && !sequenced)) throw resync();
      const draft = kind === 'draft' || data.replace ? data.text : (task.draft ?? '') + data.text;
      task = { ...task, draft };
      emit({ type:'draft', text:draft });
    } else throw resync();
  };
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (!done) onActivity?.();
      buffer += decoder.decode(value,{stream:!done});
      // Split after joining chunks. CR and LF can arrive in separate packets.
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop()!;
      for (const block of blocks) consume(block);
      if (buffer.length > 8 * 1024 * 1024) throw resync();
      if (done) {
        if (buffer.trim() || !task || ['running','cancelling'].includes(task.status)) throw resync();
        return;
      }
    }
  } finally { await reader.cancel().catch(() => {}); }
}
