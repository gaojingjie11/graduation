import { previousAlarm, type AlarmContext } from './alert-review.js';
import { deviceMentions } from './evidence-policy.js';
import type { Task } from './store.js';
import { instructionAndBody, proposalPolicy, proposalRequest, rawUserQuestion, type ProposalPolicy } from './write-intent.js';

export function needsWorkorderDetails(task:Task) {
  return !task.deviceCode && !task.alertId && !task.resumeOnly && !task.benchmarkScheme &&
    /^(?:那就|那)?(?:请|麻烦)?你?(?:帮我|给我|替我)?(?:建|开|创建|新建)(?:一?[个张条份])?(?:维修|检修)?工单[吧。！!]*$/u.test(task.prompt.replace(/\s/gu,'')) &&
    proposalRequest(task)?.action==='create_workorder';
}

const priorities = {低:'low',中:'medium',高:'high',紧急:'urgent'} as const;

// The narrow three-field reply is accepted only after our own typed question.
// A free-form message, a device switch or a new instruction is a fresh turn.
export function creationContinuation(task:Task, previous?:Task) {
  if (!previous?.turn || previous.execution?.route!=='ask_workorder_details' ||
      previous.owner!==task.owner || !task.conversationId || previous.conversationId!==task.conversationId ||
      previous.status!=='completed' || previous.outcome!=='clarification' || previous.proposals?.length ||
      task.turn!==previous.turn+1 || !needsWorkorderDetails(previous) ||
      task.alertId || task.deviceCode || task.resumeOnly || task.benchmarkScheme) return;
  const fields = task.prompt.trim().split(/[\s，,]+/u);
  if (fields.length!==3) return;
  const [target,summary,level]=fields;
  const mentions=deviceMentions(target);
  const device=mentions[0]?.code;
  if (!device || !target.startsWith(device) || mentions.length>2 ||
      mentions.some((m,i)=>m.code!==device || m.start!==(i ? mentions[0].end : 0)) ||
      mentions.at(-1)?.end!==target.length || !Object.hasOwn(priorities,level)) return;
  if (!/^(?:主电机|电机|轴承|均热段|炉膛|风机|带钢|液压|出口|入口)?(?:温度|电流|电压|转速|速度|振动|压力|炉温|流量|油温)(?:持续|反复|频繁)?(?:超限|越限|异常|过高|过低|偏高|偏低|波动|告警|报警)$/u.test(summary)) return;
  const policy=proposalPolicy({...previous,deviceCode:device});
  if (policy?.action==='create_workorder' && policy.device===device) {
    return {policy:{...policy,summary,priority:priorities[level as keyof typeof priorities]}};
  }
}

// An exact closure command and a short account of completed work need no
// second inference. The normal permission, current-state and receipt checks
// still run. Reject a second instruction, question or conditional note.
export function directClosure(task:Task,policy?:ProposalPolicy) {
  if (policy?.action!=='update_workorder' || policy.status!=='closed' || task.alertId ||
      task.resumeOnly || task.benchmarkScheme || task.prompt.includes('【工况')) return;
  const {instruction,body}=instructionAndBody(task.prompt.trim());
  const command=instruction.toUpperCase().replace(policy.workorderId,'@').replace(/\s/gu,'');
  if (!/^(?:请|麻烦)?(?:帮我)?(?:(?:关闭|关掉|办结)(?:检修)?(?:工单)?@|(?:把|将)(?:检修)?(?:工单)?@(?:关闭|关掉|办结))[。！!]?$/u.test(command)) return;
  if (!body && !policy.note) return policy;
  if (!body || !policy.note || policy.note.length>160) return;
  const clauses=policy.note.split(/[，,；;。]/u).map(part=>part.replace(/\s/gu,''));
  // Keep this grammar closed. Free text may contain a correction or
  // condition and must still go through the isolated intent classifier.
  const result=/^(?:现场)?(?:已经?|未|没有|不需要|无需)(?:更换|清理|维修|修复|检查|复位|调整|复测|紧固|校准|排除|恢复)(?:了)?(?:\d+号)?(?:温度传感器|压力传感器|传感器|热电偶|探头|轴承|接头|端子|螺栓|配件|积灰|滤网|线路|风机|电机|阀门|故障|供电|运行)$/u;
  if (clauses.every(part=>result.test(part) || /^(?:复测|试运行|测试)(?:正常|通过)$/u.test(part))) return policy;
}

// Only resume a pending clarification on the immediately following turn.
// The previous action came from the user's own request, never from retrieved records.
export function closureContinuation(task:Task, previous?:Task) {
  if (!previous || previous.outcome!=='clarification' || previous.execution?.action!=='update_workorder' ||
      task.turn!==(previous.turn??0)+1 || previous.proposals?.length || task.alertId || task.benchmarkScheme ||
      task.resumeOnly || task.deviceCode!==previous.deviceCode || task.prompt.includes('【工况')) return;
  const pending=proposalPolicy(previous);
  if (pending?.action!=='update_workorder' || pending.status!=='closed' || pending.note) return;
  const note=task.prompt.trim();
  if (!/^(?:处理结果|处理说明|结单原因|结果|现场已|已经|已(?:更换|清理|维修|修复|调整|检查|复位|紧固|核实|完成|恢复))/u.test(note) ||
      /[?？]|吗|不要|先别|不用|等等|取消|工单|建单|通报|申请|WO-|然后|顺便|帮我|改为|改成|查询/iu.test(note)) return;
  const prompt=rawUserQuestion(previous)+'，'+note;
  const policy=proposalPolicy({...task,prompt});
  if (policy?.action==='update_workorder' && policy.workorderId===pending.workorderId &&
      policy.status==='closed' && policy.note && policy.device===pending.device) return {prompt,policy};
}

// Only compact, fully understood drafts take this path. Leave user-specified
// priorities, checklists, time ranges and diagnostics to the coordinator.
export function simpleCreation(question:string, code:string) {
  const mentions=deviceMentions(question);
  if (mentions.length!==1 || mentions[0].code!==code) return;
  const m=mentions[0];
  const normalized=(question.slice(0,m.start)+'@'+question.slice(m.end)).trim();
  const quoted=normalized.match(/[，,。；;]\s*备注\s*[：:]?\s*[「“"]([^」”"\n]{1,100})[」”"]\s*[。！!]?$/u);
  const text=normalized.slice(0,quoted?.index).replace(/\s+/gu,'').replace(/[吗呢？?。！!]+$/u,'');
  const draft='(?:请|麻烦|可以|能|能不能)?(?:你)?(?:帮我|替我|给我)?(?:给|为)?';
  const create='(?:创建|新建|建|开|登记)(?:一?[个张条份])?(?:检修|维修)?(?:工单|检修单|维修单)';
  if (new RegExp('^'+draft+'@'+create+'$','u').test(text)) return {note:quoted?.[1]};
  const mixed=new RegExp('^(?:请|帮我)?(?:先)?(?:查一下|查查|查|看看|看一下|查询)@的?(炉温|均热段温度|温度|转速|风机转速|压力|电流)[，,。；;]?(?:顺便|然后|再|并且|并)'+draft+create+'$','u').exec(text);
  if (mixed) return {note:quoted?.[1],metric:mixed[1]};
}

const alarmReference = /(?:(?:刚刚|刚才|上面|上一轮)(?:的)?)?(?:这条|这个|那条|那个|它|刚才的|刚刚的|上述)(?:告警|报警|警报)?/gu;
const requestPrefix = /^(?:那就|那|就)?(?:请问)?(?:你|请你?)?(?:能不能|能否|能|可不可以|可以)?(?:帮我|给我|替我|麻烦|请)?/u;
const orderCommand = /^(?:(?:建|开|创建|生成|新建|登记|转成|转为)(?:一?[个张条份])?(?:检修|维修)?(?:工单|检修单|维修单)|建单)$/u;

// Extract the reference once, independently of whether it precedes or
// follows the verb. Unknown modifiers must not be silently discarded.
function directAlarmCommand(text: string) {
  const refs = [...text.matchAll(alarmReference)];
  if (refs.length !== 1) return;
  const [ref] = refs;
  const before = text.slice(0,ref.index).replace(requestPrefix,'').replace(/(?:给|为|针对|根据|关于|按|把|将|就)$/u,'');
  const after = text.slice(ref.index! + ref[0].length).replace(/^的/u,'').replace(requestPrefix,'');
  if (!orderCommand.test(before + after)) return;
  return {explicit:/告警|报警|警报/u.test(ref[0])};
}

export function alarmCreation(task: Task, previous?: Task, context = previousAlarm(task, previous)) {
  if (task.alertId || task.resumeOnly || task.benchmarkScheme || task.prompt.includes('【工况')) return;
  const request = proposalRequest({...task, deviceCode:''});
  if (request?.action !== 'create_workorder' || request.device || request.alertId) return;
  const {instruction} = instructionAndBody(task.prompt);
  const compact = instruction.replace(/[\s，,]/gu,'').replace(/[吗呢吧。？！!?]+$/u,'');
  const direct = directAlarmCommand(compact);
  if (direct) {
    if (context.kind === 'single') return {alert:context.alert};
    if (direct.explicit || context.kind === 'unresolved') return {clarify:true as const};
    return;
  }

  // For unfamiliar wording the isolated classifier must also identify the
  // reference. A bare command, another target or a second operation cannot
  // acquire an incident merely because one appeared before it.
  if (context.kind === 'none' || !/刚才|刚刚|刚查|上面|上述|这次|那次|这个|那个|这条|那条|它|该告警/u.test(compact) ||
      /[\dA-Za-z]|设备|这台|那台|另外|其他|别的|上上|上一台|同时|然后|顺便|再查|优先级|指派|截止|通报|申请|查询|查看|查一下/u.test(compact)) return;
  if (context.kind !== 'single') return {clarify:true as const};
  return {alert:context.alert, needsClassification:true as const};
}

export function planAlarmFollowUp(task: Task, previous?: Task) {
  const context = previousAlarm(task, previous);
  const linked = !task.alertId && !task.benchmarkScheme && !task.resumeOnly &&
    /^(?:那|那么)?(?:这条|这个|刚才那条|它)(?:报警|告警|警报)?(?:的)?(?:关联|对应|相关)(?:的)?(?:检修)?工单(?:呢|有吗|是什么|有哪些)?[？?。！!]*$/u.test(task.prompt.replace(/\s/gu,''));
  const statusQuestion = context.kind !== 'none' &&
    /^(?:那|那么)?(?:这条|这个|它|刚才那条)(?:告警|报警|警报)?(?:已经|现在|之前)?(?:有|有没有|是否有|有无|建过|开过)(?:关联的?)?(?:检修|维修)?工单(?:了|吗|么|没|呢)*[？?。！!]*$/u.test(task.prompt.replace(/\s/gu,''));
  if (linked || statusQuestion) return linkedOrderPlan(task, context);
  const draft = alarmCreation(task, previous, context);
  if (!draft) {
    // A change of topic must not turn a bare pronoun into a guessed device.
    if (!task.deviceCode && !task.alertId && !task.resumeOnly && !task.benchmarkScheme &&
        context.kind==='none' && /这个|这条|它|那个|那条/u.test(task.prompt) &&
        directAlarmCommand(task.prompt.replace(/[\s，,]/gu,'').replace(/[吧。！!]+$/u,'')) &&
        proposalRequest(task)?.action==='create_workorder') {
      return {kind:'clarify' as const,message:'请指定要建单的设备编号或告警，当前没有可直接沿用的唯一目标。'};
    }
    return;
  }
  if (draft.clarify) return {kind:'clarify' as const, message:'请指定要为哪条告警建单，可以提供设备和告警时间，或在告警中心选择一条。'};
  const alert = draft.alert;
  const policy = proposalPolicy({...task, deviceCode:alert.deviceCode});
  if (policy?.action !== 'create_workorder' || policy.device !== alert.deviceCode) return;
  return {
    kind:'create_workorder' as const, alert, policy:{...policy, alertId:alert.id},
    needsClassification:Boolean(draft.needsClassification),
  };
}

function linkedOrderPlan(task: Task, context: AlarmContext) {
  if (context.kind !== 'single') {
    return {kind:'clarify' as const, message:'请指出要查哪条告警的关联工单，可以提供设备和告警时间，或从告警中心选择一条。'};
  }
  return {kind:'alert_status' as const, reference:{
    question:task.prompt, deviceCode:context.alert.deviceCode, alertId:context.alert.id,
  }};
}
