import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { serviceRoot } from './config.js';
import { parse } from 'yaml';
import type { AccessLevel } from './industrial.js';
import type { MaintenanceTask } from './agent-contract.js';

export interface KnowledgeChunk { id: string; title: string; source: string; content: string }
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

export function searchMaintenanceKnowledge(focus: MaintenanceTask['focus'], codes: string[], access: Record<string, AccessLevel>) {
  const topic=focusTerms[focus];
  const equipment=codes.flatMap(code=>[code,aliases[code]??'']).join(' ');
  return searchScopedKnowledge(topic+' '+equipment,codes,access,undefined,
    {topic,includeGeneral:focus==='现场SOP'||focus==='应急处置', skipVault:true});
}
const aliases: Record<string,string> = {
  'RHF-01':'一号加热炉 1号炉 步进梁 炉温', 'RHF-02':'二号加热炉 2号炉 步进梁 炉温',
  'IDF-01':'一号引风机 1号风机 烟气 风机转速', 'IDF-02':'二号引风机 2号风机 烟气 风机转速',
  'RLT-01':'出炉辊道 输送辊道 速度', 'HPP-01':'除鳞泵 水压 除鳞压力',
  'HYD-01':'液压站 油压 油温', 'CLP-01':'层流冷却 供水泵 流量 配方',
  'RM-01':'粗轧 轧制力 主电机', 'FM-01':'精轧 带钢速度 电流',
};

type SearchChunk = KnowledgeChunk & { level: number; devices: string[]; telemetry: boolean; counts: Map<string,number>; length: number };
function frequency(text: string) {
  const tokens = new Map<string,number>();
  for (const word of text.toLowerCase().match(/[a-z0-9_-]+|[\u4e00-\u9fff]{2,}/g) ?? []) {
    for (const piece of terms(word)) tokens.set(piece,(tokens.get(piece) ?? 0)+1);
  }
  return tokens;
}

async function readChunks(root: string, skipVault: boolean): Promise<SearchChunk[]> {
  const result: SearchChunk[] = [];
  const files = (await readdir(root)).filter(file => /^0[1-6]-.+\.md$/.test(file)).sort();
  for (const file of files) {
    if (skipVault && file === '03-l2-furnace-flue-interlock.md') continue;
    const text = await readFile(resolve(root,file),'utf8');
    const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
    if (!match) throw new Error('运维手册缺少分级元数据');
    const meta = parse(match[1]) as { docId?: string; title?: string; clearance?: string; devices?: string[]; groups?: string[] };
    if (!meta.docId || !meta.title || !/^L[1-3]$/.test(meta.clearance ?? '') || !Array.isArray(meta.devices) ||
      !Array.isArray(meta.groups) || !meta.devices.every(code => code in aliases)) throw new Error('运维手册分级元数据无效');
    for (const [index,section] of match[2].split(/^## /m).entries()) {
      if (!index) continue;
      const [heading,...lines] = section.split('\n');
      const boundary = /^<!-- devices: (.+) -->$/.exec(lines[0]?.trim() ?? '');
      if (!boundary) throw new Error('规程章节缺少设备范围');
      const devices = boundary[1] === '*' ? [] : boundary[1].split(',').map(code=>code.trim());
      if (devices.some(code=>!meta.devices!.includes(code))) throw new Error('规程章节设备范围超出手册定义');
      const telemetry = lines[1]?.trim() === '<!-- telemetry: required -->';
      if (telemetry && !devices.length) throw new Error('带数值的规程章节必须列出对应设备');
      const content = lines.slice(telemetry ? 2 : 1).join('\n').trim();
      const counts = frequency([heading,content,...devices.flatMap(code=>[code, aliases[code]])].join(' '));
      const length = [...counts.values()].reduce((sum,value)=>sum+value,0);
      result.push({ id: meta.docId+'#'+index,title:heading.trim(),source:meta.title,content,devices,telemetry,
        level:Number(meta.clearance!.at(-1)),counts,length });
    }
  }
  return result;
}

export async function searchScopedKnowledge(query: string, requested: string[], access: Record<string,AccessLevel>,
  root=resolve(serviceRoot,'knowledge'), focus?:{topic:string;includeGeneral:boolean;skipVault?:boolean}): Promise<KnowledgeResult> {
  const scope = new Set(requested);
  const wanted = terms(query);
  const topic = focus ? terms(focus.topic) : new Set<string>();
  const corpus = (await readChunks(root,focus?.skipVault ?? false)).filter(chunk=>chunk.devices.every(code=>
    scope.has(code) && Object.hasOwn(access,code) && (!chunk.telemetry || access[code].telemetry === true)));
  const avg = corpus.reduce((sum,chunk)=>sum+chunk.length,0)/Math.max(1,corpus.length) || 1;
  const idf = new Map([...wanted].map(word=>{
    const count = corpus.filter(chunk=>chunk.counts.has(word)).length;
    return [word,Math.log(1+(corpus.length-count+0.5)/(count+0.5))];
  }));
  const result: KnowledgeResult = {chunks:[],lockedHighClearanceCount:0};
  let locked = 0;
  const matched = corpus.flatMap(chunk=>{
    const score = [...wanted].reduce((sum,word)=>{
      const tf = chunk.counts.get(word) ?? 0;
      return sum + (idf.get(word) ?? 0)*tf*2.2/(tf+1.2*(0.25+0.75*chunk.length/avg));
    },0);
    const scopedCodes = chunk.devices.length ? chunk.devices : requested;
    const entitled = scopedCodes.every(code => {
      const scope = access[code];
      return scope?.levels ? scope.levels.includes(chunk.level) : (scope?.level ?? 0) >= chunk.level;
    });
    const hits = [...wanted].filter(word=>chunk.counts.has(word)).length;
    const generalTopic=!chunk.devices.length && [...topic].some(word=>chunk.counts.has(word));
    if (!score || (hits<2 && !generalTopic && !chunk.devices.some(code=>wanted.has(code.toLowerCase())))) return [];
    if (!scopedCodes.length || !entitled) {
      result.lockedHighClearanceCount++;
      locked = locked ? Math.min(locked,chunk.level) : chunk.level;
      return [];
    }
    return [{chunk,generalTopic,score:score+requested.filter(code=>chunk.devices.includes(code)).length*2}];
  });
  if (locked) result.requiredClearance='L'+locked;
  const ranked=matched.sort((a,b)=>b.score-a.score || a.chunk.id.localeCompare(b.chunk.id));
  const chosen=ranked.slice(0,4);
  const general=focus?.includeGeneral ? ranked.find(item=>item.generalTopic) : undefined;
  if (general && !chosen.includes(general)) chosen.splice(3,1,general);
  result.chunks=chosen
    .map(({chunk:{id,title,source,content}})=>({id,title,source,content}));
  return result;
}
