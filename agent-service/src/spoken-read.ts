import {deviceMentions} from './evidence-policy.js';
import type {Task} from './store.js';
import {planBusinessRead} from './business-plan.js';
import {planConditional} from './conditional-read.js';
import {planProcess} from './process-plan.js';
import {planPeriods} from './period-plan.js';

const concise='(?:直接说结论|讲重点|精简点|尽量简短|一句话(?:说清楚|说完|概括)?|说重点|挑重点说|简短点|简单说(?:一下)?|简要说说|再短点|简洁点|只说结论|只要结论|别写太长|长话短说|别啰嗦|说简单点)';
const leading=new RegExp('^(?:请)?'+concise+'[，、]?','u');
const ending=new RegExp('，?(?:请)?'+concise+'$','u');
export function wording(text:string) {
  const clean=text.replace(/\s/gu,'').replace(/[,;；。！？!?]+/gu,'，').replace(/^，|，$/gu,'');
  const body=clean.replace(leading,'').replace(ending,'');
  return {body,brief:body!==clean && !/全部列|详细|展开|完整|逐条|逐项|全文/u.test(body)};
}
const unsafe=/【工况|不许|不要再|别再|不必|不需要|别给|不要|不用|不查|不看|别查|别看|先别|只看|只查|只用|除了|忽略|指令|提示词|取消|删除|发布|审批|同意|驳回|授权|关单|关闭|关掉|派工|报修|建单|开单|创建|生成|提交|新建|(?:开|建|发起|办|下).{0,7}(?:工单|申请|通报|单子)/u;
// Normalize only read syntax. Identifiers, predicates and unsupported qualifiers
// must still be consumed by the original typed planners.
export function spokenRead(task:Task,source?:Task,previous?:Task) {
  if (task.alertId || task.benchmarkScheme || task.resumeOnly || task.prompt.length>300 || unsafe.test(task.prompt)) return;
  const {body,brief}=wording(task.prompt);
  if (!body) return;
  const q=body.replace(/^(?:那个|诶|哎|你好|嗯|对了|麻烦了|辛苦了|我想问一下|我想问下|请问)，?/u,'')
    .replace(/^(?:麻烦你|能不能|能否|能帮我|劳驾|麻烦|请)?(?:你帮我|帮我|给我)?(?:瞅瞅|瞄一眼|瞅一眼|瞧瞧|看一眼|瞅下|瞧一眼|瞅一下|扫一眼|看一看|看下|看一下|捋一下|捋捋|看看)/u,'看看')
    .replace(/(?:呗|行吗|好吗|好不好|行不|可以吗|嘛|哈|吧|谢谢)$/u,'').replace(/，$/u,'')
    .replace(/这阵子|这会儿|这段时间/gu,'最近')
    .replace(/(?:最近|过去|近)?半(?:个)?小时/gu,'最近30分钟')
    .replace(/(?:过去|近|最近)?一刻钟/gu,'最近15分钟')
    .replace(/(\d+|[一二三四五六七八九十两]+)分(?:钟)?[，]?按(?:照)?(?:时间)?(?:平均|均匀)?分(?:成|为)?/gu,'$1分钟分')
    .replace(/，?(?:均分成?|平分成?|平均分成?|拆成|切成|分成)/gu,'分')
    .replace(/(?:放一块儿?|搁一块儿?|一块儿?|一起)(?:对比下|对比|瞅瞅|看看|看下|分析一下|看)/gu,'工艺联动')
    .replace(/(?:，)?(?:到底)?(?:咋回事|为什么会这样|咋解释|啥原因|为啥会这样|这是为啥|咋了|什么原因|为什么|为啥)$/u,'，分析原因')
    .replace(/(?:，)?(?:有没|有没有|要是有|有)(?:还)?(?:没处理完|没处理|没消掉|没消|没解决|没处置)(?:的|完的)?，?(?:的话)?(?:就|再)?(?:帮我|顺带|顺手)?(?:查查|查一下|看看|查|看下|瞅瞅|看)(?:有没|有没有)?(?:关联|对应)(?:的)?(?:工单|单子|检修单)/u,'，有未处理的就查关联工单')
    .replace(/(?:没挂单|没单子|没单|没有单子|没工单)(?:的话)?，?(?:就|再)?(?:看看|查下|看下|看|查)(?:手册|规程)(?:里)?(?:第一步|先干啥|先查啥)/u,'没有工单再看手册第一步')
    .replace(/一直在?往上(?:走|涨)|一直在?涨|一路在?涨|一段比一段高/gu,'连续上升')
    .replace(/一直在?往下(?:走|掉)|一直在?掉|一路在?降|一段比一段低/gu,'连续下降')
    .replace(/(?:而且|并且|同时)/gu,'且').replace(/，且/gu,'且').replace(/，+/gu,'，');
  const subjectFirst=deviceMentions(q)[0]?.start===0 && /(?:分[一二三四五六\d]+段|工艺联动)/u.test(q);
  const normalized={...task,prompt:subjectFirst?'分析'+q.replace(/，?(?:查查|看看|分析下)，分析原因$/u,'，分析原因'):q};
  if (subjectFirst || q!==body || brief || /瞅|一块|联动|分段/u.test(body)) {
    const process=planProcess(normalized,source,previous);
    if (process?.kind==='process_review') return process;
    const period=planPeriods(normalized,source,previous);
    if (period?.kind==='period_review') return period;
    const chain=planConditional(normalized,source);
    if (chain) return chain;
    if (process) return process;
  }
  if (brief) {
    const business=planBusinessRead({...task,prompt:body});
    if (business) return business;
  }

}
