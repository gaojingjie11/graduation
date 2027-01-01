import {deviceMentions,explicitlyUsesPriorEvidence} from './evidence-policy.js';
import type {Task} from './store.js';

export type RecordType='workorders'|'notices'|'access_requests';
export type BusinessKind='alarms'|RecordType;
export type RequestScope='mine'|'pending'|'review';
export type BusinessStep={
  kind:BusinessKind;deviceCode?:string;requests?:RequestScope;
  recordId?:string;page?:{offset:number;revision:string;limit:number};
};
export type BusinessPlan={kind:'business_read';steps:BusinessStep[];follow?:true};

const prefix=/^(?:请|麻烦)?(?:帮我)?(?:也|再|并|先)?(?:分别|逐台)?(?:查一下|查查|查看|查询|查|看一下|看看|看下|看|列出|核对)?(?:一下)?(?:最近|近期)?的?/u;
const join=/[和及与、，,。；;]|以及|然后|顺便|同时|再查|并查/u;
const names:[BusinessKind,RegExp][]=[
  ['alarms',/^(?:告警|警报|报警|警告)(?:信息|记录)?$/u],
  ['workorders',/^(?:检修)?工单$/u],
  ['notices',/^(?:班次|交接班)?(?:通报|通知)$/u],
  ['access_requests',/^(?:协查|权限)申请$/u],
];

function clause(part:string):BusinessStep|undefined {
  const clean=part.replace(prefix,'').replace(/^(?:有(?:什么|没有|哪些)?)/u,'')
    .replace(/(?:吗|呢|情况|有哪些|有什么|进度)$/u,'');
  const access=/^(我的|我提交的|我发起的|待审批的?|待审核的?|等我审批的?|待我审批的?|我能看到的|可见的)?(?:协查|权限)申请$/u.exec(clean);
  if (access) {
    const scope=access[1] ?? '';
    const requests=/我审批/u.test(scope)?'review':/^待/u.test(scope)?'pending':/^我(?:的|提交|发起)/u.test(scope)?'mine':undefined;
    return {kind:'access_requests',...(requests?{requests}:{})};
  }
  const kind=names.find(([,pattern])=>pattern.test(clean))?.[0];
  if (kind && !/进度$/u.test(part)) return {kind};
}

// Consume the full prompt. Shared device prefixes form a matrix. An explicit
// subject in another clause changes only that clause's device group.
export function planBusinessRead(task:Task):BusinessPlan|undefined {
  if (task.benchmarkScheme || task.alertId || task.prompt.includes('【工况') ||
      task.prompt.length>180 || explicitlyUsesPriorEvidence(task.prompt)) return;
  const q=task.prompt.replace(/\s/gu,'').replace(/[？！?！!。]+$/u,'').replace(/[，,；;。]只(?:读|做查询|查询)$/u,'');
  if (!/查|看|列出|核对|最近|近期|还有|有哪些|有什么/u.test(q)) return;
  const parts=q.split(join).filter(Boolean);
  const steps:BusinessStep[]=[];
  let devices:string[]=[],pending:string[]=[];
  for (const part of parts) {
    const mentions=deviceMentions(part);
    if (mentions.length>1) return;
    const mention=mentions[0];
    let tail=part;
    if (mention) {
      if (part.slice(0,mention.start).replace(prefix,'')) return;
      if (pending.includes(mention.code)) return;
      pending.push(mention.code);
      if (pending.length>2) return;
      tail=part.slice(mention.end).replace(/^(?:这两台(?:设备)?)?的?/u,'');
      if (!tail) continue;
    }
    const item=clause(tail);
    if (!item) return;
    const scoped=item.kind==='alarms'||item.kind==='workorders';
    if (pending.length) {
      if (!scoped) return;
      devices=pending;
      pending=[];
    }
    if (scoped && devices.length) {
      for (const deviceCode of devices) steps.push({...item,deviceCode});
    } else {
      if (scoped && task.deviceCode) return;
      steps.push(item);
    }
  }
  if (pending.length || steps.length<2 || steps.length>6) return;
  if (new Set(steps.map(s=>s.kind+':'+(s.deviceCode??''))).size!==steps.length) return;
  if (new Set(steps.map(s=>s.deviceCode).filter(Boolean)).size>2) return;
  // Preserve the existing dedicated single-domain and handover flows.
  if (steps.every(s=>s.kind==='workorders')) return;
  return {kind:'business_read',steps};
}
