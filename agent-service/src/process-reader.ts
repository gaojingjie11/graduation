import {crossingOrder,exceptionLine} from './condition-facts.js';
import type {Device} from './industrial.js';
import {TaskAccessError} from './task-access.js';
import type {TurnTarget} from './turn-delivery.js';
import type {FeedOutcome} from './feed-reads.js';
import {runConditional,type Branch} from './conditional-read.js';
import {reviewInterpretation} from './reading-interpretation.js';
export {processInterpretation} from './reading-interpretation.js';
import {usable,evaluate,type Reading,type Decision,type ReviewTrace} from './period-reader.js';
import {connected,processWindows,type Channel,type Expression,type ProcessPlan} from './process-plan.js';
import {processPeers} from './evidence-policy.js';
import type {Period} from './period-plan.js';

type Series=(Reading|undefined)[];
type Section={target:TurnTarget;text:string;outcome:FeedOutcome};
export type ProcessTrace=ReviewTrace & {stages:Decision[];linked:boolean;windows:Period[]};
type Tools=Parameters<typeof runConditional>[2] & {
  batch(code:string,metrics:string[],windows:Period[]):Promise<unknown>;
  explain(input:unknown,repair:boolean):Promise<string>;
  repair():boolean;
};
const id=(c:Channel)=>c.code+'/'+c.key;
const full=(rows:Series):rows is Reading[]=>rows.length>=2 && rows.every(row=>!!row && !!row.sampleMinutes &&
  row.sampleMinutes===rows[0]?.sampleMinutes && row.unit===rows[0]?.unit);
const names:Record<string,string>={rpm:'转速',temperature:'温度',current:'电流',pressure:'压力',speed:'速度',force:'轧制力',flow:'流量'};
const combine=(op:'and'|'or',tests:Decision[]):Decision=>{
  const decisive=op==='and'?'no_match':'matched';
  return tests.includes(decisive)?decisive:tests.includes('unknown')?'unknown':tests[0]??'unknown';
};

export function judge(expression:Expression,series:Map<string,Series>,reasons=new Set<string>()):Decision {
  if ('op' in expression) return combine(expression.op,expression.terms.map(t=>judge(t,series,reasons)));
  const rows=series.get(id(expression));
  if (!rows?.length) return 'unknown';
  const {key,test}=expression;
  if (test==='mean') {
    const {scope,comparison,value,unit}=expression;
    const samples=scope==='all'?rows:scope==='last'?rows.slice(-1):rows.slice(0,1);
    const decisions=samples.map((row):Decision=>{
      if (!row) return 'unknown';
      if (unit && row.unit!==unit) {
        reasons.add(expression.code+' '+names[key]+'的单位为 '+row.unit+'，条件使用了 '+unit);
        return 'unknown';
      }
      const n=row.average;
      const hit=comparison==='gt'?n>value:comparison==='ge'?n>=value:comparison==='lt'?n<value:n<=value;
      return hit?'matched':'no_match';
    });
    return combine('and',decisions);
  }
  if (test==='breach'||test==='everyBreach') {
    const checks=(test==='breach'?rows.slice(-1):rows).map(late=>evaluate({
      tests:[{metric:key,test:'breach'}],join:'and',filter:'any',orders:false,manual:'none',
    },new Map([[key,{late}]])).decision);
    const decision=combine('and',checks);
    if (decision==='unknown') reasons.add(expression.code+' '+names[key]+' 缺少有效的采样或越限阈值');
    return decision;
  }
  if (!full(rows)) return 'unknown';
  const sign=test==='rise'||test==='everyRise'?1:-1;
  const hit=test==='rise'||test==='fall' ? sign*(rows.at(-1)!.average-rows[0].average)>0 :
    rows.slice(1).every((r,i)=>sign*(r.average-rows[i].average)>0);
  return hit?'matched':'no_match';
}

// Compare directions only, never subtract physical quantities from different metrics.
function compareLink(left:Channel,right:Channel,series:Map<string,Series>) {
  const a=series.get(id(left))!,b=series.get(id(right))!;
  const label=left.code+' '+names[left.key]+' ↔ '+right.code+' '+names[right.key];
  if (!full(a) || !full(b) || a.length!==b.length) return label+' 缺少可比时段。';
  let same=0,opposite=0,flat=0;
  for (let i=1;i<a.length;i++) {
    const sign=Math.sign(a[i].average-a[i-1].average)*Math.sign(b[i].average-b[i-1].average);
    if (sign>0) same++;
    else if (sign<0) opposite++;
    else flat++;
  }
  return label+' '+[same && same+' 次同向',opposite && opposite+' 次反向',flat && flat+' 次至少一项持平'].filter(Boolean).join('、')+'。';
}

function change(rows:Reading[],compact:boolean) {
  const diffs=rows.slice(1).map((row,i)=>row.average-rows[i].average);
  const direction=diffs.every(d=>d>0)?'逐段上升':diffs.every(d=>d<0)?'逐段下降':
    diffs.every(d=>d===0)?'持平':diffs.every(d=>d>=0)?'总体上升':diffs.every(d=>d<=0)?'总体下降':'有波动';
  // The neighboring channels already display both endpoints and the unit.
  // Keep the direction but avoid narrating every difference twice.
  if (compact) return direction;
  const net=Number((rows.at(-1)!.average-rows[0].average).toFixed(3));
  return direction+(direction==='持平'?'':'，首尾差 '+(net>0?'+':'')+net+' '+rows[0].unit);
}
const local=(ms:number)=>new Date(ms+28800000).toISOString().slice(0,16).replace('T',' ');
function labels(windows:Period[]) {
  const parts=windows.map(({from,to})=>{
    const a=Date.parse(from),b=Date.parse(to);
    if (b-a===86399999 && local(a).endsWith('00:00')) return local(a).slice(0,10);
    const start=local(a),end=local(b);
    const until=b%60000===59999?end+':59':end;
    return start+'–'+(start.slice(0,10)===until.slice(0,10)?until.slice(11):until);
  });
  return '时段（UTC+8）'+parts.map((part,i)=>i && part.slice(0,10)===parts[i-1].slice(0,10) && part.length>10?part.slice(11):part).join(' / ');
}

export async function readProcess(plan:ProcessPlan,catalog:{devices:Device[];end:string},tools:Tools) {
  const sections:Section[]=[],branches:Branch[]=[];
  const windows=processWindows(plan.range,catalog.end)??[];
  const codes=[...new Set(plan.channels.map(c=>c.code))];
  const trace:ProcessTrace={windows,stages:[],linked:connected(codes)};
  if (!windows.length || windows.length*plan.channels.length>24 || codes.length>4) {
    return {sections,branches,trace,text:'请指定 2 至 6 个不重叠的时段，每段最多一天，指标数与时段数的乘积不超过 24。',outcome:'clarification' as const};
  }
  const series=new Map<string,Series>();
  const exceptions:string[]=[];
  const lines:string[]=[],facts:unknown[]=[];
  const primary=new Map<string,Channel>();
  for (const code of codes) {
    const device=catalog.devices.find(d=>d.code===code);
    const channels=plan.channels.filter(c=>c.code===code);
    const allowed=device?.permissions?.includes('telemetry.read');
    const keys=channels.map(c=>c.key).filter(key=>device?.metrics.some(m=>m.key===key));
    let items:Reading[]=[];
    if (allowed && keys.length) {
      tools.signal.throwIfAborted();
      await tools.verify();
      try {
        const data=await tools.batch(code,keys,windows) as {items?:Reading[]}|undefined;
        if (Array.isArray(data?.items)) items=data.items;
      } catch(error) {
        tools.signal.throwIfAborted();
        if (error instanceof TaskAccessError) throw error;
      }
      await tools.verify();
      tools.signal.throwIfAborted();
    }
    const denied=code+' 无采样读取权限。';
    if (!allowed) lines.push(denied);
    for (const channel of channels) {
      const {key}=channel;
      const spec=device?.metrics.find(s=>s.key===key);
      const cells:string[]=[],rows:Series=[];
      for (const window of windows) {
        const target:TurnTarget={goal:'history',deviceCode:code,metric:key,window,statistic:'series',position:rows.length};
        const valid=items.filter(r=>r.deviceCode===code && r.metric===key &&
          r.coverage?.requestedFrom===window.from && r.coverage.requestedTo===window.to);
        const row=valid.length===1?valid[0]:undefined;
        const ok=!!allowed && !!spec && usable(row,window,spec.unit);
        const ref=row?.evidenceId?' ['+row.evidenceId+']':'';
        const cell=ok?row.average+ref:!spec?'无该指标':row?.kind==='no_samples'?'无采样'+ref:
          row?.coverage?.missingMinutes?'缺测 '+Number(row.coverage.missingMinutes.toFixed(2))+' 分钟'+ref:'不可核实'+ref;
        cells.push(cell);
        rows.push(ok?row:undefined);
        sections.push({target,outcome:!allowed?'denied':ok?'complete':'partial',text:allowed?cell:denied});
      }
      series.set(id(channel),rows);
      if (!allowed) continue;
      const title=code+' '+(spec?.name??names[key]);
      const suffix=full(rows)?change(rows,codes.length>1):'无法比较全程';
      lines.push(title+(spec?'（'+spec.unit+'）':'')+' '+cells.join(' → ')+'。'+suffix+'。');
      const latest=rows.at(-1);
      const alert=latest && exceptionLine(latest);
      if (alert) exceptions.push((spec?.name??names[key])+' '+alert);
      if (full(rows)) {
        if (!primary.has(code)) primary.set(code,channel);
        facts.push({code,device:device?.type,metric:spec?.name,unit:spec?.unit,means:rows.map(r=>r.average)});
      }
    }
  }
  const complete=sections.every(s=>s.outcome==='complete') && facts.length===plan.channels.length;
  let outcome:FeedOutcome=complete?'complete':sections.every(s=>s.outcome==='denied')?'denied':'partial';
  const text:string[]=[];
  if (outcome!=='denied') text.push(labels(windows));
  text.push(lines.join('\n'));
  if (exceptions.length) text.push(exceptions.join('\n'));
  if (codes.length>1 && outcome!=='denied') {
    if (!trace.linked) outcome='partial';
    if (!complete) text.push('部分设备或时段数据不足，无法判断整体联动。');
    else if (!trace.linked) text.push('所选设备未形成连续工艺路径，仅分别对比。');
    else {
      const order=crossingOrder([...series.values()]);
      if (order) text.push(order);
      const comparisons=codes.flatMap((left,i)=>codes.slice(i+1).filter(right=>processPeers(left).includes(right))
        .map(right=>compareLink(primary.get(left)!,primary.get(right)!,series)));
      text.push('相邻时段均值变化\n'+comparisons.join('\n')+'\n不能据此判断因果关系。');
    }
  }
  if (plan.condition) {
    const {stages,code,orders,filter,manual}=plan.condition;
    const reasons=new Set<string>();
    if (trace.linked && primary.size===codes.length) for (const stage of stages) {
      reasons.clear();
      const decision=judge(stage,series,reasons);
      trace.stages.push(decision);
      if (decision!=='matched') break;
    }
    trace.decision=trace.stages.at(-1)??'unknown';
    if (trace.decision==='matched') {
      const follow=await runConditional({kind:'conditional_read',devices:[code],orders,filter,manual,selectedId:plan.selectedId},
        catalog,tools,windows.at(-1),'末段');
      branches.push(...follow.branches);
      sections.push(...follow.sections);
      text.push('条件满足。'+follow.text);
      if (follow.outcome!=='complete') outcome=follow.outcome==='clarification'?'clarification':'partial';
    } else if (outcome!=='denied') {
      if (trace.decision==='unknown') outcome='partial';
      const stage=stages.length>1 && trace.stages.length?'第 '+trace.stages.length+' 层':'';
      const reason=reasons.size?'。'+[...reasons].slice(0,2).join('。'):'';
      text.push(stage+(trace.decision==='unknown'?'条件无法判定'+reason+'，未继续查询。':'条件未满足，未继续查询。'));
    }
  }
  if (plan.explain && outcome!=='denied' && outcome!=='clarification') {
    if (!complete || !trace.linked) trace.explanation='insufficient';
    else {
      const input={channels:facts,links:codes.flatMap((code,i)=>codes.slice(i+1).filter(peer=>processPeers(code).includes(peer)).map(peer=>[code,peer]))};
      const note=await reviewInterpretation(input,codes,tools,trace);
      if (!note) outcome='partial';
      const guidance=note && codes.length>1 ? note.split('。')[1] : undefined;
      text.push(guidance?'核查建议\n'+guidance+'。':note?'待验证的假设与核查建议\n'+note:'原因假设未通过核验，保留以上观测。');
    }
  }
  return {sections,trace,branches,outcome,text:text.join('\n\n')};
}
