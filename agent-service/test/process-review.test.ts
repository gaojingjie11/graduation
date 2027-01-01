import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connected,parseExpression,planProcess,processWindows,type ProcessPlan} from '../src/process-plan.js';
import {judge,processInterpretation,readProcess} from '../src/process-reader.js';
import {industrialTools} from '../src/tools.js';
import {HttpError,type Device,type IndustrialClient} from '../src/industrial.js';
import {checkDelivery} from '../src/turn-delivery.js';
import {reviewSections} from '../src/answer-review.js';
import type {Reading} from '../src/period-reader.js';
import type {Task} from '../src/store.js';
import {planTurn} from '../src/operations-plan.js';

const end='2026-11-08T04:45:00.000Z';
const range='最近45分钟分3段';
const task=(prompt:string)=>({prompt,owner:'operator',turn:2,conversationId:'case',deviceCode:'',evidence:[]} as Task);
const prompt='分析一号炉的炉温、一号引风机的转速，最近45分钟分三段';
const plan=planProcess(task(prompt)) as ProcessPlan;
const windows=processWindows(range,end)!;
const data=(values:number[],unit='°C')=>values.map((average,i)=>({
  average,unit,sampleMinutes:5,sampleCount:3,minimum:average,maximum:average,kind:'history',
  deviceCode:'RHF-01',metric:'temperature',evidenceId:'E'+(i+1),...windows[i],
  coverage:{requestedFrom:windows[i].from,requestedTo:windows[i].to,missingMinutes:0,gapCount:0},
} satisfies Reading));
const furnace:Device={code:'RHF-01',name:'一号炉',type:'加热炉',area:'加热',permissions:['telemetry.read'],
  metrics:[{key:'temperature',name:'均热段温度',unit:'°C'}]};
const reject=async()=>{throw Error('unexpected call');};

test('process paths require the actual intermediate machines',()=>{
  assert.ok(connected(['CLP-01','FM-01','RM-01']));
  assert.ok(!connected(['RM-01','CLP-01']));
  assert.ok(!connected(['RHF-01','IDF-02']));
  const t=planTurn(task(prompt+'，如果转速下降且炉温上升就查一号炉的告警'),{history:[]},true);
  assert.equal(t.route.kind,'process_review');
  assert.equal(t.readOnly,true);
  assert.deepEqual(plan.channels,[{code:'RHF-01',key:'temperature'},{code:'IDF-01',key:'rpm'}]);
  for (const suffix of ['，并建单','，不要查询采样','，如果转速下降就查告警','，如果转速下降就查二号炉的告警','，如果炉温上升就查一号炉告警并自动关单']) {
    assert.notEqual(planProcess(task(prompt+suffix))?.kind,'process_review');
  }
  assert.equal(planProcess(task('最近45分钟分3段，分析一号炉和一号风机的工艺联动'))?.kind,'process_review');
  assert.equal(planProcess(task('分析一号炉最近20分钟和前20分钟的炉温与静压')),undefined);
});

test('time segments are sorted, bounded, non-overlapping and keep the final sample',()=>{
  assert.equal(windows.length,3);
  assert.equal(windows[2].to,end);
  assert.deepEqual(processWindows('最近3个15分钟',end),windows);
  const shared=processWindows('2026-11-0812:30至12:45、12:00至12:15和12:15至12:30',end);
  assert.deepEqual(shared,windows);
  for (let i=1;i<windows.length;i++) assert.equal(Date.parse(windows[i].from)-Date.parse(windows[i-1].to),1);
  for (const s of ['最近45分钟分4段','最近3个0分钟','最近7天','最近6个25小时','2026-11-0812:00到12:20、12:15至12:30和12:30至12:45',
    '2026-11-08、2026-11-07和2026-11-08','2026-02-3012:00至12:10、12:15至12:30和12:30至12:45']) {
    assert.equal(processWindows(s,end),undefined,s);
  }
});

test('all adjacent differences matter, AND precedes OR and missing data is not false',()=>{
  const series=new Map([['RHF-01/temperature',data([1200,1350,1300])]]);
  const decide=(s:string)=>judge(parseExpression(s,plan.channels)!,series);
  assert.equal(decide('炉温上升'),'matched');
  assert.equal(decide('炉温连续上升'),'no_match');
  assert.equal(decide('炉温上升或炉温下降且转速越限'),'matched');
  assert.equal(decide('(炉温上升或炉温下降)且转速越限'),'unknown');
  assert.equal(decide('炉温下降且转速越限'),'no_match');
  assert.equal(decide('每段炉温均值不低于1200℃且末段炉温均值>1299°C'),'matched');
  assert.equal(decide('第一段炉温均值大于1200°C'),'no_match');
  assert.equal(decide('首段炉温均值超过200MPa'),'unknown');
  assert.equal(decide('末段炉温越限'),'unknown');
  for (const invalid of ['炉温上升且','末段炉温上升','(转速下降','转速下降)或炉温上升','温度未知','((((((炉温上升))))))',Array(9).fill('转速越限').join('或')]) {
    assert.equal(parseExpression(invalid,plan.channels),undefined,invalid);
  }
  const mills=[{code:'RM-01',key:'current'},{code:'FM-01',key:'current'}];
  assert.equal(parseExpression('电流上升',mills),undefined);
  assert.ok(parseExpression('精轧机的电流上升',mills));
});

test('only an adjacent verified turn with the same owner, thread and focus can supply a plan',()=>{
  const prior={...task(prompt),turn:1,status:'completed',execution:{route:'process_review',processPlan:plan,
    deliveries:[{goal:'history',state:'verified',ref:'E1'}]},evidence:[{id:'E1',actor:'data',tool:'query_metric_history'}]} as Task;
  const next=task('改成最近40分钟分四段');
  assert.equal(planProcess(next,prior)?.kind,'process_review');
  for (const patch of [{owner:'other'},{deviceCode:'RHF-02'},{conversationId:'other'},{turn:0},{evidence:[]}]) {
    assert.equal(planProcess(next,{...prior,...patch}),undefined);
  }
});

test('incomplete branch suppresses explanation and dependent reads, even with an OR predicate',async()=>{
  let calls=0;
  const condition=planProcess(task(prompt+'，如果炉温上升或转速下降就查一号炉告警')) as ProcessPlan;
  const result=await readProcess(condition,{devices:[furnace],end},{
    verify:async()=>{},signal:new AbortController().signal,repair:()=>false,
    batch:async code=>{calls++; assert.equal(code,'RHF-01');return {items:data([1,2,3])};},
    alarms:reject,orders:reject,manual:reject,explain:reject,
  });
  assert.equal(calls,1);
  assert.equal(result.trace.explanation,'insufficient');
  assert.equal(result.trace.decision,'unknown');
  assert.equal(result.outcome,'partial');
  assert.deepEqual(result.branches,[]);
  assert.match(result.text,/无采样读取权限/);
});

test('per-device tool stops on permission revocation and never returns partial raw history',async()=>{
  let calls=0;
  const api={overview:async()=>({devices:[furnace]}),history:async()=>{
    if (++calls===2) throw new HttpError(403,'access revoked');
    return [];
  }} as unknown as IndustrialClient;
  const tool=industrialTools(api).find(t=>t.name==='query_period_history')!;
  const args={deviceCode:furnace.code,metrics:['temperature'],windows};
  await assert.rejects(tool.execute('test',{...args,windows:[windows[0],windows[0]]} as never));
  assert.equal(calls,0);
  await assert.rejects(tool.execute('test',args as never),/access revoked/);
  assert.equal(calls,2);
});

test('per-window review rejects a shifted cell, wrong units and a forged mean',async()=>{
  const samples=data([1200,1250,1300]);
  const single={...plan,channels:plan.channels.slice(0,1),explain:false};
  const result=await readProcess(single,{devices:[furnace],end},{
    verify:async()=>{},signal:new AbortController().signal,repair:()=>false,
    batch:async()=>({items:samples}),alarms:reject,orders:reject,manual:reject,explain:reject,
  });
  const current=task(prompt);
  current.evidence=samples.map(d=>({id:d.evidenceId,actor:'data',tool:'query_metric_history',data:d})) as Task['evidence'];
  const {deliveries}=checkDelivery(current,result.sections.map(s=>s.target));
  const review=(text:string)=>reviewSections(current,deliveries,result.sections,text);
  assert.deepEqual(review(result.text).review.flags,[]);
  for (const answer of [result.text.replace('°C','Pa'),result.text.replace('1200','1199'),
    result.text.replace('1200 [E1] → 1250 [E2]','1250 [E2] → 1200 [E1]')]) {
    const checked=review(answer);
    assert.ok(checked.review.flags.length);
    assert.doesNotMatch(checked.text,/逐段上升/);
  }
});


test('advice cannot invent a parallel branch even when the output format is valid',()=>{
  const note=(check:string)=>JSON.stringify({hypothesis:'可能负荷发生了变化',check});
  const codes=['RM-01','FM-01','CLP-01'];
  for (const check of ['核对相邻冷却泵的流量记录','核对另一台泵的工况记录','核对二号炉的炉温记录','查看引风机运行记录']) {
    assert.equal(processInterpretation(note(check),codes),undefined);
  }
  assert.ok(processInterpretation(note('核对精轧机与供水泵同期运行记录'),codes));
});
