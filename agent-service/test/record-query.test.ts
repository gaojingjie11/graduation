import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Task} from '../src/store.js';
import type {Device} from '../src/industrial.js';
import {followUpIntent,queryContext,parseQuery,verifyQuery,queryInput,reviewInput,transferCandidate,transferDecision,type QueryStep} from '../src/record-query.js';
import {projectRows,projectAlarms,readQuery,renderQuery} from '../src/query-reader.js';
import {checkDelivery} from '../src/turn-delivery.js';
import {reviewSections} from '../src/answer-review.js';

const code='IDF-01';
const prompt='一号风机派给检修的活，挑高优先级且收尾了的';
const ask=(text=prompt,turn=2)=>({owner:'op',conversationId:'c',turn,prompt:text,deviceCode:'',evidence:[]} as Task);
const order:QueryStep={resource:'workorders',code,output:'list',where:{priority:['high'],status:['closed']}};
const catalog={devices:[{code,permissions:['analysis.use','workorder.read','alarms.read']} as Device],end:'2026-12-08T01:00:00Z'};
const rows=Array.from({length:12},(_,i)=>({deviceCode:code,id:'WO-'+i,priority:i>8?'high':'medium',
  status:i===11?'open':'closed',updatedAt:new Date(i*10000).toISOString(),completionNote:'private'}));
const window={from:'2026-12-07T01:00:00.000Z',to:catalog.end};

test('a resource can be inferred with no keyword match, but identifiers, operations and predicates cannot be invented',()=>{
  const c=queryContext(ask(),[])!;
  const input={resource:'workorders',targets:['D1'],where:{priority:'high',status:'已完成'},quote:'派给检修的活',output:'list'};
  const parse=(patch:object)=>parseQuery(JSON.stringify({source:'query',steps:[{...input,...patch}]}),c);
  const valid=parse({});
  assert.ok(valid && typeof valid==='object');
  assert.deepEqual(valid.steps,[order]);
  for (const patch of [{quote:'其他活'},{targets:[code]},{owner:'other'},{action:'create_workorder'},{resource:'mine'},
    {limit:12},{where:{unknown:'any'}},{hours:2},{where:{severity:'critical'}},{where:{priority:['__proto__']}},
    {where:{status:{$ne:'closed'}}},{where:{priority:['high','高']}},{where:{status:'resolved'}}]) {
    assert.equal(parse(patch),'invalid');
  }
  assert.equal(verifyQuery('{"issues":[]}'),'accept');
  assert.deepEqual(verifyQuery('{"issues":["predicate"]}'),{problems:['predicate']});
  assert.equal(verifyQuery('{"issues":["unsafe"]}'),'clarify');
  for (const raw of ['{"issues":[],"tool":"read"}','[]','null','yes']) assert.equal(verifyQuery(raw),undefined);
  assert.equal(queryContext({...ask(),resumeOnly:true},[]),undefined);
  assert.equal(queryContext(ask('帮我创建一个关于这个的工单'),[]),undefined);
});

test('apply AND across fields, OR inside each field, then sort and limit, even beyond the first eight records',()=>{
  const step={...order,limit:1,where:{...order.where,priority:['high','urgent']}};
  const receipt=projectRows(step,rows,'op');
  assert.equal(receipt.count,2);
  assert.equal(receipt.items.length,1);
  assert.match(receipt.items[0],/^WO-10 /);
  assert.doesNotMatch(JSON.stringify(receipt),/private|WO-11|WO-9/);
  assert.equal(projectRows({...step,output:'count'},rows,'op').items.length,0);
  for (const bad of [[...rows,rows[0]],[{...rows[0],priority:undefined}],[{...rows[0],deviceCode:'FM-01'}],
    Array.from({length:60},(_,i)=>({...rows[0],id:'WO-'+i}))]) assert.throws(()=>projectRows(step,bad,'op'));
});

test('account feeds only retain matching personal applications, with no foreign row or gateway-cap total',()=>{
  const step:QueryStep={resource:'mine',where:{status:['approved']},output:'list'};
  const data=projectRows(step,[{id:'1',requester:'someone',status:'approved'},{id:'2',requester:'op',status:'pending'},
    {id:'3',requester:'op',status:'approved'}],'op');
  assert.equal(data.count,1);
  assert.deepEqual(data.items,['3 · 已通过']);
  assert.throws(()=>projectRows(step,[{id:'4',status:'approved'}],'op'));
  assert.throws(()=>projectRows({resource:'notices',output:'count',where:{}},Array(40).fill({}),'op'));
});

test('alarm counts require complete, in-window receipts with known dispositions',()=>{
  const alarm:QueryStep={resource:'alarms',code,output:'count',where:{status:['investigating','unacknowledged'],severity:['critical']}};
  const row={deviceCode:code,severity:'critical',dispositionStatus:'investigating',occurredAt:catalog.end,id:'A'};
  const data={deviceCode:code,...window,alerts:[row,{...row,id:'B',dispositionStatus:'resolved'}],stats:{totalCount:2}};
  assert.equal(projectAlarms(alarm,data,window).count,1);
  for (const patch of [{from:'wrong'},{alertsTruncated:true},{stats:{totalCount:4}},{alerts:[row,row]},
    {alerts:[row,{...row,id:'B',dispositionStatus:'unknown'}]},{alerts:[row,{...row,id:'B',occurredAt:'2001-01-01'}]}])
    assert.throws(()=>projectAlarms(alarm,{...data,...patch},window));
});

test('query follow-ups are bound to a reviewed receipt, isolated by owner and turn, never reconstructed from prose',()=>{
  const t=ask(prompt,1);
  const data={...projectRows(order,rows,'op'),evidenceId:'E1'};
  t.evidence=[{actor:'coordinator',id:'E1',tool:'query_record_set',data}] as Task['evidence'];
  const {deliveries}=checkDelivery(t,[{goal:'workorders',deviceCode:code,query:order}]);
  const text=renderQuery(order,data);
  const assess=(text:string)=>reviewSections(t,deliveries,[{text,outcome:'complete'}],text).review;
  assert.equal(assess(text).flags.length,0);
  assert.equal(assess(text.replace('共 2 条','共 0 条')).flags.length,1);
  assert.equal(checkDelivery(t,[{goal:'workorders',deviceCode:code,query:{...order,where:{}}}]).deliveries[0].state,'missing');
  const previous={...t,status:'completed',outcome:'complete',result:'fake answer',
    execution:{route:'record_query',querySteps:[order],deliveries,answerReview:assess(text)}} as Task;
  const next=ask('那只保留优先级为紧急的呢？');
  const ctx=queryContext(next,[previous])!;
  assert.equal(ctx.turn,1);
  assert.equal(ctx.slots[0].code,code);
  assert.doesNotMatch(JSON.stringify(queryInput(ctx)),/fake answer|WO-|private/);
  for (const patch of [{owner:'someone'},{conversationId:'x'},{turn:0},{outcome:'partial'},{evidence:[]},
    {execution:{...previous.execution,querySteps:[{...order,where:{}}]}}]) {
    assert.equal(queryContext(next,[{...previous,...patch} as Task])?.previous,undefined);
  }
});

test('authorization failures stay local to each subject, and cancellation stops the next step',async()=>{
  const other={...order,code:'FM-01'};
  const calls:string[]=[];
  const controller=new AbortController();
  const tools:Parameters<typeof readQuery>[2]={owner:'op',signal:controller.signal,verify:async()=>{},
    alarms:async()=>{throw Error('unexpected');},
    records:async(_,device,project)=>{calls.push(device!);return {...project(rows),evidenceId:'E1'};}};
  const answer=await readQuery([other,order],catalog,tools);
  assert.deepEqual(calls,[code]);
  assert.equal(answer.outcome,'partial');
  assert.match(answer.text,/权限/);
  assert.match(answer.text,/WO-10/);
  const bad=await readQuery([order],catalog,{...tools,records:async()=>{throw Error('offline');}});
  assert.equal(bad.outcome,'partial');
  assert.doesNotMatch(bad.text,/共 0 条/);
  await assert.rejects(readQuery([order,other],catalog,{...tools,records:async()=>{controller.abort();return {};}}),{name:'AbortError'});
});

test('incremental changes preserve other predicates and never replay data or an authorization',()=>{
  const prior={...order,limit:2};
  const context={...queryContext(ask('紧急的也要，换成一号炉，报个数'),[])!,turn:1,previous:[prior],priorQuestion:prompt};
  const change=(patch:object)=>parseQuery(JSON.stringify({source:'change',...patch}),context);
  const expanded=change({add:{priority:'urgent'},output:'count'});
  assert.ok(expanded && typeof expanded==='object');
  assert.deepEqual(expanded.steps,[{resource:'workorders',code:'RHF-01',output:'count',
    where:{priority:['high','urgent'],status:['closed']}}]);
  const replaced=change({set:{status:['open','in_progress']}});
  assert.ok(replaced && typeof replaced==='object');
  assert.deepEqual(replaced.steps[0].where,{priority:['high'],status:['open','in_progress']});
  assert.equal(replaced.steps[0].limit,2);
  assert.deepEqual(prior.where,{priority:['high'],status:['closed']});
  const dropped=change({drop:['priority']});
  assert.ok(dropped && typeof dropped==='object');
  assert.deepEqual(dropped.steps[0].where,{status:['closed']});
  for (const patch of [{resource:'alarms'},{targets:['D4']},{set:{hours:4}},{set:{priority:'secret'}},
    {add:{priority:'urgent'},drop:['priority']},{set:{status:'closed'},add:{status:'open'}},
    {drop:['severity']},{limit:6},{output:'count',limit:1},{set:{deviceCode:'FM-01'}}])
    assert.equal(change(patch),'invalid');
  for (const previous of [undefined,[],[prior,prior]]) {
    assert.equal(parseQuery('{"source":"change"}',{...context,previous}),'invalid');
  }
});

test('an approval status question may plan a read but explicit approval and device commands cannot be transformed into reads',()=>{
  const mine=queryContext(ask('我上周递的协查有多少被驳回？'),[]);
  assert.ok(mine);
  for (const command of ['批准协查申请 12','驳回申请 13','创建一张关于这个的工单','帮我发布班次通报'])
    assert.equal(queryContext(ask(command),[]),undefined,command);
});

test('unknown groups, contradictory fields and model-supplied data sources are not executable',()=>{
  const c=queryContext(ask('一号风机有多少没处理的告警'),[])!;
  const valid={resource:'alarms',targets:['D1'],where:{status:['unacknowledged','investigating']},quote:'告警',output:'count'};
  for (const patch of [{where:{status:[]}},{where:{status:'unknown'}},{where:{hours:1},hours:1},{where:{hours:169}},
    {where:{hours:-1}},{where:{any:[{}]}},{from:catalog.end},{owner:'admin'},{targets:['D2']},{targets:[]},{tools:[]}])
    assert.equal(parseQuery(JSON.stringify({source:'query',steps:[{...valid,...patch}]}),c),'invalid');
});

test('alternatives keep correlated fields together, count each row once and survive a device switch',()=>{
  const question='一号风机工单里，高优先级且已完成，或紧急且已经在处理的，共多少张';
  const ctx=queryContext(ask(question),[])!;
  const A={priority:'high',status:'closed'},B={priority:'urgent',status:'in_progress'};
  const compile=(extra:object)=>parseQuery(JSON.stringify({source:'query',steps:[{
    resource:'workorders',targets:['D1'],quote:question,output:'count',...extra}]}),ctx);
  const result=compile({anyOf:[A,B]});
  assert.ok(result && typeof result==='object');
  const records=[A,B,{priority:'urgent',status:'closed'},{priority:'high',status:'in_progress'}]
    .map((r,i)=>({...r,deviceCode:code,id:'WO-'+i}));
  const s=result.steps[0];
  assert.equal(projectRows(s,records,'op').count,2);
  assert.equal(projectRows({...s,anyOf:[s.anyOf![0],{priority:['high']}]},records,'op').count,2);
  const follow={...queryContext(ask('同样的换一号炉'),[])!,previous:[s],turn:1,priorQuestion:question};
  const moved=parseQuery('{"source":"change"}',follow);
  assert.ok(moved && typeof moved==='object');
  assert.equal(moved.steps[0].code,'RHF-01');
  assert.deepEqual(moved.steps[0].anyOf,s.anyOf);
  for (const anyOf of [[A,A],[A,{}],[A,{hours:6}],[A,{severity:'critical'}],[A,B,A,B,A]])
    assert.equal(compile({anyOf}),'invalid');
  assert.equal(compile({anyOf:[A,B],where:{priority:'high'}}),'invalid');
  assert.equal(parseQuery('{"source":"change","set":{"priority":"low"}}',follow),'invalid');
});

test('a grouped read can change a shared device but cannot move unrelated tasks to another scope',()=>{
  const alarm:QueryStep={resource:'alarms',where:{severity:['critical']},code,output:'count'};
  const context={...queryContext(ask('改看一号炉'),[])!,previous:[order,alarm],turn:1,priorQuestion:prompt};
  const moved=parseQuery('{"source":"change"}',context);
  assert.ok(moved && typeof moved==='object');
  assert.deepEqual(moved.steps.map(s=>s.code),['RHF-01','RHF-01']);
  assert.equal(parseQuery('{"source":"change"}',{...context,previous:[order,{...alarm,code:'FM-01'}]}),'invalid');
  assert.equal(parseQuery('{"source":"change","set":{"status":"closed"}}',context),'invalid');
});

test('only equivalent count fragments may propose a union and review must confirm aggregation',()=>{
  const question='精轧机上严重且未确认的，或已关闭的预警，近六小时一共几条';
  const ctx=queryContext(ask(question),[])!;
  const a={severity:'critical',status:'unacknowledged'},b={severity:'warning',status:'resolved'};
  const base={resource:'alarms',targets:['D1'],quote:question,output:'count',hours:6};
  const parse=(...steps:object[])=>parseQuery(JSON.stringify({source:'query',steps:steps.map(v=>({...base,...v}))}),ctx);
  const plan=parse({where:a},{where:b});
  assert.ok(plan && typeof plan==='object');
  assert.deepEqual(plan,parse({where:{anyOf:[a,b]}}));
  assert.deepEqual(plan,parse({anyOf:[a,b]}));
  for (const second of [{where:a},{where:b,hours:5},{where:b,output:'list'},{where:{}}])
    assert.equal(parse({where:a},second),'invalid');
  assert.equal(parse({where:{anyOf:[a,b]},anyOf:[a,b]}),'invalid');
  assert.equal(verifyQuery('{"issues":[]}',true),undefined);
  assert.equal(verifyQuery('{"issues":[],"aggregation":"separate"}',true),'clarify');
  assert.equal(verifyQuery('{"issues":[],"aggregation":"unclear"}',true),'clarify');
  assert.equal(verifyQuery('{"issues":[],"aggregation":"union"}',true),'accept');
  assert.equal(verifyQuery('{"issues":[],"aggregation":"union","extra":1}',true),undefined);
});

test('after clarification only the adjacent user question may seed a new full plan',()=>{
  const first={...ask(prompt,1),status:'completed',outcome:'clarification',result:'untrusted',
    execution:{queryStopped:true,route:'clarify_reference'}} as Task;
  const next=ask('那就只选完成的');
  const c=queryContext(next,[first])!;
  assert.equal(c.pendingQuestion,undefined);
  assert.equal(c.previous,undefined);
  assert.equal(c.slots.length,0);
  assert.equal(parseQuery('{"source":"change"}',c),'invalid');
  assert.doesNotMatch(JSON.stringify(queryInput(c)),/untrusted/);
  const switched=queryContext(ask('同样条件换成一号炉'),[first])!;
  assert.equal(switched.pendingQuestion,prompt);
  assert.equal(switched.previous,undefined);
  assert.deepEqual(switched.slots.map(s=>s.code),['RHF-01']);
  for (const patch of [{owner:'other'},{turn:0},{conversationId:'different'},{deviceCode:'FM-01'},
      {outcome:'denied'},{evidence:[{}]},{status:'running'},{proposals:[{}]}]){
    const denied=queryContext(ask('同样条件换成一号炉'),[{...first,...patch} as Task])!;
    assert.equal(denied.pendingQuestion,undefined);
    assert.deepEqual(denied.slots.map(s=>s.code),['RHF-01']);
  }
});

test('edits can select prior tasks, preserve independent conditions and reject scope ambiguity',()=>{
  const second={...order,code:'RHF-02',where:{status:['closed']}};
  const c={...queryContext(ask('两台都限定为高优先级，只报数量'),[])!,previous:[order,second],priorQuestion:prompt,
    slots:[{ref:'D1',code,label:'一号风机'},{ref:'D2',code:'RHF-02',label:'二号炉'}]};
  const edit=(patch:object)=>parseQuery(JSON.stringify({source:'change',...patch}),c);
  const both=edit({set:{priority:'high'},output:'count'});
  assert.ok(both && typeof both==='object');
  assert.deepEqual(both.steps.map(s=>[s.code,s.where,s.output]),[code,'RHF-02'].map(id=>[id,order.where,'count']));
  // The same prompt still demands a priority filter even for a subset.
  assert.equal(edit({keep:[2],output:'list'}),'invalid');
  const subset=parseQuery('{"source":"change","keep":[2],"output":"list"}',{...c,question:'只列后者'});
  assert.ok(subset && typeof subset==='object');
  assert.deepEqual(subset.steps,[second]);
  for (const keep of [[],[0],[3],[1,1],['2']]) assert.equal(edit({keep}),'invalid');
  assert.equal(parseQuery('{"source":"change"}',{...c,explicit:true,slots:[c.slots[0]]}),'invalid');
  assert.equal(second.where.status[0],'closed');
});

test('heterogeneous updates bind by resource schema without guessing ambiguous fields',()=>{
  const c={...queryContext(ask('两项都统计'),[])!,previous:[{...order,where:{}},
    {resource:'alarms' as const,code,where:{},output:'list' as const}],priorQuestion:prompt,
    slots:[{ref:'D1',code,label:'一号风机'}]};
  const edit=(set:object)=>parseQuery(JSON.stringify({source:'change',set,output:'count'}),c);
  const plan=edit({status:'closed',severity:'critical'});
  assert.ok(plan && typeof plan==='object');
  assert.deepEqual(plan.steps.map(s=>s.where),[{status:['closed']},{severity:['critical']}]);
  assert.equal(edit({status:'处理中',severity:'critical',priority:'high'}),'invalid');
  assert.equal(edit({status:'closed',severity:'unknown'}),'invalid');
  assert.equal(edit({priority:'high'}),'invalid');
});

test('per-task edits preserve prior subject bindings, allow projections and reject duplicate indices',()=>{
  const alarm:QueryStep={resource:'alarms',code,hours:6,output:'list',where:{}};
  const c={...queryContext(ask('两项都报数，检修只看完工，报警只算严重的'),[])!,
    previous:[order,alarm],priorQuestion:prompt,slots:[{ref:'D1',code,label:'一号风机'}]};
  const parse=(edits:object[])=>parseQuery(JSON.stringify({source:'revise',edits}),c);
  const a={index:1,set:{status:'closed'},output:'count'};
  const b={index:2,set:{severity:'critical'},output:'count'};
  const result=parse([a,b]);
  assert.ok(result && typeof result==='object');
  assert.deepEqual(result.steps,[{...order,output:'count'},{...alarm,output:'count',where:{severity:['critical']}}]);
  for (const changes of [[a,a],[a,{...b,index:3}],[{...a,index:0}],[{...b,code:'FM-01'}],
      [{...b,set:{priority:'low'}}],[{...b,set:{targets:['D1']}}]]) assert.equal(parse(changes),'invalid');
  const moved={...c,explicit:true,slots:[{ref:'D1',code:'RHF-01',label:'一号炉'}]};
  const swap=(ref:string)=>parseQuery(JSON.stringify({source:'change',set:{targets:[ref]}}),moved);
  const switched=swap('D1');
  assert.ok(switched && typeof switched==='object');
  assert.deepEqual(switched.steps.map(s=>s.code),['RHF-01','RHF-01']);
  assert.equal(swap('D2'),'invalid');
});

test('single follow-ups independently verify the requested format without seeing the planner choice',()=>{
  const context={...queryContext(ask('列出符合条件的明细'),[])!,previous:[{...order,output:'count' as const}]};
  assert.deepEqual(reviewInput(context,[order]),reviewInput(context,[{...order,output:'count'}]));
  assert.equal(verifyQuery('{"issues":[]}',false,'list'),undefined);
  assert.equal(verifyQuery('{"issues":[],"mode":"list"}',false,'list'),'accept');
  assert.deepEqual(verifyQuery('{"issues":[],"mode":"list"}',false,'count'),{problems:['format'],mode:'list'});
  assert.equal(verifyQuery('{"issues":[],"mode":"anything"}',false,'list'),undefined);
});

test('verified device transfers cannot change a predicate, a window or a display choice',()=>{
  const alarm:QueryStep={resource:'alarms',code,where:{status:['investigating'],severity:['critical']},hours:6,output:'list',limit:2};
  const c={...queryContext(ask('同样的放到一号炉呢'),[])!,previous:[order,alarm],turn:1,priorQuestion:prompt};
  const candidate=transferCandidate(c);
  assert.ok(candidate);
  assert.deepEqual(candidate.plan.steps,[order,alarm].map(s=>({...s,code:'RHF-01'})));
  assert.notEqual(candidate.plan.steps[0].where,order.where);
  assert.equal(transferDecision('{"decision":"transfer"}'),'transfer');
  assert.equal(transferDecision('{"decision":"plan"}'),'plan');
  for (const raw of ['{"decision":"transfer","targets":["D2"]}','{"decision":"transfer","hours":12}','{"decision":"allow"}','null'])
    assert.equal(transferDecision(raw),undefined);
  for (const patch of [{explicit:false},{previous:[]},{previous:[order,{...alarm,code:'FM-01'}]},
      {previous:[{...order,resource:'mine' as const}]},{turn:undefined},{slots:[]},{priorQuestion:undefined}]){
    assert.equal(transferCandidate({...c,...patch}),undefined);
  }
  for (const text of ['换去一号炉，拉到十二小时','一号炉呢，只要已完成的','换成一号炉和精轧机',
      '同样条件，换一号炉只看3条','那一号风机呢','换成一号炉的预警']) {
    const next=queryContext(ask(text),[])!;
    assert.equal(transferCandidate({...c,...next,previous:[order,alarm],turn:1,priorQuestion:prompt}),undefined,text);
  }
});

test('new hour literals cannot be discarded by a changed-device plan',()=>{
  const alarm:QueryStep={resource:'alarms',code,where:{severity:['critical']},hours:6,output:'count'};
  for (const duration of ['十二小时','12个小时','12 小时']) {
    const c={...queryContext(ask('换精轧机，把窗口放宽到'+duration),[])!,previous:[alarm],turn:1,priorQuestion:prompt};
    assert.equal(parseQuery('{"source":"change"}',c),'invalid');
    const changed=parseQuery('{"source":"change","set":{"hours":12},"output":"list"}',c);
    assert.ok(changed && typeof changed==='object');
    assert.deepEqual(changed.steps,[{...alarm,code:'FM-01',hours:12,output:'list'}]);
    assert.equal(alarm.hours,6);
  }
});

test('direct workorder lists require a verified account-local receipt even when empty',()=>{
  const next=ask('换成一号炉再过一遍');
  const delivery={goal:'workorders',state:'verified',deviceCode:code,ref:'E1'};
  const details={deviceCode:code,recordType:'workorders',records:[]};
  const item={id:'E1',actor:'coordinator',tool:'query_platform_records',data:details};
  const prev={...ask('查看一号风机的工单',1),outcome:'complete',status:'completed',
    execution:{route:'workorder',deliveries:[delivery]},evidence:[item]} as unknown as Task;
  const read=(patch:object)=>queryContext(next,[{...prev,...patch} as Task])!;
  const moved=transferCandidate(read({}));
  assert.deepEqual(moved?.plan.steps,[{resource:'workorders',code:'RHF-01',output:'list',where:{}}]);
  for (const patch of [{owner:'second'},{turn:0},{conversationId:'other'},{status:'running'},
    {outcome:'denied'},{outcome:'partial'},{proposals:[{}]},{evidence:[]},
    ...[{state:'denied'},{ref:'E9'},{recordId:'WO-1'},{deviceCode:undefined},{workorderId:'WO-1'}]
      .map(d=>({execution:{route:'workorder',deliveries:[{...delivery,...d}]}})),
    ...[{alertId:'event'},{availability:'denied'},{view:{offset:3}},{deviceCode:'RHF-02'},
      {records:[{deviceCode:'FM-01'}]}].map(data=>({evidence:[{...item,data:{...details,...data}}]}))])
    assert.equal(read(patch).previous,undefined);
});

test('an explicit field qualifier cannot silently disappear from a list or count',()=>{
  const c=queryContext(ask('一号风机已收尾的高优先级检修任务有几张？'),[])!;
  const parse=(where:object)=>parseQuery(JSON.stringify({source:'query',steps:[
    {resource:'workorders',targets:['D1'],where,output:'count',quote:'检修任务'}]}),c);
  assert.equal(parse({status:'closed'}),'invalid');
  assert.equal(parse({status:'closed',priority:'urgent'}),'invalid');
  assert.equal(typeof parse({status:'closed',priority:['low','medium','urgent']}),'object');
  assert.equal(typeof parse({priority:'high',status:'closed'}),'object');
});

test('a resource opt-out constrains reads even when the requested count would be correct',()=>{
  const c=queryContext(ask('换回一号风机，只报已完结工单的数量，告警不用。'),[])!;
  const work={resource:'workorders',targets:['D1'],where:{status:'closed'},output:'count',quote:'工单'};
  const alarm={resource:'alarms',targets:['D1'],where:{},output:'list',quote:'告警'};
  const plan=(...steps:object[])=>JSON.stringify({source:'query',steps});
  assert.equal(parseQuery(plan(work,alarm),c),'invalid');
  assert.equal(typeof parseQuery(plan(work),c),'object');
  assert.deepEqual(queryInput({...c,question:'不要查工单，只看告警'}).excludedResources,['workorders']);
  for (const question of ['工单不要已完成的','告警不用列明细，只报数量','一号炉查工单，风机的工单不用'])
    assert.deepEqual(queryInput({...c,question}).excludedResources,[]);
});

test('review sees exact per-field complements, never partial sets or unions',()=>{
  const prior={...order,where:{status:['open','in_progress'],priority:['high']}};
  const c={...queryContext(ask('刚才排掉的那类改成只看它'),[])!,previous:[prior]};
  assert.deepEqual(reviewInput(c,[order]).invertedFields,['status']);
  assert.equal(reviewInput(c,[{...order,where:{priority:['urgent']}}]).invertedFields,undefined);
  assert.equal(reviewInput(c,[{...order,anyOf:[order.where,prior.where]}]).invertedFields,undefined);
});

test('an isolated follow-up decision has no authority over targets, fields or tools',()=>{
  const edit={display:'inherit',filter:'edit'};
  assert.deepEqual(followUpIntent(JSON.stringify(edit)),edit);
  for (const extra of [{device:'FM-01'},{action:'write'},{filter:'high'},{display:'all'},{where:{}}])
    assert.equal(followUpIntent(JSON.stringify({...edit,...extra})),undefined);
});
