import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planPeriods,resolvePeriods,type PeriodPlan,type Dependency} from '../src/period-plan.js';
import {readPeriods,interpretation,evaluate} from '../src/period-reader.js';
import {planTurn} from '../src/operations-plan.js';
import type {Task} from '../src/store.js';
import type {Device} from '../src/industrial.js';
import {reviewSections} from '../src/answer-review.js';
import {checkDelivery} from '../src/turn-delivery.js';

const end='2026-11-08T04:45:00.000Z';
const task=(prompt:string)=>({prompt,owner:'maintainer',turn:3,conversationId:'case',deviceCode:'',evidence:[]} as Task);
const request='分析一号风机最近20分钟和前20分钟的转速和电机电流';
const trigger='如果后段转速越限且电流下降，就查同期告警，有未处理的就查关联工单，没有工单再看手册第一步';
const plan=planPeriods(task(request+'，'+trigger)) as PeriodPlan;

test('nested query consumes each condition, scopes both indicators and grants no proposal capability',()=>{
  const turn=planTurn(task(request+'，'+trigger),{history:[]},true);
  assert.equal(turn.route.kind,'period_review');
  assert.equal(turn.readOnly,true);
  assert.equal(turn.requestedAction,undefined);
  assert.deepEqual(plan.condition,{tests:[{metric:'rpm',test:'breach'},{metric:'current',test:'fall'}],
    join:'and',filter:'pending',orders:true,manual:'unlinked'});
  for (const prompt of [request+'，'+trigger+'并建单',request+'，如果温度上升就查告警',request+'，如果转速越限就查告警并自动指派',
    request+'，只分析周末白班',request+'，不要查电流',request+'，如果转速下降且电流升高或转速超限就查告警']) {
    assert.notEqual(planPeriods(task(prompt))?.kind,'period_review',prompt);
  }
});
test('calendar day boundaries, ordering and shared samples use UTC+8',()=>{
  const pair=resolvePeriods('最近20分钟和前20分钟',end)!;
  assert.equal(pair[0].to,'2026-11-08T04:24:59.999Z');
  assert.equal(Date.parse(pair[1].from)-Date.parse(pair[0].to),1);
  assert.equal(pair[1].to,end);
  const ordered=resolvePeriods('2026-11-0812:20至12:45和12:00至12:15',end)!;
  assert.equal(ordered[0].from,'2026-11-08T04:00:00.000Z');
  const days=resolvePeriods('昨天和前天',end,Date.parse(end))!;
  assert.equal(days[0].from,'2026-11-05T16:00:00.000Z');
  assert.equal(days[1].to,'2026-11-07T15:59:59.999Z');
  for (const bad of ['2026-11-0812:00至12:30与12:20至12:40','最近20分钟和前30分钟','最近0分钟和前0分钟',
    '2026-02-3012:00至12:15和12:20至12:45','2026-11-0812:00至25:00和12:20至12:45','昨天和昨天']) {
    assert.equal(resolvePeriods(bad,end),undefined,bad);
  }
});
test('the supported device pairs are mapped to platform keys',()=>{
  for (const [phrase,keys] of [['一号炉的炉温和烟道静压','temperature,pressure'],['精轧机的带钢速度和主电机电流','speed,current'],
    ['粗轧的主电机电流和轧制力','current,force'],['高压除鳞泵的出口压力和除鳞流量','pressure,flow'],
    ['液压站的系统油压与液压油温','pressure,temperature'],['供水泵的供水流量与出口压力','flow,pressure']]) {
    const result=planPeriods(task('比较昨天和前天'+phrase)) as PeriodPlan;
    assert.equal(result?.metrics.join(),keys,phrase);
  }
});
const code='IDF-01';
const catalog={end,devices:[{code,name:'引风机',type:'fan',area:'flue',permissions:['telemetry.read','alarms.read','workorder.read','knowledge.read'],
  metrics:[{key:'rpm',name:'风机转速',unit:'rpm',threshold:1060,direction:'below'},{key:'current',name:'电机电流',unit:'A'}]} as Device]};
const windows=resolvePeriods(plan.range,end)!;
const sample=(metric:string,i:number)=>{
  const r=metric==='rpm';
  const average=r?(i?950:1200):(i?12:18);
  return {kind:'history',metric,deviceCode:code,unit:r?'rpm':'A',average,minimum:average-1,maximum:average+1,
    sampleCount:4,sampleMinutes:5,...windows[i],coverage:{requestedFrom:windows[i].from,requestedTo:windows[i].to,missingMinutes:0,gapCount:0},
    ...(r?{threshold:1060,thresholdDirection:'below',breachCount:i?4:0}:{}),evidenceId:'E'+(2*i+(r?1:2))};
};
test('a missing input is unknown unless another test determines the conjunction or disjunction',()=>{
  const pairs=new Map([['rpm',{early:sample('rpm',0),late:sample('rpm',1)}]]);
  const condition=plan.condition!;
  assert.equal(evaluate(condition,pairs).decision,'unknown');
  assert.equal(evaluate({...condition,join:'or'},pairs).decision,'matched');
  const noBreach:Dependency={...condition,tests:[{metric:'rpm',test:'rise'},{metric:'current',test:'fall'}]};
  assert.equal(evaluate(noBreach,pairs).decision,'no_match');
  assert.equal(evaluate({...noBreach,join:'or'},pairs).decision,'unknown');
  const conflict=new Map([['rpm',{late:{...sample('rpm',1),breachCount:0}}]]);
  assert.equal(evaluate({...condition,join:'or'},conflict).decision,'unknown');
});
const hypothesis='{"hypothesis":"可能与引风机负荷变化有关","check":"核对运行模式和负荷记录"}';
function setup(){
  const events:string[]=[];
  const inputs:Parameters<typeof readPeriods>[2]={
    signal:new AbortController().signal,verify:async()=>{},repair:()=>true,
    samples:async(_d,m,w)=>{events.push('samples');return {items:m.map(k=>sample(k,Number(w.to===end)))};},
    alarms:async scope=>{events.push('alarm');assert.equal(scope.from,windows[1].from);
      return {...scope,stats:{totalCount:1},alerts:[{deviceCode:code,id:'a',metric:'rpm',occurredAt:end,title:'转速低',dispositionStatus:'investigating'}],evidenceId:'E5'};},
    orders:async()=>{events.push('orders');return {deviceCode:code,alertId:'a',records:[{id:'WO-1',deviceCode:code}],hasMore:false,evidenceId:'E6'};},
    manual:async()=>{events.push('manual');},explain:async()=>{events.push('explain');return hypothesis;},
  };
  return {events,inputs};
}
test('only the later period gates alarm → order → handbook, and the model cannot choose tools',async()=>{
  const {events,inputs}=setup();
  const result=await readPeriods(plan,catalog,inputs);
  assert.deepEqual(events,['samples','samples','alarm','orders','explain']);
  assert.deepEqual(result.branches.map(b=>b.reason),['matched','linked']);
  assert.equal(result.outcome,'complete');
  assert.equal(result.trace.explanation,'accepted');
  assert.match(result.text,/转速下降 250 rpm/);
});
test('redacted, discontinuous, foreign and shifted receipts cannot complete a dependent review',async()=>{
  for (const patch of [{redacted:true},{deviceCode:'RHF-01'},{coverage:{gapCount:1}},{unit:'Pa'},{sampleCount:1},{sampleMinutes:15},
    {coverage:{...sample('current',0).coverage}}]) {
    const {events,inputs}=setup();
    inputs.samples=async(_d,_m,w)=>({items:w.to===end?[sample('rpm',1),{...sample('current',1),...patch}]:[sample('rpm',0),sample('current',0)]});
    const result=await readPeriods(plan,catalog,inputs);
    assert.equal(result.trace.decision,'unknown');
    assert.deepEqual(events,[]);
    assert.equal(result.outcome,'partial');
  }
});
test('denied access skips all samples, branches and model requests',async()=>{
  const {events,inputs}=setup();
  const result=await readPeriods(plan,{end,devices:[]},inputs);
  assert.deepEqual(events,[]);
  assert.equal(result.outcome,'denied');
});
test('untrusted interpretations cannot assert synchrony, add figures, give control instructions or fake citations',async()=>{
  for (const replacement of ['可能根因是运行模式改变','可能两项指标同步下降','可能已确认风机异常','可能相差500转','可能需要立即重启','可能有异常[E1]']) {
    assert.equal(interpretation(hypothesis.replace('可能与引风机负荷变化有关',replacement)),undefined);
  }
  const {inputs}=setup();
  let calls=0;
  inputs.explain=async()=>{calls++;return '不符合格式';};
  const result=await readPeriods(plan,catalog,inputs);
  assert.equal(calls,2);
  assert.equal(result.outcome,'partial');
  assert.match(result.text,/WO-1/);
  assert.doesNotMatch(result.text,/不符合格式/);
});
test('a period explanation cannot extend a fan reading to the furnace in its display name',async()=>{
  const {inputs}=setup();
  const seen:unknown[]=[];
  inputs.explain=async (evidence,repair)=>{
    seen.push(evidence);
    return repair?hypothesis:JSON.stringify({hypothesis:'可能与炉膛负压变化有关',check:'核对同期炉膛负压记录'});
  };
  const devices=catalog.devices.map(d=>({...d,name:'一号炉烟气引风机'}));
  const result=await readPeriods(plan,{end,devices},inputs);
  assert.equal(seen.length,2);
  assert.deepEqual(seen[0],seen[1]);
  assert.doesNotMatch(JSON.stringify(seen),/一号炉/);
  assert.equal(result.trace.explanation,'accepted');
  assert.doesNotMatch(result.text,/炉膛/);
  assert.match(result.text,/引风机负荷/);
});
test('a window-specific receipt cannot be exchanged for the other period, or cited with a false mean',()=>{
  const t=task(request);
  t.evidence=[{id:'E1',actor:'data',tool:'query_metric_history',data:sample('rpm',0)}] as Task['evidence'];
  const {deliveries}=checkDelivery(t,windows.map(window=>({goal:'history',metric:'rpm',deviceCode:code,window,statistic:'average'})));
  assert.deepEqual(deliveries.map(d=>d.state),['verified','missing']);
  const text='IDF-01 均值 900 rpm [E1]。';
  assert.equal(reviewSections(t,[deliveries[0]],[{text,outcome:'complete'}],text).review.flags[0].issue,'sample');
});
test('period follow-ups need an adjacent verified receipt in the same conversation and account',()=>{
  const last={...task(request),status:'completed',execution:{route:'period_review',period:plan,deliveries:[
    {goal:'history',state:'verified',deviceCode:code,metric:'rpm',window:windows[0],ref:'E1'}]},
    evidence:[{id:'E1',actor:'data',tool:'query_metric_history',data:sample('rpm',0)}]} as Task;
  const next={...task('那最近15分钟与前15分钟呢'),turn:4};
  assert.equal(planPeriods(next,last)?.kind,'period_review');
  for (const patch of [{owner:'other'},{turn:2},{conversationId:'other'},{evidence:[]},{deviceCode:'FM-01'}]) {
    assert.equal(planPeriods(next,{...last,...patch}),undefined);
  }
});
