import {linkedOrdersFor} from './business-context.js';
import type {Alert,Device} from './industrial.js';
import type {IncidentPlan,ReadTrace} from './read-planner.js';
import {localMinute,observed} from './condition-facts.js';
import {workorderStatus} from './quick-lookup.js';
import type {Reading} from './period-reader.js';
import {HttpError} from './industrial.js';
import {TaskAccessError} from './task-access.js';
import type {FeedOutcome} from './feed-reads.js';

type Catalog={devices:Device[];end:string;sampleMinutes:number;replayEnd?:string;start?:string;datasetStart?:string};
type List={kind:string;alerts:Alert[];alertsTruncated?:boolean;stats?:{totalCount:number};evidenceId:string;
  deviceCode?:string;from?:string;to?:string;alertId?:string};
type Tools={
  verify():Promise<void>;signal:AbortSignal;
  alarms(args:Record<string,string>):Promise<unknown>;
  orders(a:Alert):Promise<unknown>;
  samples(d:Device,metrics:string[],window:{from:string;to:string}):Promise<unknown>;
};
const day=86400000;
const iso=(v:number)=>new Date(v).toISOString();
const at=(a:Alert)=>Date.parse(a.occurredAt);
const rank=(a:Alert)=>Number(a.dispositionStatus!=='resolved')*2+Number(a.severity==='critical');
const latest=(a:Alert,b:Alert)=>at(b)-at(a)||a.id.localeCompare(b.id);
const receipt=(r?:string)=>!!r && /^E[1-9]\d*$/u.test(r);
const sameEvent=(a:Alert,b:Alert)=>a.deviceCode===b.deviceCode && a.metric===b.metric && a.direction===b.direction;
const label=(a:Alert)=>a.title.replace(/[\n\r<>\[\]*_\x60]/gu,' ').slice(0,60);

export function incidentChecks(metric:string) {
  switch (metric) {
    case 'rpm':return '核对转速设定、实际反馈及同期电机电流。';
    case 'speed':return '核对速度给定、测速反馈和主电机负荷。';
    case 'temperature':return '核对温度设定、测点反馈和同期加热记录。';
    case 'current':return '核对同期负载、运行方式和电流反馈。';
    case 'flow':case 'pressure':return '核对泵运行记录、阀位反馈和测点状态。';
    default:return '核对同期设定、测量反馈与检修记录。';
  }
}

// Build dependencies from the selected event. A failed node never becomes
// an empty list or supplies a subject for the next node.
export async function readIncident(plan:IncidentPlan,catalog:Catalog,tools:Tools,turn:number) {
  const trace:ReadTrace={source:plan.source,goals:plan.goals,steps:[]};
  const lines:string[]=[];
  const finish=(outcome:FeedOutcome,text?:string)=>({trace,outcome,text:[...lines,text].filter(Boolean).join('\n')});
  const check=async()=>{tools.signal.throwIfAborted();await tools.verify();tools.signal.throwIfAborted();};
  const step=async(name:string,run:()=>Promise<unknown>)=>{
    await check();
    try {
      const result=await run();
      await check();
      trace.steps.push(name);
      return result;
    } catch(error) {
      if (error instanceof TaskAccessError || error instanceof HttpError && error.status===401) throw error;
      await check();
      trace.steps.push(name+'-unavailable');
    }
  };
  const end=Date.parse(catalog.end);
  if (!Number.isFinite(end)) return finish('partial','没有可信的末次采样时间，无法核对告警范围。');
  const devices=catalog.devices.filter(d=>d.permissions?.includes('analysis.use') && d.permissions.includes('alarms.read'));
  const code=plan.anchor?.deviceCode??plan.code;
  if ((plan.source==='latest' && !code) || ((plan.source==='active'||plan.source==='previous') && !plan.anchor))
    return finish('clarification','请指定要核对的设备或告警。');
  if (!devices.length || (code && !devices.some(d=>d.code===code))) return finish('denied','当前账号没有该范围的告警读取权限。');
  const list=async(name:string,args:Record<string,string>)=>{
    const data=await step(name,()=>tools.alarms(args)) as List|undefined;
    if (data?.kind!=='alarms' || !receipt(data.evidenceId) || !Array.isArray(data.alerts) || data.alertsTruncated ||
        data.stats?.totalCount!==data.alerts.length || data.deviceCode!==args.deviceCode ||
        data.alertId!==args.alertId || args.from && data.from!==args.from || args.to && data.to!==args.to ||
        data.alerts.some(a=>!a || typeof a.title!=='string' || !a.title.trim() || !['warning','critical'].includes(a.severity??'')) ||
        new Set(data.alerts.map(a=>a.id)).size!==data.alerts.length ||
        data.alerts.some(a=>!devices.some(d=>d.code===a.deviceCode) || !/^[\w-]{1,80}$/u.test(a.id) ||
          !a.metric || !['below','above'].includes(a.direction) || !Number.isFinite(at(a)) ||
          at(a)>end || args.from && at(a)<Date.parse(args.from) || args.to && at(a)>Date.parse(args.to) ||
          args.deviceCode && a.deviceCode!==args.deviceCode || args.alertId && a.id!==args.alertId)) return;
    return data;
  };
  const priority=plan.source==='priority';
  const base=await list('select',plan.anchor?{deviceCode:plan.anchor.deviceCode,alertId:plan.anchor.id}:
    priority?{from:iso(end-day),to:iso(end)}:{deviceCode:code!});
  if (!base) return finish('partial','未取得完整的授权告警，无法判断优先级或关联情况。');
  if (plan.anchor && (base.alerts.length!==1 || base.alerts[0].occurredAt!==plan.anchor.occurredAt))
    return finish('clarification','原告警已变化或不可见，请重新指定告警。');
  const basis=priority?'末次采样前 24 小时':'授权历史内';
  const stale=Date.now()-end>2*(catalog.sampleMinutes||10)*60000;
  if (!base.alerts.length) return finish('complete',basis+'没有匹配告警 ['+base.evidenceId+']。数据截至 '+localMinute(catalog.end)+'，不能据此确认设备正常。');
  const sorted=[...base.alerts].sort((a,b)=>(priority?rank(b)-rank(a):0)||latest(a,b));
  let event=sorted[0],ref=base.evidenceId;
  if (sorted[1] && at(event)===at(sorted[1]) && (!priority||rank(event)===rank(sorted[1])))
    return finish('clarification','有多条同等候选告警，请指定设备和指标 ['+ref+']。');
  const device=devices.find(d=>d.code===event.deviceCode)!;
  const retain=(a:Alert)=>{trace.anchor={turn,deviceCode:a.deviceCode,id:a.id,occurredAt:a.occurredAt};};
  retain(event);
  const wants=(g:IncidentPlan['goals'][number])=>plan.goals.includes(g);
  let previous:Alert|undefined,older:List|undefined;
  let partial=false;
  if (wants('similar') || wants('pastOrders') || plan.source==='previous') {
    older=await list('history',{deviceCode:event.deviceCode,to:iso(at(event)-1)});
    if (older) {
      const matches=older.alerts.filter(a=>sameEvent(a,event)).sort(latest);
      if (matches[1] && at(matches[0])===at(matches[1]))
        return finish('clarification','上一次有多条同时间、同指标的告警，请指定告警编号 ['+older.evidenceId+']。');
      previous=matches[0];
    }
    if (plan.source==='previous') {
      if (!older) return finish('partial','较早记录无法读取，未查关联工单。');
      if (!previous) return finish('complete',event.deviceCode+' 未查到更早的同指标、同方向告警 ['+older.evidenceId+']。');
      event=previous;ref=older.evidenceId;
      retain(event);
    }
  }
  const disposition=event.dispositionStatus==='resolved'?'已关闭':
    ['unacknowledged','investigating'].includes(event.dispositionStatus??'')?'待处理':'处置状态待核实';
  const lead=priority?'按未处理、严重程度、时间排序，优先核查 ':plan.source==='previous'?'上一次同类告警为 ':'';
  lines.push(lead+event.deviceCode+' · '+localMinute(event.occurredAt)+' '+label(event)+'（'+
    (event.severity==='critical'?'严重':'预警')+'，'+disposition+'） ['+ref+']。');
  if (priority) lines.push(basis+'共 '+base.alerts.length+' 条可见告警，仅按告警记录判断。');
  if (stale) lines.push('数据截至 '+localMinute(catalog.end)+'，当前工况未知。');
  if (plan.source!=='previous' && (wants('similar')||wants('pastOrders'))) {
    if (!older) {partial=true;lines.push('较早告警未能核实，无法判断是否重复。');}
    else lines.push((previous?'上一次同指标、同方向告警在 '+localMinute(previous.occurredAt)+'，不能据此认定同一故障':
      '未查到更早的同设备、同指标、同方向告警')+' ['+older.evidenceId+']。');
  }
  if (wants('samples') || wants('cause') || wants('recovery') || wants('status')) {
    const metric=device.metrics.find(m=>m.key===event.metric);
    if (!metric || !device.permissions?.includes('telemetry.read')) {
      partial=true;lines.push('缺少告警指标或采样读取权限，无法用读数核实。');
    } else {
      // The replay and live series may be separated by weeks. Never cross
      // their boundary or treat the last event as the current operating state.
      const replay=Date.parse(catalog.replayEnd??'');
      const historical=at(event)<=replay;
      const ceiling=historical?replay:end;
      const start=Date.parse((historical?catalog.datasetStart:catalog.start)??'');
      const to=Math.min(ceiling,at(event)+3600000);
      const from=Math.max(Number.isFinite(start) && start<=at(event)?start:-Infinity,Math.min(at(event),to-3600000));
      const range={from:iso(from),to:iso(to)};
      const current=device.metrics.find(m=>m.key==='current' && m.key!==event.metric);
      const keys=current && wants('cause')?[metric.key,current.key]:[metric.key];
      const response=await step('samples',()=>tools.samples(device,keys,range)) as {items?:Reading[]}|Reading|undefined;
      const rows=response && typeof response==='object' && 'items' in response ?
        (Array.isArray(response.items)?response.items:[]):[response as Reading];
      const get=(key:string)=>rows?.find(r=>r?.kind==='history' && !r.redacted && receipt(r.evidenceId) &&
        r.deviceCode===event.deviceCode && r.metric===key && r.coverage?.requestedFrom===range.from &&
        r.coverage.requestedTo===range.to && Date.parse(r.from)>=from && Date.parse(r.to)<=to &&
        Date.parse(r.from)<=at(event) && Date.parse(r.to)>=at(event) &&
        r.unit===device.metrics.find(m=>m.key===key)?.unit);
      const row=get(metric.key),state=row && observed(row);
      if (!state || !row) {partial=true;lines.push('缺少可信的同期采样或阈值，无法判定越限或恢复。');}
      else {
        const gaps=row.coverage.gapCount!==0 || row.coverage.missingMinutes!==0;
        if (gaps) partial=true;
        lines.push(metric.name+' '+state.point+'，'+row.sampleCount+' 点中 '+state.n+' 点越限'+(gaps?'，期间有缺测':'')+
          ' ['+row.evidenceId+']。');
        if (state.n===1) lines.push('单点越限不能证明持续时长。');
        if (wants('recovery')) lines.push(Date.parse(row.to)<=at(event)?'没有告警后的采样，无法确认是否恢复。':
          state.over?'工单不能证明恢复，需核对处置后采样。':'末点在阈值内，无法证明之后持续正常。');
      }
      if (keys.length>1) {
        const peer=get(keys[1]);
        if (peer && Number.isFinite(peer.lastValue) && peer.to===row?.to) lines.push('同一末点电流 '+peer.lastValue+' '+peer.unit+' ['+peer.evidenceId+']。');
        else {partial=true;lines.push('未核实同一末点电流。');}
      }
    }
    if (wants('cause')) lines.push('仅凭这些记录不能确定故障原因。'+incidentChecks(event.metric));
  }
  async function linked(a:Alert,which:string) {
    if (!device.permissions?.some(p=>p==='workorder.read'||p==='workorder.manage')) {
      partial=true;lines.push(which+'没有工单查看权限。');return;
    }
    const result=await step(which==='本次'?'orders':'pastOrders',()=>tools.orders(a));
    if (!linkedOrdersFor(a,result)) {
      partial=true;lines.push(which+'关联工单未能核实。');return;
    }
    const first=result.records[0];
    lines.push(which+(first?'关联工单 '+first.id+'（'+(workorderStatus[String(first.status)]??'状态待核实')+'）'+
      (result.records.length>1||result.hasMore?'等':''):'未查到可见的关联工单')+' ['+result.evidenceId+']。');
    if (first && which==='上次') lines.push('工单状态不能说明具体维修措施。');
  }
  if (wants('orders'))
    await linked(event,plan.source==='previous'?'上次':'本次');
  if (wants('pastOrders') && previous && plan.source!=='previous') await linked(previous,'上次');
  return finish(partial?'partial':'complete');
}
