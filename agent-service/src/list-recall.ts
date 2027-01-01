import {alarmListFollowUp} from './alarm-list.js';
import {businessFollowUp} from './business-context.js';
import {deviceMentions} from './evidence-policy.js';
import {referencedTurns} from './memory.js';
import type {Task} from './store.js';
import type {BusinessKind} from './business-plan.js';

export type ListRequest={turn?:number;kind?:BusinessKind;code?:string;prompt:string;latest?:boolean;blocked?:boolean};
const position=/第[一二三四五六七八九十0-9]+[张条个份]/u;
const entry=/^(?:请|帮我)?(?:回到|回看|再看|再查|重新查|接着看|查一下|看看)?(第[一二三四五六七八九十0-9]+轮|之前|前面|上次|刚才)(?:查过的|查到的|查询的|提到的|的)?/u;
const operation=/建单|创建|关闭|关掉|结单|接单|转单|批准|驳回|派工|发布|撤销|删除|同意|通过第|(?:建|开|生成).*工单/u;
const noun=/协查申请|权限申请|申请|班次通报|通知|通报|告警|报警|工单/u;
const subject:Record<string,BusinessKind>={申请:'access_requests',协查申请:'access_requests',权限申请:'access_requests',
  班次通报:'notices',通知:'notices',通报:'notices',工单:'workorders',告警:'alarms',报警:'alarms'};

// A source turn identifies the original display, never a cached business answer.
export function listRequest(task:Task,previous?:Task):ListRequest|undefined {
  if (!task.conversationId || task.resumeOnly || task.benchmarkScheme || task.alertId || task.prompt.length>150 ||
      /【工况|只用|只根据|不重新|原话|当时|复述|总结|回顾/u.test(task.prompt)) return;
  const q=task.prompt.replace(/\s/gu,'').replace(/[。？?！!]+$/u,'');
  if (!position.test(q) && !/上一页|下一页/u.test(q)) return;
  const start=entry.exec(q);
  if (!start) {
    // Explicitly reopened lists stay in focus only for an adjacent, read-only
    // positional follow-up. General archive searches do not set this marker.
    const turn=previous?.context?.restoredList;
    if (turn && previous.turn && task.turn===previous.turn+1 && previous.status==='completed' &&
        previous.outcome==='complete' && !previous.proposals?.length && previous.owner===task.owner &&
        previous.conversationId===task.conversationId && previous.deviceCode===task.deviceCode &&
        previous.execution?.deliveries?.some(d=>d.state==='verified' && (d.recordId||d.alertId)) &&
        /^(?:那|请)?(?:看看|查一下)?(?:(?:本页|这页)?第[一二三四五六七八九十0-9]+[张条个份]|上一页|下一页)/u.test(q) &&
        !operation.test(q)) return {turn,prompt:q};
    return;
  }
  const blocked={prompt:q,blocked:true};
  const turns=referencedTurns(q);
  if (operation.test(q) || turns.length>1 || start[1].endsWith('轮') && !turns.length) return blocked;
  const body=q.slice(start[0].length);
  const names=deviceMentions(body);
  if (names.length>1) return blocked;
  const code=names[0]?.code;
  let prompt=names.length?body.slice(0,names[0].start)+body.slice(names[0].end):body;
  const name=noun.exec(prompt)?.[0];
  const kind=name?subject[name]:prompt.includes('张')?'workorders':undefined;
  if ((!kind && !turns.length) || (code && kind!=='workorders' && kind!=='alarms')) return blocked;
  prompt=prompt.replace(/^的/u,'').replace(/[,，](?:再)?(?:看看|查一下|查看)?/gu,'').replace(/(?:现在|目前)/u,'')
    .replace(/进度怎么样了?$/u,'进度').replace(/怎么样了$/u,'状态');
  if (name && prompt.startsWith(name)) {
    const rest=prompt.slice(name.length).replace(/^(?:列表)?(?:里|中)?的?/u,'');
    prompt=rest.replace(position,p=>p+name);
    if (!position.test(rest)) prompt=name+rest;
  }
  if (code && kind==='workorders') prompt=code+'的'+prompt;
  return {turn:turns[0],kind,code,prompt,latest:start[1]==='上次'||start[1]==='刚才'};
}

export function resolveList(task:Task,request:ListRequest,candidates:Task[]) {
  const clarify=(message:string)=>({kind:'clarify' as const,message});
  if (request.blocked) return clarify('请指定一轮对话和要查看的记录。历史序号不能用来操作工单或审批申请。');
  const eligible=candidates.filter(t=>t.turn && task.turn && t.turn<task.turn && (!request.turn || request.turn===t.turn) &&
    t.owner===task.owner && t.conversationId===task.conversationId && (t.deviceCode||'')===(task.deviceCode||'') &&
    t.status==='completed' && (t.outcome==='complete'||t.outcome==='partial') && !t.context?.ordinary &&
    !t.execution?.answerReview?.flags.length && !t.benchmarkScheme && !t.alertId && !t.proposals?.length && !t.execution?.deliveries?.some(d=>d.recordId||d.workorderId||d.alertId) &&
    t.execution?.deliveries?.some(d=>d.state==='verified' && (!request.kind || d.goal===request.kind) &&
      (!request.code || request.code===d.deviceCode) && t.evidence.some(e=>e.id===d.ref &&
        (d.goal==='alarms'?e.tool==='query_alarms' && e.actor==='data':e.tool==='query_platform_records' && e.actor==='coordinator'))));
  if (eligible.length>1 && !request.latest) return clarify('之前查过多份列表，请指定第几轮，例如“回到第1轮的第二张工单”。');
  const origin=eligible[0];
  const lookup={...task,prompt:request.prompt};
  const result=origin && (request.kind==='alarms'?alarmListFollowUp(lookup,origin):
    businessFollowUp(lookup,origin) ?? (!request.kind?alarmListFollowUp(lookup,origin):undefined));
  if (result?.kind==='business_read'||result?.kind==='feed_read'||result?.kind==='alert_status') {
    return {kind:'read' as const,route:result,turn:origin.turn!};
  }
  return clarify(result?.kind==='clarify'?result.message:'未找到可核对的原列表，请指定查询轮次或重新查询。');
}
