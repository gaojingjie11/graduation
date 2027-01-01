import {evidenceTrail} from './business-context.js';
import {deviceMentions} from './evidence-policy.js';
import {observed,localMinute} from './condition-facts.js';
import {metric} from './period-plan.js';
import type {Reading} from './period-reader.js';
import type {Task} from './store.js';
import {comparisonOrder,readComparison} from './comparison-review.js';
import type {Alert} from './industrial.js';

export type ObservationPlan =
  | {kind:'observation';text:string;turns:number[]}
  | {kind:'endpoint';code:string;key?:string;window?:{from:string;to:string}};

const request=/^(?:那|所以)?(?:现在|目前|当前|最后一次|末点|最后一个点)?(?:还|仍然|仍)?(?:在|有)?(?:超限|越限|超标|恢复正常|恢复)(?:了)?(?:吗|么|呢)?$/u;
const strip=(q:string)=>q.replace(/\s/gu,'').replace(/[，。？！?!,]*(?:(?:请)?(?:只)?(?:用|根据|看)?(?:刚才|上次|上一轮|前两轮)的?(?:结果|数据|证据)?(?:解释|回答)?|简单说|简短回答|一句话|两句话|根据最后一次采样判断)[。？！?!]*$/u,'').replace(/[，。？！?!,]+$/u,'');
const plain=(q:string)=>strip(strip(q));
const ref=(t:Task,id:string)=>'[H'+t.turn+id+']';
const current=/现在|当前|目前|此刻|这会儿/u;
export type ObservationGoal='status'|'cause'|'duration'|'mean'|'events'|'recovery';
type Receipt={kind?:string;deviceCode?:string;filter?:string;alerts?:Alert[];alertId?:string;from?:string;to?:string;
  stats?:{totalCount?:number};alertsTruncated?:boolean};

export function endpointAnswer(row:Reading,id:string,now:boolean) {
  const s=observed(row);
  if (!s) return;
  const status=s.over?'（越限）':s.n?'，末点在阈值内':'';
  const coverage=row.coverage?.missingMinutes>0?'有缺测，':'';
  return (now?'当前状态无法仅凭末次采样确认。':'')+row.deviceCode+' '+s.point+status+' '+id+'。'+
    coverage+row.sampleCount+' 个采样中 '+s.n+' 个越限。';
}

export function closedOrderEvidence(task:Task,prev:Task) {
  const mentions=deviceMentions(task.prompt);
  const orders=prev.evidence.filter(e=>e.tool==='query_platform_records' && e.actor==='coordinator');
  const record=orders[0]?.data as {recordType?:string;alertId?:string;deviceCode?:string;hasMore?:boolean;records?:{status?:string;deviceCode?:string}[]};
  if (orders.length===1 && record?.recordType==='workorders' && record.alertId && record.deviceCode && !record.hasMore &&
      (!prev.execution?.readPlan?.anchor || prev.execution.readPlan.anchor.id===record.alertId) &&
      !mentions.some(m=>m.code!==record.deviceCode) && (!task.deviceCode || task.deviceCode===record.deviceCode) &&
      prev.evidence.some(e=>e.tool==='query_alarms' && e.actor==='data' &&
        (e.data as Receipt)?.alerts?.some(a=>a.id===record.alertId && a.deviceCode===record.deviceCode)) &&
      record.records?.length && record.records.every(r=>(!r.deviceCode || r.deviceCode===record.deviceCode) && (r.status==='closed' || r.status==='resolved')))
    return orders[0];
}

// History is access-tag scoped by the store. Require a contiguous read-only
// thread as well. Never extract measurements from a model's earlier prose.
export function observationPlan(task:Task,recent:Task[],goal?:ObservationGoal):ObservationPlan|undefined {
  if (task.alertId || task.benchmarkScheme || task.resumeOnly || task.prompt.length>110 ||
      /创建|开单|派工|提交|删除|审批|发布|操作|跳转|打开|【工况|执行|不要|别查|修改|调节|控制/u.test(task.prompt)) return;
  const q=plain(task.prompt);
  if (/^(?:不用|无需|别|不必|只讲原理)/u.test(q)) return;
  const mentions=deviceMentions(q);
  if (!goal && mentions.length===1 && !/只用|只看|只根据|上轮|刚才|之前/u.test(task.prompt)) {
    const {code,start,end}=mentions[0];
    if (task.deviceCode && task.deviceCode!==code) return;
    const target=q.slice(0,start)+'@'+q.slice(end);
    const lookup=/^(?:请|帮我)?(?:查一下|查|看下|看看|查询)?@(?:的)?(带钢速度|速度|转速|炉温|温度|流量|压力|电流)?(.+)$/u.exec(target);
    if (lookup && current.test(target) && request.test(lookup[2])) return {kind:'endpoint',code,key:metric(lookup[1]??'')};
    const fixed=/^(?:查一下|查|看看|查询)@(?:在)?(\d{4}-\d\d-\d\d)(\d\d:\d\d)(?:至|到)(\d\d:\d\d)的?(带钢速度|速度|转速|炉温|温度|流量|压力|电流)[，,](.+)$/u.exec(target);
    if (fixed && (request.test(fixed[5]) || /^最后一次是什么工况$/u.test(fixed[5]))) {
      const time=(v:string)=>Date.parse(fixed[1]+'T'+v+':00+08:00');
      const a=time(fixed[2]),b=time(fixed[3]);
      if (a<b && localMinute(new Date(a).toISOString())===fixed[1]+' '+fixed[2] &&
          localMinute(new Date(b).toISOString())===fixed[1]+' '+fixed[3]) {
        return {kind:'endpoint',code,key:metric(fixed[4]),window:{from:new Date(a).toISOString(),to:new Date(b).toISOString()}};
      }
    }
  }
  if (!goal || !task.conversationId || !task.turn || /重新查|补查|再查|最新/u.test(task.prompt)) return;
  const trail=evidenceTrail(task,recent);
  const prev=trail[0];
  if (!prev) return;
  const answer=(text:string,...sources:Task[]):ObservationPlan=>({kind:'observation',text,turns:[...new Set(sources.map(t=>t.turn!))]});
  if (goal==='recovery') {
    const order=closedOrderEvidence(task,prev);
    if (order)
      return answer('不能。工单完成只说明流程结束 '+ref(prev,order.id)+'，确认恢复还需要处置后的采样和告警恢复记录。',prev);
  }
  const explainEvent=goal==='events';
  let source=prev;
  for (const t of trail) {
    source=t;
    if (!['observation','restate_read'].includes(t.execution?.route??'')) break;
  }
  if (explainEvent && source===prev && prev.execution?.route==='feed_read' && trail[1]) source=trail[1];
  if (goal==='cause') {
    const comparisons=source.evidence.filter(e=>e.tool==='compare_metrics' && e.actor==='data');
    if (comparisons.length===1) {
      const pair=readComparison(comparisons[0]);
      if (!pair || pair.data.redacted || pair.data.kind!=='comparison' ||
          !source.result.includes('['+pair.reference+']') ||
          mentions.some(m=>![pair.left.deviceCode,pair.right.deviceCode].includes(m.code))) return;
      return answer(comparisonOrder({...pair,reference:'H'+source.turn+pair.reference})+
        '先后顺序不能证明因果。需核对同期设定值和反馈记录。',source);
    }
  }
  if (mentions.length>1) return;
  const samples=source.evidence.flatMap(e=>{
    if (e.actor!=='data' || e.tool!=='query_metric_history') return [];
    const row=e.data as Reading;
    const state=row && observed(row);
    return state?[{row,state,id:ref(source,e.id)}]:[];
  });
  if (!samples.length || new Set(samples.map(s=>s.row.deviceCode+'/'+s.row.metric)).size!==1) return;
  const {row,state:s,id}=samples.at(-1)!;
  if (samples.some(({row:r})=>Date.parse(r.to)>Date.parse(row.to)) ||
      (task.deviceCode && task.deviceCode!==row.deviceCode) || (mentions[0] && mentions[0].code!==row.deviceCode)) return;
  const explicit=/带钢速度|转速|速度|炉温|温度|压力|流量|电流|油温|轧制力/u.exec(q)?.[0];
  if (explicit && metric(explicit)!==row.metric) return;
  if (goal==='cause') {
    const checks=row.metric==='speed'||row.metric==='rpm'?'设定值、实际反馈和电机电流':'设定值、测量反馈和工艺记录';
    return answer('不能确定原因。'+s.point+' '+id+'。建议核对同期'+checks+'。',source);
  }
  if (goal==='status' || goal==='recovery') {
    const text=endpointAnswer(row,id,true);
    if (text) return answer(text,source);
  }
  if (goal==='duration' && samples.reduce((n,x)=>n+x.state.n,0)===1 && s.n===1)
    return answer('不能确认持续时长。只有 1 个采样点越限 '+id+'，采样间隔不能当作越限时长。',source);
  if (goal==='mean' && samples.length>1 && s.n && Number.isFinite(row.average) && (row.thresholdDirection==='above'?row.average<=row.threshold!:row.average>=row.threshold!))
    return answer('按单个采样点判断越限。末段均值 '+row.average+' '+row.unit+'，'+row.sampleCount+' 个采样中有 '+s.n+' 个越限，'+s.point+' '+id+'。',source);
  if (!s.n || !row.coverage || !explainEvent) return;
  const zero=prev.evidence.find(e=>{
    const a=e.data as Receipt;
    return e.actor==='data' && e.tool==='query_alarms' && a?.kind==='alarms' && !a.filter && !a.alertId &&
      a.deviceCode===row.deviceCode && a.stats?.totalCount===0 && a.alerts?.length===0 &&
      Date.parse(a.from??'')>=Date.parse(row.coverage.requestedFrom) && Date.parse(a.from??'')<=Date.parse(row.to) &&
      Date.parse(a.to??'')===Date.parse(row.coverage.requestedTo) && Date.parse(row.to)<=Date.parse(a.to??'');
  });
  if (!zero) return;
  const start=Date.parse((zero.data as Receipt).from!);
  const exact=start===Date.parse(row.coverage.requestedFrom);
  // A narrower alarm window cannot inherit a broader sample count.
  if (!exact && !s.over) return;
  const summary=s.point+(exact?'，这段有 '+s.n+' 个采样越限':'')+ ' '+id+'，但时段内没有新增告警 '+ref(prev,zero.id)+'，不能据此判断已恢复。';
  if (!/只(?:根据|看|用|按)(?:上一轮|上轮|刚才)/u.test(task.prompt)) {
    for (const t of trail.slice(2)) {
      if (t.evidence.some(e=>{
        const code=(e.data as {deviceCode?:string})?.deviceCode;
        return code && code!==row.deviceCode;
      })) break;
      for (const e of t.evidence) {
        const a=e.data as Receipt;
        if (e.actor!=='data'||e.tool!=='query_alarms'||a?.alertsTruncated||a?.alerts?.length!==1) continue;
        const alarm=a.alerts[0],time=Date.parse(alarm.occurredAt);
        if (alarm.deviceCode===row.deviceCode && alarm.metric===row.metric && time<start &&
            time>=Date.parse(row.coverage.requestedFrom) && start-time<=86400000)
          return answer(localMinute(alarm.occurredAt)+' 已有一条告警 '+ref(t,e.id)+'。'+summary,t,source,prev);
      }
    }
  }
  return answer(summary+'是否更早触发，需要核对之前的记录。',source,prev);
}
