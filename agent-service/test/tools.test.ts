import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { IndustrialClient, metricSummary } from '../src/industrial.js';
import { industrialTools } from '../src/tools.js';
import { searchKnowledge } from '../src/knowledge.js';

test('history statistics use full samples and retain exact first breach', () => {
  const points = Array.from({ length: 2016 }, (_, index) => ({ time: new Date(1700000000000 + index * 300000).toISOString(), values: { value: index } }));
  const summary = metricSummary(points, 'value', 1000, 'above');
  assert.equal(summary.sampleCount, 2016);
  assert.equal(summary.firstBreach?.time, points[1001].time);
  assert.equal(summary.minimum, 0);
  assert.equal(summary.maximum, 2015);
  assert.equal(summary.average, 1007.5);
  assert.ok(summary.series.length <= 62);
  assert.equal(summary.series.at(-1)?.time, points.at(-1)?.time);
});

test('MCP history uses the metric’s lower limit without a prior alarm', async () => {
  const points = [12, 10, 8].map((value, index) => ({ time: `2026-11-08T00:0${index}:00Z`, values: { rpm: value } }));
  const server = createServer((request, response) => {
    const overview = { start: points[0].time, end: points[2].time, alerts: [], devices: [
      { code: 'IDF-01', name: '引风机', metrics: [{ key: 'rpm', name: '转速', unit: 'rpm', threshold: 10, direction: 'below' }] },
    ] };
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ data: request.url === '/agent/overview' ? overview : points }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  try {
    const api = new IndustrialClient(`http://127.0.0.1:${address.port}`, 'Bearer test-viewer');
    const tool = industrialTools(api).find((item) => item.name === 'query_metric_history')!;
    const result = await tool.execute('test', { deviceCode: 'IDF-01', metric: 'rpm' });
    assert.match(JSON.stringify(result.details), /"thresholdDirection":"below"/);
    assert.deepEqual(JSON.parse(JSON.stringify(result.details)).firstBreach, { time: points[2].time, value: 8 });
    assert.equal(metricSummary(points, 'rpm', 10).breachCount, undefined);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('tools refuse unauthorized equipment before history request and keep bearer on backend', async () => {
  const requests: { path: string; authorization?: string }[] = [];
  const server = createServer((request, response) => {
    requests.push({ path: request.url!, authorization: request.headers.authorization });
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ data: { start: '2026-11-02T08:00:00+08:00', end: '2026-11-09T07:55:00+08:00', devices: [{ code: 'RHF-02', metrics: [{ key: 'temperature', unit: '°C' }] }], alerts: [] } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const api = new IndustrialClient(`http://127.0.0.1:${address.port}`, 'Bearer test-viewer');
  try {
    const tool = industrialTools(api).find((item) => item.name === 'query_metric_history')!;
    await assert.rejects(tool.execute('test', { deviceCode: 'RHF-01', metric: 'temperature' }), /无权/);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].path, '/agent/overview');
    assert.equal(requests[0].authorization, 'Bearer test-viewer');
    await assert.rejects(tool.execute('test', { deviceCode: 'RHF-02', metric: 'temperature', from: 'invalid' }), /时间范围/);
    assert.equal(requests.length, 2);
  } finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
});

test('knowledge retrieval returns traceable matching sections and honest empty results', async () => {
  const sections = await searchKnowledge('引风机转速下降和炉温升高');
  assert.ok(sections.some((item) => item.title.includes('加热炉')));
  assert.ok(sections.every((item) => item.source === '热轧产线回放分析指引' && item.id.includes('#')));
  assert.deepEqual(await searchKnowledge('nonexistentxyz'), []);
});

test('MCP manual search rechecks the current account permissions before reading knowledge', async () => {
  class AccountClient extends IndustrialClient {
    permissions = ['analysis.use'];
    override async session() {
      return { username: 'operator', name: '运维员', permissions: this.permissions, agentScope: 'scope', legacyAgentScope: false };
    }
  }
  const api = new AccountClient('http://127.0.0.1', 'Bearer test-operator');
  const tool = industrialTools(api).find((item) => item.name === 'search_knowledge')!;
  const input = { query: '引风机转速下降和炉温升高' };
  await assert.rejects(tool.execute('test', input), /没有运维手册检索权限/);
  api.permissions.push('knowledge.read');
  const result = await tool.execute('test', input);
  assert.match(JSON.stringify(result.details), /热轧产线回放分析指引/);
  api.permissions.pop();
  await assert.rejects(tool.execute('test', input), /没有运维手册检索权限/);
});

test('unsupported correlation and fabricated evidence references fail completion checks', async () => {
  const { completionIssues } = await import('../src/runtime.js');
  const task = { evidence: [{ id: 'E1', tool: 'get_overview', data: {} }] } as any;
  assert.ok(completionIssues(task, '相关系数 r = -0.82 [E1]').some((issue) => issue.includes('相关系数')));
  assert.ok(completionIssues(task, '故障见 [E9]').some((issue) => issue.includes('不存在')));
  task.evidence.push({ id: 'E2', tool: 'compare_metrics', data: { correlation: -0.9876 } });
  assert.deepEqual(completionIssues(task, '计算得到相关系数 -0.988，关联证据见 [E2]。'), []);
});
