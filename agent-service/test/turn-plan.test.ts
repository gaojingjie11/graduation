import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conversationIntent, helpAnswer } from '../src/assistant-help.js';
import { completionIssues, runTask } from '../src/runtime.js';
import { agentDisplayText, formatEvidenceReferences } from '../src/answer-text.js';
import { quickLookup, accessRequestsSummary } from '../src/quick-lookup.js';
import { priorReadDevice, repeatRead, scopedHistory, selectContext } from '../src/turn-plan.js';
import { referencedTurns, recallMemory } from '../src/memory.js';
import type { Task, TaskStore } from '../src/store.js';
import type { Config } from '../src/config.js';

function turn(n: number, prompt:string, code='RHF-01'):Task {
  return {id:String(n), owner:'admin', conversationId:'case', prompt, turn:n, deviceCode:code,
    status:'completed', model:'fixture', error:'', events:[], result:'已查到 [E1]', createdAt:'',updatedAt:'',
    usage:{input:0,output:0},evidence:[{id:'E1',actor:'data',title:'采样',source:'采样',summary:'温度',
    tool:'query_metric_history',data:{deviceCode:code, series:[1,2,3]}}]};
}

test('chapter citations become clickable only when the source contains the chapter',()=>{
  const task=turn(1,'说明一号风机掉速按规程怎么核查');
  task.evidence.push({id:'E2',tool:'search_knowledge',actor:'maintenance',title:'规程',summary:'风机',
    source:'规程库',data:{kind:'knowledge',chunks:[{id:'common-alert-checks#3',title:'风机掉速'}]}});
  assert.equal(formatEvidenceReferences('核对转速 [E2 common-alert-checks#3]。',task.evidence),'核对转速 [E2]。');
  assert.equal(formatEvidenceReferences('[E1 common-alert-checks#3]',task.evidence),'[E1 common-alert-checks#3]');
  assert.ok(completionIssues(task,'依据 [E2 common-alert-checks#4] 核对转速。')
    .some(message=>message.includes('章节与证据不匹配')));
});

test('an introduction uses authenticated capabilities without starting a model or a device client',async()=>{
  for (const reasoningLevel of ['low','medium','high'] as const) {
    const task:Task = {...turn(12,'你可以做什么呢？',''),status:'running',reasoningLevel,evidence:[]};
    let checks=0;
    const store = {save:async()=>{}} as TaskStore;
    await runTask(task,'',{} as Config,store,new AbortController().signal,undefined,
      {history:[turn(11,'RHF-01 数据')]},undefined,async()=>{checks++},undefined,undefined,['analysis.use','access.manage']);
    assert.equal(task.status,'completed',task.error);
    assert.equal(checks,3);
    assert.equal(task.modelRequests,undefined);
    assert.equal(task.context?.characters,0);
    assert.match(task.result,/待审批/);
    assert.doesNotMatch(task.result,/RHF|趋势|解密/);
    assert.deepEqual(task.events.map(e=>e.type),['start','finish']);
    assert.equal(task.events[0].summary,'Agent core');
  }
  assert.equal(agentDisplayText(['Pi','AGENT','Core'].join(' ')),'Agent core');
});

test('standalone help is distinct from business, multi-intent and follow-up questions',()=>{
  for (const prompt of ['你好，请问你能干啥呀？','你是谁，你能做什么？','你可以做什么呢？','有什么功能？']) {
    assert.equal(conversationIntent(turn(1,prompt,'')),'capabilities',prompt);
  }
  for (const prompt of ['你好，查一下 RHF-02 的工单','你可以做什么，顺便看看今天的告警','原因是什么？','上次那台风机的状态是什么？','你能查今天的温度吗']) {
    assert.equal(conversationIntent(turn(1,prompt,'')),undefined,prompt);
  }
  assert.equal(conversationIntent(turn(1,'引风机有什么作用？','')),'concept');
  assert.equal(conversationIntent(turn(1,'帮我看今天的解密审计')),'audit');
  assert.equal(conversationIntent(turn(1,'谁能审批协查？')),'approval');
  assert.match(helpAnswer('audit',[]),/没有/);
  assert.match(helpAnswer('audit',['audit.read']),/暂不支持直接查询/);
  assert.equal(quickLookup('我能管哪些设备'),'device_access');
  assert.equal(quickLookup('有哪些待审批的协查申请？'),'pending_requests');
  assert.doesNotMatch(accessRequestsSummary([{id:'A',status:'approved'},{id:'B',status:'pending'}],'E1',true),/已批准/);
});

test('recent selection follows turn numbers and drops unrelated devices, stale scopes and unsuccessful tasks',()=>{
  const seq = Array.from({length:40},(_,i)=>turn(i+1,'查 RHF-01'));
  const ask = turn(41,'总结上一轮的结论','');
  const recent = scopedHistory(ask,[...seq,{...seq[0],owner:'viewer'},{...seq[1],conversationId:'other'},
    {...seq[2],status:'cancelled'},{...seq[3],benchmarkScheme:'pairing_bsw07'}]);
  assert.equal(recent.length,5);
  const ids=(prompt:string)=>selectContext({...ask,prompt},recent).map(item=>item.turn);
  assert.deepEqual(ids(ask.prompt),[40]);
  assert.deepEqual(ids('总结最近三轮'),[38,39,40]);
  assert.deepEqual(ids('第38轮和 H40E1 对比'),[38,40]);
  assert.deepEqual(ids('换个话题，查一下 IDF-01 告警'),[]);
  assert.deepEqual(ids('查 RHF-02 这周的温度趋势'),[]);
  assert.deepEqual(ids('查一下今天的解密审计'),[]);
  assert.deepEqual(referencedTurns('第一轮、第十二轮和第三十轮'),[1,12,30]);
  const recalled=recallMemory(seq.slice(0,35),undefined,{turns:[1,12,30]});
  assert.deepEqual(recalled.references.map(x=>x.id),['H1E1','H12E1','H30E1']);
  assert.doesNotMatch(JSON.stringify(recalled.turns),/series/);
});

test('refresh and device switches reuse only the read intent, never prior values or a write',()=>{
  const query=turn(2,'那现在呢？','');
  const previous=turn(1,'查 RHF-01 炉温');
  assert.deepEqual(repeatRead(query,previous),{kind:'recent_device',target:{code:'RHF-01'}});
  assert.deepEqual(repeatRead(query,turn(1,'对比 RHF-01 与 IDF-01')),{kind:'clarify_device'});
  const orders=turn(1,'查 RHF-01 工单');
  orders.evidence[0].tool='query_platform_records';
  orders.evidence[0].data={recordType:'workorders'};
  assert.deepEqual(repeatRead({...query,prompt:'那 RHF-02 呢？'},orders),
    {kind:'workorder',request:{mode:'read',deviceCode:'RHF-02'}});
  assert.equal(repeatRead({...query,prompt:'那帮我关闭吧'},orders),undefined);
});

test('follow-ups retain real sources behind a recap and exclude stale unrelated evidence',()=>{
  const previous=turn(3,'复述上一轮','');
  previous.result='见 [H1E1]，以及无法匹配的 [H2E99]';
  previous.evidence=[];
  const list=[turn(1,'RHF-01 炉温'),turn(2,'IDF-01 风机','IDF-01'),previous];
  assert.deepEqual(selectContext(turn(4,'总结上一轮',''),list).map(x=>x.turn),[1,3]);
  assert.deepEqual(selectContext(turn(5,'总结上一轮',''),list),[]);
  assert.deepEqual(selectContext(turn(3,'继续分析原因',''),list.slice(0,2)).map(x=>x.turn),[2]);
});

test('questions asked in the session come from the scoped prompt history, not model context', async()=>{
  const prompt='我对问过你什么，你还记得吗';
  assert.equal(conversationIntent(turn(6,prompt,'')),'question_history');
  assert.equal(conversationIntent(turn(6,'我之前都问过你哪些问题？','')),'question_history');
  assert.equal(conversationIntent(turn(6,'我都问过你什么？顺便查告警','')),undefined);
  const task = {...turn(6,prompt,''),evidence:[],status:'running' as const};
  const questions = ['你可以做什么呢？','你可以做什么呢？','我能分析哪些设备？','有哪些待审批的协查申请？','最近系统有什么警告的呢'];
  const store = {save:async()=>{},previousQuestions:async(id:string,owner:string,tag:string,before:number)=>{
    assert.deepEqual([id,owner,tag],['case','admin','scope']);
    if(before===2) return {total:1,questions:[{turn:1,question:questions[0],total:1}]};
    assert.equal(before,6);
    return {total:5,questions:questions.map((question,i)=>({turn:i+1,question,total:5}))};
  }} as TaskStore;
  await runTask(task,'',{} as Config,store,new AbortController().signal,undefined,{history:[turn(5,questions[4])],accessTag:'scope'});
  assert.equal(task.status,'completed',task.error);
  questions.forEach((q,i)=>assert.ok(task.result.includes('第 '+(i+1)+' 轮 · '+q)));
  const first={...turn(34,'我第一次问的你什么？',''),evidence:[],status:'running' as const};
  await runTask(first,'',{} as Config,store,new AbortController().signal,undefined,{history:[turn(33,questions[4])],accessTag:'scope'});
  assert.equal(first.status,'completed',first.error);
  assert.match(first.result,/第 1 轮 · 你可以做什么/);
  assert.doesNotMatch(first.result,/第 2 轮/);
  assert.equal(first.modelRequests,undefined);
  assert.equal(task.modelRequests,undefined);
});


test('read-only recap cannot promise to perform an unsupported alert closure',()=>{
  const task=turn(6,'这个告警我该怎么处理？');
  const issues = completionIssues(task,'可联系值班人员复核。也可以由我把 ALM-001 关闭。');
  assert.ok(issues.some(text=>text.includes('助手不支持关闭告警')));
});

test('paired reads overlap, then publish receipts in plan order even if responses reverse',async()=>{
  const {orderedReads}=await import('../src/turn-plan.js');
  const started:number[]=[], registered:number[]=[];
  const release=Array.from({length:3},()=>Promise.withResolvers<void>());
  const pending=orderedReads(release.map(({promise},n)=>async prior=>{
    started.push(n);
    await promise;
    await prior;
    registered.push(n);
    return n;
  }));
  await Promise.resolve();
  assert.deepEqual(started,[0,1,2]);
  release[2].resolve();
  release[1].resolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(registered,[]);
  release[0].resolve();
  assert.deepEqual(await pending,[0,1,2].map(value=>({status:'fulfilled',value})));
  assert.deepEqual(registered,[0,1,2]);
});

test('parallel permission loss drains outstanding reads and blocks publication',async()=>{
  const {orderedReads}=await import('../src/turn-plan.js');
  const {watchTaskAccess,TaskAccessError}=await import('../src/task-access.js');
  const controller=new AbortController();
  let tag='before',drained=false,published=false;
  const access=watchTaskAccess(async()=>({username:'admin',name:'admin',permissions:['analysis.use'],agentScope:tag,legacyAgentScope:false}),'before',controller);
  try {
    await access.verify();
    const results = await orderedReads([
      async()=>{tag='after';await access.verify()},
      async prior=>{await prior;drained=true;await access.verify();published=true},
    ]);
    assert.ok(results.every(result=>result.status==='rejected' && result.reason instanceof TaskAccessError));
    assert.ok(drained && !published && controller.signal.aborted);
  } finally {access.stop()}
});

test('first question selects one scoped turn without widening to a general summary',async()=>{
  const {archiveQuestion}=await import('../src/memory.js');
  const prompt='回到最开始那次，风机的末值是多少？';
  const index={count:21,firstTurn:1,lastTurn:21,pending:0,deviceCodes:[]};
  assert.deepEqual(archiveQuestion(prompt,index),{turns:[1]});
  assert.equal(archiveQuestion(prompt,{...index,firstTurn:2}),undefined);
  assert.deepEqual(archiveQuestion('对比最开始那次和最后一次的结论',index),{});
  assert.deepEqual(selectContext(turn(3,prompt),[turn(1,'A'),turn(2,'B')]).map(t=>t.turn),[1]);
});

test('identical simultaneous reads share one request, retry failures and recheck revoked access',async()=>{
  const {turnReads}=await import('../src/turn-plan.js');
  let allowed=true, calls=0;
  const read=turnReads<number>(async()=>{if (!allowed) throw Error('revoked')});
  const load=async()=>++calls;
  assert.deepEqual(await Promise.all([read('A',load),read('A',load)]),[1,1]);
  assert.equal(await read('B',load),2);
  await assert.rejects(read('C',async()=>{throw Error('timeout')}),/timeout/);
  assert.equal(await read('C',load),3);
  allowed=false;
  await assert.rejects(read('A',load),/revoked/);
  assert.equal(calls,3);
});

test('uncertainty follow-ups use prior evidence but fresh requests still query',async()=>{
  const {explicitlyUsesPriorEvidence}=await import('../src/evidence-policy.js');
  const question='刚才二号炉这部分，哪些还不能下结论？';
  assert.ok(explicitlyUsesPriorEvidence(question));
  for (const extra of ['再查最新数据','补查电流','重新调取规程','打开趋势','现在呢']) {
    assert.equal(explicitlyUsesPriorEvidence(question+extra),false);
  }
});

test('paired handbook tasks never collapse to a single semantic comparison', async()=>{
  const {selectTaskRoute}=await import('../src/task-routing.js');
  const t=turn(1,'查二号炉和一号引风机最近的温度和转速，分别按规程核查反馈不一致，并说明哪些结论还不能确定。','');
  assert.equal(selectTaskRoute(t,{readingArchive:false,semanticEnabled:true}).kind,'planner');
});

test('focused explanation retains only the matching sample and chapter under their original ids',async()=>{
  const {focusPriorTurn}=await import('../src/turn-plan.js');
  const previous=turn(1,'一号风机和二号炉分别按规程核查反馈','');
  const [sample]=previous.evidence;
  previous.evidence=[
    {...sample,tool:'search_knowledge',data:{chunks:[{id:'a',title:'风机'},{id:'b',title:'二号炉'}],
      applicability:[{deviceCode:'RHF-02',chapterIds:['b'],status:'专项匹配'}]}},
    {...sample,id:'E2',data:{deviceCode:'IDF-01',lastValue:777}},
    {...sample,id:'E3',data:{deviceCode:'RHF-02',lastValue:1111}},
  ];
  const selected=focusPriorTurn('刚才二号炉这部分，哪些还不能下结论？',previous);
  assert.deepEqual(selected.evidence.map(e=>e.id),['E1','E3']);
  assert.doesNotMatch(JSON.stringify(selected.evidence),/777|风机/);
  assert.equal(previous.evidence.length,3);
  assert.equal(focusPriorTurn('两台设备关联有多大？',previous),previous);
});

test('feedback limits require a device-specific procedure and a matching past reading',async()=>{
  const {feedbackLimits}=await import('../src/turn-plan.js');
  const previous=turn(7,'二号炉反馈对不上，查温度和对应规程','RHF-02');
  const [sample]=previous.evidence;
  const prompt='刚才二号炉这部分，哪些还不能下结论？';
  const sources=[
    {...sample,id:'H7E3',data:{kind:'history',deviceCode:'RHF-02',metric:'temperature',sampleCount:20}},
    {...sample,id:'H7E2',tool:'search_knowledge',data:{chunks:[{id:'b',title:'二号炉运行命令与反馈不一致'}],
      applicability:[{deviceCode:'RHF-02',chapterIds:['b'],status:'专项匹配'}]}},
  ];
  assert.match(feedbackLimits(prompt,previous,sources)!,/RHF-02.*不能确定.*H7E3.*\n\n.*H7E2/);
  assert.equal(feedbackLimits(prompt,previous,sources.slice(0,1)),undefined);
  assert.equal(feedbackLimits(prompt,{...previous,turn:8},sources),undefined);
  assert.equal(feedbackLimits(prompt+'再查最新数据',previous,sources),undefined);
  assert.equal(feedbackLimits(prompt.replace('二号炉','一号炉'),previous,sources),undefined);
});

test('tool call markup with a real evidence id still fails answer validation',()=>{
  const issues=completionIssues(turn(1,'核对采样'),'<tool_call> {"id":"E1"}');
  assert.ok(issues.some(issue=>issue.includes('工具调用标记')));
});

test('follow-up reads carry a unique subject or window and drop stale, ambiguous or switched topics',()=>{
  const old=turn(1,'RHF-01 这周的炉温','');
  old.evidence[0].data={kind:'history',deviceCode:'RHF-01',metric:'temperature',
    coverage:{requestedFrom:'2026-12-01T00:00:00Z',requestedTo:'2026-12-08T00:00:00Z'}};
  const next=turn(2,'它的手册怎么说？','');
  assert.equal(priorReadDevice(next,old),'RHF-01');
  assert.equal(priorReadDevice({...next,turn:3},old),undefined);
  assert.equal(priorReadDevice({...next,prompt:'换个话题，看看它的手册'},old),undefined);
  assert.equal(priorReadDevice(next,{...old,owner:'other'}),undefined);
  assert.equal(priorReadDevice(next,{...old,evidence:[...old.evidence,...turn(1,'另一台','IDF-01').evidence]}),undefined);
  assert.deepEqual(repeatRead({...next,prompt:'那昨天呢？'},old),{kind:'repeat_trend',deviceCode:'RHF-01',metric:'temperature'});
  assert.equal(repeatRead({...next,prompt:'再帮我建个工单'},old),undefined);
  const orders=turn(1,'查工单','');
  orders.evidence[0].tool='query_platform_records';
  orders.evidence[0].actor='coordinator';
  const record={deviceCode:'RHF-01',id:'WO-101'};
  orders.evidence[0].data={recordType:'workorders',records:[record]};
  const status=turn(2,'这张工单处理完了吗？','');
  assert.deepEqual(repeatRead(status,orders),{kind:'order_detail',deviceCode:'RHF-01',workorderId:'WO-101'});
  orders.evidence[0].data={recordType:'workorders',records:[record],hasMore:true};
  assert.equal(repeatRead(status,orders)?.kind,'clarify_order');
});
