import assert from 'node:assert/strict';
import {test} from 'node:test';
import {planTurn} from '../src/operations-plan.js';
import {mentionsProposalAction} from '../src/write-intent.js';
import {compileListForm,groundListQuotes,compileRecords,recordContext,recordInput} from '../src/record-planner.js';
import {linkedOrdersFor} from '../src/business-context.js';
import type {Task} from '../src/store.js';
import {executionBoundary} from '../src/route-policy.js';

const code='IDF-01';
const ask=(prompt:string,turn=2)=>({prompt,turn,owner:'op',conversationId:'c',deviceCode:'',evidence:[]} as Task);
const compile=(prompt:string,previous:Task[]=[])=>{
  const context=recordContext(ask(prompt),previous);
  assert.ok(context);
  return (value:unknown)=>compileRecords(JSON.stringify(value),context);
};
const alarm={kind:'alarms',targets:['D1'],quote:'告警'};
const order={kind:'workorders',targets:['D1'],quote:'工单'};
const both={source:'records',steps:[alarm,order]};

test('an exhaustive plan covers each subject in each clause, including repeated resources',()=>{
  const run=compile('一号炉看看告警，一号风机的告警和工单也看看');
  const second={...order,targets:['D2']};
  assert.equal(run({source:'records',steps:[alarm,second]}),undefined);
  const full=run({source:'records',steps:[alarm,{...alarm,targets:['D2']},second]});
  assert.ok(full && full!=='clarify' && full.route.kind==='business_read');
  assert.deepEqual(full.route.steps.map(s=>s.deviceCode),['RHF-01',code,code]);
  const matrix=compile('一号炉和一号风机，告警和工单都看看');
  assert.equal(matrix(both),undefined);
  const shared=matrix({...both,steps:both.steps.map(s=>({...s,targets:['D2','D1']}))});
  assert.ok(shared && shared!=='clarify' && shared.route.kind==='business_read');
  assert.equal(shared.route.steps.length,4);
  assert.deepEqual(shared.route.steps.map(s=>s.deviceCode),['RHF-01',code,'RHF-01',code]);
});

test('the latest incident and a predicate are distinct dependency graphs',()=>{
  const last=compile('一号风机末次告警有没有工单');
  const latest={source:'latest',event:'末次告警',order:'工单'};
  const result=last(latest);
  assert.ok(result && result!=='clarify' && result.route.kind==='incident');
  assert.equal(executionBoundary(result.route).readOnly,true);
  assert.deepEqual(result.route.plan,{source:'latest',code,goals:['orders']});
  for (const bad of [{event:'严重告警'},{deviceCode:code},{order:'末次告警'},{alertId:'ALM-9'}])
    assert.equal(last({...latest,...bad}),undefined);
  const run=compile('一号风机要是有待处理告警才去查关联工单');
  const linked={source:'linked',filter:'pending',condition:'待处理告警'};
  const ok=run(linked);
  assert.ok(ok && ok!=='clarify' && ok.route.kind==='conditional_read');
  assert.equal(ok.route.manual,'none');
  for (const bad of [latest,both,{...linked,manual:'always'},{...linked,condition:'告警'},{...linked,filter:'any'}])
    assert.equal(run(bad),undefined);
  assert.equal(last(linked),undefined);
});

test('switch and pronoun binding only inherit a verified adjacent read from the same account',()=>{
  const steps=[{kind:'alarms',deviceCode:code},{kind:'workorders',deviceCode:code},{kind:'notices'}];
  const previous={...ask('上一轮',1),status:'completed',outcome:'complete',result:'RHF-02',
    execution:{route:'business_read',businessSteps:steps,answerReview:{checked:3,flags:[]},
      deliveries:steps.map((s,i)=>({goal:s.kind,state:'verified',deviceCode:s.deviceCode,ref:'E'+(i+1)}))},
    evidence:steps.map((s,i)=>({id:'E'+(i+1),actor:i?'coordinator':'data',tool:i?'query_platform_records':'query_alarms',
      data:{deviceCode:s.deviceCode,recordType:s.kind}}))} as unknown as Task;
  const focus='那它的告警和工单呢';
  const context=recordContext(ask(focus),[previous])!;
  assert.doesNotMatch(JSON.stringify(recordInput(context)),/RHF|IDF|op"|notices/);
  const active=compile(focus,[previous])(both);
  assert.ok(active && active!=='clarify' && active.route.kind==='business_read');
  assert.equal(active.turn,1);
  assert.deepEqual(active.route.steps,steps.slice(0,2));
  const change='刚才那套给一号炉也跑一遍';
  const swapped=compile(change,[previous])({source:'switch'});
  assert.ok(swapped && swapped!=='clarify' && swapped.route.kind==='business_read');
  assert.deepEqual(swapped.route.steps.map(s=>s.deviceCode),['RHF-01','RHF-01']);
  for (const patch of [{owner:'other'},{turn:0},{conversationId:'elsewhere'},{outcome:'partial'},{evidence:previous.evidence.slice(0,1)}]) {
    const history=[{...previous,...patch} as Task];
    assert.equal(recordContext(ask(change),history),undefined);
    assert.equal(compile(focus,history)(both),undefined);
  }
});

test('a linked order requires a consistent event, device and receipt',()=>{
  const event={id:'ALM-X',deviceCode:code,workorderId:'WO-1'};
  const row={id:'WO-1',deviceCode:code,alertId:event.id};
  const data={alertId:event.id,deviceCode:code,records:[row],evidenceId:'E1'};
  assert.ok(linkedOrdersFor(event,data));
  for (const bad of [{alertId:'ALM-Y'},{deviceCode:'RHF-01'},{records:[]},{records:[row,row]},
    {records:[{...row,id:'WO-2'}]},{records:[{...row,alertId:'ALM-Y'}]},{records:[{...row,deviceCode:'RHF-01'}]},
    {records:[null]},{evidenceId:'H1E2'}]) assert.equal(linkedOrdersFor(event,{...data,...bad}),false);
  assert.equal(linkedOrdersFor({...event,workorderId:undefined},{...data,records:[],hasMore:true}),false);
});

test('independent lists follow unique source positions even when the model reverses them',()=>{
  const parse=compile('一号风机的工单和告警，帮我过一下');
  const result=parse(both);
  assert.ok(result && result!=='clarify' && result.route.kind==='business_read');
  assert.deepEqual(result.route.steps.map(s=>s.kind),['workorders','alarms']);
  assert.equal(parse({...both,steps:[alarm,{...order,targets:['D2']}]}),undefined);
});

test('shared noun phrases bind to the named device without authorizing a work order',()=>{
  const task=ask('一号风机和精轧机，各查一下工单和告警。');
  assert.equal(mentionsProposalAction(task),false);
  assert.equal(mentionsProposalAction(ask('给一号风机下一张工单')),true);
  const planned=planTurn(task,{history:[]},true);
  assert.ok(planned.composition && planned.query && planned.readOnly && !planned.request);
  const c=recordContext(ask('交班前看看一号风机的工单和告警'),[])!;
  const quote=(q:string,ref='D1')=>JSON.parse(groundListQuotes(JSON.stringify({source:'query',steps:[
    {resource:'alarms',targets:[ref],quote:q}]}),c)).steps[0].quote;
  assert.equal(quote('一号风机的告警'),'告警');
  for (const wrong of ['二号风机的告警','一号风机的严重告警','一号炉告警']) assert.equal(quote(wrong),wrong);
  assert.equal(quote('一号风机的告警','D2'),'一号风机的告警');
});

test('shared lists canonicalize an explicit default window without moving or inventing subjects',()=>{
  const c=recordContext(ask('一号风机和一号炉的工单跟报警都查一下'),[])!;
  const steps=([code,'RHF-01']).flatMap(code=>[
    {resource:'workorders' as const,code,where:{},output:'list' as const},
    {resource:'alarms' as const,code,hours:24,where:{},output:'list' as const},
  ]);
  const raw=JSON.stringify({source:'query',steps:steps.map(s=>({...s,targets:[s.code===code?'D1':'D2'],quote:'工单跟报警'}))});
  const run=(items:typeof steps)=>compileListForm(raw,c,{kind:'record_query',steps:items});
  const result=run(steps);
  assert.ok(result && result!=='clarify' && result.route.kind==='business_read');
  assert.deepEqual(result.route.steps.map(s=>s.deviceCode),[code,'RHF-01',code,'RHF-01']);
  assert.equal(run(steps.slice(1)),undefined);
  assert.equal(run(steps.map(s=>s.resource==='alarms'?{...s,hours:6}:s)),undefined);
  assert.equal(run(steps.map(s=>({...s,code:'FM-01'}))),undefined);
});

test('canonical resource nouns retain their actual source positions and device bindings',()=>{
  const c=recordContext(ask('先瞧一号风机的维修单，另外一号炉这段时间报的警告。'),[])!;
  const input=recordInput(c);
  assert.match(input.question,/报的告警/);
  const source=JSON.stringify({source:'query',steps:[{resource:'alarms',targets:['D2'],quote:'告警'}]});
  assert.equal(JSON.parse(groundListQuotes(source,c)).steps[0].quote,'警告');
  assert.match(c.question,/报的警告/);
});
