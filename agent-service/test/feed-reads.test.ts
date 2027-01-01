import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createFeedReader,planFeeds,type FeedTools,type Feed} from '../src/feed-reads.js';
import type {Task} from '../src/store.js';
import {HttpError,type Device} from '../src/industrial.js';
import {alertReviewPlan} from '../src/alert-analysis.js';
import {TaskAccessError} from '../src/task-access.js';
import {planTurn} from '../src/operations-plan.js';
import {requestsProtectedData} from '../src/general-chat.js';

const task=(prompt:string)=>({prompt,owner:'test',turn:1,deviceCode:'',evidence:[]} as unknown as Task);
const names={alarms:'告警',workorders:'工单',notices:'通知'};
const orders:Feed[][]=[
  ['alarms','workorders','notices'],['alarms','notices','workorders'],
  ['notices','alarms','workorders'],['notices','workorders','alarms'],
  ['workorders','alarms','notices'],['workorders','notices','alarms'],
];

function fixture(){
  const calls:string[]=[];
  const abort=new AbortController();
  const tools:FeedTools={
    signal:abort.signal,progress:async()=>{},verify:async()=>{},
    catalog:async()=>({end:'2026-11-08T04:45:00Z',evidenceId:'E'+(calls.length+1),
      devices:[{code:'IDF-01',permissions:['alarms.read']}] as Device[]}),
    alarms:async query=>{
      calls.push('alarms');
      return {...query,evidenceId:'E'+calls.length,alerts:[],stats:{totalCount:0}};
    },
    records:async(kind,deviceCode)=>{
      calls.push(kind);
      return {recordType:kind,deviceCode,evidenceId:'E'+calls.length,records:[]};
    },
  };
  return {tools,calls,abort};
}

test('recent feeds honor each ordering and expose no write capability',async()=>{
  for(const feeds of orders) {
    const question=task('最近有什么'+feeds.map(k=>names[k]).join('、')+'？');
    const {route,goals,readOnly}=planTurn(question,{history:[]},true);
    assert.equal(route.kind,'feed_read');
    assert.equal(readOnly,true);
    assert.equal(requestsProtectedData(question),true);
    assert.deepEqual(goals,feeds);
    const {tools,calls}=fixture();
    const answer=await createFeedReader(tools).run(route,question,[]);
    assert.deepEqual(calls,feeds);
    assert.equal(answer.outcome,'complete');
    assert.deepEqual(answer.missing,[]);
    assert.deepEqual(answer.text.match(/\[E\d+\]/gu),['[E1]','[E2]','[E3]']);
  }
});

test('do not strip modifiers, intentions or cross-device restrictions to fit a list',()=>{
  for(const text of ['最近的工单和告警，帮我发布通知','最近有什么通知和工单，再创建一个工单',
    '最近的工单和报警，先不要查告警','查 IDF-01 的告警和 RHF-01 的工单',
    '最近的通知和告警只要严重的','昨天的告警和通报','查告警和关联工单','只用上一轮结果，查告警和工单',
    '最近的告警和告警','最近有什么通知和工单，申请协查']) {
    assert.equal(planFeeds(task(text),[]),undefined,text);
  }
});

test('one failed feed preserves other receipts, and an outage never becomes an empty list',async()=>{
  for(const status of [403,503]){
    const {tools,calls}=fixture();
    const original=tools.records;
    tools.records=async(kind,device)=>{
      if(kind==='notices') throw new HttpError(status,'internal error');
      return original(kind,device);
    };
    const question=task('查看最近的工单、班次通报和告警，只读。');
    const plan=planFeeds(question,[])!;
    const answer=await createFeedReader(tools).run(plan,question,[]);
    assert.equal(answer.outcome,'partial');
    assert.deepEqual(calls,['workorders','alarms']);
    assert.deepEqual(answer.missing,['notices']);
    assert.match(answer.text,status===403?/没有查看班次通报的权限/:/暂时无法读取班次通报/);
    assert.doesNotMatch(answer.text,/暂无班次通报|internal error/);
  }
});

test('scope failure cannot broaden a device order query, unlike independent recent feeds',async()=>{
  const {tools,calls}=fixture();
  tools.catalog=async()=>{throw new HttpError(503,'busy');};
  for(const [prompt,expected] of [['查一下 IDF-01 最近的告警，顺便查工单',[]],['最近的告警和工单',['workorders']]] as const){
    const question=task(prompt);
    const answer=await createFeedReader(tools).run(planFeeds(question,[])!,question,[]);
    assert.deepEqual(calls,expected);
    assert.equal(answer.outcome,'partial');
  }
});

test('a cancelled or revoked task never runs the next feed',async()=>{
  for (const cancelled of [false,true]) {
    const {tools,calls,abort}=fixture();
    tools.progress=async()=>{
      if(cancelled) abort.abort(new Error('cancelled'));
      else throw new TaskAccessError();
    };
    const question=task('最近有什么通知和工单？');
    await assert.rejects(createFeedReader(tools).run(planFeeds(question,[])!,question,[]),
      cancelled ? /cancelled/ : TaskAccessError);
    assert.deepEqual(calls,['notices']);
  }
});

test('a mismatched record receipt cannot answer a different question',async()=>{
  const {tools}=fixture();
  tools.records=async()=>({recordType:'notices',evidenceId:'E1',records:[{content:'不应展示'}]});
  const result=await createFeedReader(tools).records('workorders','IDF-01');
  assert.equal(result.outcome,'partial');
  assert.doesNotMatch(result.text,/不应展示|暂无/);
});

test('a workorder reference never implies permission to include peer readings',()=>{
  assert.deepEqual(alertReviewPlan('为什么最近会出现转速告警？'),{peers:false,compact:true});
  assert.deepEqual(alertReviewPlan('分析这条告警的变化过程和关联工单。'),{peers:false,compact:false});
  assert.equal(alertReviewPlan('分析告警变化过程、关联设备影响及排查步骤。').peers,true);
  assert.equal(alertReviewPlan('只看本机，不要查询关联设备。').peers,false);
});

test('denied alarms cite the actual directory receipt after an earlier record',async()=>{
  const {tools,calls}=fixture();
  tools.catalog=async()=>({devices:[],end:'2026-11-08T04:45:00Z',evidenceId:'E2'});
  const question=task('最近的工单和告警');
  const result=await createFeedReader(tools).run(planFeeds(question,[])!,question,[]);
  assert.equal(result.outcome,'partial');
  assert.deepEqual(result.missing,['alarms']);
  assert.match(result.text,/暂无检修工单 \[E1\][\s\S]*没有可查看的设备告警 \[E2\]/);
  assert.deepEqual(calls,['workorders']);
});
