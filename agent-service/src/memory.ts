import type { Evidence, Task } from './store.js';
import { conversationContext, describeTurn, SHORT_TERM_TURNS } from './context.js';

export interface ConversationMemory { version: 1; throughTurn: number; summary: string; evidence: Evidence[]; sourceTurns: number; updatedAt: string }
export interface ArchiveIndex { count: number; firstTurn: number; lastTurn: number; deviceCodes: string[]; pending: number }
export interface ContextSeed { history: Task[]; sourceLists?:Task[];sourceReads?:Task[]; memory?: ConversationMemory; archive?: ArchiveIndex; accessTag?: string }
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

export function searchWords(value: string) {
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
  const turnsToRead = selected.slice(0,6).map(item => archive.find(turn => turn.turn === item.turn)!);
  const context = conversationContext(turnsToRead, 8000, 6);
  const turns = context.entries;
  const includeSummary = !requested.size && memory && (!words.length || words.some(word=>memory.summary.toLowerCase().includes(word)));
  const summary = includeSummary ? { throughTurn:memory.throughTurn, text:memory.summary.slice(-1800),
    evidence:memory.evidence.filter(e => memory.summary.slice(-1800).includes('[' + e.id + ']')).slice(-12)
      .map(e => ({ ...briefSource(e), data: { evidenceId:e.id } })) } : undefined;
  const references = new Map([...(summary?.evidence ?? []), ...context.evidence].map(e=>[e.id,e]));
  const missing = [...requested].filter(number=>!turns.some(turn=>turn.turn===number));
  return { turns, summary, references:[...references.values()], missing, matchedTurnCount:selected.length };
}

function turnNumber(value: string) {
  if (/^\d+$/.test(value)) return Number(value);
  const digits = '零一二三四五六七八九';
  if (value.length === 1 && value !== '十') return digits.indexOf(value);
  const parts = value.split('十');
  if (parts.length !== 2) return -1;
  return (parts[0] ? digits.indexOf(parts[0]) : 1) * 10 + digits.indexOf(parts[1]);
}

export function referencedTurns(prompt: string) {
  const matches = prompt.matchAll(/第\s*(\d{1,8}|[一二三四五六七八九十]{1,3})\s*轮|\bH(\d{1,8})E\d+\b/gi);
  return [...new Set(Array.from(matches, match => turnNumber(match[1] ?? match[2])).filter(n => n > 0))];
}

export function archiveQuestion(prompt: string, archive: ArchiveIndex) {
  const explicit = referencedTurns(prompt).filter(turn=>turn>=archive.firstTurn&&turn<=archive.lastTurn);
  if (explicit.length) return {turns:explicit.slice(0,6)};
  if (firstQuestion(prompt)) return archive.firstTurn === 1 ? {turns:[1]} : undefined;
  if (/全会话|整个会话|整段对话|所有轮次|全部对话|最早|最开始|第一条|早期|归档|开头/.test(prompt) &&
      /总结|回顾|回溯|对比|比较|说|提到|查|结果|结论|问题|证据|分析/.test(prompt)) return {};
}

export function firstQuestion(prompt:string) {
  return /最开始那次|最早那次|第一次提问|最开始的问题|开头那次|第一条提问/.test(prompt) &&
    !/全部|整段|所有|最后|对比|比较|每次|以来/.test(prompt);
}
