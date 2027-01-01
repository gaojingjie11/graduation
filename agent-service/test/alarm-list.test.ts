import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createFeedReader,type FeedTools} from '../src/feed-reads.js';
import {planTurn} from '../src/operations-plan.js';
import {referencedAlert} from '../src/alert-review.js';
import type {Task} from '../src/store.js';
import type {Alert,Device} from '../src/industrial.js';

const time=(i:number)=>new Date(Date.UTC(2026,10,i)).toISOString();
const code='FM-01';
const task=(prompt:string,turn=2)=>({owner:'a',conversationId:'session',deviceCode:'',prompt,turn,evidence:[]} as unknown as Task);

async function fixture(ids?:string[]) {
  // Source order differs from date order and from severity-first display order.
  const alerts=Array.from({length:5},(_,i)=>({
    id:ids?.[i] ?? 'A'+i,title:'事件'+i,deviceCode:code,occurredAt:time(i+2),
    dispositionStatus:i===4?'resolved':'investigating',severity:i===1?'critical':'warning',
  } as Alert));
  const receipt:Record<string,unknown>={kind:'alarms',stats:{totalCount:5},evidenceId:'E2'};
  const calls:unknown[]=[];
  let permitted=true;
  const tools:FeedTools={
    signal:new AbortController().signal,progress:async()=>{},verify:async()=>{},
    catalog:async()=>({end:time(7),devices:[{code,permissions:permitted?['alarms.read']:[]}] as Device[],evidenceId:'E1'}),
    alarms:async query=>{calls.push(query);return Object.assign(receipt,query,{alerts:structuredClone(alerts)});},
    records:async()=>{throw new Error('unexpected');},
  };
  const initial={...task('FM-01 近 6 天的待处理告警',1),status:'completed',execution:{route:'feed_read'},
    evidence:[{actor:'data',tool:'query_alarms',data:receipt}]} as unknown as Task;
  const reader=createFeedReader(tools);
  const {route}=planTurn(initial,{history:[]},true);
  assert.equal(route.kind,'feed_read');
  const first=await reader.run(route,initial,[]);
  assert.equal(first.outcome,'complete');
  initial.outcome=first.outcome;
  const plan=(prompt:string,overrides:Partial<Task>={})=>planTurn({...task(prompt),...overrides},{history:[initial]},true);
  async function page(prompt='下一页') {
    const next=plan(prompt);
    assert.equal(next.route.kind,'feed_read');
    assert.equal(next.readOnly,true);
    assert.equal(next.sourceTurn,1);
    return reader.run(next.route,task(prompt),[initial]);
  }
  return {initial,receipt,calls,alerts,plan,page,first,revoke:()=>{permitted=false;}};
}

test('ordinal binding follows the visible filtered severity order and verifies exact identity',async()=>{
  const {first,plan,alerts}=await fixture();
  assert.match(first.text,/第 1 条.*事件1[\s\S]*第 2 条.*事件3[\s\S]*第 3 条.*事件2/u);
  assert.doesNotMatch(first.text,/事件4|事件0/);
  const {route}=plan('第二条呢？');
  assert.equal(route.kind,'alert_status');
  assert.equal(route.reference.statusOnly,true);
  assert.equal(referencedAlert(alerts,route.reference)?.id,'A3');
  for (const changed of [{title:'另一条'},{deviceCode:'FM-02'},{occurredAt:time(2)}]) {
    assert.equal(referencedAlert([{...alerts[3],...changed}],route.reference),undefined);
  }
  const {alarmDraft}=plan('帮我给第二条告警建个工单');
  assert.equal(alarmDraft?.policy.alertId,'A3');
  assert.equal(alarmDraft?.policy.device,code);
});

test('navigation rechecks the original scope and does not silently shift a changed list',async()=>{
  const {page,calls,plan}=await fixture();
  const second=await page('还有呢');
  assert.deepEqual(calls,[{deviceCode:code,from:time(1),to:time(7)},{deviceCode:code,from:time(1),to:time(7)}]);
  assert.match(second.text,/第 4 条.*事件0/u);
  assert.doesNotMatch(second.text,/事件1|下一页/);
  assert.equal(plan('给它建单').alarmDraft,undefined);
  assert.equal(plan('给第一条建单').alarmDraft,undefined);
  assert.equal(plan('给这页第一条建单').alarmDraft?.policy.alertId,'A0');
  assert.equal(plan('下一页').route.kind,'clarify_reference');
  const changed=await fixture();
  changed.alerts[0].dispositionStatus='resolved';
  assert.match((await changed.page()).text,/列表有变化.*第一页[\s\S]*第 1 条/u);
  const denied=await fixture();
  denied.revoke();
  assert.equal((await denied.page()).outcome,'denied');
  assert.equal(denied.calls.length,1);
});

test('ambiguous, stale or incomplete references cannot authorize a proposal',async()=>{
  const {plan,initial,receipt}=await fixture();
  const command='给第二条建单';
  for (const overrides of [{turn:3},{owner:'b'},{conversationId:'other'},{deviceCode:'RHF-01'}]) {
    assert.equal(plan(command,overrides).route.kind,'clarify_reference');
  }
  for (const prompt of ['给第四条建单','给第0条建单','给第二条和第三条建单','先别给第二条建单','如果超限给第二条建单',
      '我应该给第二条建单吗','帮我给第二条建单并发布通报','给第二条建单？']) {
    const result=plan(prompt);
    assert.equal(result.route.kind,'clarify_reference',prompt);
    assert.equal(result.alarmDraft,undefined,prompt);
  }
  for (const patch of [{alertsTruncated:true},{stats:{totalCount:7}},{page:undefined},{page:{offset:1,limit:3}},{filter:'bad'}]) {
    const saved={...receipt};
    Object.assign(receipt,patch);
    assert.equal(plan(command).route.kind,'clarify_reference');
    Object.assign(receipt,saved);
  }
  initial.outcome='partial';
  assert.equal(plan(command).route.kind,'clarify_reference');
  initial.outcome='complete';
  initial.evidence.push({...initial.evidence[0],tool:'query_platform_records'});
  assert.equal(plan(command).route.kind,'clarify_reference');
});

test('missing or duplicate incident identifiers are never replaced by device-only drafts',async()=>{
  for (const ids of [['A3'],['A0','A1','A2',''],['A0','A1','A2','invalid id']]) {
    const {plan}=await fixture(ids);
    const turn=plan('给第二条告警建单');
    assert.equal(turn.route.kind,'clarify_reference');
    assert.equal(turn.alarmDraft,undefined);
  }
});
