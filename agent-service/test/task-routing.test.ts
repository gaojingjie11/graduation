import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertAdviceReference, alertReference } from '../src/alert-review.js';
import { comparisonFollowUp } from '../src/comparison-review.js';
import { selectTaskRoute } from '../src/task-routing.js';
import type { Task } from '../src/store.js';

const snapshot = '\n\n【工况：RHF-02 · 末次工况｜设备 2 号步进梁加热炉（RHF-02），末次工况时间 2026-12-08 09:00，状态：正常】';
const alarmPrompt = '分析该越限告警的变化过程、关联设备影响及排查步骤。\n\n' +
  '【工况：IDF-01 · 11-08 14:30｜告警「烟气引风机转速低于下限」，1 号炉烟气引风机 IDF-01，触发时刻 2026-11-08 14:30，阈值 1000 rpm｜告警编号 ALM-001】';
const task = (prompt: string, extras: Partial<Task> = {}) => ({prompt,deviceCode:'',evidence:[],...extras} as Task);
const live = {readingArchive:false,semanticEnabled:true};

test('fixed entry points and queries take precedence over model classification', () => {
  assert.deepEqual(selectTaskRoute(task('你看看这个设备'+snapshot),live),
    {kind:'recent_device',target:{code:'RHF-02'}});
  assert.deepEqual(selectTaskRoute(task('查看 RHF-02 的工单'),live),
    {kind:'workorder',request:{mode:'read',deviceCode:'RHF-02'}});
  assert.deepEqual(selectTaskRoute(task('帮我创建一个 RHF-02 的工单'+snapshot),live),
    {kind:'workorder',request:{mode:'create',deviceCode:'RHF-02'}});
  assert.deepEqual(selectTaskRoute(task('最近有哪些告警？'),live),{kind:'quick_lookup',lookup:'alarms'});
  assert.deepEqual(selectTaskRoute(task(alarmPrompt),{...live,alert:alertReference(alarmPrompt)}),
    {kind:'alert_review',reference:alertReference(alarmPrompt)});
  assert.equal(selectTaskRoute(task('对比 RHF-01 炉温与 IDF-01 转速最近 10 天的趋势'),live).kind,'prefetch');
});

test('a focus context permits semantic input without inferring device scope from an attachment', () => {
  assert.equal(selectTaskRoute(task('这阵子起伏大吗',{deviceCode:'RHF-02'}),live).kind,'semantic');
  assert.equal(selectTaskRoute(task('交班时都交代啥了'),live).kind,'semantic');
  assert.equal(selectTaskRoute(task('你好！'),live).kind,'conversation');
  assert.equal(selectTaskRoute(task('你看看这个设备'+snapshot.replace('（RHF-02）','（IDF-01）')),live).kind,'planner');
  assert.equal(selectTaskRoute(task('看看 IDF-01'+snapshot),live).kind,'planner');
  assert.equal(selectTaskRoute(task('最近有哪些告警？'),{...live,readingArchive:true}).kind,'planner');
  assert.equal(selectTaskRoute(task('精轧昨儿报过啥',{benchmarkScheme:'lattice_rcr_cpabe'}),live).kind,'planner');
  assert.equal(selectTaskRoute(task('精轧昨儿报过啥'),{...live,semanticEnabled:false}).kind,'planner');
});

test('the trend shortcut preserves the requested pair and leaves extra work to the planner', () => {
  const prompt = '对比 2026-11-08 14:20 至 15:20 的 RHF-01 均热段温度和 IDF-01 风机转速，说明谁先越限、有效对齐点数，并给出同一时间窗口的双设备趋势链接。只查询。';
  assert.deepEqual(selectTaskRoute(task(prompt), live),{kind:'comparison_trend',request:{
    left:{deviceCode:'RHF-01',metric:'temperature'},right:{deviceCode:'IDF-01',metric:'rpm'},
    from:'2026-11-08T14:20:00.000+08:00',to:'2026-11-08T15:20:00.000+08:00',
  }});
  for (const extra of ['再找原因。','再查关联工单。','请查哪个设备受到影响。']) {
    assert.notEqual(selectTaskRoute(task(prompt+extra),live).kind,'comparison_trend');
  }
  const scope = {owner:'admin',conversationId:'own-chat'};
  const previous = task(prompt,{...scope,turn:1,status:'completed',result:'已完成对比 [E2]。',evidence:[{
    id:'E2',actor:'data',tool:'compare_metrics',title:'对比结果',source:'工业平台',summary:'',
    data:{kind:'comparison',commonCoverage:{requestedFrom:'2026-11-08T14:20:00+08:00',requestedTo:'2026-11-08T15:20:00+08:00'},
      left:{deviceCode:'RHF-01',metric:'temperature'},right:{deviceCode:'IDF-01',metric:'rpm'}},
  }]});
  const current = task('刚才哪台先越限？',{...scope,turn:2});
  assert.equal(comparisonFollowUp(current,previous)?.reference,'H1E2');
  assert.equal(comparisonFollowUp({...current,conversationId:'other-chat'},previous),undefined);
  assert.equal(comparisonFollowUp({...current,turn:3},previous),undefined);
  assert.equal(comparisonFollowUp({...current,prompt:'刚才哪台先越限？用最新的数据再查一次。'},previous),undefined);
  assert.equal(comparisonFollowUp(current,{...previous,prompt:prompt.replace('RHF-01','RHF-02')}),undefined);
  assert.equal(comparisonFollowUp(current,{...previous,result:'没有可引用的结果'}),undefined);
});

test('advice inherits only a verified alert from the immediately preceding turn in this conversation', () => {
  const scope = {owner:'viewer', conversationId:'same-thread', deviceCode:'IDF-01'};
  const previous = task(alarmPrompt,{...scope,turn:1,status:'completed',evidence:[{
    id:'E2',actor:'data',tool:'query_alarms',title:'授权告警记录',source:'业务网关',summary:'',
    data:{alerts:[{id:'ALM-001',deviceCode:'IDF-01',title:'烟气引风机转速低于下限',occurredAt:'2026-11-08T06:30:00Z'}]},
  }]});
  for (const question of ['你觉得我该怎么做？','那，这条告警怎么处理？','下一步呢？','接下来我应该怎么排查？']) {
    const current = task(question,{...scope,turn:2});
    const ref = alertAdviceReference(current,previous);
    assert.equal(ref?.alertId,'ALM-001');
    assert.equal(selectTaskRoute(current,{...live,followUpAlert:ref}).kind,'alert_advice');
  }
  const advice = task('那我该怎么做？',{...scope,turn:2});
  assert.equal(alertAdviceReference({...advice,deviceCode:'RHF-02'},previous),undefined);
  assert.equal(alertAdviceReference({...advice,turn:3},previous),undefined);
  assert.equal(alertAdviceReference(advice,{...previous,owner:'other'}),undefined);
  assert.equal(alertAdviceReference(advice,{...previous,conversationId:'other'}),undefined);
  assert.equal(alertAdviceReference(advice,{...previous,evidence:[]}),undefined);
  assert.equal(alertAdviceReference({...advice,prompt:'怎么做？帮我关闭告警'},previous),undefined);
  assert.equal(alertAdviceReference({...advice,prompt:'怎么办？看看最新数据'},previous),undefined);
});

test('maintenance review requires one device and a recent read without additional tasks', () => {
  assert.deepEqual(selectTaskRoute(task('查看 RHF-02 最近工单，结合点检规程列出核查步骤，只做查询。'),live),
    {kind:'maintenance_review',deviceCode:'RHF-02'});
  for (const question of ['查一下 RHF-02 和 IDF-01 的工单并参考规程','查看 RHF-02 的工单，不要查规程',
    '参考规程，创建 RHF-02 工单并查看状态','查看 RHF-02 昨天的工单，参考规程',
    '查看 RHF-02 的工单和告警并参考规程','查看工单并核查规程']) {
    assert.notEqual(selectTaskRoute(task(question),live).kind,'maintenance_review',question);
  }
});


test('the same-window two-device request includes navigation without requiring the user to ask for point counts',()=>{
  const q='对比 RHF-01 的均热段温度和 IDF-01 的转速在 2026-11-08 14:20 至 15:20 的趋势，说明哪台先越限；有权限时给我同一窗口的趋势入口。只读。';
  assert.equal(selectTaskRoute(task(q),live).kind,'comparison_trend');
  assert.notEqual(selectTaskRoute(task(q+'再说说可能的根因。'),live).kind,'comparison_trend');
});

test('a single visible incident can be used for the next turn, with no guessing across devices or topics',async()=>{
  const { alarmCreation }=await import('../src/workorder-flow.js');
  const scope={owner:'operator',conversationId:'chat'};
  const alert={id:'ALM-123',deviceCode:'IDF-01',title:'转速偏低',occurredAt:'2026-11-08T04:10:00Z'};
  const previous=task('最近有报警吗？',{...scope,turn:1,status:'completed',evidence:[{
    id:'E2',tool:'query_alarms',actor:'data',title:'告警',source:'告警中心',summary:'共 1 条',data:{alerts:[alert]},
  }]});
  const next=task('那就给这条报警建个工单',{...scope,turn:2});
  assert.deepEqual(alarmCreation(next,previous),{alert});
  assert.deepEqual(alarmCreation({...next,turn:3},previous),{clarify:true});
  assert.deepEqual(alarmCreation({...next,deviceCode:'RHF-01'},previous),{clarify:true});
  for (const prompt of ['要不要给这条报警建工单？','先别给这条告警建单','这条告警怎么建单？','给这条报警建单再发个通报']) {
    assert.equal(alarmCreation({...next,prompt},previous),undefined);
  }
  const follow={...next,prompt:'那这条告警怎么处理？'};
  assert.equal(alertAdviceReference(follow,previous)?.alertId,alert.id);
  const multiple={...previous,evidence:[{...previous.evidence[0],data:{alerts:[alert,{...alert,id:'ALM-124'}]}}]};
  assert.deepEqual(alarmCreation(next,multiple),{clarify:true});
  assert.equal(alertAdviceReference(follow,multiple),undefined);
});

test('an order entry is scoped to its validated pair and a compound question retains both goals',()=>{
  const order='\n\n【工况：IDF-01 · WO-101｜设备 IDF-01，检修工单编号 WO-101】';
  const query='查一下这张工单的处理状态和已有处理记录。';
  assert.deepEqual(selectTaskRoute(task(query+order),live),{kind:'order_detail',deviceCode:'IDF-01',workorderId:'WO-101'});
  assert.equal(selectTaskRoute(task(query+order.replace('WO-101','WO-102')),live).kind,'planner');
  assert.equal(selectTaskRoute(task(query+order,{deviceCode:'RHF-01'}),live).kind,'planner');
  assert.equal(selectTaskRoute(task('结合这张工单和运维手册，列出需要核对的检修项目。'+order),live).kind,'planner');
  for (const question of ['查一下一号引风机的报警和工单','给我看看班次通报以及最近工单']) {
    assert.equal(selectTaskRoute(task(question),live).kind,'planner');
  }
});
