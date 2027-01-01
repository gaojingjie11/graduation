import type {Task} from './store.js';
import type {BusinessStep,BusinessPlan} from './business-plan.js';
import type {ConditionalRead} from './conditional-read.js';
import type {PeriodPlan} from './period-plan.js';
import type {ProcessPlan} from './process-plan.js';
import {processWindows} from './process-plan.js';
import {deviceMentions} from './evidence-policy.js';
import {referencedTurns} from './memory.js';
import {parseCount} from './alarm-answer.js';
import {wording} from './spoken-read.js';

type ReadPlan=ProcessPlan|PeriodPlan|BusinessPlan|ConditionalRead;
export type ResumeSpec={turn?:number;topic?:'analysis'|'business'|'conditional';code?:string;latest?:boolean;pairOnly?:boolean;
  range?:string;explain?:boolean;blocked?:boolean};
const unsafe=/创建|新建|建单|开单|关单|关掉|关闭|执行|提交|发布|同意|批准|审批|驳回|派工|生成|删除|修改|(?:建|开|下).{0,8}(?:工单|单子)/u;
export function resumeSpec(task:Task):ResumeSpec|undefined {
  if (!task.conversationId || !task.turn || task.alertId || task.resumeOnly || task.benchmarkScheme || task.prompt.length>150 ||
      /【工况|原话|当时|不重新|不要重查|只用|只根据|别查|复述|回忆|总结|回顾|第[一二三四五六七八九十\d]+[条张份个]|下一页|上一页/u.test(task.prompt)) return;
  const {body}=wording(task.prompt);
  const rerun=/^(?:请|帮我)?把(?:第[一二三四五六七八九十\d]+轮|之前|上次).*(?:重跑|再跑|再查|重新查|重新跑|刷新)/u.test(body);
  const start=/^(?:请|帮我)?(?:把|接着做|接着查|接着看|接着|继续看|继续查|继续|恢复|回到|接上|重跑|重新跑|再跑|再查|按|照着)(?:一下)?(第[一二三四五六七八九十\d]+轮|上次|之前|前面|刚才)(?:查过的|做的|查的|那个|的)?/u.exec(body);
  if (!start || start[0].includes('把') && !rerun) return;
  const refs=referencedTurns(body);
  let tail=body.slice(start[0].length).replace(/^(?:那次|那组|那轮|那份)/u,'');
  const name=deviceMentions(tail)[0];
  if (name?.start===0) tail=tail.slice(name.end).replace(/^的/u,'');
  const label=/^(?:那次|那个|那组|那份|那轮)?(工艺联动分析|工艺联动|联动分析|分段分析|趋势分析|时段分析|分析|对比|组合查询|组合核查|告警和工单|条件核查|告警联查|任务|查询|核查|方案|条件)/u.exec(tail)?.[1];
  if (!label && !/^(?:，|$|再|重新|重跑|继续|接着|换成|改成|改看)/u.test(tail)) return;
  if (unsafe.test(body) || refs.length>1 || start[1].startsWith('第') && refs.length!==1) return {blocked:true};
  const topic=label && /分析|对比|联动/u.test(label)?'analysis':label && /组合|告警和工单/u.test(label)?'business':
    label && /条件核查|告警联查/u.test(label)?'conditional':undefined;
  if (label) tail=tail.replace(/^(?:那次|那个|那组|那份|那轮)?/u,'').slice(label.length);
  tail=tail.replace(/^，?(?:按最新数据|用最新数据)?(?:重新跑|再跑|重跑|重新查|再查|继续查|接着查|接着看|继续|刷新)?(?:一次|一遍|一下)?，?/u,'');
  const spec:ResumeSpec={turn:refs[0],topic,pairOnly:label==='告警和工单',code:name?.code,latest:start[1]==='上次'||start[1]==='刚才'};
  if (!spec.turn && !topic) return {blocked:true};
  if (!tail) return spec;
  if (/^(?:再)?(?:分析|解释)(?:一下)?(?:可能的?)?(?:原因|变化)$/u.test(tail)) return {...spec,explain:true};
  const range=tail.replace(/^(?:这次)?(?:改成|改为|改看|换成|换到|看)/u,'').replace(/呢$/u,'')
    .replace(/([一二三四五六七八九两十]{1,3})(分钟|小时|段)/gu,(_,n,unit)=>String(parseCount(n))+unit);
  if (/^(?:最近|近|过去)\d+(?:分钟|小时)(?:分成?\d+段|[和与]前\d+(?:分钟|小时))?$/u.test(range)) return {...spec,range};
  return {blocked:true};
}

function verified(t:Task,kind:string,code?:string,key?:string) {
  return t.execution?.deliveries?.some(d=>d.state==='verified' && d.goal===kind && d.deviceCode===code && d.metric===key &&
    t.evidence.some(e=>{
      if (!d.ref || e.id!==d.ref) return false;
      const data=e.data as {deviceCode?:string;metric?:string;recordType?:string;coverage?:{requestedFrom:string;requestedTo:string}}|undefined;
      if (!data || data.deviceCode!==code) return false;
      if (kind==='history') return e.actor==='data' && e.tool==='query_metric_history' && data.metric===key &&
        d.window && data.coverage?.requestedFrom===d.window.from && data.coverage.requestedTo===d.window.to;
      if (kind==='alarms') return e.actor==='data' && e.tool==='query_alarms';
      return e.actor==='coordinator' && e.tool==='query_platform_records' && data.recordType===kind;
    }));
}

function restore(t:Task,spec:ResumeSpec):ReadPlan|undefined {
  const trace=t.execution;
  if (!trace?.answerReview || trace.answerReview.flags.length || trace.answerReview.checked!==trace.deliveries?.length ||
      t.status!=='completed'||t.outcome!=='complete'||t.context?.ordinary||t.proposals?.length||t.alertId||t.benchmarkScheme||
      trace.action || trace.branches?.some(b=>b.reason==='ambiguous') || trace.deliveries.some(d=>d.state!=='verified')) return;
  const channel=(code:string,key:string)=>verified(t,'history',code,key);
  if (!spec.topic || spec.topic==='analysis') {
    const p=trace.processPlan;
    if (trace.route==='process_review' && p && p.channels.length && (!spec.code || p.channels.some(c=>c.code===spec.code)) &&
        p.channels.every(c=>channel(c.code,c.key))) {
      let range=spec.range??p.range;
      if (spec.range && /^(?:最近|近|过去)\d+(?:分钟|小时)$/u.test(range)) range+='分'+trace.processReview?.windows.length+'段';
      if (spec.range && !processWindows(range,t.createdAt)) return;
      return {kind:'process_review',channels:p.channels,range,explain:spec.explain??p.explain,condition:p.condition};
    }
    const pair=trace.period;
    if (trace.route==='period_review' && pair && (!spec.code||spec.code===pair.code) && pair.metrics.every(k=>channel(pair.code,k))) {
      if (spec.range && !/[和与]前/u.test(spec.range)) return;
      return {kind:'period_review',code:pair.code,metrics:pair.metrics,range:spec.range??pair.range,
        explain:spec.explain??pair.explain,condition:pair.condition};
    }
  }
  if (spec.explain || spec.range) return;
  if ((!spec.topic||spec.topic==='business') && trace.route==='business_read' && trace.businessSteps) {
    const steps:BusinessStep[]=trace.businessSteps;
    if (spec.pairOnly && (steps.length!==2 || !steps.some(s=>s.kind==='alarms') || !steps.some(s=>s.kind==='workorders'))) return;
    if (steps.length && steps.length<=6 && (!spec.code||steps.some(s=>s.deviceCode===spec.code)) &&
        steps.every(s=>!s.page && !s.recordId && verified(t,s.kind,s.deviceCode))) return {kind:'business_read',steps};
  }
  if ((!spec.topic||spec.topic==='conditional') && trace.route==='conditional_read' && trace.condition) {
    const devices=trace.deliveries.filter(d=>d.goal==='alarms').map(d=>d.deviceCode);
    if (devices.length && devices.length<=2 && (!spec.code||devices.includes(spec.code)) &&
        devices.every((code):code is string=>!!code && !!verified(t,'alarms',code))) return {kind:'conditional_read',devices,...trace.condition};
  }
}

// A stored plan carries read parameters only. All actual records and access
// decisions are obtained by running the normal readers again.
export function resumeRead(task:Task,spec:ResumeSpec,candidates:Task[]) {
  const clarify=(message:string)=>({kind:'clarify' as const,message});
  if (spec.blocked) return clarify('请指定要重查的轮次和时间范围。只能恢复查询，不能沿用历史任务执行操作。');
  const eligible=candidates.filter(t=>task.turn && t.turn && t.turn<task.turn && task.owner===t.owner &&
    task.conversationId && task.conversationId===t.conversationId && t.deviceCode===task.deviceCode &&
    (spec.turn?t.turn===spec.turn:!t.context?.restoredRead));
  // Never fall back to an older task if the latest matching attempt lacks evidence.
  const ordered=eligible.sort((a,b)=>b.turn!-a.turn!);
  const matches=(spec.latest?ordered.slice(0,1):ordered).flatMap(t=>{
    const route=restore(t,spec);
    return route?[{kind:'read' as const,route,turn:t.turn!}]:[];
  });
  if (matches.length>1 && !spec.latest) return clarify('有多份匹配的任务，请指定第几轮，例如“回到第'+matches[0].turn+'轮重新查”。');
  return matches[0]??clarify('没有找到可以核实的完整只读任务，请说明设备、查询内容和时段。');
}

