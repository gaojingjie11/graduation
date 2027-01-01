import {adjacentAnalysis} from './business-context.js';
import {parseCount} from './alarm-answer.js';
import {deviceMentions} from './evidence-policy.js';
import {semanticWindow} from './semantic-routing.js';
import type {Task} from './store.js';
import type {ConditionalRead} from './conditional-read.js';

export type Period={from:string;to:string};
type Criterion={metric:string;test:'breach'|'rise'|'fall'};
export type Dependency={
  tests:Criterion[];join:'and'|'or';filter:ConditionalRead['filter'];orders:boolean;manual:ConditionalRead['manual'];
};
export type PeriodPlan={
  kind:'period_review';code:string;metrics:string[];range:string;explain:boolean;condition?:Dependency;follow?:true;selectedId?:string;
};

const labels:Record<string,string>={
  转速:'rpm',风机转速:'rpm',电流:'current',主电机电流:'current',电机电流:'current',温度:'temperature',炉温:'temperature',
  均热段温度:'temperature',液压油温:'temperature',油温:'temperature',压力:'pressure',静压:'pressure',烟道静压:'pressure',
  出口压力:'pressure',系统油压:'pressure',油压:'pressure',流量:'flow',除鳞流量:'flow',供水流量:'flow',轧制力:'force',
  速度:'speed',带钢速度:'speed',输送速度:'speed',
};
export const metric=(text:string)=>Object.hasOwn(labels,text)?labels[text]:undefined;
const rolling=/(?:最近|近|过去)(\d{1,3})(分钟|小时)(?:和|与|对比|相比|、|跟)(?:之前|此前|前)(\d{1,3})(分钟|小时)/u;
const fixed=/(\d{4}-\d{2}-\d{2})(\d{2}:\d{2})(?:至|到|[-~～])(\d{2}:\d{2})(?:和|与|、|对比)(\d{4}-\d{2}-\d{2})?(\d{2}:\d{2})(?:至|到|[-~～])(\d{2}:\d{2})/u;
const calendar=/(昨天|今天|前天|昨日|今日|\d{4}-\d{2}-\d{2})(?:和|与|、|对比)(昨天|今天|前天|昨日|今日|\d{4}-\d{2}-\d{2})/u;
const rangeIn=(q:string)=>fixed.exec(q)?.[0] ?? rolling.exec(q)?.[0] ?? calendar.exec(q)?.[0];
const dateTime=(d:string,time:string)=>{
  const ms=Date.parse(d+'T'+time+':00+08:00');
  return Number.isFinite(ms) && new Date(ms+28800000).toISOString().slice(0,16)===d+'T'+time?ms:NaN;
};

// Windows are always chronological. Shared boundary samples belong only to
// the later window. Relative minutes are anchored to the replay catalogue.
export function resolvePeriods(input:string,end:string,now=Date.now()):[Period,Period]|undefined {
  const fixedPair=fixed.exec(input),last=Date.parse(end),roll=rolling.exec(input),dates=calendar.exec(input);
  let a:number,b:number,c:number,d:number;
  if (fixedPair?.[0]===input) {
    const [,date,start,stop,date2,second,finish]=fixedPair;
    a=dateTime(date,start);b=dateTime(date,stop);c=dateTime(date2||date,second);d=dateTime(date2||date,finish);
  } else if (roll?.[0]===input) {
    const length=Number(roll[1])*(roll[2]==='小时'?60:1);
    const prior=Number(roll[3])*(roll[4]==='小时'?60:1);
    if (length!==prior || length<1 || length>24*60) return;
    d=last;c=d-length*60000;b=c;a=b-prior*60000;
  } else if (dates?.[0]===input) {
    const left=semanticWindow(dates[1],last,now),right=semanticWindow(dates[2],last,now);
    if (!left||!right) return;
    a=Date.parse(left.from);b=Date.parse(left.to);c=Date.parse(right.from);d=Date.parse(right.to);
  } else return;
  if (a>c) [a,b,c,d]=[c,d,a,b];
  if (!(a<b && b<=c && c<d)) return;
  const iso=(ms:number)=>new Date(ms).toISOString();
  return [{from:iso(a),to:iso(b===c?b-1:b)},{from:iso(c),to:iso(d)}];
}

function dependency(q:string,metrics:string[]):Dependency|undefined {
  const match=/^(?:如果|若|要是)(.+?)，?(?:则|就|再|才)(?:查|看|查询|查看)(?:一下)?(?:同期|后段|后一个时段|该时段)?的?(待处理|未处理|严重)?(?:告警|报警)(.*)$/u.exec(q);
  if (!match) return;
  const [,expression,status,tail]=match;
  const predicates=expression.split(/(?:并且|而且|且|或者|或|，若|，如果)/u);
  if (predicates.length>2) return;
  const tests:Criterion[]=[];
  for (const p of predicates) {
    const part=/^(?:后段|后一段|后一个时段|第二段)?(.+?)(?:均值|平均值)?(?:也|有|出现)?(越限|超限|升高|升了|上升|降低|下降|下降了|变低)$/u.exec(p);
    const key=part && metric(part[1]);
    if (!part || !key || !metrics.includes(key)) return;
    const test=/越限|超限/u.test(part[2])?'breach':/升/u.test(part[2])?'rise':'fall';
    tests.push({metric:key,test});
  }
  const read=/^，?(?:(?:如果|若)?有(待处理|未处理|严重)?(?:的|告警|报警)?(?:就|再|则)?)?(?:再|并|然后|继续)?(?:查|看|查一下|查看)(?:对应|关联)的?(?:检修)?工单(.*)$/u.exec(tail);
  const filter=(v?:string)=>v==='严重'?'critical':v?'pending':'any';
  if (read?.[1] && status && filter(read[1])!==filter(status)) return;
  const rest=read?read[2]:tail;
  const guide=/^，?(?:(?:如果|若)?(没有|没|无)(?:关联)?工单，?)?(?:再|就|则|并|然后)?(?:看|查|查看|给出)(?:现场)?(?:手册|规程)(?:的)?(?:第一步)?$/u.exec(rest);
  if ((rest && !guide) || (guide?.[1] && !read)) return;
  return {tests,join:/或/u.test(expression)?'or':'and',filter:filter(status||read?.[1]),
    orders:!!read,manual:guide?.[1]?'unlinked':guide?'always':'none'};
}

const explanation=/^(?:再|并|顺便|帮我|请)?(?:分析|解释|判断|说说|给出|看看)(?:一下)?(?:变化|变化原因|原因|可能原因|可能的原因|怎么回事|排查建议|核查建议|先查什么|原因和建议|原因和核查建议)$/u;
const split=/以及|[和与、及跟]/u;
const normalize=(s:string)=>s.replace(/^(?:那|换成|改成|改看|再看|换到)/u,'').replace(/呢$/u,'');
const clarify=(message:string)=>({kind:'clarify_reference' as const,message});

export function planPeriods(task:Task,source?:Task,restatement?:Task):PeriodPlan|ReturnType<typeof clarify>|undefined {
  if (task.benchmarkScheme || task.resumeOnly || task.alertId || task.prompt.length>240 || /【工况|只用|只根据|不查|不用查|不要|建单|创建|开单|发布|提交|关闭|生成工单/u.test(task.prompt)) return;
  const q=task.prompt.replace(/\s/gu,'').replace(/[。！？!?]+$/u,'').replace(/[,；;]/gu,'，')
    .replace(/([一二三四五六七八九两十]{1,3})(?:个)?(分钟|小时)/gu,(_,n,unit)=>String(parseCount(n))+unit)
    .replace(/半小时/gu,'30分钟').replace(/(\d+)个小时/gu,'$1小时')
    .replace(/([0-9]+(?:分钟|小时))(?:和|跟|与|对比|、)上一个同等时段/u,'$1和前$1');
  const prior=source?.execution?.period;
  const [main,...tail]=q.split('，');
  const range=rangeIn(main);
  const mentions=deviceMentions(main);
  if (mentions.length>1) return;
  const previous=source && source.owner===task.owner && !!task.conversationId && source.conversationId===task.conversationId &&
    adjacentAnalysis(task,source,restatement) && source.status==='completed' && source.deviceCode===task.deviceCode &&
    !source.proposals?.length && !source.context?.ordinary && source.execution?.route==='period_review' && prior && !source.execution.answerReview?.flags.length &&
    source.execution.deliveries?.some(d=>d.state==='verified' && d.goal==='history' && d.deviceCode===prior.code &&
      prior.metrics.includes(d.metric??'') && source.evidence.some(e=>{
        const data=e.data as {deviceCode?:string;metric?:string;coverage?:{requestedFrom:string;requestedTo:string}};
        return e.actor==='data' && e.id===d.ref && e.tool==='query_metric_history' && d.window &&
          data?.deviceCode===d.deviceCode && data.metric===d.metric &&
          data.coverage?.requestedFrom===d.window.from && data.coverage?.requestedTo===d.window.to;
      }));
  const follow=normalize(main);
  if (previous) {
    const extra=dependency(q,prior.metrics);
    if (extra) return {kind:'period_review',code:prior.code,metrics:prior.metrics,range:prior.range,
      explain:false,condition:extra,follow:true};
    if (tail.length && range===follow && tail.length===1 && explanation.test(tail[0])) {
      return {kind:'period_review',code:prior.code,metrics:prior.metrics,range,explain:true,follow:true};
    }
    if (!tail.length && (range && range===follow || mentions[0] && main.slice(mentions[0].start,mentions[0].end)===follow && main!==follow ||
        explanation.test(follow) || /^(?:为什么|为啥|怎么解释|先查什么|可能是什么原因)$/u.test(follow))) {
      return {kind:'period_review',code:mentions[0]?.code??prior.code,metrics:prior.metrics,range:range??prior.range,
        explain:range||mentions.length?prior.explain:true,condition:range||mentions.length?prior.condition:undefined,follow:true};
    }
  }
  if (!range || !mentions.length || !/比较|对比|分析|看看|查一下|对照/u.test(main)) return;
  const name=mentions[0];
  const remaining=(main.slice(0,name.start)+main.slice(name.end)).replace(range,'')
    .replace(/^(?:请|麻烦)?(?:帮我)?(?:分析一下|分析|看看|查一下|比较一下|比较|对比一下|对比|对照)/u,'')
    .replace(/^的+/u,'').replace(/的$/u,'').replace(/(?:的)?(?:均值变化|平均值变化|平均值|均值|变化情况|变化|对比)$/u,'');
  const raw=remaining.split(split);
  const metrics=raw.map(metric).filter((m):m is string=>!!m);
  if (metrics.length!==2 || raw.length!==2 || metrics[0]===metrics[1]) return;
  const explain=/分析/u.test(main) || !!tail.length && explanation.test(tail.at(-1)!);
  if (tail.length && explanation.test(tail.at(-1)!)) tail.pop();
  const condition=tail.length?dependency(tail.join('，'),metrics):undefined;
  if (tail.length && !condition) {
    if (/如果|要是|若/u.test(tail[0])) return clarify('请说明要判断哪个指标的越限或均值升降，以及满足后要查的告警、关联工单或手册。');
    return;
  }
  return {kind:'period_review',code:name.code,metrics,range,condition,explain};
}
