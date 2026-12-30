import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { arch, platform } from 'node:os';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { buildAvailableModels, deepSeekModel, deepSeekBackupModel, type Config } from '../src/config.js';
import { IndustrialClient, type Device, type Point } from '../src/industrial.js';
import { runTask } from '../src/runtime.js';
import type { Task, TaskStore } from '../src/store.js';
import { watchTaskAccess } from '../src/task-access.js';
import { comparisonEnd, scenarios, timestamp, type Scenario } from './scenarios.js';

const permissions = ['assets.read', 'analysis.use', 'telemetry.read'];
const devices: Device[] = [
  { code: 'RHF-01', name: '1号炉', area: '板坯加热', type: 'furnace', permissions,
    metrics: [{ key: 'temperature', name: '均热段温度', unit: '°C', threshold: 1240, direction: 'above' }] },
  { code: 'IDF-01', name: '1号引风机', area: '烟气系统', type: 'fan', permissions,
    metrics: [{ key: 'rpm', name: '风机转速', unit: 'rpm', threshold: 1060, direction: 'below' }] },
];
const points: Record<string, Point[]> = {
  'RHF-01': [1200, 1250, 1300].map((temperature, i) => ({ time: timestamp(['00', '05', '10'][i]), values: { temperature } })),
  'IDF-01': [1120, 1080, 1040].map((rpm, i) => ({ time: timestamp(['00', '05', '10'][i]), values: { rpm } })),
};
const primary = deepSeekModel;
const backup = deepSeekBackupModel;
const store = { save: async (_task: Task) => {} } as TaskStore;

function event(model: string, delta: Record<string, unknown>, finish: string | null = null) {
  return 'data: ' + JSON.stringify({
    id: 'eval-reply', object: 'chat.completion.chunk', created: 1, model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  }) + '\n\n';
}

function sendJSON(response: ServerResponse, data: unknown, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(status === 200 ? { data } : { message: data }));
}

function trace(scenario: Scenario) {
  return { scenario, controller: new AbortController(), modelRequests: [] as string[], gatewayCalls: [] as string[],
    payloads: [] as string[], issues: [] as string[], replies: 0, catalogReads: 0, revoked: false,
    activeTask: undefined as Task | undefined, beforeRevocation: undefined as Task['evidence'] | undefined };
}

type Trace = ReturnType<typeof trace>;

async function provider(request: IncomingMessage, response: ServerResponse, log: Trace) {
  let raw = '';
  for await (const chunk of request) raw += chunk;
  const payload = JSON.parse(raw) as { model: string; messages: unknown[] };
  log.payloads.push(JSON.stringify(payload.messages));
  log.modelRequests.push(payload.model);
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  response.flushHeaders();
  if (payload.model === primary && log.scenario.fault === 'no-output') return;
  if (log.scenario.fault === 'revoked') {
    // Check the actual sampling statistics before the runtime discards restricted output.
    log.beforeRevocation = structuredClone(log.activeTask?.evidence);
    log.revoked = true;
    return;
  }
  if (log.scenario.fault === 'stream-drop') {
    response.write(event(payload.model, { role: 'assistant', content: '未核验草稿' }));
    await delay(50);
    response.destroy();
    return;
  }
  const reply = log.scenario.replies[log.replies++];
  if (reply === undefined) log.issues.push('模型请求超过固定脚本预期');
  const delta = typeof reply === 'object'
    ? { tool_calls: [{ index: 0, id: 'eval-call-' + log.replies, type: 'function',
        function: { name: reply.tool, arguments: JSON.stringify(reply.args) } }] }
    : { content: reply ?? '' };
  response.end(event(payload.model, { role: 'assistant', ...delta })
    + event(payload.model, {}, typeof reply === 'object' ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n');
}

async function dispatch(request: IncomingMessage, response: ServerResponse, log: Trace) {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const path = url.pathname;
  if (path === '/v1/chat/completions') return provider(request, response, log);
  if (path === '/api/session') {
    if (request.headers.authorization !== 'Bearer fixture-session') return sendJSON(response, '测试会话无效', 401);
    return sendJSON(response, {
      username: 'fixture-operator', name: '测试操作员',
      agentScope: log.revoked ? 'revoked-scope' : 'fixture-scope', permissions: log.revoked ? [] : permissions,
    });
  }
  if (path === '/api/agent/delegate') {
    const authorization = request.headers.authorization;
    const assertion = String(request.headers['x-agent-delegation']).split('.')[0];
    const { agentRole } = JSON.parse(Buffer.from(assertion, 'base64url').toString());
    if (authorization !== 'Bearer fixture-session' || !['coordinator', 'data'].includes(agentRole)) {
      log.issues.push('委派身份不符合预期');
      return sendJSON(response, '拒绝测试委派', 403);
    }
    return sendJSON(response, { token: agentRole });
  }
  const enough = ['comparison','correlation-repair'].includes(log.scenario.id);
  const lastMinute = enough ? comparisonEnd : '10';
  const catalog = path === '/api/agent/catalog';
  const authorized = log.scenario.scope === 'furnace' ? devices.slice(0, 1) : devices;
  const canReadSamples = log.scenario.scope !== 'diagnostic';
  const role = catalog ? 'coordinator' : 'data';
  if (request.headers.authorization !== 'Bearer ' + role) {
    log.issues.push('网关请求未使用该角色的委派凭据');
    return sendJSON(response, '拒绝测试网关请求', 403);
  }
  if (catalog || path === '/api/agent/overview') {
    if (catalog) log.catalogReads++;
    const returnedDevices = authorized.map(device => ({
      ...device, permissions: canReadSamples ? permissions : permissions.slice(0, 2),
      metrics: device.metrics.map(({ threshold, ...metric }) => ({ ...metric, threshold: !catalog && canReadSamples ? threshold : undefined })),
    }));
    return sendJSON(response, { devices: returnedDevices, start: timestamp('00'), end: timestamp(lastMinute), sampleMinutes: 5, alerts: [] });
  }
  const history = path.match(/^\/api\/agent\/devices\/([^/]+)\/history$/);
  if (history) {
    const [, code] = history;
    log.gatewayCalls.push(`${code}/history`);
    if (!canReadSamples || !authorized.some(device => device.code === code)) {
      log.issues.push('受限场景尝试读取原始采样');
      return sendJSON(response, '访问受限', 403);
    }
    const start = Date.parse(url.searchParams.get('from') ?? '');
    const end = Date.parse(url.searchParams.get('to') ?? '');
    if (start !== Date.parse(timestamp('00')) || end !== Date.parse(timestamp(lastMinute))) {
      log.issues.push('实际请求的 UTC+8 时间窗口不符');
    }
    const rows = enough ? Array.from({length:10},(_,i)=>({
      time:timestamp(String(i*5).padStart(2,'0')),
      values:code==='RHF-01' ? {temperature:1200+i*50} : {rpm:1120-i*40},
    })) : points[code];
    return sendJSON(response, rows.filter(p => Date.parse(p.time) >= start && Date.parse(p.time) <= end));
  }
  if (path === '/api/agent/diagnose/RHF-01') {
    log.gatewayCalls.push('RHF-01/diagnose');
    return sendJSON(response, {
      redacted: true, deviceCode: 'RHF-01', metric: 'temperature', state: 'breach', trend: 'rising', durationBand: 'brief', recovery: 'ongoing',
    });
  }
  log.issues.push('出现非预期的网关路径');
  return sendJSON(response, '测试端点不存在', 404);
}

function check(log: Trace, task: Task, lastDraft: string) {
  const { scenario } = log;
  const issues = [...log.issues];
  if (task.status !== scenario.status) issues.push(`终态 ${task.status}，预期 ${scenario.status}`);
  if (!scenario.result.test(task.result) || scenario.forbid?.test(task.result)) issues.push('最终答复不符合业务断言');
  if (log.modelRequests.length !== scenario.modelRequests) issues.push('模型请求数不符合预算');
  if (log.catalogReads !== (scenario.previous ? 0 : 1)) issues.push('授权目录请求数不符');
  if (JSON.stringify(log.gatewayCalls) !== JSON.stringify(scenario.tools)) issues.push('实际查数或诊断调用不符');
  if (task.events.filter(event => event.type === 'model_switch').length !== (scenario.switches ?? 0)) issues.push('备用切换次数不符');
  if (scenario.fault === 'no-output' && (task.model !== backup || task.requestedModel !== primary)) issues.push('备用模型接管记录不符');
  if (scenario.fault === 'stream-drop' && lastDraft) issues.push('未核验草稿在终态仍可显示');
  if (scenario.fault === 'revoked') {
    if (!task.error.includes('账号或授权已变更')) issues.push('撤权后未按权限变化中止');
    if (task.evidence.length || task.events.length || task.proposals?.length || task.navigation?.length ||
        task.context || task.result || lastDraft) issues.push('撤权后仍保留受限内容');
  }
  if (scenario.scope === 'diagnostic' && log.payloads.some(payload => /1300|1250|1240/.test(payload))) issues.push('受限原始数值进入模型上下文');
  if (scenario.previous && !log.payloads[0]?.includes('H1E2')) issues.push('追问未携带原会话证据');
  if (scenario.id === 'repeated-invalid-answer' && task.outcome!=='partial') issues.push('丢失采样已核验但补充分析未通过的状态');
  if (scenario.id === 'citation-repair' && !log.payloads[1]?.includes('不存在的证据编号')) issues.push('模型未收到错误引用修正信息');
  if (scenario.id === 'correlation-repair' && !log.payloads[1]?.includes('相关系数与 compare_metrics 证据不符')) issues.push('模型未收到相关系数修正信息');
  if (scenario.tools.includes('IDF-01/history')) {
    const data = task.evidence.find(e => e.tool === 'compare_metrics')?.data as
      { alignedSamples: number; correlation: number; breachLeadMinutes: number } | undefined;
    const sparse = scenario.id==='sparse-comparison';
    if (data?.alignedSamples !== (sparse ? 3 : 10) || data.correlation !== (sparse ? null : -1) || data.breachLeadMinutes !== 5) issues.push('实际对齐统计与固定数据真值不符');
  } else if (scenario.tools.includes('RHF-01/history')) {
    const records = scenario.fault === 'revoked' ? log.beforeRevocation : task.evidence;
    const data = records?.find(e => e.tool === 'query_metric_history')?.data as
      { sampleCount: number; maximum: number; firstBreach?: { time: string } } | undefined;
    if (data?.sampleCount !== 3 || data.maximum !== 1300 ||
        Date.parse(data.firstBreach?.time ?? '') !== Date.parse(timestamp('05'))) issues.push('实际采样统计与固定数据真值不符');
  }
  return issues;
}

async function main() {
  const { values } = parseArgs({ options: {
    repeats: { type: 'string', default: '5' }, out: { type: 'string' },
  } });
  const repeats = Number(values.repeats);
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 50) throw new Error('--repeats 须为 1 至 50 的整数');
  // This command owns its process, and all credentials and HTTP endpoints are fixtures.
  process.env.THESIS_DELEGATION_KEY = Buffer.alloc(32, 7).toString('base64url');
  let active = trace(scenarios[0]);
  const server = createServer((request, response) => {
    const log = active;
    void dispatch(request, response, log).catch(() => {
      log.issues.push('测试服务未正常处理请求');
      if (response.headersSent) response.destroy();
      else sendJSON(response, '测试服务异常', 500);
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const origin = `http://127.0.0.1:${address.port}`;
    const model = { model: primary, api_key: 'fixture-provider-key', base_url: origin + '/v1' };
    const config: Config = { port: address.port, industrialApiBaseUrl: origin + '/api', postgres: {},
      mainModel: model, workerModel: model, availableModels: buildAvailableModels(model, model) };
    async function evaluate(scenario: Scenario, iteration: number, previous?: Task) {
      const log = trace(scenario);
      active = log;
      const now = new Date().toISOString();
      const task: Task = { id: `${scenario.id}-${iteration}`, owner: 'fixture-operator',
        conversationId: previous?.conversationId ?? `fixture-${scenario.id}-${iteration}`, turn: previous ? 2 : 1,
        prompt: scenario.prompt, deviceCode: '', reasoningLevel: 'low', status: 'running', model: primary,
        createdAt: now, updatedAt: now, result: '', error: '', events: [], evidence: [], usage: { input: 0, output: 0 } };
      log.activeTask = task;
      const at = performance.now();
      let firstDraftMs: number | null = null;
      let lastDraft = '';
      const token = 'Bearer fixture-session';
      const signal = AbortSignal.any([log.controller.signal, AbortSignal.timeout(30000)]);
      const client = new IndustrialClient(config.industrialApiBaseUrl, token, signal);
      const access = watchTaskAccess(() => client.session(), 'fixture-scope', log.controller);
      try {
        await runTask(task, token, config, store, signal, draft => {
          lastDraft = draft;
          if (draft.trim() && firstDraftMs === null) firstDraftMs = round(performance.now() - at);
        }, { history: previous ? [previous] : [], accessTag: 'fixture-scope' }, undefined, access.verify);
      } finally {
        access.stop();
      }
      const totalMs = round(performance.now() - at);
      return { task, sample: {
        id: scenario.id, label: scenario.label, iteration, fault: scenario.fault ?? null, status: task.status,
        firstDraftMs, totalMs, modelRequests: log.modelRequests.length,
        catalogReads: log.catalogReads, gatewayEvidenceCalls: log.gatewayCalls.length,
        toolCalls: task.events.filter(event => event.type === 'tool_start').length,
        switches: task.events.filter(event => event.type === 'model_switch').length,
        timing: task.timingBreakdown, issues: check(log, task, lastDraft),
      } };
    }
    const rows: Awaited<ReturnType<typeof evaluate>>['sample'][] = [];
    for (let i = 1; i <= repeats; i++) {
      let first: Task | undefined;
      for (const scenario of scenarios.filter(item => !item.fault)) {
        const result = await evaluate(scenario, i, scenario.previous ? first : undefined);
        if (scenario.id === 'sampling') first = result.task;
        rows.push(result.sample);
      }
    }
    for (const scenario of scenarios.filter(item => item.fault)) rows.push((await evaluate(scenario, 1)).sample);
    const scenarioStats = scenarios.map(scenario => {
      const samples = rows.filter(row => row.id === scenario.id);
      return { id: scenario.id, label: scenario.label, passed: samples.filter(row => !row.issues.length).length,
        count: samples.length, totalMs: percentiles(samples.map(row => row.totalMs)),
        firstDraftMs: percentiles(samples.flatMap(row => row.firstDraftMs === null ? [] : [row.firstDraftMs])) };
    });
    const passed = rows.filter(row => !row.issues.length).length;
    const report = JSON.stringify({
      suite: 'industrial-agent-fixture-v1', mode: 'local-scripted-provider-and-gateway',
      environment: { platform: platform(), arch: arch(), node: process.version },
      businessRepeats: repeats, faultRepeats: 1, passed, count: rows.length, scenarios: scenarioStats, rows,
    }, null, 2) + '\n';
    if (values.out) await writeFile(values.out, report, { flag: 'wx' });
    else process.stdout.write(report);
    console.error(`业务与故障验收 ${passed}/${rows.length} 通过`);
    if (passed !== rows.length) process.exitCode = 1;
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

const round = (value: number) => Number(value.toFixed(2));
function percentiles(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return { p50: sorted[Math.ceil(sorted.length * 0.5) - 1], p95: sorted[Math.ceil(sorted.length * 0.95) - 1] };
}

await main();
