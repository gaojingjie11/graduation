import {test} from 'node:test';
import assert from 'node:assert/strict';
import {businessFollowUp,listSource,recordWindow} from '../src/business-context.js';
import {planBusinessRead} from '../src/business-plan.js';
import {readBusiness} from '../src/business-reader.js';
import {planMetricReview} from '../src/metric-review.js';
import {checkDelivery,turnTargets} from '../src/turn-delivery.js';
import {planTurn} from '../src/operations-plan.js';
import type {Task} from '../src/store.js';

function task(prompt:string,turn=1) {
  return {owner:'a',conversationId:'c',turn,status:'completed',deviceCode:'',prompt,evidence:[],outcome:'complete'} as Task;
}
const rows=Array.from({length:10},(_,i)=>({id:'WO-'+(i+1),deviceCode:'RHF-01'}));
const orders={kind:'workorders' as const,deviceCode:'RHF-01'};
function source() {
  const data={recordType:'workorders',deviceCode:'RHF-01',...recordWindow(rows,orders,3)};
  const last=task('查一号炉工单');
  last.evidence=[{id:'E1',tool:'query_platform_records',actor:'coordinator',data}] as Task['evidence'];
  last.execution={route:'workorder_list',deliveries:[{goal:'workorders',deviceCode:'RHF-01',ref:'E1',state:'verified'}]} as Task['execution'];
  return last;
}
test('a device group expands into separate goals, each account query runs once',()=>{
  const turn=planTurn(task('分别查一号风机与一号炉的告警和工单，再看我的协查申请和班次通报'),{history:[]},true);
  assert.equal(turn.readOnly,true);
  assert.equal(turn.route.kind,'business_read');
  assert.deepEqual(turn.targets.map(t=>[t.goal,t.deviceCode]),[
    ['alarms','IDF-01'],['alarms','RHF-01'],['workorders','IDF-01'],['workorders','RHF-01'],
    ['access_requests',undefined],['notices',undefined],
  ]);
  assert.deepEqual(planBusinessRead(task('查一号炉的告警和一号风机的工单，再看待我审批的协查申请'))?.steps,[
    {kind:'alarms',deviceCode:'RHF-01'},{kind:'workorders',deviceCode:'IDF-01'},{kind:'access_requests',requests:'review'},
  ]);
});
test('unconsumed qualifiers and writes cannot silently become recent reads',()=>{
  for (const prompt of ['查一号炉昨天的告警和工单','查告警和工单，只要已关闭的','查一号炉的工单和发布通报',
    '查告警和工单，如果有就建单','查一号风机、二号风机和一号炉的告警和工单','查一号炉的告警和一号炉的告警',
    '查一号炉和二号炉的通报','查一号炉的工单和待审批的协查申请，顺便批准第一条']) {
    assert.equal(planBusinessRead(task(prompt)),undefined,prompt);
  }
});
test('history cannot cross identity, focus, turn gaps, pending writes or failed answers',()=>{
  const now=task('第二张工单进度',2);
  const last=source();
  assert.equal(listSource(now,[last]),last);
  for (const patch of [{conversationId:'x'},{owner:'b'},{deviceCode:'IDF-01'},{turn:0},
    {status:'failed' as const},{alertId:'ALM-1'},{proposals:['p']},{context:{ordinary:true} as Task['context']}]) {
    assert.equal(listSource(now,[{...last,...patch}]),undefined);
  }
  assert.equal(listSource({...now,turn:3},[last]),undefined);
});
test('only displayed IDs in a matching verified receipt can become follow-up targets',()=>{
  const last=source();
  const pick=(prompt:string)=>businessFollowUp(task(prompt,2),last);
  assert.equal(pick('第二张工单进度')?.kind,'business_read');
  for (const prompt of ['第4张工单呢','第一张工单关闭','IDF-01的第一张工单呢','第0张工单']) {
    assert.equal(pick(prompt)?.kind,'clarify',prompt);
  }
  const delivery=last.execution!.deliveries![0];
  delivery.state='denied';
  assert.equal(pick('第二张工单进度')?.kind,'clarify');
  delivery.state='verified';
  delivery.ref='E2';
  assert.equal(pick('第二张工单进度')?.kind,'clarify');
  delivery.ref='E1';
  const data=last.evidence[0].data as {view:{ids:string[]}};
  data.view.ids[1]='WO-9';
  assert.equal(pick('第二张工单进度')?.kind,'clarify');
});
test('a detail must not revive a page across an unrelated turn or a missing parent',()=>{
  const detail=source();
  detail.turn=3;
  detail.context={selectedTurns:[1]} as Task['context'];
  detail.execution!.route='business_read';
  detail.execution!.deliveries![0].recordId='WO-1';
  const now=task('第一张工单呢',4);
  for (const history of [[source(),task('看看通报',2),detail],[source(),detail],[detail]]) {
    const previous=listSource(now,history);
    assert.equal(previous,detail);
    assert.equal(businessFollowUp(now,previous)?.kind,'clarify');
  }
});
test('duplicate keys disable selection, changes restart at page one, removed IDs never shift',()=>{
  assert.equal(recordWindow([...rows,rows[0]],orders,3).view,undefined);
  const {revision}=recordWindow(rows,orders,3).view!;
  const next={...orders,page:{offset:3,limit:3,revision}};
  assert.deepEqual(recordWindow(rows,next,3).view?.ids,['WO-4','WO-5','WO-6']);
  const changed=recordWindow(rows.slice(1),next,3);
  assert.equal(changed.changed,true);
  assert.equal(changed.view?.offset,0);
  assert.deepEqual(recordWindow(rows.slice(1),{...orders,recordId:'WO-1'},3).records,[]);
  assert.deepEqual(recordWindow(rows,{...orders,recordId:'WO-10'},3).records,[rows[9]]);
});
test('a revoked session stops the remaining reads and any draft output',async()=>{
  const controller=new AbortController();
  const calls:string[]=[];
  await assert.rejects(readBusiness({kind:'business_read',steps:[orders,{kind:'notices'}]},{
    canReview:false,signal:controller.signal,
    alarms:async()=>{throw Error('unexpected');},
    records:async kind=>{calls.push(kind);return {evidenceId:'E1',recordType:kind,records:[],deviceCode:'RHF-01'};},
    verify:async()=>{throw Error('revoked');},progress:async()=>{calls.push('draft');},
  }),/revoked/);
  assert.deepEqual(calls,['workorders']);
});
test('per-step denial is independent of another device in the same goal category',()=>{
  const last=source();
  const targets=turnTargets({kind:'business_read',steps:[{...orders,deviceCode:'IDF-01'},orders]});
  assert.deepEqual(checkDelivery(last,targets,[],['denied','complete']).deliveries.map(d=>d.state),['denied','verified']);
});
test('metric review binds both histories to their exact time window and separate guides',()=>{
  const turn=planTurn(task('比较一号风机和二号风机昨天的转速，再给出各自手册第一步'),{history:[]},true);
  assert.equal(turn.route.kind,'metric_review');
  assert.equal(turn.readOnly,true);
  const target={...turn.targets[0],window:{from:'start',to:'end'}};
  const t=task('测试');
  t.evidence=[{id:'E1',actor:'data',tool:'query_metric_history',data:{
    kind:'history',deviceCode:'IDF-01',metric:'rpm',coverage:{requestedFrom:'other',requestedTo:'end'},
  }}] as Task['evidence'];
  assert.equal(checkDelivery(t,[target]).deliveries[0].state,'missing');
  assert.equal(turn.targets.length,4);
  assert.equal(planMetricReview(task('比较一号风机和二号风机昨天的转速，再给出各自手册第一步并建单')),undefined);
  assert.equal(planMetricReview(task('比较一号风机和一号风机昨天的转速，再给出各自手册第一步')),undefined);
});
