import type { Evidence, Task } from './store.js';
import { describeTurn, SHORT_TERM_TURNS } from './context.js';

export interface ConversationMemory { version: 1; throughTurn: number; summary: string; evidence: Evidence[]; sourceTurns: number; updatedAt: string }
export interface ArchiveIndex { count: number; firstTurn: number; lastTurn: number; deviceCodes: string[]; pending: number }
export interface ContextSeed { history: Task[]; memory?: ConversationMemory; archive?: ArchiveIndex; accessTag?: string }
export interface MemoryTurn { turn: number; question: string; deviceCodes: string[]; evidenceIds: string[] }
export interface MemoryFilter { query?: string; turns?: number[] }
export const SUMMARY_BATCH = 4;

export function memoryState(index: MemoryTurn[], memory?: ConversationMemory) {
  const working = index.slice(-SHORT_TERM_TURNS);
  const archived = index.slice(0, -SHORT_TERM_TURNS);
  const summary = memory && (archived.at(-1)?.turn ?? 0) >= memory.throughTurn ? memory : undefined;
  return {
    shortTerm: { windowSize: SHORT_TERM_TURNS, turns: working, deviceCodes: [...new Set(working.flatMap(item=>item.deviceCodes))] },
    longTerm: { archivedTurnCount: archived.length, turns: archived, summary: summary?.summary, throughTurn: summary?.throughTurn,
      evidenceIds: summary?.evidence.map(item=>item.id) ?? [], updatedAt: summary?.updatedAt },
  };
}

function briefSource({id, title, summary, ...item}: Evidence) {
  const value = JSON.stringify(item.data);
  const data = value.length <= 700 ? item.data : { evidenceId:id };
  return {...item,id,title:title.slice(0,100),summary:summary.slice(0,140),data};
}

export function updateMemory(previous: ConversationMemory | undefined, archive: Task[]): ConversationMemory | undefined {
  if (archive.length < SUMMARY_BATCH) return previous;
  const source = archive.map(describeTurn);
  const lines = source.map(item => {
    const refs = item.evidence.slice(0, 2).map(record => record.id);
    const answer = item.answer.slice(0, 200).replace(/\bH\d+E\d+\b/g, id => refs.includes(id) ? id : '（见原轮次）');
    const question=item.question.slice(0,80).replace(/\bH\d+E\d+\b/g,'（历史引用）');
    return `第 ${item.turn} 轮：${question}。${answer} ${refs.map(id=>`[${id}]`).join(' ')}`.trim();
  });
  const stack = [...(previous?.summary.split('\n') ?? []), ...lines].slice(-8);
  const summary = stack.join('\n');
  const refs = new Set(summary.match(/\bH\d+E\d+\b/g) ?? []);
  const byID = new Map([...previous?.evidence ?? [], ...source.flatMap(item => item.evidence)]
    .filter(item => refs.has(item.id)).map(item => [item.id, briefSource(item)]));
  return { version:1, throughTurn:source.at(-1)!.turn, summary, evidence:[...byID.values()],
    sourceTurns:(previous?.sourceTurns ?? 0)+archive.length, updatedAt:new Date().toISOString() };
}

function searchWords(value: string) {
  return [...new Set((value.toLowerCase().match(/[a-z0-9_-]+|[\u4e00-\u9fff]+/g) ?? []).flatMap(word =>
    /^[\u4e00-\u9fff]+$/.test(word) && word.length > 1
      ? Array.from({length:word.length-1},(_,i)=>word.slice(i,i+2)) : [word]))];
}

export function recallMemory(archive: Task[], memory: ConversationMemory | undefined, filter: MemoryFilter) {
  const source = archive.map(describeTurn);
  const requested = new Set(filter.turns ?? []);
  const words = searchWords(filter.query ?? '');
  const selected = requested.size ? source.filter(item => requested.has(item.turn)) : words.length
    ? source.map(item => {
      const corpus = [item.deviceCode,item.question,item.answer,...item.evidence.map(e=>e.title)].join(' ').toLowerCase();
      return {item,rank:words.filter(word=>corpus.includes(word)).length};
    }).filter(item=>item.rank>0).sort((left,right)=>right.rank-left.rank||left.item.turn-right.item.turn).map(item=>item.item)
    : [...source.slice(0,2),...source.slice(2).slice(-4)];
  const turns = selected.slice(0,6).map(({evidence,...item})=>({
    ...item, question:item.question.slice(0,350), answer:item.answer.slice(0,820), evidence:evidence.slice(0,4).map(briefSource),
  }));
  const includeSummary = !requested.size && memory && (!words.length || words.some(word=>memory.summary.toLowerCase().includes(word)));
  const summary = includeSummary ? { throughTurn:memory.throughTurn, text:memory.summary,
    evidence:memory.evidence.slice(0,12).map(briefSource) } : undefined;
  const references = new Map([...turns.flatMap(item=>item.evidence), ...summary?.evidence ?? []].map(e=>[e.id,e]));
  const missing = [...requested].filter(number=>!turns.some(turn=>turn.turn===number));
  return { turns, summary, references:[...references.values()], missing, matchedTurnCount:selected.length };
}

export function archiveQuestion(prompt: string, archive: ArchiveIndex) {
  const explicit = [...prompt.matchAll(/第\s*(\d+)\s*轮|\bH(\d+)E\d+\b/gi)]
    .map(match=>Number(match[1]??match[2])).filter(turn=>turn>=archive.firstTurn&&turn<=archive.lastTurn);
  if (explicit.length) return {turns:[...new Set(explicit)].slice(0,6)};
  if (/全会话|整个会话|整段对话|所有轮次|全部对话|最早|最开始|第一轮|第一条|早期|归档|开头/.test(prompt) &&
      /总结|回顾|回溯|对比|比较|说|提到|查|结果|结论|问题|证据|分析/.test(prompt)) return {};
}
