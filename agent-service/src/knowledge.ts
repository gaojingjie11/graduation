import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { serviceRoot } from './config.js';
import { parse } from 'yaml';
import type { AccessLevel } from './industrial.js';
import type { MaintenanceTask } from './agent-contract.js';

export interface KnowledgeChunk { id: string; title: string; source: string; content: string; revision?: string }
const common = new Set(['设备','排查','查询','故障','如何','进行','使用','记录','异常','检查','需要','可以','分析','问题','手册','现场','方法']);
function terms(text: string): Set<string> {
  const normalized = text.toLowerCase();
  const words = normalized.match(/[a-z0-9_-]+|[\u4e00-\u9fff]{2,}/g) ?? [];
  return new Set(words.flatMap((word) => /^[\u4e00-\u9fff]+$/.test(word)
    ? Array.from({ length: word.length - 1 }, (_, index) => word.slice(index, index + 2)) : [word]).filter(word => !common.has(word)));
}
export interface KnowledgeResult { chunks: KnowledgeChunk[]; lockedHighClearanceCount: number; lockedTelemetryCount?: number; requiredClearance?: string }
const focusTerms: Record<MaintenanceTask['focus'], string> = {
  '异常机理': '异常机理 根因 越限 转速 炉温 烟道静压 流量 压力 电流 故障树',
  '联锁核查': '联锁核查 保护 许可 报警反馈 联锁信号 故障树 排查顺序',
  '现场SOP': '通用巡检 点检流程 班前巡检 现场核查 交接记录 点检标准',
  '应急处置': '应急处置 风险升级 告警报告 停机记录 应急核对 检修验收',
};

export function searchMaintenanceKnowledge(focus: MaintenanceTask['focus'], codes: string[], access: Record<string, AccessLevel>,
  question = '', published?: SearchChunk[]) {
  const topic=focusTerms[focus];
  const equipment=codes.flatMap(code=>[code,aliases[code]??'']).join(' ');
  return searchScopedKnowledge(topic+' '+equipment,codes,access,undefined,
    {topic,includeGeneral:focus==='现场SOP'||focus==='应急处置', skipVault:true,question,published});
}
const aliases: Record<string,string> = {
  'RHF-01':'一号加热炉 1号炉 步进梁 炉温', 'RHF-02':'二号加热炉 2号炉 步进梁 炉温',
  'IDF-01':'一号引风机 1号风机 烟气 风机转速', 'IDF-02':'二号引风机 2号风机 烟气 风机转速',
  'RLT-01':'出炉辊道 输送辊道 速度', 'HPP-01':'除鳞泵 水压 除鳞压力',
  'HYD-01':'液压站 油压 油温', 'CLP-01':'层流冷却 供水泵 流量 配方',
  'RM-01':'粗轧 轧制力 主电机', 'FM-01':'精轧 带钢速度 电流',
};

export type SearchChunk = KnowledgeChunk & { level: number; devices: string[]; telemetry: boolean; aliases: string[] };
const vaultHandbook = 'furnace-flue-interlock';
function frequency(text: string) {
  const tokens = new Map<string,number>();
  for (const word of text.toLowerCase().match(/[a-z0-9_-]+|[\u4e00-\u9fff]{2,}/g) ?? []) {
    for (const piece of terms(word)) tokens.set(piece,(tokens.get(piece) ?? 0)+1);
  }
  return tokens;
}

export async function readChunks(root: string, skipVault: boolean): Promise<SearchChunk[]> {
  const result: SearchChunk[] = [];
  const files = (await readdir(root)).filter(file => /^\d{2,}-.+\.md$/.test(file)).sort();
  const ids = new Set<string>();
  for (const file of files) {
    if (skipVault && file === '03-l2-furnace-flue-interlock.md') continue;
    const text = await readFile(resolve(root,file),'utf8');
    const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
    if (!match) throw new Error('运维手册缺少分级元数据');
    const meta = parse(match[1]) as { docId?: string; title?: string; clearance?: string; devices?: string[]; groups?: string[]; status?: string };
    if (!meta?.docId || !/^[a-z0-9-]+$/.test(meta.docId) || ids.has(meta.docId) || !meta.title || !/^L[1-3]$/.test(meta.clearance ?? '') || !Array.isArray(meta.devices) ||
      !Array.isArray(meta.groups) || !meta.devices.length || !meta.devices.every(code => Object.hasOwn(aliases,code)) ||
      (meta.status !== undefined && !['active','disabled'].includes(meta.status))) throw new Error('运维手册分级元数据无效');
    ids.add(meta.docId);
    if (meta.status === 'disabled' || (skipVault && meta.docId === vaultHandbook)) continue;
    for (const [index,section] of match[2].split(/^## /m).entries()) {
      if (!index) continue;
      const [heading,...lines] = section.split('\n');
      const boundary = /^<!-- devices: (.+) -->$/.exec(lines[0]?.trim() ?? '');
      if (!boundary) throw new Error('规程章节缺少设备范围');
      const devices = boundary[1] === '*' ? [] : boundary[1].split(',').map(code=>code.trim());
      if (!devices.length && (meta.clearance !== 'L1' || !Object.keys(aliases).every(code=>meta.devices!.includes(code))))
        throw new Error('通用章节仅适用于覆盖全设备的基础手册');
      if (devices.some(code=>!meta.devices!.includes(code))) throw new Error('规程章节设备范围超出手册定义');
      const telemetry = lines[1]?.trim() === '<!-- telemetry: required -->';
      if (telemetry && !devices.length) throw new Error('带数值的规程章节必须列出对应设备');
      const start = telemetry ? 2 : 1;
      const synonyms = /^<!-- aliases: (.+) -->$/.exec(lines[start]?.trim() ?? '');
      const content = lines.slice(synonyms ? start+1 : start).join('\n').trim();
      if (!heading.trim() || !content || content.includes('<!--')) throw new Error('规程章节正文为空或含有未识别的标记');
      result.push({ id: meta.docId+'#'+index,title:heading.trim(),source:meta.title,content,devices,telemetry,
        level:Number(meta.clearance!.at(-1)),aliases:synonyms ? synonyms[1].split('、').map(word=>word.trim()).filter(Boolean) : [] });
    }
  }
  return result;
}

interface SearchOptions {
  topic: string;
  includeGeneral: boolean;
  skipVault?: boolean;
  question?: string;
  published?: SearchChunk[];
}

function searchable(chunk: KnowledgeChunk, phrases: string[]) {
  const counts = frequency([chunk.title,chunk.content,...phrases].join(' '));
  const length = [...counts.values()].reduce((sum,value)=>sum+value,0);
  return {counts,length};
}

export async function searchScopedKnowledge(query: string, requested: string[], access: Record<string,AccessLevel>,
  root=resolve(serviceRoot,'knowledge'), focus?:SearchOptions): Promise<KnowledgeResult> {
  const scope = new Set(requested);
  if (!scope.size || requested.some(code=>!Object.hasOwn(aliases,code) || !Object.hasOwn(access,code))) {
    return {chunks:[],lockedHighClearanceCount:0};
  }
  const wanted = terms(query);
  const question = focus?.question ?? '';
  const queryTerms = terms(question);
  const normalizedQuestion = question.toLowerCase().replace(/\s+/gu,'');
  const topic = focus ? terms(focus.topic) : new Set<string>();
  const local = (focus?.published ?? await readChunks(root,focus?.skipVault ?? false)).filter(chunk=>chunk.devices.every(code=>
    scope.has(code) && Object.hasOwn(access,code) && (!chunk.telemetry || access[code].telemetry === true)));
  const canRead = (chunk: SearchChunk) => {
    const codes = chunk.devices.length ? chunk.devices : requested;
    return codes.length > 0 && codes.every(code=>{
      const device = access[code];
      return device?.levels ? device.levels.includes(chunk.level) : (device?.level ?? 0) >= chunk.level;
    });
  };
  const indexed = local.map(chunk=>({chunk,readable:canRead(chunk),
    ...searchable(chunk,[...chunk.aliases,...chunk.devices.flatMap(code=>[code,aliases[code]])])}));
  const corpus = indexed.filter(document=>document.readable);
  const avg = corpus.reduce((sum,chunk)=>sum+chunk.length,0)/Math.max(1,corpus.length) || 1;
  const idf = new Map([...new Set([...wanted,...queryTerms])].map(word=>{
    const count = corpus.filter(chunk=>chunk.counts.has(word)).length;
    return [word,Math.log(1+(corpus.length-count+0.5)/(count+0.5))];
  }));
  const result: KnowledgeResult = {chunks:[],lockedHighClearanceCount:0};
  let locked = 0;
  const relevance = (words: Set<string>, document: ReturnType<typeof searchable>) =>
    [...words].reduce((sum,word)=>{
      const tf = document.counts.get(word) ?? 0;
      return sum + (idf.get(word) ?? 0)*tf*2.2/(tf+1.2*(0.25+0.75*document.length/avg));
    },0);
  // Keep the device and topic as fallback signals. A specific question must
  // match the authorized corpus itself before those signals can fill the list.
  const questionMatches = (doc: ReturnType<typeof searchable>) =>
    [...queryTerms].filter(word=>doc.counts.has(word)).length;
  const noMatch = queryTerms.size >= 3 && !corpus.some(doc=>questionMatches(doc)>0);
  const priorWeight = queryTerms.size && corpus.some(doc=>questionMatches(doc)>=2) ? 0.25 : 1;
  function questionScore(doc: ReturnType<typeof searchable> & {chunk:KnowledgeChunk}) {
    const title = terms(doc.chunk.title);
    return 3*relevance(queryTerms,doc) + [...queryTerms].filter(word=>title.has(word)).length*2;
  }
  const matched = indexed.flatMap(document=>{
    const {chunk,counts} = document;
    const hits = [...wanted].filter(word=>counts.has(word)).length;
    const questionHits = questionMatches(document);
    const matchingAlias = chunk.aliases.some(word=>normalizedQuestion.includes(word.toLowerCase().replace(/\s+/gu,'')));
    const generalTopic=!chunk.devices.length && [...topic].some(word=>counts.has(word));
    if (!matchingAlias && questionHits<2 && hits<2 && !generalTopic && !chunk.devices.some(code=>wanted.has(code.toLowerCase()))) return [];
    if (!document.readable) {
      result.lockedHighClearanceCount++;
      locked = locked ? Math.min(locked,chunk.level) : chunk.level;
      return [];
    }
    const prior = relevance(wanted,document)+requested.filter(code=>chunk.devices.includes(code)).length*2;
    const score = priorWeight*prior + questionScore(document) + (matchingAlias ? 12 : 0);
    if (score===0) return [];
    return [{chunk,devices:chunk.devices,generalTopic,score}];
  });
  if (locked) result.requiredClearance='L'+locked;
  if (noMatch) return result;
  const ranked=matched.sort((a,b)=>b.score-a.score || a.chunk.id.localeCompare(b.chunk.id));
  // A compound question can match several general shift procedures. Keep the
  // strongest device-specific result in the two excerpts shown by the agent.
  if (scope.size===1 && queryTerms.has(requested[0].toLowerCase())) {
    const specific=ranked.findIndex(item=>item.devices.includes(requested[0]));
    if (specific>1) ranked.splice(1,0,...ranked.splice(specific,1));
  }
  const selected = new Set<(typeof ranked)[number]>();
  if (scope.size>1) {
    for (const code of scope) {
      if (selected.size===4) break;
      if ([...selected].some(item=>item.devices.includes(code))) continue;
      const best = ranked.find(item=>item.devices.includes(code));
      if (best) selected.add(best);
    }
  }
  const general=focus?.includeGeneral ? ranked.find(item=>item.generalTopic) : undefined;
  if (general && selected.size<4) selected.add(general);
  for (const item of ranked) {
    if (selected.size===4) break;
    selected.add(item);
  }
  result.chunks=ranked.filter(item=>selected.has(item))
    .map(({chunk:{id,title,source,content}})=>({
      id,title,source,content,
      revision:createHash('sha256').update(JSON.stringify([source,title,content])).digest('hex'),
    }));
  return result;
}
