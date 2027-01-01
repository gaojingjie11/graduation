import {recordPageText} from './business-reader.js';
import type {RecordReceipt} from './business-context.js';
import { alarmPlan, isAlarmQuestion, type AlarmPlan } from './alarm-plan.js';
import { alarmAnswer, type AlarmPage } from './alarm-answer.js';
import { explicitlyUsesPriorEvidence } from './evidence-policy.js';
import { HttpError, type Device } from './industrial.js';
import { orderDetailSummary, recentRecordsSummary, type RecordKind } from './quick-lookup.js';
import type { Task } from './store.js';
import { TaskAccessError } from './task-access.js';

export type Feed = 'alarms' | RecordKind;
export type FeedPlan = {
  kind:'feed_read';
  feeds:Feed[];
  alarmQuestion?:string;
  alarmPage?:{range:AlarmPlan;target:AlarmPage};
  ordersFollowAlarm?:true;
};
export type FeedOutcome = 'complete'|'denied'|'partial'|'clarification';
type Section = {text:string; outcome:FeedOutcome};
// A handler can read only through these turn-scoped, observed tools. There is
// no model, proposal tool, raw gateway token or cross-session registry here.
export interface FeedTools {
  catalog():Promise<{devices:Device[];end:string;evidenceId:string}>;
  alarms(query:Pick<AlarmPlan,'deviceCode'|'from'|'to'>):Promise<Record<string,unknown>>;
  records(kind:RecordKind,deviceCode?:string):Promise<RecordReceipt>;
  verify():Promise<void>;
  progress(text:string):Promise<void>;
  signal:AbortSignal;
}

const labels:Record<Feed,string>={alarms:'告警',notices:'班次通报',workorders:'检修工单'};
const names:Record<Feed,RegExp>={
  alarms:/^(?:告警|报警|警告|警报)(?:信息|记录)?$/u,
  notices:/^(?:(?:班次|交接班)?通报|(?:班次)?通知)$/u,
  workorders:/^(?:检修)?工单$/u,
};
const feeds=Object.keys(names) as Feed[];

// Consume every clause. Unmatched dates, other devices, filters and operations
// must not be silently removed to make a query fit the recent feeds.
export function planFeeds(task:Task,recent:Task[]):FeedPlan|undefined {
  if (task.alertId || task.benchmarkScheme || task.prompt.length>150 ||
      task.prompt.includes('【工况') || explicitlyUsesPriorEvidence(task.prompt)) return;
  const q=task.prompt.trim().replace(/[？?。！!]+$/u,'').replace(/[，,。；;]只(?:读|做查询|查询)$/u,'');
  const parts=q.split(/(?:[、，,；;。]|以及|和|与|及|然后|顺便|同时|再查|并查)/u)
    .map(s=>s.trim()).filter(Boolean);
  if (parts.length<2 || parts.length>feeds.length) return;
  const kinds:Feed[]=[];
  for (const part of parts) {
    const noun=part.replace(/\s+/gu,'')
      .replace(/^(?:也|再|并)?(?:请)?(?:帮我)?(?:分别)?(?:查一下|查查|查看|查询|查|看一下|看看|列出)?(?:最近|近期|近来)?(?:有(?:没有|哪些|什么|啥)?|的)?/u,'')
      .replace(/(?:吗|么|呢|有哪些|有什么)$/u,'');
    const kind=feeds.find(key=>names[key].test(noun));
    if (!kind || kinds.includes(kind)) break;
    kinds.push(kind);
  }
  if (kinds.length===parts.length && !task.deviceCode && /最近|近期|近来|查|看|列出|有什么|有哪些/u.test(q)) {
    return {kind:'feed_read',feeds:kinds,...(kinds.includes('alarms')?{alarmQuestion:'最近的告警'}:{})};
  }
  // A scoped alert list may be followed by a plain workorder list. Only
  // these two sources share a device filter. Notices are account-scoped.
  if (parts.length===2 && /告警|报警|警告|警报/u.test(parts[0]) &&
      /^(?:再|也|并)?(?:帮我)?(?:查一下|查查|查|看一下|看看|查看|列出)?(?:最近的?)?(?:检修)?工单(?:吗|么|呢|有哪些|有什么)?$/u.test(parts[1]) &&
      isAlarmQuestion({...task,prompt:parts[0]},recent)) {
    return {kind:'feed_read',feeds:['alarms','workorders'],alarmQuestion:parts[0],ordersFollowAlarm:true};
  }
}

function unavailable(kind:Feed,denied:boolean,deviceCode?:string,ref=''):Section {
  const scope=deviceCode?' '+deviceCode+' ':'';
  const title=kind==='workorders' && denied?'工单':labels[kind];
  return denied ? {outcome:'denied',text:'你没有查看'+scope+title+'的权限'+ref+'。'}
    : {outcome:'partial',text:'暂时无法读取'+scope+title+'，请稍后再试。'};
}

export function createFeedReader(tools:FeedTools) {
  async function read(kind:Feed,deviceCode:string|undefined,work:()=>Promise<Section>):Promise<Section> {
    tools.signal.throwIfAborted();
    try {
      const section=await work();
      tools.signal.throwIfAborted();
      await tools.verify();
      return section;
    } catch (error) {
      tools.signal.throwIfAborted();
      if (error instanceof TaskAccessError) throw error;
      await tools.verify();
      return unavailable(kind,error instanceof HttpError && error.status===403,deviceCode);
    }
  }

  function records(kind:RecordKind,deviceCode?:string,orderId?:string,limit=3) {
    return read(kind,deviceCode,async()=>{
      const result=await tools.records(kind,deviceCode);
      if (result.recordType!==kind || result.deviceCode!==deviceCode || !result.evidenceId) return unavailable(kind,false,deviceCode);
      const ref=' ['+result.evidenceId+']';
      if (result.availability==='denied') return unavailable(kind,true,deviceCode,ref);
      if (!Array.isArray(result.records) || (deviceCode && result.records.some(row=>row.deviceCode!==deviceCode))) {
        return unavailable(kind,false,deviceCode);
      }
      if (orderId) {
        const row=result.records.find(r=>r.id===orderId);
        return row ? {outcome:'complete',text:orderDetailSummary(row,result.evidenceId)}
          : {outcome:'partial',text:'在近期可见记录中未找到 '+orderId+'，请在工单管理中核对编号'+ref+'。'};
      }
      return {outcome:'complete',text:recordPageText(recentRecordsSummary(kind,result.records,result.evidenceId,deviceCode,limit),result)};
    });
  }

  async function run(plan:FeedPlan,task:Task,recent:Task[]) {
    const sections:Section[]=[];
    let scope:string|undefined;
    // Scoped orders depend on the alarm target, never on the first row.
    // A failed scope resolution must not broaden a follow-up to all assets.
    let resolved=false;
    for (const kind of plan.feeds) {
      tools.signal.throwIfAborted();
      let section:Section;
      if (kind==='alarms') {
        section=await read(kind,undefined,async()=>{
          const catalog=await tools.catalog();
          const range=plan.alarmPage?.range ?? alarmPlan({...task,prompt:plan.alarmQuestion ?? task.prompt},recent,catalog.end);
          if (!range || range.clarify) return {outcome:'clarification',text:range?.clarify ?? '请明确告警查询范围。'};
          const {deviceCode,from,to,filter}=range;
          scope=deviceCode;
          resolved=true;
          if (!catalog.devices.some(d=>(!deviceCode || deviceCode===d.code) && d.permissions?.includes('alarms.read'))) {
            const text=deviceCode ? '当前账号无权查看 '+deviceCode+' 的告警，请核对设备或授权' : '当前账号没有可查看的设备告警';
            return {outcome:'denied',text:text+' ['+catalog.evidenceId+']。'};
          }
          const result=await tools.alarms({...(deviceCode?{deviceCode}:{}),...(from?{from}:{}),...(to?{to}:{})});
          if (filter) result.filter=filter;
          const detailed=/逐条|明细|详细|全部列出|列出全部|按严重程度列出/u.test(task.prompt);
          const text=alarmAnswer(result,range,detailed,plan.feeds.length===1 ? {
            target:plan.alarmPage?.target,onPage:page=>{ result.page=page; },
          } : undefined);
          return {text,outcome:text.includes('['+result.evidenceId+']')?'complete':'partial'};
        });
      } else if (plan.ordersFollowAlarm && !resolved) {
        section={outcome:'partial',text:'尚未确定告警的设备范围，未查询工单。'};
      } else {
        section=await records(kind,kind==='workorders'?scope:undefined,undefined,plan.feeds.length>1?1:3);
      }
      sections.push(section);
      if (sections.length<plan.feeds.length) await tools.progress(sections.map(s=>s.text).join('\n\n'));
    }
    tools.signal.throwIfAborted();
    const first=sections[0].outcome;
    const outcome=first==='clarification' || sections.every(s=>s.outcome===first) ? first : 'partial';
    return {outcome,sections,deviceCode:scope,text:sections.map(s=>s.text).join('\n\n'),
      missing:plan.feeds.filter((_,i)=>sections[i].outcome!=='complete')};
  }
  return {run,records};
}
