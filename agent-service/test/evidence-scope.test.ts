import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completionIssues } from '../src/runtime.js';
import { requiredEvidenceTool, scopedQueryArgs } from '../src/evidence-policy.js';
import { maintenanceEvidence } from '../src/maintenance.js';
import { searchKnowledge } from '../src/knowledge.js';
import type { Device } from '../src/industrial.js';
import type { Task, Evidence } from '../src/store.js';

const day = (d: string, hm: string) => '2026-11-' + d + 'T' + hm + ':00+08:00';
const devices = ['RHF-01','RHF-02'].map(code => ({ code, metrics: [{ key:'temperature', unit:'°C' }] } as Device));
const record = (id: string, tool: string, data: unknown) => ({ id, tool, data } as Evidence);
const overview = record('E1', 'get_overview', { devices, start: day('02','08:00'), end: day('09','07:55'), sampleMinutes: 5 });
const series = (deviceCode: string, metric = 'temperature', from = day('08','00:00'), to = day('08','23:55')) => ({ deviceCode, metric, from, to, sampleCount: 288 });
const history = { text: '', evidence: [] };
const task = (prompt: string, ...items: Evidence[]) => ({ prompt, evidence: [overview, ...items] } as Task);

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

test('worker access is checked on both comparison sides and exposes only selected channel statistics', () => {
  const results=[overview, record('E2','query_metric_history',{ ...series('RHF-02'), token:'opaque', series:[1], minimum:1150 }),
    record('E3','compare_metrics',{left:series('RHF-01'),right:series('RHF-02'),correlation:1}),record('E4','query_alarms',{alerts:['all']})];
  const permitted=maintenanceEvidence(results,[devices[1]]);
  assert.deepEqual(permitted.map(e=>e.evidenceId),['E2']);
  assert.equal(permitted[0].minimum,1150);
  assert.ok(!JSON.stringify(permitted).includes('opaque') && !('series' in permitted[0]));
  assert.deepEqual(maintenanceEvidence(results,[]),[]);
});

test('project reference chapters distinguish furnace, fan, cooling pump, and unrelated manuals', async () => {
  for (const [q,chapter] of [['加热炉温度升高','加热炉'],['引风机低转速','引风机低转速'],['供水泵流量下降','层流冷却']]) {
    assert.ok((await searchKnowledge(q))[0]?.title.includes(chapter), q);
  }
  assert.deepEqual(await searchKnowledge('电梯门锁故障如何排查'),[]);
});

test('an explicit maintenance request with sampling evidence routes once, respecting opt-out', () => {
  const t = task('请运维 Agent 核查2号炉昨天的炉温趋势',record('E2','query_metric_history',series('RHF-02')));
  assert.equal(requiredEvidenceTool(t,history),'consult_maintenance');
  t.events=[{type:'delegate_end'} as Task['events'][number]];
  assert.equal(requiredEvidenceTool(t,history),undefined);
  t.events=[]; t.prompt='不要委派运维 Agent，查询2号炉昨天的炉温趋势';
  assert.equal(requiredEvidenceTool(t,history),undefined);
});
