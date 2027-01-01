import { planFeeds } from '../src/feed-reads.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alarmPlan, isAlarmQuestion } from '../src/alarm-plan.js';
import { conversationContext } from '../src/context.js';
import type { Task } from '../src/store.js';
import { selectContext } from '../src/turn-plan.js';

const end = '2026-12-08T01:00:00.000Z';
const day = {from:'2026-12-07T01:00:00.000Z',to:end};
const dataset = {from:'2026-11-02T00:00:00.000Z',to:end};
const prior = {from:dataset.from,to:'2026-12-07T00:59:59.999Z'};

function task(prompt:string, turn=1):Task {
  return {id:String(turn),owner:'alice',conversationId:'example',turn,status:'running',prompt,deviceCode:'',
    events:[],evidence:[],result:'',error:'',usage:{input:0,output:0},createdAt:'',updatedAt:'',model:'fixture'};
}
function result(turn:number,prompt:string,data:Record<string,unknown>):Task {
  return {...task(prompt,turn),status:'completed',result:'记录见 [E1]。',
    evidence:[{id:'E1',tool:'query_alarms',actor:'data',source:'告警中心',title:'告警',summary:'共 1 条',
      data:{kind:'alarms',datasetRange:{start:dataset.from,end},...data}}]};
}
const plan = (prompt:string,prev?:Task) => alarmPlan(task(prompt,(prev?.turn ?? 0)+1),prev?[prev]:[],end);

test('recent alarm summary retains the recent window, then searches strictly before its first millisecond',()=>{
  const first = '最近有什么报警吗';
  assert.deepEqual(plan(first),{summary:false,...day});
  const one = result(1,first,day);
  for (const prompt of ['总结下最近的报警','统计一下最近的警告分布','汇总下最近的告警','最近的警报有几条？']) {
    assert.deepEqual(plan(prompt,one),{summary:true,...day},prompt);
    assert.deepEqual(selectContext(task(prompt,2),[one]),[one]);
  }
  const two = result(2,'总结下最近的报警',day);
  for (const prompt of ['更早的报警呢','再往前呢','还有没有更早的报警','再查更早的','之前的呢','再早一点的警报呢']) {
    assert.deepEqual(plan(prompt,two),{summary:false,to:prior.to},prompt);
  }
  const three = result(3,'更早的报警呢',prior);
  assert.deepEqual(plan('再往前呢',three),{summary:false,to:'2026-11-01T23:59:59.999Z'});
  const exhausted = result(4,'再往前呢',{to:'2026-11-01T23:59:59.999Z'});
  assert.match(plan('再往前呢',exhausted)?.clarify ?? '',/授权数据起点/);
  assert.deepEqual(plan('全部告警有多少条',three),{summary:true});
  assert.deepEqual(plan('全部历史报警有哪些',three),{summary:false});
  assert.match(plan('还有别的报警吗',three)?.clarify ?? '',/其他告警/);
});

test('device switch, pronoun and status refinements preserve the query scope',()=>{
  assert.deepEqual(plan('一号引风机这阵子有没有报警'),{summary:false,deviceCode:'IDF-01',...day});
  const all = result(1,'全部告警',dataset);
  assert.deepEqual(plan('只看一号引风机的',all),{summary:false,deviceCode:'IDF-01',...dataset});
  const fan = result(2,'只看一号引风机的',{deviceCode:'IDF-01',...dataset});
  assert.deepEqual(plan('那现在呢',fan),{summary:false,deviceCode:'IDF-01',...day});
  assert.deepEqual(plan('那已关闭的呢',fan),{summary:false,deviceCode:'IDF-01',filter:'resolved',...dataset});
  const closed = result(3,'那已关闭的呢',{deviceCode:'IDF-01',filter:'resolved',...dataset});
  assert.deepEqual(plan('换成一号炉呢',closed),{summary:false,deviceCode:'RHF-01',filter:'resolved',...dataset});
  assert.deepEqual(plan('它的严重告警呢',closed),{summary:false,deviceCode:'IDF-01',filter:'critical',...dataset});
  assert.deepEqual(plan('那全线的预警呢',closed),{summary:false,filter:'warning',...dataset});
  assert.deepEqual(plan('只看待处理的',closed),{summary:false,deviceCode:'IDF-01',filter:'pending',...dataset});
  assert.deepEqual(plan('最近有什么警告吗？值得我关注的'),{summary:false,filter:'pending',...day});
  assert.equal(plan('只看这台的',result(3,'全部告警',{...dataset,alerts:[{deviceCode:'FM-01'}]}))?.deviceCode,'FM-01');
  assert.match(plan('只看这台的',all)?.clarify ?? '',/设备/);
  const filtered = result(3,'只看已关闭的',{...dataset,filter:'resolved',alerts:[
    {deviceCode:'RHF-01',dispositionStatus:'unacknowledged'},
    {deviceCode:'IDF-01',dispositionStatus:'resolved'},
  ]});
  assert.deepEqual(plan('只看这台的',filtered),{summary:false,deviceCode:'IDF-01',filter:'resolved',...dataset});
});

test('Shanghai calendar dates, rolling hours and user-supplied cutoffs are independent of live sampling start',()=>{
  assert.deepEqual(plan('过去 两 小时的告警'),{summary:false,from:'2026-12-07T23:00:00.000Z',to:end});
  assert.deepEqual(plan('最近 24 小时的告警'),{summary:false,...day});
  assert.deepEqual(plan('最近24小时的告警'),{summary:false,...day});
  assert.deepEqual(plan('最近两天有哪些报警'),{summary:false,from:'2026-12-06T01:00:00.000Z',to:end});
  assert.deepEqual(plan('今天的告警'),{summary:false,from:'2026-12-07T16:00:00.000Z',to:end});
  assert.deepEqual(plan('昨天有哪些报警'),{summary:false,from:'2026-12-06T16:00:00.000Z',to:'2026-12-07T15:59:59.999Z'});
  assert.deepEqual(plan('2026-11-08 12:00 至 12:45 的告警'),{summary:false,from:'2026-11-08T04:00:00.000Z',to:'2026-11-08T04:45:00.000Z'});
  assert.deepEqual(plan('2026-12-07 9:00之前的告警'),{summary:false,to:prior.to});
  assert.match(plan('2026-02-30之前的告警')?.clarify ?? '',/日期/);
  assert.match(plan('近0小时的告警')?.clarify ?? '',/起止时间/);
});

test('inaccessible, stale and unrelated turns cannot supply a cursor or device',()=>{
  const old = result(1,'昨天的报警',{...day,deviceCode:'RHF-01'});
  const current = task('更早的报警呢',2);
  for (const prior of [{...old,owner:'bob'},{...old,conversationId:'other'},{...old,status:'failed' as const},
    {...old,turn:0},{...old,outcome:'denied' as const},{...old,evidence:[]},{...old,evidence:[...old.evidence,...old.evidence]}]) {
    assert.match(alarmPlan(current,[prior],end)?.clarify ?? '',/时间/);
    assert.equal(isAlarmQuestion(task('那已关闭的呢',2),[prior]),false);
  }
  const unrelated = {...task('我可以问你什么',2),status:'completed' as const};
  assert.equal(isAlarmQuestion(task('换成一号炉呢',3),[old,unrelated]),false);
  assert.equal(alarmPlan(task('总结下最近的报警',3),[old,unrelated],end)?.deviceCode,undefined);
});

test('complex, negative and explicitly historical requests are never shortened to a list',()=>{
  const old = result(1,'昨天的报警',day);
  for (const prompt of ['只总结上一轮不要重新查','只用刚才的告警记录','为什么最近老报警','这些报警怎么处理',
    '关闭告警','报警是什么意思','帮我查一下报警并创建工单','先查告警再核查规程','只看一号炉和二号炉的报警',
    '列出严重和待处理的报警','今天和昨天的告警','不要查报警','RHF-01 的炉温报警','那台设备的工单呢',
    '查看 ALM-001 告警','查看告警详情','看看温度趋势','请总结下刚才的报警']) {
    assert.equal(plan(prompt,old),undefined,prompt);
  }
});

test('bulky alarm receipts retain only the cursor and aggregate fields in short-term memory',()=>{
  const stats={totalCount:30,pendingCount:27,resolvedCount:3,earliestAt:dataset.from,latestAt:end,bySeverity:{critical:7,warning:23}};
  const old = result(1,'全部报警',{...dataset,deviceCode:'FM-01',filter:'pending',redacted:true,
    alerts:Array.from({length:30},()=>({deviceCode:'FM-01',title:'hidden',value:88888})),
    stats:{...stats,byDevice:[{deviceCode:'FM-01',count:30,deviceName:'hidden'}],private:'hidden'},token:'hidden'});
  const memory = conversationContext([old]);
  const data = memory.entries[0].evidence[0].data;
  assert.deepEqual(data,{kind:'alarms',evidenceId:'H1E1',deviceCode:'FM-01',filter:'pending',...dataset,
    datasetRange:{start:dataset.from,end},stats:{...stats,byDevice:[{deviceCode:'FM-01',count:30}]}});
  assert.doesNotMatch(memory.text,/hidden|88888/);
});

test('short follow-ups keep their scope and two requested lists preserve both goals',()=>{
  const prior=result(1,'最近的告警',{...day,deviceCode:'IDF-01'});
  assert.deepEqual(plan('一共多少条？',prior),{summary:true,deviceCode:'IDF-01',...day});
  assert.deepEqual(plan('总结一下',prior),{summary:true,deviceCode:'IDF-01',...day});
  assert.equal(planFeeds(task('查一下 IDF-01 最近的告警，顺便查工单'),[])?.alarmQuestion,'查一下 IDF-01 最近的告警');
  assert.equal(planFeeds(task('最近有什么 告警和通知吗？'),[])?.feeds.at(-1),'notices');
  for (const q of ['今天的告警和通知','查 IDF-01 的告警和通知','最近有什么告警和通知再帮我建单','查告警和 RHF-01 的工单','查告警和关联工单','查告警然后建工单','查告警和工单再核对规程']) {
    assert.equal(planFeeds(task(q),[]),undefined,q);
  }
});

test('one alarm window survives a combined read and never inherits an alert detail',()=>{
  const prev=result(1,'查一下 IDF-01 最近的告警，顺便查工单',{...day,deviceCode:'IDF-01'});
  const order={...prev.evidence[0],id:'E2',tool:'query_platform_records',actor:'coordinator' as const,data:{recordType:'workorders'}};
  const manual={...order,id:'E3',tool:'search_knowledge',actor:'maintenance' as const};
  prev.evidence.push(order,manual);
  assert.deepEqual(plan('更早的报警呢',prev),{summary:false,deviceCode:'IDF-01',to:prior.to});
  assert.deepEqual(plan('那已关闭的呢',prev),{summary:false,deviceCode:'IDF-01',filter:'resolved',...day});
  assert.deepEqual(plan('换成一号炉呢',prev),{summary:false,deviceCode:'RHF-01',...day});
  for (const extra of [{alertId:'ALM-01'},{from:'invalid'},{to:'invalid'}]) {
    const source=prev.evidence[0];
    const detail={...prev,evidence:[{...source,data:{...source.data as object,...extra}},order]};
    assert.match(plan('更早的报警呢',detail)?.clarify ?? '',/时间/);
  }
  assert.match(plan('更早的报警呢',{...prev,evidence:[...prev.evidence,prev.evidence[0]]})?.clarify ?? '',/时间/);
});

test('workbench open incidents include pending warnings, and a fresh alarm question keeps its recent window',()=>{
  assert.deepEqual(plan('最近有什么报警信息？'),{summary:false,...day});
  assert.deepEqual(plan('查看授权设备尚未关闭的告警，按严重程度列出处理状态。'),{summary:false,filter:'pending'});
  assert.deepEqual(plan('查看FM-01尚未关闭的告警，按严重程度列出处理状态。'),{summary:false,filter:'pending',deviceCode:'FM-01'});
  assert.equal(plan('查看FM-01尚未关闭的告警，按严重程度列出处理状态，然后查工单。'),undefined);
});
