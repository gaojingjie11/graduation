import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Task} from '../src/store.js';
import {compileRecords,recordContext,recordInput} from '../src/record-planner.js';
import {spokenRead,wording} from '../src/spoken-read.js';
import {resumeSpec,resumeRead} from '../src/read-resume.js';
import {planTurn} from '../src/operations-plan.js';
import {conciseRead,restatement} from '../src/read-summary.js';
import {deniedFollowUp,requestsProtectedData} from '../src/general-chat.js';
import {processWindows} from '../src/process-plan.js';

const ask=(prompt:string,turn=29)=>({prompt,turn,owner:'op',conversationId:'c',deviceCode:'',evidence:[]} as Task);
const range='最近45分钟分3段';
const end='2026-11-08T04:45:00.000Z';
const windows=processWindows(range,end)!;
const stove='RHF-01';
const fan='IDF-01';
function earlier(turn=1) {
  const receipts=windows.map((window,i)=>({goal:'history',state:'verified',metric:'temperature',deviceCode:stove,ref:'E'+i,window}));
  return {...ask('分析一号炉最近45分钟分三段的炉温',turn),status:'completed',outcome:'complete',createdAt:end,
    result:'时段（UTC+8）\n\nRHF-01 均热段温度（°C） 1250 [E0] → 1400 [E1] → 1575 [E2]。逐段上升，首尾差 +325 °C。',
    evidence:receipts.map((d,i)=>({actor:'data',tool:'query_metric_history',id:d.ref,data:{
      deviceCode:stove,metric:d.metric,average:[1250,1400,1575][i],unit:'°C',sampleMinutes:5,
      coverage:{requestedFrom:d.window.from,requestedTo:d.window.to}}})),
    execution:{route:'process_review',deliveries:receipts,answerReview:{checked:3,flags:[]},processReview:{windows},
      processPlan:{channels:[{code:stove,key:'temperature'}],range,explain:true}},
  } as unknown as Task;
}

test('spoken multi-intent classification cannot change the number, kind, order or devices of reads',()=>{
  const t=ask('那个，一号风机有啥维修单，顺手看看一号炉报没报警，顺带我提的协查申请咋样了');
  const planned=planTurn(t,{history:[]},true);
  assert.ok(planned.readOnly);
  assert.ok(requestsProtectedData(t));
  assert.ok(planned.composition);
  const c=planned.composition;
  assert.deepEqual(recordInput(c).devices,[{ref:'D1',label:'一号风机'},{ref:'D2',label:'一号炉'}]);
  const steps=[{kind:'workorders',targets:['D1'],quote:'维修单'},{kind:'alarms',targets:['D2'],quote:'报没报警'},
    {kind:'mine',targets:[],quote:'协查申请'}];
  const parse=(rows:unknown[])=>compileRecords(JSON.stringify({source:'records',steps:rows}),c);
  const r=parse(steps);
  assert.ok(r && r!=='clarify' && r.route.kind==='business_read');
  assert.deepEqual(r.route.steps,[{kind:'workorders',deviceCode:fan},{kind:'alarms',deviceCode:stove},{kind:'access_requests',requests:'mine'}]);
  for (const bad of [steps.slice(0,2),steps.slice().reverse(),[...steps,steps[0]],
    [{...steps[0],targets:['D2']},{...steps[1],targets:['D1']},steps[2]],
    ...[{quote:'派修单'},{targets:['D1','D2']},{kind:'alarms'},{targets:['D3']},{deviceCode:fan},
      {kind:'create_workorder'},{permissions:['workorder.manage']}].map(change=>[{...steps[0],...change},...steps.slice(1)])])
    assert.equal(parse(bad),undefined);
  for (const raw of ['null','not json','["workorders","alarms","mine"]','{"source":"switch"}','{"kind":"propose_action"}'])
    assert.equal(compileRecords(raw,c),undefined);
});

test('single intents stay with the original router and unsupported qualifiers cannot become a broad spoken query',()=>{
  for (const q of ['一号引风机那边有没检修单子','瞅瞅一号炉昨晚的告警和工单','瞅瞅一号炉的严重告警和维修单',
    '别看一号炉的告警，顺手看看工单','一号炉报没报警，再给我建个工单','一号炉有啥单子，顺便看看风机告警',
    '我同事的协查申请咋样了，顺便看看交班消息','我想知道一号炉有没有工单，顺便说说怎么关单']) {
    assert.equal(recordContext(ask(q),[]),undefined,q);
  }
});

test('spoken time and filter expressions keep conditional dependencies and do not become writes',()=>{
  const p=spokenRead(ask('一号炉最近半个小时分3段，咋回事'));
  assert.equal(p?.kind,'process_review');
  assert.equal(p.range,'最近30分钟分3段');
  assert.equal(p.explain,true);
  const chain=spokenRead(ask('先看看一号风机最近的告警，有没处理的就看看关联单子，没单就看看手册先查啥'));
  assert.deepEqual(chain,{kind:'conditional_read',devices:[fan],filter:'pending',manual:'unlinked',orders:true});
  assert.equal(wording('一号炉的工单，给我完整处理记录，简单说').brief,false);
});

test('a named older task supplies parameters but no stale readings to model context',()=>{
  const source=earlier();
  for (const q of ['回到第一轮的分析，改成最近40分钟分4段，简单说','按第1轮的分析，换成最近40分钟分四段']) {
    const t=ask(q);
    const p=planTurn(t,{history:[],accessTag:'tag',sourceReads:[source]},true);
    assert.equal(p.route.kind,'process_review');
    assert.equal(p.route.range,'最近40分钟分4段');
    assert.equal(p.restoredRead,1);
    assert.deepEqual(p.selected,[]);
    assert.equal(p.requestedArchive,undefined);
    assert.equal(p.requestedAction,undefined);
    assert.equal(p.readOnly,true);
    assert.doesNotMatch(JSON.stringify(p.route),/1250|1575|E0/);
  }
  assert.equal(resumeSpec(ask('把第1轮那次分析再跑一遍'))?.turn,1);
  assert.equal(resumeSpec(ask('回到第1轮的第二张工单')),undefined);
  assert.equal(resumeSpec(ask('只用第1轮的证据总结之前的分析')),undefined);
});

test('recovery rejects wrong scope, incomplete receipts, actions and ambiguous old tasks',()=>{
  const task=ask('恢复第1轮的任务');
  const source=earlier();
  for (const patch of [{owner:'another'},{deviceCode:fan},{conversationId:'other'},{status:'cancelled'},
    {outcome:'partial'},{evidence:[]},{proposals:['wo']},{turn:35},{execution:{...source.execution,action:'create_workorder'}},
    {execution:{...source.execution,answerReview:{checked:3,flags:[{index:0,issue:'sample'}]}}}]) {
    assert.equal(resumeRead(task,resumeSpec(task)!,[{...source,...patch} as Task]).kind,'clarify');
  }
  const older=ask('回到之前的分析，重新查一下');
  assert.equal(resumeRead(older,resumeSpec(older)!,[source,earlier(9)]).kind,'clarify');
  const latest=ask('接着上次的分析');
  const pick=resumeRead(latest,resumeSpec(latest)!,[source,earlier(9)]);
  assert.equal(pick.kind,'read');
  assert.equal(pick.turn,9);
  const unsafe=ask('回到第1轮的任务，关掉工单');
  const plan=planTurn(unsafe,{history:[],accessTag:'tag',sourceReads:[source]},true);
  assert.equal(plan.route.kind,'clarify_reference');
  assert.equal(plan.requestedAction,undefined);
  assert.ok(plan.readOnly);
});

test('a short answer preserves the direction, unit, warning and historical reference without another query',()=>{
  const source=earlier(28);
  source.result+='\n\n条件无法判定，未继续查询。';
  const r=restatement(ask('再短点'),source);
  assert.match(r!.text,/温度↑ 1250\[H28E0\]→1575°C\[H28E2\]/u);
  assert.match(r!.text,/无法判定/u);
  assert.equal(restatement(ask('再短点',30),source),undefined);
  assert.equal(restatement({...ask('再短点'),owner:'another'},source),undefined);
  const trace=source.execution!;
  trace.answerReview!.flags.push({index:1,issue:'sample'});
  assert.equal(conciseRead(source.result,source,trace),source.result);
  assert.equal(restatement(ask('再短点'),source),undefined);
});

test('a time change after a restatement stays on the original verified task',()=>{
  const source=earlier(27);
  const mid={...ask('说重点',28),status:'completed',outcome:'complete',execution:{route:'restate_read'},context:{selectedTurns:[27]}} as Task;
  const planned=planTurn(ask('换成最近40分钟分四段'),{history:[source,mid]},true);
  assert.equal(planned.route.kind,'process_review');
  assert.equal(planned.sourceTurn,27);
  assert.equal(planned.route.range,'最近40分钟分4段');
});


test('a chat-only account cannot turn an unlabelled denied recovery into an ordinary model response',()=>{
  const previous={...ask('把第1轮那次分析再跑一遍',28),status:'completed',context:{ordinary:true},outcome:'denied'} as Task;
  assert.deepEqual(deniedFollowUp(ask('再短点'),previous),{topic:undefined,code:''});
  assert.equal(deniedFollowUp(ask('再短点'),{...previous,outcome:'complete'}),undefined);
});
