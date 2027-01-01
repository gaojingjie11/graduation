import {exceptionLine} from './condition-facts.js';
import {resolvePeriods,type Dependency,type Period,type PeriodPlan} from './period-plan.js';
import type {Device} from './industrial.js';
import type {TurnTarget} from './turn-delivery.js';
import type {FeedOutcome} from './feed-reads.js';
import {runConditional,type Branch} from './conditional-read.js';
import {reviewInterpretation} from './reading-interpretation.js';
export {interpretation,interpretationPrompt} from './reading-interpretation.js';

export type Reading={
  evidenceId:string;kind:string;deviceCode:string;metric:string;unit:string;redacted?:boolean;
  sampleCount:number;sampleMinutes?:number;lastValue?:number;firstBreach?:{time:string;value:number}|null;average:number;minimum:number;maximum:number;
  from:string;to:string;breachCount?:number;threshold?:number;thresholdDirection?:string;
  coverage:{requestedFrom:string;requestedTo:string;gapCount:number;missingMinutes:number};
};
export type Decision='matched'|'no_match'|'unknown';
export type ReviewTrace={decision?:Decision;tests?:Decision[];retried?:boolean;explanation?:'accepted'|'unavailable'|'insufficient'};
type Section={target:TurnTarget;text:string;outcome:FeedOutcome};
type Tools=Parameters<typeof runConditional>[2] & {
  samples(device:Device,metrics:string[],range:Period):Promise<unknown>;
  explain(input:unknown,repair:boolean):Promise<string>;
  repair():boolean;
};
type Pair={early?:Reading;late?:Reading};
const label:Record<string,string>={rpm:'转速',current:'电流',temperature:'温度',pressure:'压力',flow:'流量',speed:'速度',force:'轧制力'};
const delta=(a:Reading,b:Reading)=>Number((b.average-a.average).toFixed(3));
const stamp=(t:string)=>new Date(Date.parse(t)+28800000).toISOString().slice(0,16).replace('T',' ');
const rangeLabel=(p:Period)=>{
  if (p.from.endsWith('16:00:00.000Z') && Date.parse(p.to)-Date.parse(p.from)===86399999) return stamp(p.from).slice(0,10);
  const exclusive=p.to.endsWith('.999Z');
  const a=stamp(p.from),b=stamp(exclusive?new Date(Date.parse(p.to)+1).toISOString():p.to);
  return a+'–'+(b.startsWith(a.slice(0,10))?b.slice(11):b)+(exclusive?'（不含终点）':'');
};

export function usable(r:Reading|undefined,window:Period,unit:string):r is Reading {
  return !!r && !!r.evidenceId && r.kind==='history' && !r.redacted && r.unit===unit &&
    r.coverage?.requestedFrom===window.from && r.coverage?.requestedTo===window.to &&
    r.coverage.gapCount===0 && r.coverage.missingMinutes===0 && Number.isInteger(r.sampleCount) && r.sampleCount>=2 &&
    [r.minimum,r.average,r.maximum].every(Number.isFinite) && r.minimum<=r.average+0.0005 && r.average<=r.maximum+0.0005 &&
    Date.parse(window.from)<=Date.parse(r.from) && Date.parse(r.from)<Date.parse(r.to) && Date.parse(r.to)<=Date.parse(window.to);
}
function comparable(pair:Pair):pair is Required<Pair> {
  return !!pair.early && !!pair.late && pair.early.unit===pair.late.unit && !!pair.early.sampleMinutes && pair.early.sampleMinutes===pair.late.sampleMinutes;
}
export function evaluate(condition:Dependency,pairs:Map<string,Pair>) {
  const tests=condition.tests.map(({metric,test}):Decision=>{
    const pair=pairs.get(metric);
    if (!pair?.late) return 'unknown';
    if (test==='breach') {
      const r=pair.late;
      const count=r.breachCount;
      if (!Number.isFinite(r.threshold) || !['above','below'].includes(r.thresholdDirection??'') ||
          count===undefined || !Number.isInteger(count) || count<0 || count>r.sampleCount) return 'unknown';
      const exceeded=r.thresholdDirection==='above'?r.maximum>r.threshold!:r.minimum<r.threshold!;
      if (exceeded!==(count>0)) return 'unknown';
      return exceeded?'matched':'no_match';
    }
    if (!comparable(pair)) return 'unknown';
    const difference=delta(pair.early,pair.late);
    return (test==='rise'?difference>0:difference<0)?'matched':'no_match';
  });
  const decisive=condition.join==='and'?'no_match':'matched';
  const decision:Decision=tests.includes(decisive)?decisive:tests.includes('unknown')?'unknown':tests[0];
  return {tests,decision};
}

export async function readPeriods(plan:PeriodPlan,catalog:{devices:Device[];end:string},tools:Tools) {
  const sections:Section[]=[],trace:ReviewTrace={},branches:Branch[]=[];
  const {code,metrics,condition}=plan;
  const device=catalog.devices.find(d=>d.code===code);
  const windows=resolvePeriods(plan.range,catalog.end);
  if (!windows) return {sections,trace,branches,text:'请给出两个有效且不重叠的时段，滚动对比需要两个等长时段。',outcome:'clarification' as const};
  const permitted=device?.permissions?.includes('telemetry.read');
  const available=metrics.filter(key=>device?.metrics.some(s=>s.key===key));
  const pairs=new Map<string,Pair>(metrics.map(m=>[m,{}]));
  const lines:string[]=[];
  for (const [i,window] of windows.entries()) {
    tools.signal.throwIfAborted();
    await tools.verify();
    const data=permitted && device && available.length?await tools.samples(device,available,window):undefined;
    await tools.verify();
    tools.signal.throwIfAborted();
    const records=(data as {items?:Reading[]})?.items;
    const readings:Reading[]=Array.isArray(records)?records:data?[data as Reading]:[];
    const part=i?'后段':'前段';
    for (const key of metrics) {
      const target:TurnTarget={goal:'history',deviceCode:code,metric:key,window,statistic:'average'};
      const spec=device?.metrics.find(s=>s.key===key);
      const matches=readings.filter(r=>r?.deviceCode===code && r.metric===key);
      const row=matches.length===1?matches[0]:undefined;
      const title=code+' '+part+' · '+(spec?.name??label[key]);
      if (!permitted || !spec || !usable(row,window,spec.unit)) {
        const scoped=row && row.coverage?.requestedFrom===window.from && row.coverage.requestedTo===window.to;
        const why=!permitted?'无采样读取权限':!spec?'未提供该指标':!scoped?'未能核实该时段采样':
          row.kind==='no_samples'?'无有效采样':row.coverage.gapCount?'存在缺测':'有效样本不足或读数不可用';
        const gap=scoped && row.coverage.missingMinutes>0 && Number.isFinite(row.coverage.missingMinutes) ?
          '，缺测 '+Number(row.coverage.missingMinutes.toFixed(2))+' 分钟':'';
        const detail=gap && why==='存在缺测'?gap.slice(1):why+gap;
        sections.push({target,outcome:!permitted?'denied':'partial',text:title+' '+detail+(scoped && row.evidenceId?' ['+row.evidenceId+']':'')+'。'});
        continue;
      }
      const pair=pairs.get(key)!;
      if (i) pair.late=row; else pair.early=row;
      const count=typeof row.breachCount==='number' && row.breachCount>0?'，越限 '+row.breachCount+' 点':'';
      sections.push({target,outcome:'complete',text:title+' 均值 '+row.average+' '+row.unit+'（'+row.sampleCount+' 点'+count+'） ['+row.evidenceId+']'});
    }
  }
  let outcome:FeedOutcome=permitted?'complete':'denied';
  const facts=[];
  for (const [key,pair] of pairs) {
    if (!comparable(pair)) {
      if (permitted) outcome='partial';
      if (pair.early && pair.late) lines.push(label[key]+'采样间隔不一致，不比较均值。');
      continue;
    }
    const change=delta(pair.early,pair.late);
    lines.push(label[key]+(change===0?'持平':(change>0?'上升 ':'下降 ')+Math.abs(change)+' '+pair.late.unit));
    facts.push({metric:device?.metrics.find(m=>m.key===key)?.name,unit:pair.late.unit,early:pair.early.average,late:pair.late.average});
  }
  const header=permitted?(lines.length?'后段均值与前段相比，'+lines.join('，'):'两段均无可比结果')+'。\n'+
    '前段 '+rangeLabel(windows[0])+'，后段 '+rangeLabel(windows[1])+'（UTC+8）。':code+' 无采样读取权限。';
  const text=[header];
  if (permitted) text.push(sections.map(s=>s.text).join('\n'));
  for (const [key,pair] of pairs) {
    const alert=pair.late && exceptionLine(pair.late);
    if (alert) text.push(label[key]+' '+alert);
  }
  if (!permitted) for (const s of sections) s.text=header;
  if (condition) {
    const result=evaluate(condition,pairs);
    Object.assign(trace,result);
    if (result.decision==='matched') {
      const follow=await runConditional({kind:'conditional_read',devices:[code],orders:condition.orders,
        filter:condition.filter,manual:condition.manual,selectedId:plan.selectedId},catalog,tools,windows[1]);
      branches.push(...follow.branches);
      sections.push(...follow.sections);
      text.push('条件满足。'+follow.text);
      if (follow.outcome!=='complete') outcome=follow.outcome==='clarification'?'clarification':'partial';
    } else if (permitted) {
      if (result.decision==='unknown') outcome='partial';
      text.push(result.decision==='unknown'?'采样或阈值不足，无法判定条件，未继续查询。':'条件未满足，未继续查询。');
    }
  }
  if (plan.explain && permitted && outcome!=='clarification') {
    if (facts.length!==metrics.length) {
      trace.explanation='insufficient';
      text.push('可比数据不足，暂不推断原因。');
    } else {
      const note=await reviewInterpretation({device:device?.type,averages:facts},[code],tools,trace);
      if (!note && outcome==='complete') outcome='partial';
      text.push(note?'待验证的假设与核查建议\n'+note:'未取得可核对的原因分析，仅列出已核实的变化。');
    }
  }
  return {sections,trace,branches,outcome,text:text.join('\n\n')};
}
