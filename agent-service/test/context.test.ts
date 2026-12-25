import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conversationContext } from '../src/context.js';
import { completionIssues } from '../src/runtime.js';
import type { Task } from '../src/store.js';
import { requiredEvidenceTool } from '../src/evidence-policy.js';

const turn = (n: number, result = '炉温异常见 [E1]'): Task => ({ id: String(n), conversationId: 'c', turn: n, owner: 'admin',
  prompt: '分析1号炉', deviceCode: 'RHF-01', status: 'completed', result, error: '', model: 'test', events: [],
  evidence: [{ id: 'E1', actor: 'coordinator', tool: 'query_metric_history', title: '炉温', source: '采样', summary: '温度升高',
    data: { deviceCode: 'RHF-01', average: 1240, series: [{ value: 999 }], token: 'private' } }],
  usage: { input: 0, output: 0 }, createdAt: '', updatedAt: '' });

test('conversation keeps bounded recent successful turns with namespaced evidence and no raw series', () => {
  const history = Array.from({ length: 10 }, (_, index) => turn(index + 1));
  history.push({ ...turn(11), status: 'failed' });
  const context = conversationContext(history);
  assert.equal(context.evidence.length, 5);
  assert.equal(context.evidence[0].id, 'H6E1');
  assert.equal(context.evidence.at(-1)?.id, 'H10E1');
  assert.ok(context.text.includes('[H10E1]'));
  assert.equal((context.evidence[0].data as { evidenceId: string }).evidenceId, 'H6E1');
  assert.ok(!context.text.includes('series') && !context.text.includes('private'));
  assert.ok(context.text.length <= 10000);
});
test('oversized evidence is abbreviated and cannot create an accepted phantom citation', () => {
  const huge = turn(1); huge.evidence[0].data = { text: 'x'.repeat(20000) };
  const context = conversationContext([huge, turn(2)]);
  assert.deepEqual(context.evidence.map((item) => item.id), ['H1E1','H2E1']);
  assert.ok(!context.text.includes('x'.repeat(700)));
  const task = turn(3);
  assert.deepEqual(completionIssues(task, '上一轮炉温见 [H2E1]，当前授权范围见 [E1]。', context), []);
  assert.ok(completionIssues(task, '见 [H1E2]', context).some((item) => item.includes('不存在')));
});
test('a summary can cite stored history without redundant tools, but cannot invent current-turn references', () => {
  const context = conversationContext([turn(1)]);
  const summary = { ...turn(2), prompt: '总结上一轮结论', evidence: [] };
  assert.deepEqual(completionIssues(summary, '上一轮炉温证据见 [H1E1]。', context), []);
  assert.ok(completionIssues(summary, '上一轮炉温证据见 [E1]。', context).some((item) => item.includes('不存在')));
});
test('a follow-up requesting pressure history cannot substitute the previous overview or a temperature query', () => {
  const context = conversationContext([turn(1)]);
  const followup = { ...turn(2), prompt: '继续查刚才那台设备同期的烟道静压', evidence: [] };
  assert.ok(completionIssues(followup, '压力末值见 [H1E1]', context).some((item) => item.includes('pressure')));
  followup.evidence = turn(1).evidence;
  assert.ok(completionIssues(followup, '见 [E1]', context).some((item) => item.includes('pressure')));
  followup.evidence[0].data = { deviceCode: 'RHF-01', sampleCount: 2, metric: 'pressure', series: [] };
  assert.deepEqual(completionIssues(followup, '压力历史见 [E1]，前次数据见 [H1E1]', context), []);
});
test('evidence policy requires real metric tools for a follow-up but leaves a history summary free to answer', () => {
  const context = conversationContext([turn(1)]);
  const task = { ...turn(2), prompt: '继续查刚才那台设备同期的烟道静压', evidence: [] };
  assert.equal(requiredEvidenceTool(task, context), 'get_overview');
  task.evidence.push({ ...turn(1).evidence[0], tool: 'get_overview', data: {} });
  assert.equal(requiredEvidenceTool(task, context), 'query_metric_history');
  task.evidence.push({ ...turn(1).evidence[0], data: { deviceCode: 'RHF-01', metric: 'pressure', sampleCount: 2 } });
  assert.equal(requiredEvidenceTool(task, context), undefined);
  assert.equal(requiredEvidenceTool({ ...task, evidence: [], prompt: '总结前两轮的排查结论' }, context), undefined);
  assert.equal(requiredEvidenceTool({ ...task, prompt: '计算炉温与转速的相关系数' }, context), 'compare_metrics');
});
test('a change analysis cannot accept a one-point historical query', () => {
  const context = conversationContext([turn(1)]);
  const task = { ...turn(2), prompt: '继续查同期烟道静压，说明变化趋势', evidence: [
    { ...turn(1).evidence[0], tool: 'get_overview', data: {} },
    { ...turn(1).evidence[0], id: 'E2', data: { deviceCode: 'RHF-01', metric: 'pressure', sampleCount: 1 } },
  ] };
  assert.equal(requiredEvidenceTool(task, context), 'query_metric_history');
  assert.ok(completionIssues(task, '压力见 [E2]', context).some((issue) => issue.includes('至少两个')));
  task.evidence[1].data = { deviceCode: 'RHF-01', metric: 'pressure', sampleCount: 2016 };
  assert.equal(requiredEvidenceTool(task, context), undefined);
  assert.deepEqual(completionIssues(task, '压力变化见 [E2]，历史见 [H1E1]', context), []);
});

test('bulky historical readings retain last observations without raw points or hidden fields',()=>{
  const t=turn(1);
  t.evidence[0].data={kind:'history',deviceCode:'RHF-01',metric:'temperature',lastValue:1147,unit:'°C',
    firstBreach:{time:'2026-11-01T00:00:00Z',internal:'hidden'},series:[99],extra:'x'.repeat(900)};
  const result=conversationContext([t]);
  assert.match(result.text,/1147/);
  assert.match(result.text,/2026-11-01/);
  assert.doesNotMatch(result.text,/hidden|series|extra/);
  Object.assign(t.evidence[0].data as object,{redacted:true});
  assert.doesNotMatch(conversationContext([t]).text,/1147/);
});
