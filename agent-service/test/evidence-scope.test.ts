import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completionIssues, verifiedPartialAnalysis } from '../src/runtime.js';
import { directSamplingTask, explicitKnowledgeDevices, impliedRelatedScope, requiredEvidenceTool, scopedNavigationArgs, scopedQueryArgs } from '../src/evidence-policy.js';
import { verifiedSamplingSummary } from '../src/sampling-summary.js';
import { deviceWorkorderRequest, quickLookup } from '../src/quick-lookup.js';
import { isAlertReviewQuestion } from '../src/alert-review.js';
import { maintenanceEvidence } from '../src/maintenance.js';
import { searchScopedKnowledge } from '../src/knowledge.js';
import type { Device } from '../src/industrial.js';
import type { Task, Evidence } from '../src/store.js';

const day = (d: string, hm: string) => '2026-11-' + d + 'T' + hm + ':00+08:00';
const devices = ['RHF-01','RHF-02'].map(code => ({ code, permissions:['telemetry.read'], metrics: [{ key:'temperature', unit:'°C' }] } as Device));
const record = (id: string, tool: string, data: unknown) => ({ id, tool, data } as Evidence);
const overview = record('E1', 'get_overview', { devices, start: day('02','08:00'), end: day('09','07:55'), sampleMinutes: 5 });
const series = (deviceCode: string, metric = 'temperature', from = day('08','00:00'), to = day('08','23:55')) => ({ deviceCode, metric, from, to, sampleCount: 288 });
const history = { text: '', evidence: [] };
const task = (prompt: string, ...items: Evidence[]) => ({ prompt, evidence: [overview, ...items] } as Task);

test('scoped workorder routing distinguishes reads and explicit creation', () => {
  assert.deepEqual(deviceWorkorderRequest('查看 RHF-02 的工单'), {mode:'read', deviceCode:'RHF-02'});
  assert.deepEqual(deviceWorkorderRequest('2号加热炉有没有工单？'), {mode:'read', deviceCode:'RHF-02'});
  assert.deepEqual(deviceWorkorderRequest('帮我创建一个关于RHF-02 的工单'), {mode:'create', deviceCode:'RHF-02'});
  assert.deepEqual(deviceWorkorderRequest('请帮我给 IDF-01 建一张检修工单'), {mode:'create', deviceCode:'IDF-01'});
  for (const question of [
    '帮我创建一个 RHF-02 2 号步进梁加热炉 工单， 派人去检查',
    '请开一张 RHF-02（2 号步进梁加热炉）的检修工单',
    '麻烦给 2号加热炉（RHF-02）建一条检修单，并安排人现场点检。',
    '为二号炉登记一份工单，安排人员到现场核查',
  ]) assert.deepEqual(deviceWorkorderRequest(question), {mode:'create',deviceCode:'RHF-02'},question);
  for (const question of [
    '查看 2号步进梁加热炉（RHF-02）的工单',
    '查看 RHF-02 2号加热炉的检修工单',
  ]) assert.deepEqual(deviceWorkorderRequest(question), {mode:'read',deviceCode:'RHF-02'},question);
  for (const prompt of [
    '查看 RHF-02 和 IDF-01 的工单', '不要给 RHF-02 创建工单', '怎么给 RHF-02 创建工单',
    '查看 RHF-02 的工单并比较趋势', '创建一个工单',
    '帮我创建 RHF-02 和 IDF-01 的工单',
    '创建 RHF-02 的工单，然后把 IDF-01 的单关闭',
    '如果 RHF-02 有异常就建一张工单',
  ]) assert.equal(deviceWorkorderRequest(prompt), undefined, prompt);
});

test('referenced alarm diagnostics preserve extra operations and custom evidence requirements', () => {
  const standardQuestion = '分析该越限告警的变化过程、关联设备影响及排查步骤。';
  assert.equal(isAlertReviewQuestion(standardQuestion + '\n这个我应该怎么解决，发生了什么？'), true);
  assert.equal(isAlertReviewQuestion('这条告警怎么排查？'), true);
  for (const question of [
    '然后创建检修工单', '再和 RHF-02 的趋势比较', '查一下 11-07 到 11-09 的采样', '还有哪些已关闭的工单',
  ]) {
    assert.equal(isAlertReviewQuestion(standardQuestion + '\n' + question), false, question);
  }
});

test('quick lookups match complete read-only questions', () => {
  const questions = [
    ['最近有什么警告吗？值得我关注的', 'alarms'],
    ['你帮我看看近期有没有需要留意的警报？', 'alarms'],
    ['查查最近有啥值得关注的告警', 'alarms'],
    ['请看一下最近的检修工单', 'workorders'],
    ['最近有什么工单？', 'workorders'],
    ['帮我看看近期有哪些交接班通报', 'notices'],
    ['最近班次通报有哪些？', 'notices'],
    ['我现在能分析哪些设备？', 'devices'],
    ['列出我当前可分析的设备', 'devices'],
  ];
  for (const [prompt, route] of questions) assert.equal(quickLookup(prompt), route, prompt);
  for (const prompt of [
    '分析最近告警背后的原因', '最近有什么警告，帮我确认掉', 'IDF-01 最近有哪些告警',
    '最近有哪些工单，顺便关闭第一个', '最近有什么工单和班次通报', '帮我创建工单',
    '打开全部没有权限的工单', '最近有什么通报，给上面的通报发邮件',
    '我能看哪些设备', '我能分析哪些设备，帮我开通其他设备', 'FM-01 和 RM-01 最近10天趋势对比',
    '最近有什么告警？\n\n【工况：RHF-01】',
  ]) assert.equal(quickLookup(prompt), undefined, prompt);
});

test('the direct sampling route requires one explicit interval and all named channels', () => {
  assert.deepEqual(directSamplingTask(task('查询 1号炉 2026-11-08 12:00 至 18:00 的炉温趋势')), {
    taskKind: 'single_trend', deviceCodes: ['RHF-01'], metrics: ['temperature'],
    from: '2026-11-08T12:00:00.000+08:00', to: '2026-11-08T18:00:00.000+08:00',
  });
  assert.deepEqual(directSamplingTask(task('比较 RHF-01 炉温和 IDF-01 转速在 2026-11-08T04:00Z 至 10:00 的越限先后')), {
    taskKind: 'lead_lag', deviceCodes: ['RHF-01', 'IDF-01'], metrics: ['temperature', 'rpm'],
    from: '2026-11-08T12:00:00.000+08:00', to: '2026-11-08T18:00:00.000+08:00',
  });
  for (const prompt of [
    '查询昨天 1号炉炉温趋势', '查询 2026-11-08 12:00 至 18:00 的炉温趋势',
    '查询 RHF-01 2026-11-08 12:00 至 18:00 的炉温趋势，然后创建工单',
    '比较 RHF-01 2026-11-08 12:00 至 18:00 和 2026-11-07 的炉温趋势',
  ]) assert.equal(directSamplingTask(task(prompt)), undefined, prompt);
});

test('a deterministic summary uses only categorical values for redacted diagnostics', () => {
  const item = { ...record('E2', 'compare_metrics', {
    kind: 'diagnostic', redacted: true, sequence: 'second_leads', correlation: 0.999,
    left: { deviceCode: 'RHF-01', state: 'breach', trend: 'rising', maximum: 999 },
    right: { deviceCode: 'IDF-01', state: 'normal', trend: 'falling' },
  }), actor: 'data' as const, title: '温度与风机转速' };
  const result = verifiedSamplingSummary([item]);
  assert.match(result ?? '', /\[E2\].*RHF-01 出现越限，趋势上升.*IDF-01 阈值内，趋势下降.*后一通道先越限/);
  assert.doesNotMatch(result ?? '', /999|相关系数/);
  assert.equal(verifiedSamplingSummary([{ ...item, actor: 'coordinator' }]), undefined);
});

test('yesterday is bound to the replay clock, the named furnace and actually cited evidence', () => {
  const prompt = '请查询2号炉昨天的炉温趋势';
  const wrong = record('E2','query_metric_history',series('RHF-01'));
  for (const wrongData of [series('RHF-02','temperature', day('07','00:00'),day('07','23:55')),
    series('RHF-02','temperature',day('08','08:00'),day('08','08:05')), series('RHF-02','temperature',day('02','08:00'),day('09','07:55'))]) {
    const t = task(prompt, wrong, record('E3','query_metric_history',wrongData));
    assert.equal(requiredEvidenceTool(t,history),'query_metric_history');
    assert.ok(completionIssues(t,'炉温趋势 [E2][E3]').length);
  }
  const t = task(prompt, wrong, record('E3','query_metric_history',series('RHF-02')));
  assert.equal(requiredEvidenceTool(t,history),undefined);
  assert.ok(completionIssues(t,'炉温 [E2]').length);
  assert.deepEqual(completionIssues(t,'炉温 [E3]'),[]);
});

test('tool execution pins the requested replay day even if the model applies the UTC offset twice', () => {
  const t = task('请查询2号炉昨天的炉温趋势');
  const input = { deviceCode: 'RHF-02', metric: 'temperature', from: day('07','16:00'), to: day('08','15:55') };
  const query = scopedQueryArgs(t,'query_metric_history',input);
  assert.equal(Date.parse(String(query.from)),Date.parse(day('08','00:00')));
  assert.equal(Date.parse(String(query.to)),Date.parse(day('09','00:00'))-1);
  assert.equal(scopedQueryArgs(t,'query_alarms',input),input);
});

test('a shared metric, device aliases and adjacent explicit time windows keep their scope', () => {
  const prompt = '查询1号炉与2号炉的炉温历史趋势';
  const first = record('E2','query_metric_history',series('RHF-01'));
  assert.ok(completionIssues(task(prompt,first),'[E2]').length);
  assert.deepEqual(completionIssues(task(prompt,first,record('E3','query_metric_history',series('RHF-02'))),'[E2][E3]'),[]);
  const t=task('RHF-02 2026-11-08 08:00 至 2026-11-08 09:00 的炉温趋势',
    record('E2','query_metric_history',series('RHF-02','temperature',day('08','09:00'),day('08','10:00'))));
  assert.ok(completionIssues(t,'炉温 [E2]').length);
  const denied=task('查询2号炉引风机转速历史');
  assert.equal(requiredEvidenceTool(denied,history),undefined);
  assert.deepEqual(completionIssues(denied,'当前账号没有该风机的采样权限 [E1]'),[]);
});

test('correlation and line speed must come from the requested channels', () => {
  const t=task('计算精轧带钢速度和粗轧主电机电流的相关系数');
  t.evidence[0]=record('E1','get_overview',{ devices:[{code:'FM-01',metrics:[{key:'speed'}]},{code:'RM-01',metrics:[{key:'current'}]}] });
  const pair=(wrong:boolean)=>record('E2','compare_metrics',{ alignedSamples:288, correlation:0.45,
    left:series(wrong?'RLT-01':'FM-01','speed'),right:series('RM-01','current') });
  t.evidence.push(pair(true)); assert.equal(requiredEvidenceTool(t,history),'compare_metrics');
  t.evidence[1]=pair(false); assert.equal(requiredEvidenceTool(t,history),undefined);
  assert.deepEqual(completionIssues(t,'相关系数 0.45 [E2]'),[]);
});

test('combined requests verify the breach order, cited handbook scope and actual trend card', () => {
  const from = day('08','14:20'), to = day('08','15:20');
  const prompt = '对比 2026-11-08 14:20 至 15:20 的 RHF-01 炉温与 IDF-01 转速，说明谁先越限。然后查阅 RHF-01 的授权规程，再把同一时段的双设备趋势入口给我。';
  const scope = ['RHF-01','IDF-01'].map((code,index)=>({code,permissions:['telemetry.read','knowledge.read','page.trends'],
    metrics:[{key:index===0?'temperature':'rpm'}]}));
  const observation = (deviceCode:string,metric:string,hm:string)=>({
    ...series(deviceCode,metric,from,to),sampleMinutes:5,firstBreach:{time:day('08',hm)},coverage:{requestedFrom:from,requestedTo:to,gapCount:0},
  });
  const pair = record('E2','compare_metrics',{kind:'comparison',alignedSamples:13,
    left:observation('RHF-01','temperature','15:00'),right:observation('IDF-01','rpm','14:30')});
  const t = task(prompt,pair);
  t.evidence[0]=record('E1','get_catalog',{devices:scope,sampleMinutes:5});
  assert.deepEqual(explicitKnowledgeDevices(t),['RHF-01']);
  const fabricated = completionIssues(t,'RHF-01 先越限，IDF-01 后越限 [E2]。已准备双设备趋势入口 [E2]。');
  assert.ok(fabricated.some(issue=>issue.includes('哪台设备先越限')));
  assert.ok(fabricated.some(issue=>issue.includes('尚未生成')));
  assert.ok(fabricated.some(issue=>issue.includes('引用适用设备的授权规程')));
  assert.equal(requiredEvidenceTool(t,history),'consult_maintenance');
  t.evidence.push(record('E3','search_knowledge',{deviceCodes:['IDF-01'],chunks:[{title:'风机巡检'}]}));
  assert.ok(completionIssues(t,'IDF-01 先越限 [E2]。查阅规程并核对测点 [E3]。').some(issue=>issue.includes('授权规程')));
  t.evidence.push(record('E5','search_knowledge',{deviceCodes:['RHF-01','IDF-01'],chunks:[{title:'联查规程'}]}));
  assert.ok(completionIssues(t,'IDF-01 先越限 [E2]。查阅规程并核对测点 [E5]。').some(issue=>issue.includes('授权规程')));
  t.evidence.push(record('E4','search_knowledge',{deviceCodes:['RHF-01'],chunks:[{title:'加热炉温度波动与观察'}]}));
  assert.equal(requiredEvidenceTool(t,history),'propose_navigation');
  const args = {target:'trends',deviceCode:'RHF-01',peerCode:'IDF-01',from:day('08','22:20'),to:day('08','23:20')};
  assert.throws(()=>scopedNavigationArgs(t,{...args,peerCode:'RHF-02'}),/用户指定的设备/);
  assert.throws(()=>scopedNavigationArgs(t,{...args,target:'replay'}),/用户要求的页面/);
  const pinned = scopedNavigationArgs(t,args);
  assert.equal(Date.parse(String(pinned.from)),Date.parse(from));
  assert.equal(Date.parse(String(pinned.to)),Date.parse(to));
  assert.equal(pinned.metric,'temperature');
  assert.equal(pinned.peerMetric,'rpm');
  const good = 'IDF-01 先越限，RHF-01 后越限 [E2]。按加热炉规程核对测点 [E4]。已生成双设备趋势入口。';
  const card = {title:'双设备对照趋势',path:'/dataCenter',query:{code:'RHF-01',metric:'temperature',compare:'IDF-01:rpm',from,to}};
  t.navigation=[{...card,query:{...card.query,from:day('08','14:30')}}];
  assert.ok(completionIssues(t,good).some(issue=>issue.includes('指定设备和时段')));
  t.navigation=[card];
  assert.deepEqual(completionIssues(t,good),[]);
  assert.deepEqual(completionIssues(t,good+'对齐采样点 13 个、间隔 5 分钟 [E2]。'),[]);
  assert.ok(completionIssues(t,good+'对齐采样点 13 个、间隔 10 分钟 [E2]。').some(issue=>issue.includes('采样间隔')));
  assert.ok(completionIssues(t,good+'有 7 个有效对齐点 [E2]。').some(issue=>issue.includes('对齐点数')));
  assert.ok(completionIssues(t,good.replace('IDF-01 先越限，RHF-01 后越限','RHF-01 和 IDF-01 同时越限'))
    .some(issue=>issue.includes('先越限')));
  assert.ok(completionIssues(t,good.replace('IDF-01 先越限，RHF-01 后越限','最先越限的是 RHF-01'))
    .some(issue=>issue.includes('先越限')));
  assert.ok(completionIssues(t,good.replace('IDF-01 先越限，RHF-01 后越限','RHF-01 早于 IDF-01 越限'))
    .some(issue=>issue.includes('先越限')));
  t.navigation=[];
  assert.deepEqual(completionIssues(t,good.replace('已生成双设备趋势入口','当前权限无法生成双设备趋势入口')),[]);
});

test('a failed analysis keeps authorized business and handbook records with their evidence', () => {
  const t = task('核对班次通报和规程',
    record('E2','query_platform_records',{recordType:'notices',records:[{title:'交接提醒',content:'交接前复核测点'}]}),
    record('E3','search_knowledge',{deviceCodes:['RHF-01'],chunks:[{title:'炉温巡检'}]}));
  const facts = verifiedPartialAnalysis(t);
  assert.match(facts,/班次通报.*\[E2\]/);
  assert.match(facts,/交接前复核测点/);
  assert.match(facts,/炉温巡检.*\[E3\]/);
});

test('auxiliary equipment names resolve to their own history channels', () => {
  const t = task('比较高压除鳞泵出口压力和粗轧液压站系统油压的相关系数');
  t.evidence[0] = record('E1', 'get_overview', {
    devices: ['HPP-01', 'HYD-01', 'RM-01'].map(code => ({ code, metrics: [{ key: 'pressure' }] })),
  });
  const pair = (code: string) => record('E2', 'compare_metrics', {
    alignedSamples: 288, correlation: 0.45,
    left: series('HPP-01', 'pressure'), right: series(code, 'pressure'),
  });
  t.evidence.push(pair('RM-01'));
  assert.equal(requiredEvidenceTool(t, history), 'compare_metrics');
  t.evidence[1] = pair('HYD-01');
  assert.equal(requiredEvidenceTool(t, history), undefined);
});

test('maintenance receives authorized time-series statistics without raw samples or secrets', () => {
  const time=day('08','15:00');
  const data={...series('RHF-02'),token:'opaque',series:[1],minimum:1150,maximum:1280,firstValue:1180,lastValue:1260,
    average:1248,stdDev:12,slopePerHour:10,threshold:1240,thresholdDirection:'above',breachCount:8,
    firstBreach:{time,value:1253.9},changePoint:{time,delta:15},
    breachWindows:[{start:time,end:day('08','15:35'),durationMinutes:40,peakValue:1280,recovered:false}]};
  const historyResult=record('E2','query_metric_history',data);
  const comparison=record('E3','compare_metrics',{left:{...data,deviceCode:'RHF-01'},right:data,
    correlation:-0.98,peakCorrelation:-0.997,lagMinutes:30,breachLeadMinutes:30});
  const permitted=maintenanceEvidence([historyResult,comparison],[devices[1]]);
  assert.deepEqual(permitted.map(e=>e.evidenceId),['E2']);
  assert.equal(permitted[0].state,'breach');
  assert.equal(permitted[0].unit,'°C');
  assert.equal(permitted[0].threshold,1240);
  assert.deepEqual(permitted[0].changePoint,{time,delta:15});
  assert.deepEqual(permitted[0].firstBreach,{time,value:1253.9});
  assert.deepEqual(permitted[0].breachWindows,[{...data.breachWindows[0],durationMinutes:35}]);
  assert.ok(!/opaque|series/.test(JSON.stringify(permitted)));
  const [pair]=maintenanceEvidence([comparison],devices);
  assert.equal(pair.lagMinutes,30);
  assert.equal(pair.peakCorrelation,-0.997);
  assert.deepEqual(maintenanceEvidence([historyResult],[{...devices[1],permissions:[]}]),[]);
  const diagnostic=record('E4','query_metric_history',{deviceCode:'RHF-02',metric:'temperature',
    state:'breach',trend:'rising',durationBand:'sustained',recovery:'ongoing',redacted:true,minimum:1150});
  assert.deepEqual(maintenanceEvidence([diagnostic],[{...devices[1],permissions:[]}]),[{
    evidenceId:'E4',deviceCode:'RHF-02',metric:'temperature',state:'breach',trend:'rising',durationBand:'sustained',recovery:'ongoing',redacted:true}]);
});

test('a business lookup requires evidence for the requested kind', () => {
  const t = task('最近车间有什么通报？',record('E2','query_platform_records',{recordType:'workorders'}));
  assert.equal(requiredEvidenceTool(t,history),'query_platform_records');
  assert.notEqual(completionIssues(t,'工单见 [E2]。').length,0);
  t.evidence.push(record('E3','query_platform_records',{recordType:'notices',records:[{title:'交接重点'}]}));
  assert.equal(requiredEvidenceTool(t,history),undefined);
  assert.deepEqual(completionIssues(t,'交接重点 [E3]。'),[]);
  t.prompt = '列出近期的通报和待审批的权限申请。';
  assert.equal(requiredEvidenceTool(t,history),'query_platform_records');
  t.evidence.push(record('E4','query_platform_records',{recordType:'access_requests',records:[]}));
  assert.equal(requiredEvidenceTool(t,history),undefined);
  assert.deepEqual(completionIssues(t,'交接重点 [E3]，无待审批申请 [E4]。'),[]);
});

test('named workorder lookups need evidence for each device and enforce access-denial wording', () => {
  const wrong = record('E2','query_platform_records',{recordType:'workorders',deviceCode:'IDF-01',records:[]});
  const broad = record('E3','query_platform_records',{recordType:'workorders',records:[]});
  const t = task('查看 RHF-02 和 RHF-01 的工单状态。',wrong,broad);
  assert.equal(requiredEvidenceTool(t,history),'query_platform_records');
  assert.ok(completionIssues(t,'无工单 [E2][E3]。').length);
  t.evidence.push(record('E4','query_platform_records',{recordType:'workorders',deviceCode:'RHF-01',records:[]}));
  assert.equal(requiredEvidenceTool(t,history),'query_platform_records');
  t.evidence.push(record('E5','query_platform_records',{recordType:'workorders',deviceCode:'RHF-02',availability:'denied'}));
  assert.equal(requiredEvidenceTool(t,history),undefined);
  assert.ok(completionIssues(t,'RHF-01 暂无工单 [E4]。RHF-02 暂无工单 [E5]。').length);
  assert.deepEqual(completionIssues(t,'RHF-01 暂无工单 [E4]。RHF-02 无权查看工单 [E5]。'),[]);
});

test('a summary of the previous workorder status can use that turn without another lookup', () => {
  const evidence = [record('H2E1','query_platform_records',{recordType:'workorders',deviceCode:'IDF-01',records:[]})];
  const context = {text:'上一轮没有查到 IDF-01 工单',evidence};
  const t = {...task('只总结上一轮 IDF-01 工单进度，引用上一轮的证据。'),evidence:[]};
  assert.equal(requiredEvidenceTool(t,context),undefined);
  assert.deepEqual(completionIssues(t,'上一轮 IDF-01 暂无工单 [H2E1]。',context),[]);
  t.prompt = '总结上一轮并查询 IDF-01 工单的最新状态。';
  assert.equal(requiredEvidenceTool(t,context),'query_platform_records');
});

test('project reference chapters distinguish furnace, fan, cooling pump, and unrelated manuals', async () => {
  const scope: Record<string, {level:number;groupId:string}> = {
    'RHF-01':{level:1,groupId:'hsm1-production'},'IDF-01':{level:1,groupId:'hsm1-flue'},'CLP-01':{level:1,groupId:'hsm1-utilities'},
  };
  for (const [q,code,chapter] of [['加热炉温度升高','RHF-01','加热炉'],['引风机低转速','IDF-01','引风机'],['供水泵流量下降','CLP-01','层流冷却']]) {
    assert.ok((await searchScopedKnowledge(code+' '+q,[code],scope)).chunks[0]?.title.includes(chapter), q);
  }
  assert.deepEqual((await searchScopedKnowledge('电梯门锁故障如何排查',Object.keys(scope),scope)).chunks,[]);
});

test('an explicit maintenance request with sampling evidence routes once, respecting opt-out', () => {
  const t = task('请运维 Agent 核查2号炉昨天的炉温趋势',record('E2','query_metric_history',series('RHF-02')));
  t.evidence[0] = record('E1','get_overview',{...(overview.data as object),devices:devices.map(item=>({
    ...item,permissions:[...item.permissions!,'knowledge.read'],
  }))});
  assert.equal(requiredEvidenceTool(t,history),'consult_maintenance');
  t.evidence.push(record('E3','search_knowledge',{deviceCodes:['RHF-02'],chunks:[{title:'加热炉点检'}]}));
  assert.equal(requiredEvidenceTool(t,history),undefined);
  t.evidence.pop(); t.prompt='不要委派运维 Agent，查询2号炉昨天的炉温趋势';
  assert.equal(requiredEvidenceTool(t,history),undefined);
});

test('live catalog permits an explicit replay query and requires matching replay evidence', () => {
  const t = task('查询 RHF-01 在 2026-11-08 12:00 至 12:10 的炉温趋势');
  t.evidence[0] = record('E1','get_catalog',{devices,start:'2026-12-07T00:00:00Z',end:'2026-12-07T12:00:00Z',sampleMinutes:10});
  assert.equal(requiredEvidenceTool(t,history),'query_metric_history');
  t.evidence.push(record('E2','query_metric_history',series('RHF-01','temperature',day('08','12:00'),day('08','12:10'))));
  assert.deepEqual(completionIssues(t,'采样结果 [E2]'),[]);
  t.evidence[1]=record('E2','query_metric_history',{kind:'no_samples',deviceCode:'RHF-01',metric:'temperature',from:day('08','12:00'),to:day('08','12:10')});
  assert.equal(requiredEvidenceTool(t,history),undefined);
  assert.ok(completionIssues(t,'炉温正常 [E2]').length);
  assert.deepEqual(completionIssues(t,'没有有效采样 [E2]'),[]);
});
test('implicit process neighbors use the correct branch and explicit cross-device comparisons stay available', () => {
  const prompt = '分析 1 号引风机及关联设备';
  assert.deepEqual(impliedRelatedScope(task(prompt)),new Set(['IDF-01','RHF-01']));
  assert.ok(completionIssues(task(prompt),'判断 2 号加热炉受到影响 [E1]').length);
  assert.deepEqual(impliedRelatedScope({...task('它的上下游有哪些？'),deviceCode:'CLP-01'}),new Set(['CLP-01','FM-01']));
  assert.equal(impliedRelatedScope(task('对比 IDF-01 与 RHF-02 的关联设备影响')),undefined);
});
test('maintenance handoff uses actual interval durations for ten-minute data', () => {
  const result=record('E2','query_metric_history',{...series('RHF-02'),minimum:1230,maximum:1260,
    threshold:1240,thresholdDirection:'above',breachCount:3,lastValue:1230,
    breachWindows:[{start:day('08','15:00'),end:day('08','15:20'),durationMinutes:30,peakValue:1260,recovered:false}]});
  const [evidence] = maintenanceEvidence([result],devices);
  assert.equal(evidence.durationBand,'brief');
  assert.equal(evidence.recovery,'unknown');
});

test('separate procedure requests cover both named devices even when the instruction follows a comma',()=>{
  const q=task('二号炉温度冲上去，一号风机反馈对不上，各自按规程怎么查？');
  assert.deepEqual(explicitKnowledgeDevices(q),['RHF-02','IDF-01']);
  assert.deepEqual(explicitKnowledgeDevices(task('查二号炉的采样，只查一号风机的规程，按规程核查一号风机。')),['IDF-01']);
});

test('unavailable control signals do not imply gaps in complete sample windows',()=>{
  const value={...series('RHF-02','temperature'),coverage:{gapCount:0,missingMinutes:0}};
  const t=task('查看 RHF-02 的温度',record('E2','query_metric_history',value));
  const issues=(text:string)=>completionIssues(t,text).some(issue=>issue.includes('均无缺测'));
  assert.ok(issues('当前数据也缺测、时窗内无缺测 [E2]。'));
  assert.ok(!issues('控制命令未提供，温度时窗内无缺测 [E2]。'));
  assert.ok(!issues('若采样有缺测，请核对记录 [E2]。'));
});

test('separate procedure answers cover both devices and cite the right chapters',()=>{
  const manual=record('E2','search_knowledge',{deviceCodes:['IDF-01','RHF-02'],
    chunks:[{id:'fan',title:'一号风机指令反馈'},{id:'heat',title:'二号炉温度检查'}],
    applicability:[
      {deviceCode:'IDF-01',status:'专项匹配',chapterIds:['fan']},
      {deviceCode:'RHF-02',status:'仅供参考',chapterIds:['heat']},
    ]});
  const t=task('二号炉和一号风机分别按规程怎么查？',manual);
  const check=(text:string)=>completionIssues(t,text);
  assert.ok(check('一号风机核对驱动反馈 [E2]。').some(s=>s.includes('RHF-02')));
  assert.ok(check('一号风机核对驱动反馈，二号炉已有专项规程 [E2]。').some(s=>s.includes('仅供参考')));
  assert.ok(check('一号风机按《一号风机指令反馈》查驱动，二号炉参考《不存在的阀位手册》[E2]。').some(s=>s.includes('标题')));
  assert.ok(check('一号风机按《一号风机指令反馈》[E1] 核查，二号炉参考温度检查 [E2]。').some(s=>s.includes('编号')));
  assert.deepEqual(check('一号风机核对驱动反馈，二号炉参考温度检查 [E2]。'),[]);
  assert.deepEqual(check('按规程 [E2] 核查。\n**IDF-01** 查驱动。\n**RHF-02** 仅参考温度。'),[]);
  const partial=task(t.prompt,record('E2','search_knowledge',{...manual.data as object,
    applicability:[{deviceCode:'RHF-02',status:'未找到适用章节',chapterIds:[]}]}));
  assert.ok(completionIssues(partial,'一号风机查驱动，二号炉核对阀位 [E2]。').some(s=>s.includes('缺口')));
  assert.deepEqual(completionIssues(partial,'一号风机查驱动，二号炉未找到适用章节 [E2]。'),[]);
});

test('historical observations cannot establish a current fault or definite cause',()=>{
  const t=task('帮我分析这条告警',record('E2','query_alarms',{alerts:[{deviceCode:'RHF-02'}]}));
  assert.ok(completionIssues(t,'历史告警说明二号炉现在仍然故障 [E2]。').some(s=>s.includes('现场状态')));
  assert.ok(completionIssues(t,'两台设备都有越限，而且目前都尚未恢复到限值以内 [E2]。').some(s=>s.includes('末次观测')));
  assert.deepEqual(completionIssues(t,'截至当前采样窗口末端尚未恢复 [E2]。'),[]);
  assert.ok(completionIssues(t,'根因已确认是风机损坏 [E2]。').some(s=>s.includes('根因')));
  assert.deepEqual(completionIssues(t,'无法确认当前仍在故障，根因待核实 [E2]。'),[]);
  assert.deepEqual(completionIssues(t,'告警目前仍待处理，末次采样时仍越限 [E2]。'),[]);
  assert.deepEqual(completionIssues(t,'若现场仍在故障，请按规程上报 [E2]。'),[]);
});

test('partial results mention a pending proposal only when its coordinator receipt matches',()=>{
  const entry=task('建个工单');
  entry.evidence=[{...record('E2','propose_action',{kind:'proposal',id:'expected'}),actor:'coordinator'}];
  entry.proposals=['other'];
  assert.ok(completionIssues(entry,'工单提案已生成 [E2]，请确认。').some(issue=>issue.includes('本轮回执')));
  assert.doesNotMatch(verifiedPartialAnalysis(entry),/待确认提案/);
  entry.proposals=['expected'];
  assert.match(verifiedPartialAnalysis(entry),/待确认提案 \[E2\].*无需重复提交/);
  entry.evidence[0].actor='data';
  assert.doesNotMatch(verifiedPartialAnalysis(entry),/待确认提案/);
});
