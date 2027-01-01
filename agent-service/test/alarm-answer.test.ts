import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alarmAnswer, alarmClaimIssues, needsAlarmEvidence } from '../src/alarm-answer.js';
import { incidentLimits } from '../src/alert-analysis.js';
import { completionIssues } from '../src/runtime.js';
import { industrialTools } from '../src/tools.js';
import type { Evidence, Task } from '../src/store.js';

const start='2026-11-02T00:00:00Z', liveStart='2026-12-07T08:20:00Z', end='2026-12-08T01:00:00Z';
const alerts=[
  {deviceCode:'FM-01',deviceName:'精轧',title:'带钢速度低于下限',occurredAt:end,severity:'warning',dispositionStatus:'investigating'},
  {deviceCode:'IDF-01',deviceName:'一号引风机',title:'转速低于下限',occurredAt:'2026-11-05T02:00:00Z',severity:'critical',dispositionStatus:'unacknowledged'},
  {deviceCode:'IDF-01',deviceName:'一号引风机',title:'旧记录',occurredAt:'2026-11-04T08:30:00Z',severity:'critical',dispositionStatus:'resolved'},
];
const query = industrialTools({overview:async()=>({
  start:liveStart,end,datasetStart:start,alerts:[...alerts,{...alerts[0],deviceCode:'RHF-01',title:'不可见告警'}],
  devices:['FM-01','IDF-01'].map(code=>({code,permissions:['alarms.read']})),
})} as never).find(tool=>tool.name==='query_alarms')!;
async function read(scope:Record<string,string>={}) {
  return {...(await query.execute('read',scope)).details as Record<string,unknown>,evidenceId:'E2'};
}

test('alarm summary uses authorized records, event time and device/status totals, never the live start', async()=>{
  const data = await read();
  const result = alarmAnswer(data,{summary:true});
  assert.match(result,/2026-11-02 08:00 至 2026-12-08 09:00.*共 3 条告警.*2 条告警待关注.*已关闭 1 条.*\[E2\]/);
  assert.match(result,/严重 2 条.*预警 1 条.*IDF-01 2 条.*FM-01 1 条/);
  assert.match(result,/带钢速度低于下限.*排查中[\s\S]*转速低于下限.*待处理[\s\S]*旧记录.*已关闭/);
  assert.doesNotMatch(result,/不可见|RHF-01|critical|warning/);
  const earlier = {to:'2026-12-07T00:59:59.999Z'};
  const prior = alarmAnswer(await read(earlier),{summary:false,...earlier});
  assert.match(prior,/2026-12-07 09:00 之前.*共 2 条告警/);
  assert.doesNotMatch(prior,/带钢|12-08/);
});

test('filtered results report matching counts, keep severity priority and do not mutate the receipt',async()=>{
  const data = await read();
  const pending = alarmAnswer(data,{summary:false,filter:'pending'});
  assert.match(pending,/2 条告警待关注.*\[E2\][\s\S]*转速低于下限.*严重.*待处理[\s\S]*带钢速度低于下限.*预警.*待处理/);
  assert.doesNotMatch(pending,/旧记录/);
  assert.match(alarmAnswer(data,{summary:true,filter:'critical'}),/严重告警 2 条[\s\S]*1 条告警待关注.*已关闭 1 条/);
  const closed = alarmAnswer(data,{summary:false,filter:'resolved'});
  assert.match(closed,/已关闭告警 1 条[\s\S]*旧记录/);
  assert.doesNotMatch(closed,/低于下限/);
  assert.deepEqual(data.alerts,alerts);
  const single = {deviceCode:'IDF-01',to:'2026-11-04T10:00:00Z'};
  assert.match(alarmAnswer(await read(single),{...single,summary:false,filter:'pending'}),/1 条告警均已关闭/);
  assert.match(alarmAnswer(await read(single),{...single,summary:false,filter:'warning'}),/预警 0 条/);
});

test('empty time range, missing coverage, out of range and incomplete evidence are distinct',async()=>{
  for (const [scope,pattern] of [
    [{to:'2026-11-01T01:00:00Z'},/最早可查时间为 2026-11-02 08:00.*无法核实更早/],
    [{from:'2026-12-10T00:00:00Z',to:'2026-12-11T00:00:00Z'},/授权数据仅更新至/],
    [{from:'2026-11-06T00:00:00Z',to:'2026-11-07T00:00:00Z'},/授权范围内没有告警/],
    [{from:'2026-11-01T00:00:00Z',to:'2026-11-07T00:00:00Z'},/授权数据范围为.*范围外的告警无法核实/],
  ] as const) {
    assert.match(alarmAnswer(await read(scope),{...scope,summary:false}),pattern);
  }
  const data = await read();
  for (const input of [{...data,alertsTruncated:true},{...data,alerts:[]},{...data,to:liveStart},{...data,evidenceId:'E1][E99'}]) {
    assert.match(alarmAnswer(input,{summary:true}),/无法确认数量/);
  }
});

test('alarm evidence is required for business reads only',()=>{
  for (const query of ['总结下最近的报警','统计一下最近的告警分布','更早的报警呢','昨天的警报','请列出全部警告','先查 IDF-01 的告警再查工单']) {
    assert.equal(needsAlarmEvidence(query),true,query);
  }
  for (const query of ['什么是告警','怎么查告警','只用刚才的结果总结告警','请帮我润色告警模板','不要查告警','查工单','我有没有权限查报警','查询告警需要什么权限','这个告警怎么排查','帮我建工单，备注「查询报警」','如果有告警就建工单']) {
    assert.equal(needsAlarmEvidence(query),false,query);
  }
});

const catalog={id:'E1',tool:'get_catalog',data:{start:liveStart,end}} as Evidence;
const receipt=(data:object)=>({id:'E2',tool:'query_alarms',actor:'data',data}) as Evidence;
const task=(prompt:string,alarm?:Evidence)=>({prompt,evidence:alarm?[catalog,alarm]:[catalog]}) as Task;
test('catalog, incorrect counts, false negatives and incorrect references fail validation',async()=>{
  const entry = receipt(await read());
  const q='统计一下最近的告警分布';
  assert.ok(alarmClaimIssues(task(q),'没有告警 [E1]。',[catalog]).length);
  for (const answer of ['最近24小时共有99条告警 [E2]。','最近24小时共有3条告警 [E2]。','共 99 条告警 [E2]。','告警总数为99 [E2]。','告警共二十三条 [E2]。','没有告警 [E2]。','共有三条告警，其中严重 3 条 [E2]。','FM-01 共 3 条告警 [E2]。','FM-01 2 条告警 [E2]。','2 条严重未关闭告警 [E2]。','共 3 条告警 [E1]。装置见 [E2]。']) {
    assert.ok(alarmClaimIssues(task(q,entry),answer,[catalog,entry]).length,answer);
  }
  for (const answer of ['共 3 条告警，其中严重 2 条，预警 1 条 [E2]。','共 3 条告警（严重 2 条，预警 1 条） [E2]。','两条严重告警，1 条预警 [E2]。','IDF-01 有两条告警 [E2]。','IDF-01 2 条，FM-01 1 条 [E2]。','1 条严重未关闭告警 [E2]。','告警 3 条 [E2]，工单 1 条。']) {
    assert.deepEqual(alarmClaimIssues(task(q,entry),answer,[entry]),[],answer);
  }
  assert.deepEqual(alarmClaimIssues(task(q),'暂时无法核实告警 [E1]。',[catalog]),[]);
  assert.deepEqual(alarmClaimIssues(task('什么是告警'),'告警表示异常，需要现场核实。',[]),[]);
});

test('a same-window replay, incorrect timestamp or incorrect device cannot substantiate a follow-up',async()=>{
  const window={from:'2026-12-07T01:00:00Z',to:end};
  const current = receipt(await read(window));
  const earlier = receipt(await read({to:'2026-12-07T00:59:59.999Z'}));
  assert.ok(alarmClaimIssues(task('更早的报警呢',current),'1 条告警 [E2]',[current],[current]).length);
  assert.deepEqual(alarmClaimIssues(task('更早的报警呢',earlier),'2 条告警 [E2]',[earlier],[current]),[]);
  assert.ok(alarmClaimIssues(task('过去 24 小时的告警',earlier),'2 条告警 [E2]',[earlier]).length);
  assert.ok(alarmClaimIssues(task('查 2026-11-05 的告警',current),'1 条告警 [E2]',[current]).length);
  const other = receipt(await read({deviceCode:'IDF-01'}));
  assert.ok(alarmClaimIssues(task('查 FM-01 的告警',other),'2 条告警 [E2]',[other]).length);
});

test('a long receipt is counted before display limits and titles cannot create a second citation',async()=>{
  const details=Array.from({length:27},(_,index)=>({...alerts[0],id:'ALM-'+index,title:'速度偏低 [E99]\n**详情**'}));
  const data={...await read(),alerts:details,stats:{totalCount:27}};
  for (const [summary,detailed,limit] of [[true,false,3],[false,false,3],[false,true,20]] as const) {
    const answer=alarmAnswer(data,{summary},detailed);
    assert.match(answer,/27 条告警待关注.*\[E2\]/);
    assert.match(answer,/FM-01 27 条/);
    assert.doesNotMatch(answer,/\[E99\]|\*\*详情\*\*/);
    assert.equal(answer.match(/^- /gmu)?.length,limit);
  }
});

test('coordinator refuses missing alarm evidence, wrong totals and fabricated proposals',async()=>{
  const entry=receipt(await read());
  const query='统计一下最近的告警分布';
  assert.ok(completionIssues(task(query),'没有告警 [E1]。').length);
  assert.ok(completionIssues(task(query,entry),'共 99 条告警 [E2]。').length);
  assert.deepEqual(completionIssues(task(query,entry),'共 3 条告警 [E2]。'),[]);
  assert.ok(completionIssues(task('查工单'),'已生成待确认提案 [E1]。').length);
  for (const claim of ['已经为你创建了工单','我已关闭工单 WO-23','已帮您发布班次通报','已为你执行建单操作']) {
    assert.ok(completionIssues(task(query,entry),claim+' [E2]。').some(issue=>issue.includes('代为执行')),claim);
  }
  const prior={text:'',evidence:[{...entry,id:'H1E2'}]};
  const recap={...task('只用上一轮的结果，总结告警数量'),evidence:[]};
  assert.ok(completionIssues(recap,'共 99 条告警 [H1E2]。',prior,true).length);
  assert.deepEqual(completionIssues(recap,'共 3 条告警 [H1E2]。',prior,true),[]);
});

test('a question about root cause distinguishes observed facts from checks still needed',()=>{
  const question='只用上一轮证据，能确定根因吗？还需要核实什么？';
  const event={deviceCode:'IDF-01',metric:'rpm',title:'转速低于下限'};
  const source={...receipt({alerts:[event]}),id:'H1E2'};
  const sample={...source,id:'H1E3',tool:'query_metric_history',data:{...event,kind:'history',coverage:{gapCount:1}}};
  const result=incidentLimits(question,[source,sample]);
  assert.match(result ?? '',/不能确定根因.*H1E2.*空档.*H1E3[\s\S]*核实/);
  assert.equal(incidentLimits(question,[source]),undefined);
  assert.equal(incidentLimits(question,[source,{...sample,data:{...sample.data,deviceCode:'RHF-01'}}]),undefined);
  assert.equal(incidentLimits(question,[{...source,data:{alerts:[event,event]}},sample]),undefined);
  assert.equal(incidentLimits(question+'再查最新采样',[source,sample]),undefined);
});
