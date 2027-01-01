import {linkedOrdersFor} from './business-context.js';
import type {PeriodPlan} from './period-plan.js';
import {deviceMentions} from './evidence-policy.js';
import {alarmList,parseCount} from './alarm-answer.js';
import {manualSection} from './metric-review.js';
import {HttpError,type Alert,type Device} from './industrial.js';
import type {Task} from './store.js';
import type {TurnTarget} from './turn-delivery.js';
import type {FeedOutcome} from './feed-reads.js';
import {TaskAccessError} from './task-access.js';

export type ConditionalRead={
  kind:'conditional_read';devices:string[];filter:'pending'|'critical'|'any';
  orders:boolean;manual:'always'|'unlinked'|'none';follow?:true;selectedId?:string;
};
export type Branch={deviceCode:string;step:'orders'|'manual';reason:'matched'|'no_match'|'linked'|'unknown'|'ambiguous'};
const first=/^(?:请|麻烦)?(?:帮我)?(?:分别)?(?:先)?(?:查一下|查查|查看|查询|查|看看|看下|看)(?:最近|近24小时|最近24小时)?@(?:[和与、]@)?的?(?:最近|近24小时|最近24小时)?的?(待处理|未处理|严重)?(?:告警|报警)$/u;
const when=/^(?:如果|若)?(?:有|存在)(待处理|未处理|严重|异常)?(?:的)?(?:告警|报警)?(?:的话)?[,，]?(?:就|则|再|才)(?:帮我)?/u;
const order=/^(?:查一下|查看|看看|看下|查|看)(?:一下)?(?:有没有|有无|是否有)?(?:关联|对应)的?(?:检修)?工单/u;
const guide=/^(?:查一下|查看|看看|查|看|给出|按)(?:一下)?(?:对应的?|现场)?(?:手册|规程)(?:的)?(?:第一步|先查什么|怎么排查)?$/u;

// Only the preceding single-device ambiguity can supply an ordinal. The
// chosen ID is checked against a fresh time window before any dependent read.
export function conditionalChoice(task:Task,last?:Task) {
  if (task.resumeOnly || task.alertId || task.benchmarkScheme || last?.outcome!=='clarification' ||
      last.execution?.answerReview?.flags.length || !last.execution?.branches?.some(b=>b.reason==='ambiguous')) return;
  const period=last.execution.route==='period_review' && last.execution.periodReview?.decision==='matched' ?
    last.execution.period : undefined;
  const process=last.execution.route==='process_review' && last.execution.processReview?.decision==='matched' ?
    last.execution.processPlan : undefined;
  const condition=process?.condition ?? period?.condition ?? (last.execution.route==='conditional_read'?last.execution.condition:undefined);
  const alarms=last.execution.deliveries?.filter(d=>d.goal==='alarms');
  if (!condition || alarms?.length!==1 || (!process && !period && last.execution.deliveries?.length!==1)) return;
  const choice=/^(?:那|看|查|查一下|就查|就看|选|继续查)?第([一二三四五六七八九十\d]+)条(?:告警|报警)?呢?[？?。！!]*$/u.exec(task.prompt.replace(/\s/gu,''));
  if (!choice) return;
  const target=alarms[0];
  const record=last.evidence.find(e=>e.tool==='query_alarms' && e.actor==='data' && e.id===target.ref);
  const data=record?.data as Receipt|undefined;
  const invalid={kind:'clarify' as const,message:'请选择上一轮列出的告警序号，或重新查询最新告警。'};
  if (!data || !target.deviceCode || data.deviceCode!==target.deviceCode || target.state!=='verified' ||
      target.goal!=='alarms' || data.alertsTruncated || !Array.isArray(data.alerts) || data.stats?.totalCount!==data.alerts.length ||
      data.alerts.some(row=>row.deviceCode!==target.deviceCode)) return invalid;
  if ((process || period) && ((process?.condition?.code??period?.code)!==target.deviceCode || !target.window ||
      data.from!==target.window.from || data.to!==target.window.to)) return invalid;
  const {filter,manual,orders}=condition;
  const {rows}=alarmList(data.alerts,filter==='any'?undefined:filter);
  const pick=rows.slice(0,3)[parseCount(choice[1])-1];
  if (!pick || rows.filter(a=>a.id===pick.id).length!==1 || !last.result.includes('（'+pick.id+'）')) return invalid;
  if (process) return {...process,kind:'process_review',selectedId:pick.id,follow:true,explain:false} satisfies import('./process-plan.js').ProcessPlan;
  if (period) return {...period,kind:'period_review',selectedId:pick.id,follow:true,explain:false} satisfies PeriodPlan;
  return {kind:'conditional_read' as const,devices:[target.deviceCode],filter,orders,manual,selectedId:pick.id,follow:true as const};
}

// Both predicates and reads must be consumed. No action or unparsed qualifier
// may be executed by this route.
export function planConditional(task:Task,previous?:Task):ConditionalRead|undefined {
  if (task.alertId || task.benchmarkScheme || task.resumeOnly || task.prompt.length>180) return;
  const q=task.prompt.replace(/\s/gu,'').replace(/[。？?！!]+$/u,'');
  if (q.includes('@')) return;
  const devices=deviceMentions(q);
  if (!devices.length || devices.length>2 || devices[0].code===devices[1]?.code) return;
  let form=q;
  for (const d of devices.slice().reverse()) form=form.slice(0,d.start)+'@'+form.slice(d.end);
  const codes=devices.map(d=>d.code);
  if (previous?.execution?.route==='conditional_read' && previous.execution.condition && !previous.execution.answerReview?.flags.length &&
      /^(?:那|换成|再看|改看)@呢?$/u.test(form)) {
    const {filter,manual,orders}=previous.execution.condition;
    return {kind:'conditional_read',devices:codes,filter,manual,orders,follow:true};
  }
  const [head,...tail]=form.split(/[,，；;。]/u);
  const base=first.exec(head);
  if (!base || !tail.length) return;
  const body=tail.join('，');
  const condition=when.exec(body);
  if (!condition || (base[1] && condition[1] && base[1]!==condition[1])) return;
  const status=base[1] || condition[1];
  const filter=status==='严重'?'critical':status==='待处理'||status==='未处理'?'pending':'any';
  let rest=body.slice(condition[0].length);
  const orders=order.exec(rest);
  if (orders) rest=rest.slice(orders[0].length).replace(/^，/u,'');
  const hasTail=!!rest;
  const missing=/^(?:如果|若)?(?:没有|没|无)(?:关联)?工单(?:的话)?，?(?:就|再|则|才)/u.exec(rest);
  if (missing && !orders) return;
  if (missing) rest=rest.slice(missing[0].length);
  else if (orders) rest=rest.replace(/^(?:并|和|再|同时|然后)/u,'');
  if ((!orders || hasTail) && !guide.test(rest)) return;
  return {kind:'conditional_read',devices:codes,filter,orders:!!orders,manual:missing?'unlinked':rest?'always':'none'};
}

type Receipt={deviceCode:string;alerts:Alert[];stats:{totalCount:number};alertsTruncated?:boolean;from:string;to:string;evidenceId:string};
type Tools={
  alarms(scope:{deviceCode:string;from:string;to:string}):Promise<unknown>;
  orders(alert:Alert):Promise<unknown>;
  manual(code:string,title:string):Promise<unknown>;
  verify():Promise<void>;signal:AbortSignal;
};
type Section={target:TurnTarget;outcome:FeedOutcome;text:string};
const clean=(s:string)=>String(s??'').replace(/[\r\n<>\[\]*_\x60]/gu,' ').trim().slice(0,60);

export async function runConditional(plan:ConditionalRead,catalog:{devices:Device[];end:string},tools:Tools,window?:{from:string;to:string},periodLabel='后段') {
  const sections:Section[]=[],branches:Branch[]=[];
  const to=window?.to??catalog.end,from=window?.from??new Date(Date.parse(to)-86400000).toISOString();
  async function run<T>(read:()=>Promise<T>) {
    tools.signal.throwIfAborted();
    await tools.verify();
    try {
      const result=await read();
      tools.signal.throwIfAborted();
      await tools.verify();
      tools.signal.throwIfAborted();
      return {result};
    } catch(error) {
      tools.signal.throwIfAborted();
      if (error instanceof TaskAccessError || error instanceof HttpError && error.status===401) throw error;
      await tools.verify();
      return {denied:error instanceof HttpError && error.status===403};
    }
  }
  for (const deviceCode of plan.devices) {
    tools.signal.throwIfAborted();
    const permissions=catalog.devices.find(d=>d.code===deviceCode)?.permissions ?? [];
    const add=(target:TurnTarget,outcome:FeedOutcome,text:string)=>sections.push({target:{...target,deviceCode},outcome,text});
    const branch=(step:Branch['step'],reason:Branch['reason'])=>branches.push({deviceCode,step,reason});
    const target:TurnTarget={goal:'alarms',window:{from,to}};
    const response=permissions.includes('alarms.read')?await run(()=>tools.alarms({deviceCode,from,to})):{denied:true};
    const data=response.result as Receipt|undefined;
    if (!data?.evidenceId || !/^E[1-9]\d*$/u.test(data.evidenceId) || data.deviceCode!==deviceCode || data.from!==from || data.to!==to ||
        !Array.isArray(data.alerts) || data.alertsTruncated || data.alerts.length!==data.stats?.totalCount ||
        new Set(data.alerts.map(a=>a?.id)).size!==data.alerts.length ||
        data.alerts.some(a=>!a || a.deviceCode!==deviceCode || !/^[A-Za-z0-9_-]{1,80}$/u.test(a.id) ||
          !(Date.parse(a.occurredAt)>=Date.parse(from) && Date.parse(a.occurredAt)<=Date.parse(to)) ||
          (plan.filter==='pending' && !['unacknowledged','investigating','resolved'].includes(a.dispositionStatus??'')) ||
          (plan.filter==='critical' && !['critical','warning'].includes(a.severity??'')))) {
      add(target,response.denied?'denied':'partial',deviceCode+(response.denied?' 无权查看告警。':' 未能完整核实告警，已停止后续核查。'));
      if (plan.orders) branch('orders','unknown');
      if (plan.manual!=='none') branch('manual','unknown');
      continue;
    }
    const {rows}=alarmList(data.alerts,plan.filter==='any'?undefined:plan.filter);
    const label=plan.filter==='critical'?'严重':plan.filter==='pending'?'待处理':'';
    const countText=deviceCode+(window?' '+periodLabel+'有 ':' 近24小时有 ')+rows.length+' 条'+label+'告警 ['+data.evidenceId+']。';
    const text=window && !rows.length ? countText+'这里只统计时段内新触发的告警，不能据此判断已恢复。' : countText;
    const selected=plan.selectedId?rows.filter(a=>a.id===plan.selectedId):rows;
    const incident=selected.length===1?selected[0]:undefined;
    if (!plan.orders && plan.manual==='none') {
      const items=rows.slice(0,3).map(a=>clean(a.title)+'（'+a.id+'）');
      add(target,'complete',text+items.join('、')+(rows.length>items.length?'等。':''));
      continue;
    }
    if (!incident) {
      const reason=plan.selectedId?'unknown':rows.length?'ambiguous':'no_match';
      const choices=rows.slice(0,3).map((a,i)=>'第 '+(i+1)+' 条 · '+clean(a.title)+'（'+a.id+'）').join('\n');
      const next=plan.selectedId?'所选告警已不满足原条件或无法唯一定位，请重新查询。':
        rows.length?'请指定一条告警再查。\n'+choices:'未触发后续查询。';
      add(target,rows.length||plan.selectedId?'clarification':'complete',text+next);
      if (plan.orders) branch('orders',reason);
      if (plan.manual!=='none') branch('manual',reason);
      continue;
    }
    add(target,'complete',text+(plan.selectedId?'本次核查':'')+clean(incident.title)+'（'+incident.id+'）。');
    let orderState:'unknown'|'linked'|'matched'='matched';
    if (plan.orders) {
      branch('orders','matched');
      const target:TurnTarget={goal:'workorders',alertId:incident.id};
      const read=permissions.some(p=>p==='workorder.read'||p==='workorder.manage')?
        await run(()=>tools.orders(incident)):{denied:true};
      const result=read.result;
      if (!linkedOrdersFor(incident,result)) {
        orderState='unknown';
        add(target,read.denied?'denied':'partial',deviceCode+(read.denied?' 无权查看关联工单。':' 暂时无法核对关联工单。')+
          (plan.manual==='unlinked'?'无法判断是否缺单，未查手册。':''));
      } else {
        const ids=result.records.slice(0,2).map(r=>String(r.id));
        if (ids.length) orderState='linked';
        add(target,'complete',deviceCode+(ids.length?' 已有关联工单 '+ids.join('、')+(result.hasMore||result.records.length>2?' 等':''):' 未查到可见的关联工单')+
          ' ['+result.evidenceId+']。');
      }
    }
    if (plan.manual==='none') continue;
    if (plan.manual==='unlinked' && orderState!=='matched') {branch('manual',orderState);continue;}
    branch('manual','matched');
    const guide=permissions.some(p=>['knowledge.read','knowledge.l2','knowledge.l3'].includes(p))?
      await run(()=>tools.manual(deviceCode,incident.title)):{denied:true};
    if (guide.denied) add({goal:'knowledge'},'denied',deviceCode+' 无规程查阅权限。');
    else {
      const section=manualSection(deviceCode,guide.result as Parameters<typeof manualSection>[1],incident.metric);
      add({goal:'knowledge'},section.outcome,section.text);
    }
  }
  const first=sections[0].outcome;
  const outcome=sections.every(s=>s.outcome===first)?first:'partial';
  return {sections,branches,outcome,text:sections.map(s=>s.text).join('\n\n')};
}
