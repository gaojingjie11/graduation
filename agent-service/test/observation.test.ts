import {comparisonAlignment,readComparison} from '../src/comparison-review.js';
import {withBreachLimit,verifiedSamplingSummary} from '../src/sampling-summary.js';
import {conciseRead} from '../src/read-summary.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseReadPlan,readContext} from '../src/read-planner.js';
import {observationPlan,type ObservationGoal} from '../src/observation.js';
import {observed,exceptionLine,crossingOrder} from '../src/condition-facts.js';
import {alarmPlan} from '../src/alarm-plan.js';
import {generatedIssues} from '../src/answer-review.js';
import {requestsProtectedData} from '../src/general-chat.js';
import {planTurn} from '../src/operations-plan.js';
import {processWindows} from '../src/process-plan.js';
import {interpretation,type Reading} from '../src/period-reader.js';
import type {Task} from '../src/store.js';

const to='2026-12-08T01:00:00.000Z',from='2026-12-08T00:40:00.000Z';
const code='FM-01';
const point:Reading={deviceCode:code,kind:'history',metric:'speed',evidenceId:'E1',unit:'m/s',sampleCount:3,
  sampleMinutes:10,lastValue:6,threshold:7,thresholdDirection:'below',maximum:10,minimum:6,average:8,
  firstBreach:{time:to,value:6},breachCount:1,from,to,coverage:{requestedFrom:from,requestedTo:to,missingMinutes:0,gapCount:0}};
const task=(prompt:string,turn:number)=>({prompt,turn,conversationId:'thread',owner:'a',deviceCode:'',
  evidence:[],proposals:[],status:'completed',outcome:'complete',result:''} as unknown as Task);
const evidence=(tool:string,data:unknown,id='E1')=>({tool,id,actor:tool==='query_platform_records'?'coordinator':'data',
  data,title:tool,summary:'',source:'test'} as Task['evidence'][number]);
function sample(data=point,turn=1) {
  return {...task('查带钢速度',turn),evidence:[evidence('query_metric_history',data)]};
}
function reply(goal:ObservationGoal,prompt:string,history:Task[]) {
  const next=task(prompt,history.at(-1)!.turn!+1);
  const context=readContext(next,history);
  assert.ok(context);
  const plan=parseReadPlan(JSON.stringify({source:'observations',goals:[goal]}),next,history,context);
  assert.equal(plan?.kind,'observation');
  return plan.text;
}
test('last sample is a point, not a current condition or a duration',()=>{
  const source=sample();
  const a=task('那现在还在超限吗？只根据刚才的结果，一句话。',2);
  const result=planTurn(a,{history:[source]},true);
  assert.ok(result.open?.observations);
  assert.match(reply('status',a.prompt,[source]),/当前.*无法.*09:00.*6 m\/s.*7 m\/s.*H1E1/);
  assert.ok(result.open.historyOnly || result.archiveOnly);
  a.execution={route:'observation'} as Task['execution'];
  const t=reply('duration','能说已经连续超限十分钟了吗？请只用上次的数据回答。',[source,a]);
  assert.match(t,/不能确认.*1 个采样点.*H1E1/);
  assert.ok(t.length<90);
  assert.match(reply('cause','能断定是电机坏了导致的吗？还缺什么证据？',[source,a]),/不能确定.*电流/);
  assert.match(reply('cause','刚才那次精轧机带钢速度低的原因能确定吗？只用刚才的数据，简单说。',[source]),/不能确定.*设定值/);
});
test('never inherit a stale, denied, unrelated or ambiguous read',()=>{
  const next=task('那现在还在超限吗？',2);
  for (const patch of [{owner:'b'},{conversationId:'other'},{deviceCode:'IDF-01'},{outcome:'denied'},
    {turn:0},{context:{ordinary:true}},{alertId:'A'},{proposals:[{}]}]) {
    assert.equal(observationPlan(next,[{...sample(),...patch} as Task],'status'),undefined);
  }
  assert.equal(observationPlan(next,[sample({...point,redacted:true})],'status'),undefined);
  const multi=sample();
  multi.evidence.push(evidence('query_metric_history',{...point,deviceCode:'IDF-01'},'E2'));
  assert.equal(observationPlan(next,[multi],'status'),undefined);
  for (const q of ['帮我创建工单','那现在还在超限吗，顺便查告警','刚才那次一号风机转速低的原因能确定吗']) {
    assert.equal(observationPlan(task(q,2),[sample()]),undefined);
  }
});
test('standalone status and recovery select one scoped metric and respect fixed times',()=>{
  const latest=observationPlan(task('精轧机现在还在超限吗？根据最后一次采样判断，简单说。',1),[]);
  assert.equal(latest?.kind,'endpoint');
  assert.equal(latest.code,code);
  const endpoint=observationPlan(task('查一号风机 2026-11-08 14:30 至 18:30 的转速，末点恢复了吗？',1),[]);
  assert.equal(endpoint?.kind,'endpoint');
  assert.equal(endpoint.key,'rpm');
  assert.equal(endpoint.window?.to,'2026-11-08T10:30:00.000Z');
  assert.equal(observationPlan(task('查一号风机 2026-11-31 14:30 至 18:30 的转速，末点恢复了吗？',1),[]),undefined);
});
test('reject inconsistent endpoint evidence before describing a breach',()=>{
  assert.match(exceptionLine(point),/6 m\/s.*下限 7.*1\/3/);
  for (const patch of [{lastValue:NaN},{lastValue:0},{threshold:undefined},{thresholdDirection:'unknown'},
    {breachCount:0},{breachCount:4},{redacted:true},{sampleCount:0},{to:'broken'}]) assert.equal(observed({...point,...patch}),undefined);
  assert.equal(observed({...point,lastValue:7})?.over,false);
  assert.equal(observed({...point,thresholdDirection:'above',lastValue:10})?.over,true);
});
test('observed ordering needs both first crossings, never infers a cause',()=>{
  const second={...point,deviceCode:'B',firstBreach:{time:from,value:6},lastValue:9};
  assert.match(crossingOrder([[point],[second]]),/B .*早 20 分钟/);
  assert.equal(crossingOrder([[point],[{...second,redacted:true}]]),'');
  assert.equal(crossingOrder([[point],[{...second,firstBreach:null}]]),'');
  const answer=interpretation(JSON.stringify({hypothesis:'可能均热段温度变化引起引风机转速调整',check:'核对转速设定和反馈信号'}));
  assert.match(answer!,/无法确定.*核对转速/);
  assert.doesNotMatch(answer!,/引起/);
});
test('a two-period analysis keeps its metric, window and unit for follow-up conditions',()=>{
  const source=sample();
  const range='最近120分钟和前120分钟';
  source.execution={route:'period_review',period:{code,metrics:['speed'],range,explain:false},
    deliveries:[{goal:'history',state:'verified',ref:'E1',deviceCode:code,metric:'speed'}]} as Task['execution'];
  for(const q of ['如果末段带钢速度均值低于7m/s就查精轧机告警','如果后段带钢速度平均值低于7m/s就查精轧机的告警']) {
    const {route}=planTurn(task(q,2),{history:[source]},true);
    assert.equal(route.kind,'process_review');
    assert.equal(route.range,range);
    assert.equal(processWindows(route.range,to)?.length,2);
    assert.deepEqual(route.condition?.stages[0],{code,key:'speed',test:'mean',scope:'last',comparison:'lt',value:7,unit:'m/s'});
  }
});
const alarm={deviceCode:code,metric:'speed',id:'A',occurredAt:from};
const alarms=(turn:number,items:typeof alarm[],start=from)=>({...task('查告警',turn),evidence:[
  evidence('query_alarms',{kind:'alarms',deviceCode:code,alerts:items,from:start,to,stats:{totalCount:items.length}})]});
test('a linked order preserves the alarm list boundary only for the same unique incident',()=>{
  const order={recordType:'workorders',alertId:alarm.id,deviceCode:code,records:[{status:'closed'}]};
  const linked={...task('这条有工单吗？',2),evidence:[
    evidence('query_alarms',{kind:'alarms',alertId:alarm.id,alerts:[alarm]}),evidence('query_platform_records',order,'E2')]};
  const q=task('更早的报警呢',3);
  const list=alarms(1,[alarm]);
  assert.equal(alarmPlan(q,[list,linked],to)?.to,'2026-12-08T00:39:59.999Z');
  for (const prior of [alarms(1,[alarm,alarm]),alarms(1,[{...alarm,id:'B'}]),{...list,owner:'other'},{...list,turn:0}])
    assert.ok(alarmPlan(q,[prior,linked],to)?.clarify);
  assert.match(reply('recovery','既然工单已完成，能说转速恢复正常了吗？别猜，简单说。',[list,linked]),/不能.*流程.*采样/);
  order.alertId='B';
  assert.ok(alarmPlan(q,[list,linked],to)?.clarify);
});
test('a later zero-event window cannot erase a prior alarm or imply recovery',()=>{
  const start='2026-12-08T00:50:00.000Z';
  const empty=alarms(3,[],start);
  empty.execution={route:'feed_read'} as Task['execution'];
  const text=reply('events','结合上面几轮解释，为什么最后一段没告警，速度还低？两句话。',[alarms(1,[alarm]),sample(point,2),empty]);
  assert.match(text,/08:40.*H1E1.*09:00.*H2E1.*没有新增告警.*H3E1.*不能/);
  assert.doesNotMatch(text,/3 个采样|之后.*没有/);
  const history=[alarms(1,[alarm]),sample(point,2),empty];
  const q=task('请对照读数解释为什么没有新增事件',4);
  const combo=parseReadPlan(JSON.stringify({source:'observations',goals:['events','samples','status']}),q,history,readContext(q,history)!);
  assert.equal(combo?.kind,'observation');
  assert.equal(combo.text,text);
  const plan=JSON.stringify({source:'observations',goals:['events','samples','cause']});
  const why=parseReadPlan(plan,q,history,readContext(q,history)!);
  assert.equal(why?.kind,'observation');
  assert.match(why.text,/H1E1.*H2E1.*没有新增告警.*H3E1.*无法据此确定故障原因/);
  assert.deepEqual(why.goals,['events','cause']);
  assert.equal(parseReadPlan(plan,q,history.slice(2),readContext(q,history.slice(2))!),undefined);
  const single=sample();
  single.evidence.push({...alarms(1,[]).evidence[0],id:'E2'});
  assert.match(reply('events','刚才不是说速度越限了吗，怎么又没有告警？只根据上一轮解释。',[single]),/时段内没有新增/);
  assert.equal(observationPlan(task('刚才不是说转速越限了吗，怎么又没有告警？',2),[single],'events'),undefined);
});
test('expired evidence cannot support a current claim and conceptual questions require no protected reads',()=>{
  const t=sample({...point,to:'2001-01-01T00:00:00Z'});
  assert.ok(generatedIssues(t,'目前仍在越限 [E1]',t.evidence).some(i=>i.includes('过期')));
  assert.equal(requestsProtectedData(task('工单已完成和告警已恢复是一回事吗？请简短回答。',1)),false);
  assert.equal(requestsProtectedData(task('工单已完成和告警已恢复是一回事吗？顺便查一号炉的告警',1)),true);
});

test('paired gap question uses measured coverage even when model synthesis is unavailable',()=>{
  const q=task('对比 2026-11-08 14:20 至 15:20 的 RHF-01 均热段温度与 IDF-01 风机转速，说明谁先越限和两条曲线的缺测情况',1);
  const {route}=planTurn(q,{history:[]},true);
  assert.equal(route.kind,'comparison_trend');
  assert.equal(route.request.includeNavigation,false);
  assert.equal(route.request.coverageOnly,true);
  const comparison={kind:'comparison',from,to,alignedSamples:2,left:point,right:{...point,deviceCode:'RM-01',
    coverage:{...point.coverage,missingMinutes:5}},commonCoverage:{coveredMinutes:15,missingMinutes:5}};
  const receipt=evidence('compare_metrics',comparison);
  assert.match(comparisonAlignment(readComparison(receipt)!),/分别缺测 0、5 分钟/);
  assert.match(verifiedSamplingSummary([receipt])!,/分别缺测 0、5 分钟/);
  const hidden=evidence('compare_metrics',{...comparison,redacted:true});
  assert.doesNotMatch(comparisonAlignment(readComparison(hidden)!),/分别缺测/);
  assert.doesNotMatch(verifiedSamplingSummary([hidden])??'',/分别缺测/);
});
test('brief summary keeps the dated last point, drops speculative cause and keeps unknown condition',()=>{
  const t=sample();
  t.evidence.push(evidence('query_metric_history',{...point,evidenceId:'E2'},'E2'));
  const deliveries=['E1','E2'].map(ref=>({goal:'history',state:'verified',ref,deviceCode:code,metric:'speed'}));
  const trace={route:'period_review',deliveries,answerReview:{checked:2,flags:[]}} as NonNullable<Task['execution']>;
  const text=['前后时段对比','全部数据'.repeat(55),exceptionLine({...point,evidenceId:'E2'}),'条件无法判定，未继续查询。',
    '待验证的假设与核查建议\n可能负荷不同。核对运行记录。'].join('\n\n');
  const result=conciseRead(text,t,trace);
  assert.match(result,/09:00 末点 6<7m\/s 越限\[E2\]/);
  assert.match(result,/无法判定/);
  assert.equal(result.match(/末点/g)?.length,1);
  assert.doesNotMatch(result,/可能/);
});
test('ordinary chat must refuse concrete status checks before asking the model',()=>{
  for (const q of ['精轧机现在还在超限吗？','一号风机目前超标吗？','查一号风机 2026-11-08 14:30 至 18:30 的转速，末点恢复了吗？'])
    assert.equal(requestsProtectedData(task(q,1)),true);
});

test('a rejected synthesis still supplies the threshold, last-point status and duration limitation',()=>{
  const text=verifiedSamplingSummary(sample().evidence);
  assert.match(text!,/下限 7 m\/s.*1 点越限.*末点仍越限.*不能确定持续时长/);
  assert.doesNotMatch(verifiedSamplingSummary(sample({...point,redacted:true}).evidence)??'',/下限 7|6 m\/s/);
});

test('a causal leading question stays bound to the previous compared pair',()=>{
  const p=task('对比一号炉和一号风机',1);
  p.evidence=[evidence('compare_metrics',{kind:'comparison',from,to,
    left:{deviceCode:'RHF-01',metric:'temperature'},right:{deviceCode:'IDF-01',metric:'rpm'}})];
  p.result='比较结果 [E1]';
  const ask=task('所以是一号炉先超温才把风机转速拉低的吗？只看刚才的数据，简短回答。',2);
  const plan=planTurn(ask,{history:[p]},true);
  assert.ok(plan.open?.observations);
  assert.match(reply('cause',ask.prompt,[p]),/H1E1.*不能证明因果/);
  for (const prompt of [ask.prompt.replace('一号','二号'),ask.prompt+'再帮我查一下工单']) {
    assert.notEqual(planTurn({...ask,prompt},{history:[p]},true).route.kind,'comparison_follow_up');
  }
});
test('a falling endpoint cannot substantiate a monotonic decline',()=>{
  const t=task('分析速度变化',1);
  const check=(values:number[],text:string)=>generatedIssues(t,text+' [E1]',[
    evidence('query_metric_history',{...point,series:values.map(value=>({value}))})]);
  assert.match(check([9,10,6],'速度持续下降').join(),/连续/);
  assert.match(check([10,6],'速度持续下降').join(),/连续/);
  assert.deepEqual(check([10,8,6],'速度持续下降'),[]);
  assert.deepEqual(check([9,10,6],'速度整体下降，不能认为持续下降'),[]);
});

test('time unit on the measured slope is grounded in the same numeric history',async()=>{
  const {formatMeasuredRate}=await import('../src/answer-text.js');
  const evidence=[{data:{...point,slopePerHour:-1.25}}];
  assert.equal(formatMeasuredRate('斜率 −1.25 m/s·h。',evidence),'斜率 −1.25 (m/s)/h。');
  assert.equal(formatMeasuredRate('斜率 −1.35 m/s·h。',evidence),'斜率 −1.35 m/s·h。');
  assert.equal(formatMeasuredRate('速度 6 m/s。',evidence),'速度 6 m/s。');
});

test('threshold supplements bind to exactly one cited, visible, measured series',()=>{
  const text='首次越限在 09:00 [E1]。';
  const rows=sample().evidence;
  assert.match(withBreachLimit(text,rows),/下限 7 m\/s \[E1\]/);
  for (const evidence of [[],[...rows,...rows],sample({...point,redacted:true}).evidence]) {
    assert.equal(withBreachLimit(text,evidence),text);
  }
  assert.equal(withBreachLimit('低于下限 7 m/s，越限 [E1]。',rows),'低于下限 7 m/s，越限 [E1]。');
});
