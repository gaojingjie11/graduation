import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Task} from '../src/store.js';
import {readContext,parseReadPlan,planningInput,type IncidentPlan} from '../src/read-planner.js';
import {readIncident} from '../src/incident-reader.js';
import {TaskAccessError} from '../src/task-access.js';
import {HttpError,type Alert,type Device} from '../src/industrial.js';
import {planTurn} from '../src/operations-plan.js';

const end='2026-12-08T01:00:00.000Z',code='FM-01';
const event:Alert={id:'A',occurredAt:end,deviceCode:code,deviceName:'精轧机',metric:'speed',
  title:'速度低',direction:'below',severity:'critical',dispositionStatus:'unacknowledged'};
const prior={...event,id:'B',occurredAt:'2026-11-07T03:20:00.000Z'};
const device:Device={name:'精轧机',code,area:'',type:'',metrics:[{key:'speed',name:'速度',unit:'m/s'}],
  permissions:['analysis.use','alarms.read','telemetry.read','workorder.read']};
const catalog={end,devices:[device],sampleMinutes:10};
const anchor={id:event.id,deviceCode:code,turn:1,occurredAt:end};
const request=(prompt:string,turn=2)=>({turn,prompt,deviceCode:'',conversationId:'c',owner:'u',status:'completed',
  evidence:[],result:'不可信的上一轮回答',outcome:'complete'} as unknown as Task);
const last={...request('最近的告警',1),execution:{route:'planner',readPlan:{anchor}},
  evidence:[{id:'E1',actor:'data',tool:'query_alarms',data:{kind:'alarms',alerts:[event]}}]} as unknown as Task;
const next=request('类似问题以前怎么处理的？');
const active:IncidentPlan={source:'active',anchor,goals:['similar','pastOrders']};
type Tools=Parameters<typeof readIncident>[2];
function fixture(replace:Partial<Tools>={}) {
  const selected:string[]=[];
  const tools:Tools={
    signal:new AbortController().signal,verify:async()=>{},
    alarms:async args=>{
      const alerts=args.to&&!args.from?[{...prior,id:'C',direction:'above'},prior,{...prior,id:'D',metric:'rpm'}]:[event];
      return {...args,evidenceId:args.to?'E2':'E1',kind:'alarms',alerts,stats:{totalCount:alerts.length}};
    },
    orders:async a=>{
      selected.push(a.id);
      return {deviceCode:code,alertId:a.id,evidenceId:'E3',records:[{deviceCode:code,id:'WO-01',status:'closed'}]};
    },
    samples:async()=>{throw new Error('unexpected read');},...replace,
  };
  return {tools,selected};
}

test('a model can only select goals and an allowed source, never a tool, ID, time or grant',()=>{
  const context=readContext(next,[last])!;
  assert.deepEqual(context.anchor,anchor);
  assert.doesNotMatch(JSON.stringify(planningInput(next.prompt,context)),/不可信|occurredAt|owner|deviceCode/);
  const parse=(value:unknown)=>parseReadPlan(JSON.stringify(value),next,[last],context);
  const spec={source:'active',goals:['pastOrders']};
  assert.equal(parse(spec)?.kind,'incident');
  for (const value of [null,[],{},'text',{...spec,source:'latest'},{...spec,goals:['orders','orders']},
    {...spec,goals:['create_workorder']},{...spec,source:'observations'},{...spec,goals:['mean']},
    ...['id','tool','deviceCode','from','permission','args','anchor'].map(k=>({...spec,[k]:code}))])
    assert.equal(parse(value),undefined);
  assert.equal(parseReadPlan('{',next,[last],context),undefined);
  for (const prompt of ['给这条告警建个工单','帮我创建一个关于这个的工单','提交审批','打开告警中心'])
    assert.equal(planTurn(request(prompt),{history:[last]},true).open,undefined);
  for (const prompt of ['只看上次的数据','只根据上一轮的结果','如果达到阈值就查工单','昨天的告警',
    '2026-11-08 的情况','再看一号风机','两天的记录','精轧和粗轧都有吗']) {
    const task=request(prompt),ctx=readContext(task,[last]);
    if (ctx) assert.equal(parseReadPlan(JSON.stringify(spec),task,[last],ctx),undefined,prompt);
  }
});

test('only contiguous, authorized observations keep a verified incident in focus',()=>{
  const follow=request('接着查',3);
  const explained={...request('这说明什么'),execution:{route:'observation'},context:{selectedTurns:[1]}} as Task;
  assert.deepEqual(readContext(follow,[last,explained])?.anchor,anchor);
  for (const patch of [{turn:4},{conversationId:'other'},{owner:'other'},{outcome:'denied'},{proposals:['p']},
      {context:{ordinary:true}},{deviceCode:'IDF-01'},{evidence:[]},{status:'failed'},{execution:{readPlan:{anchor:{...anchor,id:'B'}}}}])
    assert.equal(readContext(follow,[{...last,...patch} as Task,explained])?.anchor,undefined);
  assert.equal(readContext(follow,[last])?.anchor,undefined);
  assert.equal(readContext(request('换一号风机看看'),[last])?.anchor,undefined);
  const ordinary={...explained,context:{ordinary:true}} as Task;
  assert.equal(readContext(follow,[last,ordinary])?.anchor,undefined);
});

test('similarity binds orders to the prior event with matching equipment, metric and direction',async()=>{
  const {selected,tools}=fixture();
  const r=await readIncident(active,catalog,tools,2);
  assert.equal(r.outcome,'complete');
  assert.deepEqual(selected,['B']);
  assert.deepEqual(r.trace.steps,['select','history','pastOrders']);
  assert.equal(r.trace.anchor?.id,'A');
  assert.match(r.text,/11-07.*不能据此认定/);
  assert.match(r.text,/WO-01.*已完成/);
  const moved=await readIncident({...active,source:'previous',goals:['orders']},catalog,tools,2);
  assert.equal(moved.trace.anchor?.id,'B');
  assert.deepEqual(selected,['B','B']);
});

test('missing, tied, incomplete and mismatched receipts do not authorize dependent work',async()=>{
  for (const alerts of [[],[event,{...event,id:'C'}],[{...event,deviceCode:'RHF-02'}],[{...event,occurredAt:prior.occurredAt}]]) {
    const {tools,selected}=fixture({alarms:async args=>({...args,kind:'alarms',alerts,evidenceId:'E1',stats:{totalCount:alerts.length}})});
    const r=await readIncident(active,catalog,tools,2);
    assert.notEqual(r.outcome,'complete');
    assert.equal(r.trace.anchor,undefined);
    assert.deepEqual(selected,[]);
  }
  for (const missing of [true,false]) {
    const {tools,selected}=fixture();
    const read=tools.alarms;
    tools.alarms=async args=>!args.to?read(args):({...args,kind:'alarms',alerts:[],evidenceId:'E2',stats:{totalCount:0},alertsTruncated:missing});
    const r=await readIncident({...active,source:'previous'},catalog,tools,2);
    assert.equal(r.outcome,missing?'partial':'complete');
    assert.equal(r.trace.anchor?.id,'A');
    assert.deepEqual(selected,[]);
    assert.equal(r.text.includes('未查到'),!missing);
  }
});

test('a failed sample branch preserves independent order evidence but never supplies a negative result',async()=>{
  const {tools,selected}=fixture({samples:async()=>{throw new HttpError(503,'unavailable');}});
  const r=await readIncident({...active,goals:['cause','orders']},catalog,tools,2);
  assert.equal(r.outcome,'partial');
  assert.deepEqual(selected,['A']);
  assert.match(r.text,/缺少可信/);
  assert.match(r.text,/WO-01/);
  assert.doesNotMatch(r.text,/已恢复|没有告警|已正常/);
  tools.orders=async()=>({deviceCode:code,alertId:'B',evidenceId:'E5',records:[]});
  const wrong=await readIncident({...active,goals:['orders']},catalog,tools,2);
  assert.equal(wrong.outcome,'partial');
  assert.doesNotMatch(wrong.text,/未查到/);
});

test('access revocation, cancellation, and absent grants prevent downstream tools',async()=>{
  const {tools,selected}=fixture();
  const blocked=await readIncident(active,{...catalog,devices:[]},tools,2);
  assert.equal(blocked.outcome,'denied');
  assert.deepEqual(blocked.trace.steps,[]);
  const scoped=await readIncident(active,{...catalog,devices:[{...device,permissions:['analysis.use','alarms.read']}]},tools,2);
  assert.equal(scoped.outcome,'partial');
  assert.match(scoped.text,/权限/);
  let n=0;
  tools.verify=async()=>{if(++n>=2)throw new TaskAccessError();};
  await assert.rejects(readIncident(active,catalog,tools,2),TaskAccessError);
  tools.signal=AbortSignal.abort();
  await assert.rejects(readIncident(active,catalog,tools,2),{name:'AbortError'});
  assert.deepEqual(selected,[]);
});

test('cross-device prioritization cannot add unsupported or overlapping follow-up requests',()=>{
  const prompt='按告警先选一台，再查对应的工单和同期采样';
  const task=request(prompt,1);
  const parse=(goals:string[],basis?:string[])=>parseReadPlan(JSON.stringify({source:'priority',goals,basis}),
    task,[],readContext(task,[])!);
  assert.ok(parse([]));
  assert.ok(parse(['orders','samples'],['对应的工单','同期采样']));
  assert.equal(parse(['orders']),undefined);
  assert.equal(parse(['orders'],['核对工单']),undefined);
  assert.equal(parse(['samples'],[prompt]),undefined);
  assert.equal(parse(['orders','samples'],['对应的工单','工单']),undefined);
});

test('ranking follows disposition, severity and recency, stopping on a tie',async()=>{
  const old={...event,occurredAt:'2026-12-07T22:00:00.000Z',id:'old'};
  const rows=[{...event,id:'closed',dispositionStatus:'resolved'},{...event,severity:'warning'},old];
  const {tools,selected}=fixture({alarms:async args=>({...args,kind:'alarms',alerts:rows,evidenceId:'E1',stats:{totalCount:rows.length}})});
  const plan:IncidentPlan={source:'priority',goals:[]};
  const result=await readIncident(plan,catalog,tools,1);
  assert.equal(result.trace.anchor?.id,'old');
  assert.deepEqual(result.trace.steps,['select']);
  rows.push({...old,id:'another'});
  const tie=await readIncident({...plan,goals:['orders']},catalog,tools,1);
  assert.equal(tie.outcome,'clarification');
  assert.equal(tie.trace.anchor,undefined);
  assert.deepEqual(selected,[]);
});

test('no sample after the alarm cannot establish recovery, including when a work order is closed',async()=>{
  const row={kind:'history',unit:'m/s',metric:'speed',deviceCode:code,evidenceId:'E2',sampleCount:2,
    from:'2026-12-08T00:00:00.000Z',to:end,minimum:6,maximum:9,threshold:7,thresholdDirection:'below',breachCount:1,lastValue:6};
  const plan:IncidentPlan={...active,goals:['orders','recovery']};
  const {tools}=fixture({samples:async(d,keys,range)=>({...row,coverage:{requestedFrom:range.from,requestedTo:range.to,missingMinutes:0,gapCount:0}})});
  const result=await readIncident(plan,catalog,tools,2);
  assert.match(result.text,/没有告警后的采样/);
  assert.match(result.text,/当前工况未知/);
  assert.doesNotMatch(result.text,/设备已恢复|未恢复/);
  for (const mismatch of [{redacted:true},{unit:'A'},{to:prior.occurredAt},{metric:'current'},{deviceCode:'RM-01'}]) {
    const invalid=await readIncident(plan,catalog,{...tools,samples:async(d,k,r)=>({...await tools.samples(d,k,r) as object,...mismatch})},2);
    assert.equal(invalid.outcome,'partial');
    assert.doesNotMatch(invalid.text,/6 m\/s/);
  }
});

test('an inference about a closed work order cannot be substituted by a read before the repair',()=>{
  const previous=structuredClone(last);
  const receipt={recordType:'workorders',deviceCode:code,alertId:'A',records:[{deviceCode:code,status:'closed'}],hasMore:false};
  previous.evidence.push({tool:'query_platform_records',actor:'coordinator',id:'E2',data:receipt} as Task['evidence'][number]);
  const decode=(prompt:string)=>{
    const task=request(prompt);
    return parseReadPlan('{"source":"active","goals":["recovery"]}',task,[previous],readContext(task,[previous])!);
  };
  const inferred=decode('从工单状态看可以确定恢复了吗？');
  assert.equal(inferred?.kind,'observation');
  assert.match(inferred.text,/H1E2.*处置后的采样/);
  assert.equal(decode('再查是否恢复')?.kind,'incident');
  receipt.hasMore=true;
  assert.equal(decode('恢复了吗')?.kind,'incident');
  receipt.hasMore=false;
  receipt.alertId='B';
  assert.equal(decode('恢复了吗')?.kind,'incident');
});
