import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generatedIssues,reviewSections} from '../src/answer-review.js';
import {listRequest,resolveList} from '../src/list-recall.js';
import {recordWindow} from '../src/business-context.js';
import {planConditional,runConditional} from '../src/conditional-read.js';
import {planTurn} from '../src/operations-plan.js';
import type {Evidence,Task} from '../src/store.js';
import type {Delivery} from '../src/turn-delivery.js';
import type {Device} from '../src/industrial.js';

const code='RHF-01',order='WO-20261230-12';
const request=(prompt:string)=>({prompt,deviceCode:'',owner:'u',conversationId:'c',turn:15,evidence:[]} as Task);
const section=(text:string)=>({text,outcome:'complete' as const});
const data=(id:string,tool:string,body:object)=>({actor:'coordinator',tool,id,data:body} as Evidence);
const work:Delivery={goal:'workorders',deviceCode:code,recordId:order,state:'verified',ref:'E1'};
const notice:Delivery={goal:'notices',state:'verified',ref:'E2'};
const t=request('查一号炉的工单和最近的通知');
t.evidence=[data('E1','query_platform_records',{records:[{id:order}]}),data('E2','query_platform_records',{records:[]})];
const line=section(code+' · '+order+' [E1]'),news=section('暂无通报 [E2]。');

test('the final answer must contain each verified section with its own citation',()=>{
  const valid=reviewSections(t,[work,notice],[line,news],line.text+'\n\n'+news.text);
  assert.deepEqual(valid.review,{checked:2,flags:[]});
  const omitted=reviewSections(t,[work,notice],[line,news],news.text);
  assert.deepEqual(omitted.review.flags,[{index:0,issue:'omitted'}]);
  assert.ok(omitted.text.includes(news.text));
  for (const [text,issue] of [[line.text.replace('E1','E2'),'citation'],[line.text.replace(code,'IDF-01'),'scope'],
    [line.text.replace(order,'WO-99'),'record'],[line.text+' [E5]','citation']]) {
    const reviewed=reviewSections(t,[work],[section(text)],text);
    assert.equal(reviewed.review.flags[0]?.issue,issue);
    assert.ok(!reviewed.text.includes(text));
  }
});
test('empty data cannot stand in for a denial, nor can a chapter from another device pass review',()=>{
  const denial={...work,state:'denied' as const};
  assert.equal(reviewSections(t,[denial],[section('没有工单')],'没有工单').review.flags[0].issue,'denial');
  const manual=request('查手册');
  manual.evidence=[data('E1','search_knowledge',{chunks:[{id:'X',title:'点检'}],applicability:[{deviceCode:'IDF-01',deviceChapterIds:['X']}]})];
  const text='RHF-01 点检 [E1]';
  assert.equal(reviewSections(manual,[{...work,goal:'knowledge'}],[section(text)],text).review.flags[0].issue,'manual');
});
test('a wrong reading removes the unsupported comparison as well as the affected section',()=>{
  const m=request('对比温度');
  m.evidence=[data('E1','query_metric_history',{lastValue:900,unit:'°C'})];
  const bad='RHF-01 末次为 999 °C [E1]。';
  const reviewed=reviewSections(m,[{...work,goal:'history'}],[section(bad)],'一号炉更高。\n'+bad);
  assert.equal(reviewed.review.flags[0].issue,'sample');
  assert.doesNotMatch(reviewed.text,/更高|999/);
});
test('generated answer checks distinguish speculation, fabricated order IDs and needless length',()=>{
  const history=data('E3','compare_metrics',{});
  const issues=(text:string,prompt='请一句话回答')=>generatedIssues(request(prompt),text,[...t.evidence,history]);
  assert.deepEqual(issues('转速下降，无法证明供电波动导致降速 [E3]。'),[]);
  assert.ok(issues('已证实供电波动导致降速 [E3]。').length);
  assert.ok(issues('工单 WO-999 已处理 [E1]。').length);
  assert.deepEqual(issues(order+' 待处理 [E1]。'),[]);
  const long='待核对。'.repeat(60);
  assert.ok(issues(long).length);
  assert.deepEqual(issues(long,'请给出详细说明'),[]);
  assert.ok(issues(long+'\n'+long,'请给出详细说明').length);
});
function list(turn=1) {
  const rows=[{id:order,deviceCode:code}];
  const info={recordType:'workorders',deviceCode:code,...recordWindow(rows,{kind:'workorders',deviceCode:code},3)};
  return {...request('查一号炉工单'),turn,status:'completed',outcome:'complete',
    evidence:[data('E1','query_platform_records',info)],execution:{route:'workorder_list',deliveries:[{...work,recordId:undefined}]}} as Task;
}
test('archived lists require the same owner, conversation, device focus and a verified source',()=>{
  const now=request('回到第1轮的第一张工单，现在进度呢');
  const ref=listRequest(now)!;
  const previous=list();
  assert.equal(resolveList(now,ref,[previous]).kind,'read');
  for (const change of [{owner:'other'},{conversationId:'d'},{turn:2},{deviceCode:'IDF-01'},{status:'failed'},
    {outcome:'denied'},{proposals:['p']},{evidence:[]},{execution:{route:'business_read',deliveries:[{...work,state:'denied'}]}}]) {
    assert.equal(resolveList(now,ref,[{...previous,...change} as Task]).kind,'clarify');
  }
  const seed={accessTag:'scope',history:[],sourceLists:[previous]};
  const plan=planTurn(now,seed,true);
  assert.equal(plan.route.kind,'business_read');
  assert.equal(plan.restoredTurn,1);
  assert.deepEqual(plan.selected,[]);
  assert.equal(plan.targets[0].recordId,order);
  assert.equal(planTurn(now,{...seed,accessTag:undefined},true).route.kind,'clarify_reference');
});
test('topic recall requires a unique list or an explicit most recent selection',()=>{
  const now=request('回到之前一号炉的工单，第一张呢');
  assert.equal(resolveList(now,listRequest(now)!,[list(8),list()]).kind,'clarify');
  const latest=request('回到上次一号炉的工单，第一张呢');
  const picked=resolveList(latest,listRequest(latest)!,[list(8),list()]);
  assert.equal(picked.kind,'read');
  assert.equal(picked.turn,8);
  assert.equal(listRequest(request('只用第1轮的第一张工单复述当时的处理结果')),undefined);
  assert.equal(listRequest(request('回到第1轮，关闭第一张工单'))?.blocked,true);
});
const question='查一号炉最近的告警，有未处理的就查关联工单，没有工单再看手册第一步';
const plan=planConditional(request(question))!;
test('read conditions never absorb edits, unsupported dates, mismatched filters or extra goals',()=>{
  assert.equal(plan.manual,'unlinked');
  assert.equal(planTurn(request(question),{history:[]},true).readOnly,true);
  for (const prompt of [question+'并建单',question+'再查通报',question.replace('最近','昨天'),question.replace('最近','严重'),
    '查一号炉告警，如果有就查关联工单并','查一号炉告警，如果有就帮我建单']) {
    assert.equal(planConditional(request(prompt)),undefined,prompt);
  }
});
const catalog={devices:[{code,permissions:['alarms.read','workorder.read','knowledge.read']} as Device],end:'2026-11-08T04:45:00.000Z'};
const alert={deviceCode:code,id:'A',title:'炉温偏高',metric:'temperature',dispositionStatus:'investigating',occurredAt:catalog.end};
test('truncated, mismatched or duplicate alarm data cannot trigger a dependent read',async()=>{
  for (const patch of [{alertsTruncated:true},{stats:{totalCount:2}},{deviceCode:'IDF-01'},
    {alerts:[alert,alert],stats:{totalCount:2}},{from:'wrong'},{evidenceId:'H1E2'},
    {alerts:[{...alert,dispositionStatus:undefined}]},{alerts:[{...alert,dispositionStatus:'unknown'}]}]) {
    let calls=0;
    const result=await runConditional(plan,catalog,{
      signal:new AbortController().signal,verify:async()=>{},
      alarms:async scope=>({...scope,alerts:[alert],stats:{totalCount:1},evidenceId:'E1',...patch}),
      orders:async()=>{calls++;return {deviceCode:code,alertId:alert.id,records:[],evidenceId:'E2',hasMore:false};},manual:async()=>{calls++;},
    });
    assert.equal(calls,0);
    assert.notEqual(result.outcome,'complete');
  }
});
test('an existing link and an empty order response conflict, so a missing-order condition is unknown',async()=>{
  let calls=0;
  const result=await runConditional(plan,catalog,{
    signal:new AbortController().signal,verify:async()=>{},
    alarms:async scope=>({...scope,alerts:[{...alert,workorderId:order}],stats:{totalCount:1},evidenceId:'E1'}),
    orders:async()=>({deviceCode:code,alertId:alert.id,records:[],evidenceId:'E2',hasMore:false}),manual:async()=>{calls++;},
  });
  assert.equal(calls,0);
  assert.equal(result.outcome,'partial');
  assert.equal(result.branches[1].reason,'unknown');
});
test('cancellation after alarm lookup stops the branch before the next read',async()=>{
  const c=new AbortController();
  let calls=0;
  await assert.rejects(runConditional(plan,catalog,{
    signal:c.signal,verify:async()=>{},
    alarms:async scope=>{c.abort();return {...scope,alerts:[alert],stats:{totalCount:1},evidenceId:'E1'};},
    orders:async()=>{calls++;return {deviceCode:code,alertId:alert.id,records:[],evidenceId:'E2',hasMore:false};},manual:async()=>{calls++;},
  }),{name:'AbortError'});
  assert.equal(calls,0);
});
