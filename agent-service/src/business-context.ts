import {createHash} from 'node:crypto';
import {deviceMentions} from './evidence-policy.js';
import {parseCount} from './alarm-answer.js';
import type {BusinessPlan,BusinessStep,RecordType,RequestScope} from './business-plan.js';
import type {Task} from './store.js';

type Row=Record<string,unknown>;
type View={offset:number;limit:number;revision:string;ids:string[];more:boolean;requests?:RequestScope};
export type RecordReceipt={
  evidenceId:string;recordType:RecordType;records:Row[];deviceCode?:string;availability?:string;
  hasMore?:boolean;view?:View;changed?:boolean;
};

export function validKey(kind:RecordType,id:unknown):id is string {
  return typeof id==='string' && (kind==='workorders'?/^WO-[A-Z0-9_-]{1,61}$/u:/^[A-Za-z0-9_-]{1,64}$/u).test(id);
}

// Filter the current authorized gateway response before projecting the page.
// Store only the displayed IDs in the cursor, never a second copy of a row.
export function recordWindow(records:Row[],step:BusinessStep,limit:number) {
  const kind=step.kind as RecordType;
  const revision=createHash('sha256').update(JSON.stringify(records.map(r=>[r.id,r.deviceCode,r.requester,r.createdAt]))).digest('hex');
  const changed=!!step.page && revision!==step.page.revision;
  const offset=changed?0:step.page?.offset ?? 0;
  const rows=step.recordId ? records.filter(r=>r.id===step.recordId) : records.slice(offset,offset+8);
  const ids=rows.slice(0,limit).map(r=>r.id);
  const more=!step.recordId && offset+limit<records.length;
  const view=ids.length && ids.every(id=>validKey(kind,id)) && new Set(records.map(r=>r.id)).size===records.length
    ? {offset,limit,revision,ids,more,requests:step.requests} : undefined;
  return {records:rows,hasMore:!step.recordId && records.length>offset+rows.length,...(view?{view}:{}),...(changed?{changed}:{} )};
}

// The store already limits history by access tag. Only the immediately
// preceding read (or one clarification of that read) can supply a subject.
export function listSource(task:Task,recent:Task[]) {
  const last=recent.at(-1),prior=recent.at(-2);
  const eligible=(t:Task)=>!!task.conversationId && t.conversationId===task.conversationId && t.owner===task.owner &&
    t.status==='completed' && !t.benchmarkScheme && !t.alertId && !t.proposals?.length &&
    !t.context?.ordinary && (t.deviceCode||'')===(task.deviceCode||'');
  if (!last?.turn || task.turn!==last.turn+1 || !eligible(last)) return;
  const selected=last.context?.selectedTurns;
  if (last.execution?.route==='restate_read' && prior?.turn && last.turn===prior.turn+1 && eligible(prior) &&
      selected?.length===1 && selected[0]===prior.turn && !prior.execution?.answerReview?.flags.length) return prior;
  // A detail answer focuses one row. An explicit new position still refers
  // to its source page. Never revive an action or borrow an older topic.
  const detail=last.execution?.deliveries?.[0];
  if (last.execution?.route==='business_read' && last.outcome==='complete' &&
      detail?.recordId && detail.state==='verified' && selected?.length===1 &&
      /^(?:那|请)?(?:帮我)?(?:看看|查看|查一下)?(?:(?:本页|这页)?第[一二三四五六七八九十\d]+[条张个份]|上一页|下一页)/u.test(task.prompt.trim()) &&
      !/建单|创建|开单|建.*工单|关闭|通过第|发布|批准|驳回/u.test(task.prompt)) {
    const index=recent.findIndex(t=>t.turn===selected[0]);
    const source=recent[index];
    const linked=index>=0 && index<recent.length-1 && recent.slice(index+1).every((t,i)=>
      eligible(t) && t.turn===selected[0]+i+1 && t.context?.selectedTurns?.length===1 &&
      t.context.selectedTurns[0]===selected[0] && (
        (t.execution?.route==='clarify_reference' && t.outcome==='clarification' && !t.evidence.length) ||
        (t.execution?.route==='business_read' && t.outcome==='complete' && t.execution.deliveries?.length===1 &&
          t.execution.deliveries[0].state==='verified' && !!t.execution.deliveries[0].recordId)));
    if (linked && eligible(source) && (source.outcome==='complete'||source.outcome==='partial') &&
        readLists(source).some(l=>l.kind===detail.goal && l.view.ids.includes(detail.recordId!))) return source;
  }
  if (prior?.turn && prior.turn===last.turn-1 && eligible(prior) &&
      last.execution?.route==='clarify_reference' && last.outcome==='clarification' &&
      !last.evidence.length && !last.resumeOnly && !last.prompt.includes('【工况') &&
      selected?.length===1 && selected[0]===prior.turn) return prior;
  return last;
}

const clarify=(message:string)=>({kind:'clarify' as const,message});
const follow=(steps:BusinessStep[]):BusinessPlan=>({kind:'business_read',steps,follow:true});
const labels={workorders:'工单',notices:'通报',access_requests:'协查申请',alarms:'告警'};
const nouns:Record<string,RecordType>={工单:'workorders',检修工单:'workorders',通报:'notices',通知:'notices',班次通报:'notices',
  申请:'access_requests',协查申请:'access_requests',权限申请:'access_requests'};
const ordinal=/(本页|这页)?第(\d+|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])([条张个份])/u;
const verb=/^(?:那|请)?(?:帮我)?(?:看一下|看看|查一下|查查|查看|看下|查下|打开看看|展开)?/u;
const subjects=/(检修工单|工单|班次通报|通报|通知|协查申请|权限申请|申请)/u;
const status=/^(?:的)?(?:现在|目前)?(?:进度|处理进度|处理状态|处理结果|处理记录|状态|详情|内容|全文|正文|说了什么|写了什么|怎么样了|通过了吗|审批进度|处理完了吗|是什么|什么情况)?呢?$/u;

type List={kind:RecordType;deviceCode?:string;view:View;rows:Row[]};
const validDevice=(code:unknown):code is string=>typeof code==='string' && code.length<=16 && /^[A-Z][A-Z0-9]*-[0-9]{2}$/u.test(code);
function readLists(last:Task) {
  if (last.execution?.answerReview?.flags.length || !last.execution || !['business_read','feed_read','workorder_list','workorder','quick_lookup','help_and_read'].includes(last.execution.route)) return [];
  return last.evidence.flatMap((e):List[]=>{
    if (e.actor!=='coordinator'||e.tool!=='query_platform_records') return [];
    const data=e.data as RecordReceipt|undefined;
    if (!data?.view || !Array.isArray(data.records) || data.availability==='denied' ||
        !['workorders','notices','access_requests'].includes(data.recordType)) return [];
    const delivery=last.execution?.deliveries?.find(d=>d.state==='verified' && d.ref===e.id &&
      d.goal===data.recordType && d.deviceCode===data.deviceCode && !d.alertId && !d.workorderId);
    if (!delivery || (data.deviceCode!==undefined && !validDevice(data.deviceCode))) return [];
    const {offset,limit,ids,revision,requests}=data.view;
    if (delivery.recordId && (ids?.length!==1 || ids[0]!==delivery.recordId)) return [];
    if (requests!==undefined && (data.recordType!=='access_requests'|| !['mine','pending','review'].includes(requests))) return [];
    if (!Array.isArray(ids) || !ids.length || ids.length>limit || ![1,3].includes(limit) ||
        !Number.isSafeInteger(offset) || offset<0 || offset%limit || !/^[0-9a-f]{64}$/u.test(revision) ||
        new Set(ids).size!==ids.length || ids.some((id,i)=>!validKey(data.recordType,id) || data.records[i]?.id!==id ||
          (data.deviceCode && data.records[i]?.deviceCode!==data.deviceCode) ||
          (requests==='mine' && data.records[i]?.requester!==last.owner) ||
          ((requests==='review'||requests==='pending') && data.records[i]?.status!=='pending'))) return [];
    return [{kind:data.recordType,deviceCode:data.deviceCode,view:data.view,rows:data.records}];
  });
}

export function businessFollowUp(task:Task,last?:Task,planDeviceChange=false) {
  if (task.alertId || task.benchmarkScheme || task.resumeOnly || task.prompt.includes('【工况')) return;
  const q=task.prompt.replace(/\s/gu,'').replace(/[？?。！!]+$/u,'');
  const match=ordinal.exec(q);
  const subject=subjects.exec(q)?.[1];
  const type=subject?nouns[subject]:match?.[3]==='张'?'workorders':undefined;
  const hasAlarms=last?.evidence.some(e=>e.tool==='query_alarms');
  const lists=last && (last.outcome==='complete'||last.outcome==='partial')?readLists(last):[];
  if (!planDeviceChange && last?.outcome==='complete' && (last.execution?.route==='business_read' || last.execution?.route==='feed_read')) {
    const change=q.replace(/^(?:那|换成|改看|换到)/u,'').replace(/呢$/u,'');
    const device=deviceMentions(change).find(d=>d.start===0&&d.end===change.length);
    if (device && change!==q) {
      const steps=last.execution.deliveries ?? [];
      const scoped=steps.filter(d=>d.goal==='alarms'||d.goal==='workorders');
      if (scoped.length>=1 && scoped.every(d=>d.state==='verified'&&d.deviceCode) && new Set(scoped.map(d=>d.deviceCode)).size===1 &&
          last.execution.route==='business_read' && !steps.some(d=>d.recordId)) {
        return follow(scoped.map(d=>({kind:d.goal as 'alarms'|'workorders',deviceCode:device.code})));
      }
    }
  }
  const turn=/(?:下一页|还有呢|还有吗|继续看|再看三条)$/u.test(q)?1:/上一页$/u.test(q)?-1:0;
  if (hasAlarms && !lists.length && !type) return;
  if (match && hasAlarms && /建单|建.*工单|开.*工单/u.test(q)) return;
  if (match && type && /关闭|关掉|结单|接单|驳回|批准|同意|通过第|发布|派工|删除|撤销|建单|建个工单/u.test(q)) {
    return clarify('序号只用于查看记录。操作前请核对并明确提供工单号或申请编号。');
  }
  if (hasAlarms && /告警|报警|警报/u.test(q)) return;
  const explicit=deviceMentions(q);
  if (explicit.length>1) return;
  const code=explicit[0]?.code;
  const rest=(explicit.length?q.slice(0,explicit[0].start)+q.slice(explicit[0].end):q)
    .replace(verb,'').replace(/^的/u,'').replace(subjects,'').replace(ordinal,'');
  const pronoun=/^(?:它|这张|该|这条|这个|那张|那条|那个)/u.test(rest);
  if (turn ? !/^(?:的)?(?:下一页|上一页|还有呢|还有吗|继续看|再看三条)$/u.test(rest)
    : (!match&&!pronoun) || !status.test(rest.replace(/^(?:它|这张|该|这条|这个|那张|那条|那个)/u,''))) return;
  if (!match && !turn && !lists.length) return;
  if (!type && !lists.length && !last?.evidence.some(e=>e.tool==='query_platform_records')) return;
  if (!type && (hasAlarms || lists.length>1)) return clarify('请说明要看哪类记录，或补充设备编号。例如“第二张工单”或“第一条通报”。');
  if (last?.outcome==='partial' && (!type || (type==='workorders' && !code))) {
    return clarify('上一轮仅查到部分记录，请明确记录类型，查看工单时请同时提供设备编号。');
  }
  const candidates=lists.filter(l=>(!type||type===l.kind) && (!code||l.deviceCode===code));
  if (candidates.length!==1) return clarify(candidates.length?'请补充要查看的设备编号和记录序号。':'没有可唯一定位的列表，请重新查询或直接提供记录编号。');
  const {kind,deviceCode,view,rows}=candidates[0];
  const {ids,offset,limit,revision,requests}=view;
  if ((match||turn) && last?.execution?.deliveries?.some(d=>d.recordId)) {
    return clarify('此前的列表已不在当前上下文，请刷新列表后按页内序号选择。');
  }
  if (turn) {
    if (turn<0 && !offset || turn>0 && !view.more) return clarify('当前可见的'+labels[kind]+(turn<0?'已经是第一页。':'已显示到最后一页。'));
    return follow([{kind,deviceCode,requests,page:{offset:offset+turn*limit,revision,limit}}]);
  }
  if (!match && (ids.length!==1 || view.more)) return clarify('请指定要查看的'+labels[kind]+'序号。');
  const index=match ? parseCount(match[2])-1-(match[1]?0:offset) : 0;
  if (index<0 || index>=ids.length) return clarify('请按当前页显示的'+labels[kind]+'序号选择，或先翻页。');
  const selected=kind==='workorders'?rows[index].deviceCode:undefined;
  if (kind==='workorders' && (!validDevice(selected)||task.deviceCode && task.deviceCode!==selected)) {
    return clarify('请核对工单所在设备和工单号。');
  }
  return follow([{kind,deviceCode:typeof selected==='string'?selected:deviceCode,requests,recordId:ids[index]}]);
}

// A one-turn shortening request keeps the preceding analysis in focus.
export function adjacentAnalysis(task:Task,source:Task,previous?:Task) {
  return !!source.turn && (task.turn===source.turn+1 || previous?.execution?.route==='restate_read' &&
    previous.turn===source.turn+1 && task.turn===previous.turn+1 && previous.context?.selectedTurns?.length===1 &&
    previous.context.selectedTurns[0]===source.turn && previous.owner===task.owner && previous.deviceCode===task.deviceCode &&
    previous.conversationId===task.conversationId && previous.status==='completed');
}

// Access tags are checked by the store. A missing turn, permission refusal,
// ordinary chat, action or change of focus ends implicit evidence reuse.
export function evidenceTrail(task:Task,recent:Task[]) {
  const trail:Task[]=[];
  if (!task.turn || !task.conversationId) return trail;
  for (const t of recent.slice(-6).reverse()) {
    if (t.owner!==task.owner || t.conversationId!==task.conversationId || t.deviceCode!==task.deviceCode ||
        !t.turn || t.turn!==task.turn-trail.length-1 || t.status!=='completed' || t.benchmarkScheme || t.alertId ||
        t.proposals?.length || t.context?.ordinary || t.outcome==='denied' || t.outcome==='clarification' ||
        t.execution?.answerReview?.flags.length) break;
    trail.push(t);
  }
  return trail;
}

export type LinkedOrders={deviceCode:string;alertId:string;records:Row[];evidenceId:string;hasMore?:boolean};

// Shared by on-demand incident review and conditional branches. An order
// for the same device alone cannot prove or disprove a link to this alarm.
export function linkedOrdersFor(alert:Pick<import('./industrial.js').Alert,'id'|'deviceCode'|'workorderId'>,
    value:unknown):value is LinkedOrders {
  const data=value as Partial<LinkedOrders>|undefined;
  if (!data || data.deviceCode!==alert.deviceCode || data.alertId!==alert.id ||
      !/^E[1-9]\d*$/u.test(data.evidenceId??'') || !Array.isArray(data.records) ||
      (!data.records.length && (data.hasMore || alert.workorderId))) return false;
  const ids=new Set<string>();
  for (const row of data.records) {
    if (!row || row.deviceCode!==alert.deviceCode || !validKey('workorders',row.id) || ids.has(row.id) ||
        (row.alertId!==undefined && row.alertId!==alert.id)) return false;
    ids.add(row.id);
  }
  return !alert.workorderId || ids.has(alert.workorderId);
}
