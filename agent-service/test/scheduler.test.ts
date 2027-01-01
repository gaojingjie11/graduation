import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Task, TaskEvent} from '../src/store.js';
import {TaskScheduler, matchesProposal, proposalPolicy, reusableHistory, rememberHistory, serializedCheckpoints} from '../src/scheduler.js';

function task(prompt = '查看 RHF-01 在 2026-11-08 12:00 到 12:10 的炉温趋势') {
  return {id:'one', owner:'member', conversationId:'chat', reasoningLevel:'low', deviceCode:'',
    prompt, evidence:[], events:[], usage:{input:0,output:0}} as unknown as Task;
}
const controller = new AbortController();

test('classification, retries, helpers and resumed tasks share a hard budget and a fixed deadline', () => {
  const t=task(), deadline=Date.now()+30000;
  const scheduler=new TaskScheduler(t,'semantic',deadline,controller.signal);
  scheduler.model('coordinator','classification').finish('invalid');
  scheduler.model('coordinator','required_tool').finish('completed');
  scheduler.model('data','investigation').finish('failed');
  scheduler.model('maintenance','investigation').finish('completed');
  scheduler.model('coordinator','answer').finish('failed');
  scheduler.model('coordinator','fallback').finish('completed');
  assert.equal(scheduler.claimRepair(),true);
  assert.equal(scheduler.claimRepair(),false);
  scheduler.tool();
  const next=task();
  const recovered=new TaskScheduler(next,'semantic',deadline+50000,controller.signal,t);
  assert.equal(recovered.deadline,deadline);
  assert.equal(recovered.remainingRequests,2);
  assert.equal(recovered.claimRepair(),false);
  assert.equal(next.execution?.used.tools,1);
  recovered.model('coordinator','answer').finish('completed');
  assert.throws(()=>recovered.model('maintenance','investigation'),/模型请求/);
  recovered.model('coordinator','answer').finish('completed');
  assert.throws(()=>recovered.model('coordinator','answer'),/模型请求/);
  assert.equal(next.execution?.used.models,8);
  assert.throws(()=>new TaskScheduler(task(),'planner',Date.now()-1,controller.signal).tool(),/时限/);
});

test('fixed and adaptive delegation have paired trace IDs on successful, exceptional and cancelled paths', async () => {
  const t=task(), abort=new AbortController(), schedule=new TaskScheduler(t,'planner',Date.now()+5000,abort.signal);
  const events:Omit<TaskEvent,'id'|'at'>[]=[];
  const run=(work:()=>Promise<number>)=>schedule.delegate('data','fixed','采样',e=>events.push(e),work,
    n=>({title:'完成',refs:['E'+n],status:'completed'}));
  assert.equal(await run(async()=>1),1);
  await assert.rejects(run(async()=>{throw new Error('sensitive')}));
  await assert.rejects(run(async()=>{abort.abort(); abort.signal.throwIfAborted(); return 1}));
  assert.deepEqual(t.execution?.delegations.map(d=>d.status),['completed','failed','cancelled']);
  assert.deepEqual(events.map(e=>e.stepId),['D1','D1','D2','D2','D3','D3']);
  assert.equal(JSON.stringify([events,t.execution]).includes('sensitive'),false);
});

test('only an affirmative action grants a matching proposal capability',()=>{
  for (const q of ['不要给 RHF-02 建工单','如果发生告警，帮我建单','怎么新建工单？','我可以建工单吗',
    '查询工单','查一下 RHF-02 的工单','打开 RHF-02 的工单','列出 RHF-02 已完成工单','查看待审批的协查申请','查询 RHF-01 的工单和历史数据','给我一个创建工单的例子',
    '只读，创建 RHF-01 工单','查看 FM-01 的工单，先别发布通报','“给 RHF-01 创建工单”是什么意思',
    '创建工单并发布通报','给 RHF-01 和 RHF-02 分别创建工单','我可以问你什么']) {
    assert.equal(proposalPolicy(task(q)),undefined,q);
  }
  assert.equal(proposalPolicy({...task('给 RHF-01 建个工单'),resumeOnly:true}),undefined);
  assert.deepEqual(proposalPolicy(task('帮我给 RHF-01 创建一张检修工单')), {action:'create_workorder',device:'RHF-01'});
  assert.equal(proposalPolicy(task('请发布一条班次通报'))?.action,'publish_notice');
  assert.equal(proposalPolicy(task('发起协查申请'))?.action,'request_access');
  assert.equal(proposalPolicy(task('请关闭工单 WO-123'))?.action,'update_workorder');
  assert.equal(proposalPolicy(task('同意协查申请 33'))?.action,'approve_access_request');
});

test('action payload cannot replace an explicit record, invert approval or invent a repair note',()=>{
  const approve=task('同意协查申请 33');
  const check=(id:string,decision:string)=>matchesProposal(approve,proposalPolicy(approve),'approve_access_request',{requestId:id,decision});
  assert.equal(check('33','approved'),true);
  assert.equal(check('34','approved'),false);
  assert.equal(check('33','rejected'),false);
  const close=task('请关闭工单 WO-123，处理结果为已更换轴承');
  const update=(workorderId:string,note:string)=>matchesProposal(close,proposalPolicy(close),'update_workorder',{workorderId,note,status:'closed'});
  assert.equal(update('WO-123','已更换轴承'),true);
  assert.equal(update('WO-123','已清理积灰'),false);
  assert.equal(update('WO-1234','已更换轴承'),false);
  assert.equal(proposalPolicy(task('谁创建了 RHF-01 的工单')),undefined);
});

test('only validated fixed-window reads from this exact task can be reused',()=>{
  const t=task();
  new TaskScheduler(t,'prefetch',Date.now()+4000,controller.signal);
  const args={metric:'temperature',deviceCode:'RHF-01',from:'2026-11-08T12:00:00+08:00',to:'2026-11-08T12:10:00+08:00'};
  const device={code:'RHF-01',name:'炉',area:'',type:'',permissions:['telemetry.read','analysis.use'],metrics:[{key:'temperature',name:'温度',unit:'°C'}]};
  const row={kind:'history',deviceCode:args.deviceCode,metric:args.metric,unit:'°C',sampleCount:3,evidenceId:'E1',
    coverage:{requestedFrom:args.from,requestedTo:args.to}};
  t.evidence.push({id:'E1',actor:'data',tool:'query_metric_history',title:'',source:'',summary:'',data:row});
  rememberHistory(t,'query_metric_history',args,row);
  const replay=(change:Partial<Task>={},query:Record<string,unknown>=args,permissions=device.permissions,name='query_metric_history')=>
    reusableHistory({...task(),resumeOnly:true,...change},t,name,query,[{...device,permissions}]);
  assert.equal(replay()?.metric,'temperature');
  assert.equal(replay()?.evidenceId,undefined);
  assert.equal(replay({owner:'different'}),undefined);
  assert.equal(replay({resumeOnly:false}),undefined);
  assert.equal(replay({}, {...args,from:undefined}),undefined);
  assert.equal(replay({}, {...args,deviceCode:'RHF-02'}),undefined);
  assert.equal(replay({}, args, ['analysis.use']),undefined);
  assert.equal(replay({},args,device.permissions,'query_alarms'),undefined);
  assert.equal(replay({prompt:'查看最近读数'}),undefined);
});

test('periodic and durable saves never race and are drained before the terminal write',async()=>{
  const t=task(), order:string[]=[];
  const save=serializedCheckpoints(async snapshot=>{
    await new Promise(resolve=>setTimeout(resolve,snapshot.result==='a'?20:1));
    order.push(snapshot.result);
  });
  t.result='a';
  const first=save.write(t);
  t.result='b';
  const second=save.write(t);
  t.result='c';
  await save.drain();
  await Promise.all([first,second]);
  assert.deepEqual(order,['a','b']);
});

test('the entire user result must survive closing, including negations, signs and part numbers', () => {
  for (const [source, altered] of [
    ['未更换传感器', '已更换传感器'], ['已经更换传感器', '未更换传感器'],
    ['没有更换传感器', '更换传感器'], ['已更换12号热电偶', '已更换2号热电偶'],
    ['更换了 2 号热电偶', '更换了 2 号热电偶并复位'], ['已校准至 -1.25', '已校准至 1.25'],
    ['未更换传感器，已紧固 12 号接头','已紧固 12 号接头'], ['已更换传感器','已更换传感器并复位'],
  ]) {
    const item=task('请把 IDF-01 的工单 WO-EVAL-17 关掉，处理结果：'+source);
    const policy=proposalPolicy(item);
    const check=(note:string,deviceCode='IDF-01')=>matchesProposal(item,policy,'update_workorder',
      {deviceCode,workorderId:'WO-EVAL-17',status:'closed',note});
    assert.equal(check(source),true,source);
    assert.equal(check(altered),false,altered);
    assert.equal(check(source,'RHF-01'),false);
  }
  const item=task('请关闭工单 WO-101');
  assert.equal(matchesProposal(item,proposalPolicy(item),'update_workorder',
    {workorderId:'WO-101',status:'closed',note:'关闭工单'}),false);
});

test('create binds one alert target and ignores identifiers in quoted notes',()=>{
  const proposed=(item:Task,alertId?:string)=>matchesProposal(item,proposalPolicy(item),'create_workorder',{deviceCode:'RHF-01',alertId});
  const request=task('给 RHF-01 的告警 ALM-01 建工单，备注「请参考 ALM-02」');
  assert.equal(proposed(request,'ALM-01'),true);
  assert.equal(proposed(request,'ALM-02'),false);
  assert.equal(proposed(request),false);
  assert.equal(proposed({...request,alertId:'ALM-03'},'ALM-03'),false);
  const noAlert=task('给 RHF-01 建个工单，备注“参考 ALM-02”');
  assert.equal(proposed(noAlert,'ALM-02'),false);
  assert.equal(proposed(noAlert),true);
});

test('a planned write is not a grant and a read-only or resumed turn cannot acquire one',()=>{
  const item=task('关闭工单 WO-101，已更换传感器');
  const policy=proposalPolicy(item)!;
  const create=(readOnly:boolean,resume?:Task)=>new TaskScheduler(item,'planner',Date.now()+30000,
    controller.signal,resume,{readOnly,action:policy.action});
  const fresh=create(false);
  assert.equal(fresh.trace.action,'update_workorder');
  assert.equal(fresh.proposal,undefined);
  fresh.setProposal(policy,'preset');
  assert.equal(fresh.proposal,policy);
  fresh.setProposal(policy,'deny');
  assert.equal(fresh.proposal,undefined);
  for(const locked of [create(true),create(false,task())]) {
    for(const gate of ['allow','fallback','preset'] as const) {
      locked.setProposal(policy,gate);
      assert.equal(locked.proposal,undefined);
      assert.equal(locked.trace.writeGate,'deny');
    }
  }
});
