import {HttpError,type Device} from './industrial.js';
import {TaskAccessError} from './task-access.js';
import {localMinute} from './condition-facts.js';
import {validKey} from './business-context.js';
import {predicateText,descriptors,resourceKind,resourceName,type Criterion,type QueryStep} from './record-query.js';
import type {FeedOutcome} from './feed-reads.js';
import type {TurnTarget} from './turn-delivery.js';

type Row=Record<string,unknown>;
type Window={from:string;to:string};
type Tools={
  verify():Promise<void>;signal:AbortSignal;owner:string;
  alarms(args:Window & {deviceCode:string},project:(data:Row)=>Row):Promise<Row>;
  records(kind:string,code:string|undefined,project:(data:Row[])=>Row):Promise<Row>;
};
type Section={target:TurnTarget;outcome:FeedOutcome;text:string};
const invalid=():never=>{throw new Error('查询回执不完整');};
const title=(r:Row)=>typeof r.title==='string'?r.title.replace(/[\r\n<>\[\]*_\x60]/gu,' ').slice(0,36):'';
const name=(step:QueryStep)=>[step.code,resourceName[step.resource]].filter(Boolean).join(' ');
// Project before retaining evidence. A filtered set must never masquerade
// as a raw alarm page or seed a proposal via an unrelated record.
export function projectRows(step:QueryStep,rows:Row[],owner:string,window?:Window) {
  const {resource,code,output}=step;
  const clauses=step.anyOf??[step.where];
  const kind=resourceKind(resource);
  if (!Array.isArray(rows)) return invalid();
  // The existing SQL endpoints cap notices at 40 and orders/requests at 60.
  // At the cap there is no proof that a further row does not exist.
  if (resource!=='alarms' && rows.length>=(resource==='notices'?40:60)) return invalid();
  const ids=new Set<string>();
  const fields=descriptors(resource);
  const matches:{time:number;line:string}[]=[];
  for (const r of rows) {
    if (!r || typeof r!=='object' || (code && r.deviceCode!==code)) return invalid();
    if (resource==='mine') {
      if (typeof r.requester!=='string') return invalid();
      if (r.requester!==owner) continue;
    }
    const id=r.id;
    if (typeof id!=='string' || ids.has(id) || (kind==='alarms'?!/^[\w-]{1,80}$/u.test(id):!validKey(kind,id))) return invalid();
    ids.add(id);
    const date=resource==='alarms'?r.occurredAt:resource==='workorders'?r.updatedAt:r.createdAt;
    const time=typeof date==='string'?Date.parse(date):NaN;
    if (window && (!Number.isFinite(time) || time<Date.parse(window.from) || time>Date.parse(window.to))) return invalid();
    const observed:Partial<Record<Criterion,string>>={};
    const attrs:string[]=[];
    for (const k of Object.keys(fields) as Criterion[]) {
      const raw=r[k==='status' && resource==='alarms'?'dispositionStatus':k];
      const val=resource==='workorders' && raw==='resolved'?'closed':raw;
      if (typeof val!=='string' || !Object.hasOwn(fields[k]!,val)) {
        if (clauses.some(group=>group[k])) return invalid();
        continue;
      }
      observed[k]=val;
      attrs.push(fields[k]![val]+(k==='priority'?'优先级':''));
    }
    if (!clauses.some(group=>Object.entries(group).every(([k,v])=>v.includes(observed[k as Criterion]!)))) continue;
    const item=resource==='alarms'?[localMinute(String(date)),title(r),id]:resource==='notices'?[title(r),id]:[id];
    matches.push({time,line:[...item,...attrs].filter(Boolean).join(' · ')});
  }
  if (output==='list' && matches.length>1 && matches.some(x=>!Number.isFinite(x.time))) return invalid();
  matches.sort((a,b)=>b.time-a.time);
  const items=output==='count'?[]:matches.slice(0,step.limit??3).map(m=>m.line);
  return {kind:'record_set',recordType:kind,deviceCode:code,query:step,window,count:matches.length,items,
    title:name(step),source:'授权业务记录',summary:name(step)+' 匹配 '+matches.length+' 条'};
}

export function projectAlarms(step:QueryStep,data:Row,window:Window) {
  const stats=data.stats as {totalCount?:number}|undefined;
  if (data.deviceCode!==step.code || data.from!==window.from || data.to!==window.to || data.alertsTruncated ||
      !Array.isArray(data.alerts) || data.alerts.length!==stats?.totalCount) return invalid();
  return projectRows(step,data.alerts,'',window);
}
export function renderQuery(step:QueryStep,data:Row) {
  const {count,items,evidenceId}=data;
  if (!Number.isSafeInteger(count) || (count as number)<0 || !Array.isArray(items) ||
      items.length!==(step.output==='count'?0:Math.min(step.limit??3,count as number)) ||
      items.some(s=>typeof s!=='string') || !/^E[1-9]\d*$/u.test(String(evidenceId))) return invalid();
  const window=data.window as Window|undefined;
  const range=window?'截至 '+localMinute(window.to)+' 前'+(step.hours??24)+'小时':'';
  const header=[name(step),range,predicateText(step)].filter(Boolean).join('，');
  const limited=items.length && items.length!==(count as number)?'，列最近 '+items.length+' 条':'';
  return header+'，共 '+count+' 条'+limited+' ['+evidenceId+']。'+(items.length?'\n'+items.join('\n'):'');
}

export async function readQuery(steps:QueryStep[],catalog:{end:string;devices:Device[]},tools:Tools) {
  const sections:Section[]=[];
  const check=async()=>{tools.signal.throwIfAborted();await tools.verify();tools.signal.throwIfAborted();};
  for (const step of steps) {
    await check();
    const {code,resource}=step;
    const target:TurnTarget={goal:resourceKind(resource),deviceCode:code,query:step};
    const deny=()=>sections.push({target,outcome:'denied',text:name(step)+' 无查看权限。'});
    const permissions=catalog.devices.find(d=>d.code===code)?.permissions??[];
    if (code && (!permissions.includes('analysis.use') || (resource==='alarms'?!permissions.includes('alarms.read'):
        !permissions.some(p=>p==='workorder.read'||p==='workorder.manage')))) {deny();continue;}
    try {
      let data:Row;
      if (resource==='alarms') {
        const window={from:new Date(Date.parse(catalog.end)-(step.hours??24)*3600000).toISOString(),to:catalog.end};
        target.window=window;
        data=await tools.alarms({deviceCode:code!,...window},payload=>projectAlarms(step,payload,window));
      } else {
        data=await tools.records(resourceKind(resource),code,rows=>projectRows(step,rows,tools.owner));
      }
      await check();
      sections.push({target,outcome:'complete',text:renderQuery(step,data)});
    } catch (e) {
      tools.signal.throwIfAborted();
      if (e instanceof TaskAccessError || e instanceof HttpError && e.status===401) throw e;
      await check();
      if (e instanceof HttpError && e.status===403) deny();
      else sections.push({target,outcome:'partial',text:name(step)+' 未取得完整记录，无法确定匹配数量。'});
    }
  }
  await check();
  const outcome:FeedOutcome=sections.every(s=>s.outcome==='denied')?'denied':
    sections.every(s=>s.outcome==='complete')?'complete':'partial';
  return {sections,outcome,text:sections.map(s=>s.text).join('\n\n')};
}
