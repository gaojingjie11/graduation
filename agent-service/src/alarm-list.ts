import { alarmList, parseCount, type AlarmPage } from './alarm-answer.js';
import type { AlarmPlan } from './alarm-plan.js';
import type { FeedPlan } from './feed-reads.js';
import type { Alert } from './industrial.js';
import type { Task } from './store.js';
import { proposalPolicy } from './write-intent.js';

type ListReceipt=Pick<AlarmPlan,'from'|'to'|'filter'|'deviceCode'> & {
  kind:string; alertId?:string; alerts:Alert[]; alertsTruncated?:boolean;
  page?:AlarmPage; stats?:{totalCount:number};
};

// Only a single, completed list can give meaning to an ordinal.
// The history is already scoped by the store's access tag.
function visibleList(task:Task,last?:Task) {
  if (!last?.turn || !task.conversationId || last.conversationId!==task.conversationId ||
      last.owner!==task.owner || last.status!=='completed' ||
      last.outcome!=='complete' || last.execution?.route!=='feed_read' || last.alertId ||
      last.benchmarkScheme || last.proposals?.length || (last.deviceCode||'')!==(task.deviceCode||'')) return;
  const reads=last.evidence.filter(e=>e.tool!=='get_catalog');
  if (reads.length!==1 || reads[0].tool!=='query_alarms' || reads[0].actor!=='data') return;
  const data=reads[0].data as ListReceipt | undefined;
  if (data?.kind!=='alarms' || data.alertId || !data.page || data.alertsTruncated ||
      !Array.isArray(data.alerts) || data.stats?.totalCount!==data.alerts.length) return;
  const {deviceCode,from,to,filter,page,alerts}=data;
  const {offset,limit}=page;
  if (!from || !to || !(Date.parse(from)<=Date.parse(to)) ||
      (filter!==undefined && !['pending','resolved','critical','warning'].includes(filter)) ||
      ![3,20].includes(limit) || !Number.isSafeInteger(offset) || offset<0 || offset%limit ||
      alerts.some(a=>!a?.deviceCode || (deviceCode && a.deviceCode!==deviceCode) ||
        !(Date.parse(a.occurredAt)>=Date.parse(from) && Date.parse(a.occurredAt)<=Date.parse(to)))) return;
  const {rows,revision}=alarmList(alerts,filter);
  if (page.revision!==revision || offset>=rows.length) return;
  return {page,rows,alerts,range:{deviceCode,from,to,filter,summary:false}};
}

const next=/^(?:下一页|翻到下一页|还有呢|还有吗|再看(?:三|3)条|继续看|还有(?:别的|其他|更多)的?(?:告警|报警)吗)$/u;
const ordinal=/(本页|这页)?第(\d+|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九])条(?:告警|报警|警报)?/u;
const draft=/^(?:请|麻烦)?(?:帮我)?(?:给|为|针对)?@(?:帮我)?(?:建单|(?:建|开|创建|新建|生成)(?:一?[个张条])?(?:检修|维修)?工单)吧?$/u;
const status=/^(?:那|请)?(?:帮我)?(?:看下|看看|查下|查看|查一下|看一下)?@(?:的)?(?:详情|明细|状态|处理状态|什么情况|怎么样了|是什么)?呢?$/u;
const linked=/^(?:那|请)?(?:帮我)?(?:查一下|看看|查下)?@(?:的)?(?:有|有没有|是否有|有无|建过|开过)?(?:关联|对应|相关)?的?(?:检修|维修)?工单(?:了吗|了没|吗|呢|有哪些|状态|进度)?$/u;
const clarify=(message:string)=>({kind:'clarify' as const,message});

export function alarmListFollowUp(task:Task,last?:Task) {
  if (task.alertId || task.resumeOnly || task.benchmarkScheme || task.prompt.includes('【工况')) return;
  const q=task.prompt.replace(/\s/gu,'').replace(/[？?。！!]+$/u,'');
  const step=next.test(q) ? 1 : q==='上一页' ? -1 : 0;
  const match=ordinal.exec(q);
  if (!step && !match) return;
  const form=match ? q.replace(ordinal,'@') : '';
  const create=draft.test(form);
  const orders=linked.test(form) && !/^@(?:检修|维修)?工单(?:呢|状态|进度)?$/u.test(form);
  const attemptedWrite=match && /建单|派工|(?:建|(?<!打)开|生成|转为|转成).*(?:工单|维修单|检修单)/u.test(q);
  if (!step && !create && !orders && !status.test(form) && !attemptedWrite) return;
  const list=visibleList(task,last);
  if (!list) {
    if (!attemptedWrite && !last?.evidence.some(e=>e.tool==='query_alarms') && !/告警|报警/u.test(q)) return;
    return clarify('无法确定你指的是哪条记录。请单独查询告警列表，或从告警中心选择一条告警。');
  }
  const {page,rows,alerts,range}=list;
  const {offset,limit}=page;
  if (step) {
    const start=offset+step*limit;
    if (start<0) return clarify('已经是第一页了。');
    if (start>=rows.length) return clarify('这一时段符合条件的告警已全部显示。可指定其他时段查询。');
    return {kind:'feed_read',feeds:['alarms'],alarmPage:{range,target:{...page,offset:start}}} satisfies FeedPlan;
  }
  if (!match) return;
  if (attemptedWrite && !create && !orders) return clarify('未发起建单。如需建单，请单独指定当前页的一条告警。');
  const index=parseCount(match[2])-1+(match[1]?offset:0);
  if (index<offset || index>=Math.min(rows.length,offset+limit)) {
    return clarify('请按当前页显示的序号选择告警（第 '+(offset+1)+' 至 '+Math.min(rows.length,offset+limit)+' 条）。');
  }
  const alert=rows[index];
  if (typeof alert.id!=='string' || !/^[A-Za-z0-9_-]{1,80}$/u.test(alert.id) ||
      alerts.filter(a=>a.id===alert.id).length!==1 || (task.deviceCode && task.deviceCode!==alert.deviceCode)) {
    return clarify('无法唯一核对这条告警，请从告警中心重新选择。');
  }
  if (!create) return {kind:'alert_status' as const,reference:{
    question:task.prompt,deviceCode:alert.deviceCode,alertId:alert.id,title:alert.title,
    occurredAt:alert.occurredAt,...(orders?{}:{statusOnly:true as const}),
  }};
  const policy=proposalPolicy({...task,deviceCode:alert.deviceCode});
  if (policy?.action!=='create_workorder' || policy.device!==alert.deviceCode || policy.alertId || policy.summary) {
    return clarify('未发起建单。请确认是否要为所选告警创建检修工单。');
  }
  return {kind:'create_workorder' as const,alert,policy:{...policy,alertId:alert.id},needsClassification:false};
}
