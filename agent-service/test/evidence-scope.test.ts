import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completionIssues } from '../src/runtime.js';
import { directSamplingTask, requiredEvidenceTool, scopedQueryArgs } from '../src/evidence-policy.js';
import { verifiedSamplingSummary } from '../src/sampling-summary.js';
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
  assert.deepEqual(permitted[0].breachWindows,data.breachWindows);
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
  assert.equal(requiredEvidenceTool(t,history),'consult_maintenance');
  t.events=[{type:'delegate_end',actor:'maintenance'} as Task['events'][number]];
  assert.equal(requiredEvidenceTool(t,history),undefined);
  t.events=[]; t.prompt='不要委派运维 Agent，查询2号炉昨天的炉温趋势';
  assert.equal(requiredEvidenceTool(t,history),undefined);
});
