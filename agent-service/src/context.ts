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
  if (data.kind === 'alarms') {
    const raw = item.data as { alerts?: Record<string, unknown>[]; stats?: { byDevice?: unknown[] } } | undefined;
    if (Array.isArray(raw?.alerts)) {
      data.alerts = raw.alerts.slice(0, 20).map(alert => compact(alert, 2));
      if (raw.alerts.length > 20) data.alertsTruncated = true;
    }
    if (Array.isArray(raw?.stats?.byDevice) && data.stats && typeof data.stats === 'object') {
      const stats = data.stats as Record<string, unknown>;
      stats.byDevice = raw.stats.byDevice.slice(0, 10).map(row => compact(row, 2));
      if (raw.stats.byDevice.length > 10) stats.byDeviceTruncated = true;
    }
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

export function conversationContext(history: Task[], maxCharacters = SHORT_TERM_CHARACTERS, limit = SHORT_TERM_TURNS) {
  const entries: Array<{
    turn: number; deviceCode:string; question:string; answer:string;
    evidence: Pick<Evidence, 'id' | 'title' | 'summary' | 'data'>[];
  }> = [];
  const evidence: Evidence[] = [];
  let remaining = Math.min(SHORT_TERM_CHARACTERS, maxCharacters);
  const recent = history.filter(item => item.status === 'completed').slice(-limit).reverse();
  for (const task of recent) {
    const { turn, deviceCode, question, answer, evidence: sources } = describeTurn(task);
    const budget = Math.floor(remaining / (recent.length - entries.length));
    const entry = { turn, deviceCode, question: question.slice(0, Math.min(420, Math.floor(budget/5))),
      answer: answer.slice(0, Math.min(680, Math.floor(budget/3))),
      evidence: [] as Pick<Evidence, 'id' | 'title' | 'summary' | 'data'>[] };
    // Prefer evidence cited by the answer over a large, incidental catalog.
    const cited = new Set(answer.match(/\bH\d+E\d+\b/g) ?? []);
    const priority = (source: Evidence) => (cited.has(source.id) ? 2 : 0) + Number(source.tool !== 'get_catalog');
    for (const { id, title, summary, data } of [...sources].sort((a,b) => priority(b) - priority(a))) {
      const payload = JSON.stringify(data).length <= 640 ? data : briefContextData(id,data);
      entry.evidence.push({ id, title: title.slice(0, 90), summary: summary.slice(0, 130), data: payload });
      if (JSON.stringify(entry).length > budget) {
        entry.evidence.at(-1)!.data = { evidenceId: id };
        if (JSON.stringify(entry).length > budget) entry.evidence.pop();
      }
    }
    const included = new Set(entry.evidence.map(item => item.id));
    entry.answer = entry.answer.replace(/\bH\d+E\d+\b/g, id => included.has(id) ? id : '（见原轮次）');
    const block = JSON.stringify(entry);
    if (block.length + 1 > remaining) break;
    entries.unshift(entry);
    evidence.unshift(...sources.filter(source => included.has(source.id)));
    remaining -= block.length + 1;
  }
  return { text: entries.map(item => JSON.stringify(item)).join('\n'), entries, evidence, usedTurns:entries.map(item => item.turn) };
}

// Keep traceable facts when the full statistical payload exceeds the turn budget.
function briefContextData(id:string, data:unknown) {
  if (!data || typeof data!=='object') return {evidenceId:id};
  const source=data as Record<string,unknown>;
  if (source.kind==='alarms') {
    // Preserve the query cursor even when detailed alerts exceed a turn's budget.
    // Whitelist metadata only. Redacted readings must not reappear here.
    const fields = (value:unknown, keys:string[]) => {
      const entries = value && typeof value==='object' ? Object.entries(value) : [];
      return Object.fromEntries(entries.filter(([key,item]) => keys.includes(key) &&
        (typeof item==='number' || (typeof item==='string' && item.length<=40))));
    };
    const stats = source.stats as {bySeverity?:unknown;byDevice?:unknown[];byDeviceTruncated?:boolean} | undefined;
    const devices = Array.isArray(stats?.byDevice) ? stats.byDevice : [];
    const leaders = devices.slice(0,4).map(row => fields(row,['deviceCode','count']));
    return {
      evidenceId:id,kind:'alarms',...fields(source,['from','to','deviceCode','filter']),
      datasetRange:fields(source.datasetRange,['start','end','liveStart']),
      stats:{...fields(stats,['totalCount','pendingCount','resolvedCount','earliestAt','latestAt']),
        bySeverity:fields(stats?.bySeverity,['critical','warning']),
        ...(leaders.length ? {byDevice:leaders} : {}),
        ...(devices.length>leaders.length || stats?.byDeviceTruncated ? {byDeviceTruncated:true} : {})},
    };
  }
  if (source.kind!=='history' || source.redacted) return {evidenceId:id};
  const facts:Record<string,unknown>={evidenceId:id};
  for (const key of ['deviceCode','metric','unit','from','to','sampleCount','lastValue','breachCount','threshold','thresholdDirection']) {
    const value=source[key];
    if (typeof value==='number' || (typeof value==='string' && value.length<=60)) facts[key]=value;
  }
  const first=source.firstBreach as {time?:unknown}|undefined;
  if (typeof first?.time==='string' && first.time.length<=40) facts.firstBreach={time:first.time};
  return facts;
}
