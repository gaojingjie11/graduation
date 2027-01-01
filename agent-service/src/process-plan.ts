import {adjacentAnalysis} from './business-context.js';
import {deviceMentions,processPeers} from './evidence-policy.js';
import {metric,resolvePeriods,type Period} from './period-plan.js';
import {parseCount} from './alarm-answer.js';
import {semanticWindow} from './semantic-routing.js';
import type {ConditionalRead} from './conditional-read.js';
import type {Task} from './store.js';

export type Channel={code:string;key:string};
export type Check='rise'|'fall'|'breach'|'everyRise'|'everyFall'|'everyBreach';
type MeanLimit={test:'mean';scope:'first'|'last'|'all';comparison:'gt'|'lt'|'ge'|'le';value:number;unit?:string};
export type Expression=((MeanLimit|{test:Check})&Channel)|{op:'and'|'or';terms:Expression[]};
type Dependency=Pick<ConditionalRead,'orders'|'manual'|'filter'> & {code:string;stages:Expression[]};
export type ProcessPlan={kind:'process_review';channels:Channel[];range:string;explain:boolean;
  condition?:Dependency;follow?:true;selectedId?:string};
const defaults:Record<string,string[]>={
  RHF:['temperature','pressure'],IDF:['rpm','current'],RLT:['speed','current'],RM:['current','force'],
  FM:['speed','current'],HPP:['pressure','flow'],HYD:['pressure','temperature'],CLP:['flow','pressure'],
};
const split=/以及|[和与、跟，]/u;
const rolling=/(?:最近|近|过去)(\d{1,4})(分钟|小时|天)(?:[，按]*分(?:成|为)?(\d+)(?:个)?(?:时段|段)(?:来看|看)?)?/u;
const blocks=/(?:最近|近|过去)(\d+)个(?:连续的?)?(\d+)(分钟|小时)/u;
const days=/(?:昨天|今天|前天|\d{4}-\d\d-\d\d)(?:[，、和与](?:昨天|今天|前天|\d{4}-\d\d-\d\d)){2,5}/u;
const intervals=/\d{4}-\d\d-\d\d\d{2}:\d{2}(?:至|到|[-~～])\d{2}:\d{2}(?:[，、和与](?:\d{4}-\d\d-\d\d)?\d{2}:\d{2}(?:至|到|[-~～])\d{2}:\d{2}){2,5}/u;
const pair=/(?:最近|近|过去)\d+(?:分钟|小时)[和与、跟](?:之前|此前|前)\d+(?:分钟|小时)|(?:昨天|今天|前天|\d{4}-\d\d-\d\d)[和与、](?:昨天|今天|前天|\d{4}-\d\d-\d\d)/u;
const minutes=(n:string,unit:string)=>Number(n)*(unit==='天'?1440:unit==='小时'?60:1);
function findRange(q:string) {
  return intervals.exec(q)?.[0]??days.exec(q)?.[0]??blocks.exec(q)?.[0]??pair.exec(q)?.[0]??rolling.exec(q)?.[0];
}
const iso=(ms:number)=>new Date(ms).toISOString();
export function processWindows(range:string,end:string,now=Date.now()):Period[]|undefined {
  if (intervals.exec(range)?.[0]===range) {
    const list=range.split(split);
    const date=list[0].slice(0,10);
    const result:Period[]=[];
    for (const part of list) {
      const d=part.includes('-') && /^\d{4}-/u.test(part)?part.slice(0,10):date;
      const times=part.startsWith(d)?part.slice(10):part;
      const [a,b]=times.split(/至|到|[-~～]/u);
      const parse=(v:string)=>Date.parse(d+'T'+v+':00+08:00');
      const from=parse(a),to=parse(b);
      if (!(from<to) || iso(from+28800000).slice(0,10)!==d || b.startsWith('24:')) return;
      result.push({from:iso(from),to:iso(to)});
    }
    result.sort((a,b)=>a.from.localeCompare(b.from));
    for (let i=1;i<result.length;i++) {
      const prev=result[i-1],start=result[i].from;
      if (prev.to>start) return;
      if (prev.to===start) prev.to=iso(Date.parse(start)-1);
    }
    return result;
  }
  if (days.exec(range)?.[0]===range) {
    const dates=range.split(split).map(d=>semanticWindow(d,Date.parse(end),now));
    if (!dates.every((w):w is Period=>!!w) || new Set(dates.map(w=>w.from)).size!==dates.length) return;
    return dates.sort((a,b)=>a.from.localeCompare(b.from));
  }
  const periods=resolvePeriods(range,end,now);
  if (periods) return periods;
  const series=blocks.exec(range),r=rolling.exec(range);
  if (series?.[0]!==range && r?.[0]!==range) return;
  const n=series?Number(series[1]):Number(r![3]??(r![2]==='天'?r![1]:3));
  const duration=series?minutes(series[2],series[3]):minutes(r![1],r![2])/n;
  const last=Date.parse(end);
  if (!(n>=2 && n<=6 && Number.isInteger(duration) && duration>=1 && duration<=1440 && Number.isFinite(last))) return;
  return Array.from({length:n},(_,i)=>({from:iso(last-(n-i)*duration*60000),to:iso(last-(n-i-1)*duration*60000-(i===n-1?0:1))}));
}

// Topology comes from the same schematic used by single-incident diagnosis.
// A missing intermediate node cannot establish an indirect link.
export function connected(codes:string[]) {
  if (!codes.length) return false;
  const seen=new Set([codes[0]]);
  for (const code of seen) for (const peer of processPeers(code)) if (codes.includes(peer)) seen.add(peer);
  return codes.every(code=>seen.has(code));
}

function subjects(body:string) {
  const mentions=deviceMentions(body);
  if (!mentions.length || mentions[0].start!==0 || mentions.length>4) return;
  const channels:Channel[]=[];
  for (const [i,m] of mentions.entries()) {
    const raw=body.slice(m.end,mentions[i+1]?.start).replace(/^的/u,'').replace(/(?:以及|[和与、跟，])$/u,'');
    const keys=raw?raw.split(split).map(metric):defaults[m.code.split('-')[0]];
    if (!keys || !keys.length || keys.length>2 || channels.some(c=>c.code===m.code)) return;
    for (const key of keys) {
      if (!key || channels.some(c=>c.code===m.code && c.key===key)) return;
      channels.push({code:m.code,key});
    }
  }
  return channels;
}

const meanLimit=/^(首段|第一段|前段|末段|最后一段|后段|每段|各段)的?(.+?)(?:均值|平均值)(大于等于|小于等于|不低于|不高于|至少|至多|超过|高于|大于|低于|小于|>=|<=|≥|≤|>|<)(-?\d{1,7}(?:\.\d{1,3})?)(°C|℃|Pa|MPa|rpm|A|m³\/h|m\/s|kN)?$/u;
const predicate=/^(?:最后一段|末段|最后一段的)?(.+?)(?:均值|平均值)?(连续上升|逐段上升|持续上升|连续下降|逐段下降|持续下降|各段均越限|每段都越限|越限|超限|升高|上升|降低|下降)$/u;
export function parseExpression(raw:string,channels:Channel[]):Expression|undefined {
  const q=raw.replace(/并且|而且|同时满足/gu,'且').replace(/或者/gu,'或');
  let pos=0,leaves=0;
  function atom(depth:number):Expression|undefined {
    if (depth>5) return;
    if (q[pos]==='(') {
      pos++;
      const inner=group('or',depth+1);
      if (q[pos++]!==')') return;
      return inner;
    }
    const start=pos;
    while (pos<q.length && !/[且或()]/u.test(q[pos])) pos++;
    const token=q.slice(start,pos);
    const bound=meanLimit.exec(token),match=predicate.exec(token);
    if (++leaves>8 || !bound && !match) return;
    if (match && /^(?:末段|最后一段)/u.test(token) && !/^(?:越限|超限)$/u.test(match[2])) return;
    const subject=bound?.[2]??match![1];
    const name=deviceMentions(subject)[0];
    if (name && name.start!==0) return;
    const key=metric(subject.slice(name?.end??0).replace(/^的/u,''));
    const found=channels.filter(c=>(!name || c.code===name.code)&&c.key===key);
    if (found.length!==1) return;
    if (bound) {
      const [,scope,,cmp,num,unit]=bound;
      return {...found[0],test:'mean',scope:/首段|第一段|前段/u.test(scope)?'first':/每段|各段/u.test(scope)?'all':'last',
        comparison:/^(?:大于等于|不低于|至少|>=|≥)$/u.test(cmp)?'ge':/^(?:小于等于|不高于|至多|<=|≤)$/u.test(cmp)?'le':
          /^(?:超过|高于|大于|>)$/u.test(cmp)?'gt':'lt',value:Number(num),unit:unit==='℃'?'°C':unit};
    }
    const term=match![2];
    const test:Check=/越限|超限/u.test(term)?(/段/u.test(term)?'everyBreach':'breach'):
      /连续|逐段|持续/u.test(term)?(/升/u.test(term)?'everyRise':'everyFall'):/升/u.test(term)?'rise':'fall';
    return {...found[0],test};
  }
  function group(op:'and'|'or',depth:number):Expression|undefined {
    const terms:Expression[]=[];
    do {
      const item=op==='or'?group('and',depth):atom(depth);
      if (!item) return;
      terms.push(item);
      if (q[pos] !== (op==='or'?'或':'且')) break;
      pos++;
    } while(true);
    return terms.length===1?terms[0]:{op,terms};
  }
  const result=group('or',0);
  return pos===q.length?result:undefined;
}

function dependency(tail:string,channels:Channel[]):Dependency|undefined {
  const clause=/^(?:如果|若|要是)(.+?)，?(?:就|则|才|再)(?:查一下|查询|查看|查|看)(?:最后一段|末段|后段)?(.*?)(?:待处理|未处理|严重)?(?:告警|报警)(.*)$/u.exec(tail);
  if (!clause) return;
  const stages=clause[1].split(/，(?:再判断|如果|若|再看|再确认|再检查|满足后再判断)/u).map(x=>parseExpression(x,channels));
  if (stages.length>4 || !stages.every((s):s is Expression=>!!s)) return;
  const codes=[...new Set(channels.map(c=>c.code))];
  const device=clause[2].replace(/(?:的)?(?:最后一段|末段|后段)?的?$/u,'');
  const code=device?deviceMentions(device).find(m=>m.start===0&&m.end===device.length)?.code:codes.length===1?codes[0]:undefined;
  if (!code || !codes.includes(code)) return;
  const read=/^，?(?:(?:若|如果)?有(?:待处理|未处理|严重)?(?:的|告警|报警)?，?)?(?:再|就|并|则|然后)?(?:查|查一下|查看|看)(?:对应|关联)的?工单(.*)$/u.exec(clause[3]);
  const rest=read?read[1]:clause[3];
  const guide=/^，?(?:(?:如果|若)?(没|没有|无)(?:关联)?工单，?)?(?:再|就|则|并)?(?:查|看|查看|给出)(?:对应的?)?(?:手册|规程)(?:的)?(?:第一步)?$/u.exec(rest);
  if (rest && !guide || guide?.[1] && !read) return;
  const pending=/待处理|未处理/u.test(tail),critical=/严重/u.test(tail);
  if (critical && pending) return;
  return {code,stages,filter:pending?'pending':critical?'critical':'any',orders:!!read,manual:guide?.[1]?'unlinked':guide?'always':'none'};
}

const clarify=(message:string)=>({kind:'clarify_reference' as const,message});
const question=/^(?:请|麻烦)?(?:帮我)?(?:联动分析|综合分析|分析一下|分析|对比|比较|查一下|看看|核查)/u;
const explanation=/^(?:再|并|请)?(?:分析|解释|说说|给出)(?:一下)?(?:可能的?)?(?:原因|变化|核查建议|排查建议|联动关系)$/u;
export function planProcess(task:Task,source?:Task,restatement?:Task):ProcessPlan|ReturnType<typeof clarify>|undefined {
  if (task.benchmarkScheme || task.resumeOnly || task.alertId || task.prompt.length>320 || /【工况|只用|不要|不查|建单|创建|开单|发布|提交|关闭|删除|审批|派工|执行|建.*工单/u.test(task.prompt)) return;
  const q=task.prompt.replace(/\s/gu,'').replace(/[。！？!?]+$/u,'').replace(/[,；;]/gu,'，').replace(/（/gu,'(').replace(/）/gu,')')
    .replace(/(?<!第)([一二三四五六两十]{1,3})(?:个)?(分钟|小时|天|段|个|时段)/gu,(_,n,unit)=>String(parseCount(n))+unit);
  // Reuse the two-period reader's metrics for aggregate and nested follow-ups.
  const pairPlan=source?.execution?.route==='period_review'?source.execution.period:undefined;
  const promote=pairPlan && /^(?:如果|若|要是).*(?:均值|平均|每段|逐段|连续|再判断|[()])/u.test(q);
  const prior=promote ? {channels:pairPlan.metrics.map(key=>({code:pairPlan.code,key})),range:pairPlan.range,explain:false}
    :source?.execution?.processPlan;
  const range=findRange(q);
  const multi=range && (intervals.test(range)||days.test(range)||blocks.test(range)||rolling.test(range) &&
    (/分(?:成|为)?\d+/u.test(range)||/\d+天$/u.test(range) && Number(rolling.exec(range)?.[1])>=3));
  const reusable=source && prior && task.conversationId && task.conversationId===source.conversationId &&
    task.owner===source.owner && adjacentAnalysis(task,source,restatement) && source.status==='completed' &&
    source.deviceCode===task.deviceCode && !source.execution?.answerReview?.flags.length &&
    (source.execution?.route==='process_review'||!!promote) && source.execution?.deliveries?.some(d=>d.goal==='history' && d.state==='verified' &&
      source.evidence.some(e=>e.actor==='data' && e.id===d.ref && e.tool==='query_metric_history'));
  if (reusable) {
    const follow=q.replace(/^(?:那|改看|换成|改成|再看)/u,'').replace(/呢$/u,'');
    if (explanation.test(follow) || /^(?:为什么|为啥|怎么解释)$/u.test(follow)) {
      return {kind:'process_review',channels:prior.channels,range:prior.range,explain:true,follow:true};
    }
    if (range===follow && range) {
      const previousCount=source.execution?.processReview?.windows.length;
      const bare=rolling.exec(range);
      const next=bare?.[0]===range && !bare[3] && bare[2]!=='天' && previousCount?range+'分'+previousCount+'段':range;
      return {...prior,range:next,kind:'process_review',follow:true};
    }
    const resplit=/^(?:再|改为|改成)?分(?:成|为)?(\d+)(?:个)?(?:时段|段)$/u.exec(follow);
    if (resplit && rolling.exec(prior.range)?.[0]===prior.range) {
      return {...prior,range:prior.range.replace(/，?分(?:为|成)?\d+(?:个)?(?:时段|段)(?:来看|看)?$/u,'')+'分'+resplit[1]+'段',kind:'process_review',follow:true};
    }
    if (/^(?:如果|若|要是)/u.test(q)) {
      const condition=dependency(q,prior.channels);
      return condition?{kind:'process_review',channels:prior.channels,range:prior.range,explain:false,condition,follow:true}:
        clarify('请说明每个判断对应的设备和指标，并指定满足条件后查哪台设备的告警。');
    }
    if (/^(?:换成|改看|那)/u.test(q) && deviceMentions(follow).length) {
      const channels=subjects(follow);
      if (channels) return {kind:'process_review',channels,range:prior.range,explain:prior.explain,follow:true};
    }
  }
  if (!range || !question.test(q) && !(multi && question.test(q.replace(range,'').replace(/^，/u,'')))) return;
  const extra=q.split('，').at(-1)??'';
  const wantsReason=explanation.test(extra);
  const main=wantsReason?q.slice(0,-extra.length-1):q;
  const clean=main.replace(range,'').replace(/^，/u,'').replace(question,'').replace(/^，?的?/u,'').replace(/，+/gu,'，');
  const at=clean.search(/(?:如果|若|要是)/u);
  const base=at<0?clean:clean.slice(0,at);
  const body=base.replace(/(?:的)?(?:工艺联动|联动情况|变化趋势|变化情况|趋势|变化|均值)?，?$/u,'');
  const nestedPair=pair.test(range) && at>=0 && /[()]|再判断|每段|连续|逐段|均值(?:超过|高于|低于|大于|小于|不|[<>])/u.test(clean.slice(at));
  if (!multi && !nestedPair && (deviceMentions(body).length<2 || !pair.test(range) && !/联动|分段/u.test(q))) return;
  const channels=subjects(body);
  if (!channels) {
    if (multi && /分(?:成|为)?\d+(?:个)?(?:时段|段)|工艺联动/u.test(q) && deviceMentions(body).length)
      return clarify('请列出最多四台设备，每台指定一到两个指标，或直接使用设备默认指标。');
    return;
  }
  const condition=at<0?undefined:dependency(clean.slice(at),channels);
  if (at>=0 && !condition) return clarify('请明确每个条件的设备、指标和要查告警的目标设备，暂不执行后续查询。');
  return {kind:'process_review',channels,range,explain:wantsReason||/分析|联动/u.test(main),condition};
}
