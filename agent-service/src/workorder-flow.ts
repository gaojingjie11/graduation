import { singleListedAlarm } from './alert-review.js';
import { deviceMentions } from './evidence-policy.js';
import type { Task } from './store.js';
import { proposalPolicy, rawUserQuestion } from './write-intent.js';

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

const alarmTargetBeforeVerb = /^(?:那|就|那就)?(?:请问)?(?:你|请你?)?(?:(?:能|能否|能不能|可以|可不可以)?(?:帮我|给我|替我|麻烦)|请)*(?:给|为|针对|根据|关于|按)(?:这条|这个|刚才那条|刚才那个|刚才的|那条|那个)(?:告警|报警|警报)(?:帮我|给我|替我)?(?:(?:建|开|创建|生成|新建|登记)(?:一?[个张条份])?(?:检修|维修)?(?:工单|检修单|维修单)|建单)[吧。！!]*$/u;
const alarmVerbBeforeTarget = /^(?:那|就|那就)?(?:请问)?(?:你|请你?)?(?:(?:能|能否|能不能|可以|可不可以)?(?:帮我|给我|替我|麻烦)|请)*(?:建|开|创建|生成|新建|登记)(?:一?[个张条份])?(?:关于|针对|给|为)?(?:这条|这个|刚才那条|刚才那个|刚才的|那条|那个)(?:告警|报警|警报)的?(?:检修|维修)?(?:工单|检修单|维修单)[吧。！!]*$/u;
const pronounTargetBeforeVerb = /^(?:那|就|那就)?(?:请问)?(?:你|请你?)?(?:(?:能|能否|能不能|可以|可不可以)?(?:帮我|给我|替我|麻烦)|请)*(?:给|为|针对|根据|关于|按)(?:这个|这条|它|刚才那个|刚才那条|刚才的|那个)(?:帮我|给我|替我)?(?:(?:建|开|创建|生成|新建|登记)(?:一?[个张条份])?(?:检修|维修)?(?:工单|检修单|维修单)|建单)[吧。！!]*$/u;
const pronounVerbBeforeTarget = /^(?:那|就|那就)?(?:请问)?(?:你|请你?)?(?:(?:能|能否|能不能|可以|可不可以)?(?:帮我|给我|替我|麻烦)|请)*(?:建|开|创建|生成|新建|登记)(?:一?[个张条份])?(?:关于|针对|给|为)(?:这个|这条|它|刚才那个|刚才那条|刚才的|那个)的?(?:检修|维修)?(?:工单|检修单|维修单)[吧。！!]*$/u;
const politeFollowUpQuestion = /^(?:那|就|那就)?(?:请问)?(?:你|请你?)?(?:能|能否|能不能|可以|可不可以)(?:帮我|给我|替我|麻烦)/u;

// An explicit follow-up may use a single alert from the preceding turn.
export function alarmCreation(task:Task, previous?:Task) {
  if (task.alertId || task.resumeOnly || task.benchmarkScheme || task.prompt.includes('【工况')) return;
  const compact = task.prompt.replace(/[\s，,]/gu, '');
  const asksPolitely = /[吗呢？?]$/u.test(compact);
  if (asksPolitely && !politeFollowUpQuestion.test(compact)) return;
  const normalized = asksPolitely ? compact.replace(/[吗呢？?]+$/u, '') : compact;
  const explicitAlarm = alarmTargetBeforeVerb.test(normalized) || alarmVerbBeforeTarget.test(normalized);
  const pronounRef = !explicitAlarm && (pronounTargetBeforeVerb.test(normalized) || pronounVerbBeforeTarget.test(normalized));
  if (!explicitAlarm && !pronounRef) return;
  const adjacent = previous && task.turn === (previous.turn ?? 0) + 1 ? previous : undefined;
  const alert = adjacent ? singleListedAlarm(adjacent) : undefined;
  if (alert && (!task.deviceCode || task.deviceCode === alert.deviceCode)) {
    return { alert };
  }
  const previousHadAlarms = Boolean(adjacent?.evidence.some(item => item.actor === 'data' && item.tool === 'query_alarms'));
  if (explicitAlarm || previousHadAlarms) {
    return { clarify: true as const };
  }
}
