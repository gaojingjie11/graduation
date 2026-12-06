import assert from 'node:assert/strict';
import { createServer, type ServerResponse } from 'node:http';
import { test } from 'node:test';
import { buildAvailableModels, resolveModelOption, type Config } from '../src/config.js';
import { runTask } from '../src/runtime.js';
import type { Task, TaskStore } from '../src/store.js';
import { TaskAccessError } from '../src/task-access.js';

const timestamp = (minute: string) => `2026-11-08T12:${minute}:00+08:00`;
const question = '查询 RHF-01 在 2026-11-08 12:00 至 12:10 的炉温趋势';
const devices = [{
  code: 'RHF-01', name: '1号炉', permissions: ['assets.read', 'analysis.use', 'telemetry.read'],
  metrics: [{ key: 'temperature', name: '炉温', unit: '°C', threshold: 1240, direction: 'above' }],
}];
const points = [1200, 1250, 1277.9].map((temperature, index) => ({
  time: timestamp(['00', '05', '10'][index]), values: { temperature },
}));

function stream(response: ServerResponse, model: string, delta: Record<string, unknown>, finish: string) {
  const data = (body: unknown, finish_reason: string | null) => JSON.stringify({
    id: 'chatcmpl-test', object: 'chat.completion.chunk', created: 1, model,
    choices: [{ index: 0, delta: body, finish_reason }],
  });
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  response.end(`data: ${data({ role: 'assistant', ...delta }, null)}\n\ndata: ${data({}, finish)}\n\ndata: [DONE]\n\n`);
}

test('verified sampling is reused across tool rounds, survives throttling and supports model switching within a conversation', async (t) => {
  const oldKey = process.env.THESIS_DELEGATION_KEY;
  process.env.THESIS_DELEGATION_KEY = Buffer.alloc(32, 7).toString('base64url');
  t.after(() => {
    if (oldKey === undefined) delete process.env.THESIS_DELEGATION_KEY;
    else process.env.THESIS_DELEGATION_KEY = oldKey;
  });
  const requests: { model: string; messages: unknown[]; tool_choice?: unknown }[] = [];
  const calls = { catalog: 0, history: 0 };
  const overview = { devices, start: timestamp('00'), end: timestamp('10'), sampleMinutes: 5, alerts: [] };
  let onRateLimit = () => {};
  const server = createServer(async (request, response) => {
    const path = request.url?.split('?')[0];
    const json = (data: unknown) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ data }));
    };
    switch (path) {
      case '/api/agent/delegate': {
        const signed = String(request.headers['x-agent-delegation']).split('.')[0];
        const { agentRole } = JSON.parse(Buffer.from(signed, 'base64url').toString());
        return json({ token: agentRole });
      }
      case '/api/agent/catalog':
        assert.equal(request.headers.authorization, 'Bearer coordinator');
        calls.catalog++;
        return json(overview);
      case '/api/agent/overview':
        assert.equal(request.headers.authorization, 'Bearer data');
        return json(overview);
      case '/api/agent/devices/RHF-01/history':
        assert.equal(request.headers.authorization, 'Bearer data');
        calls.history++;
        return json(points);
      case '/v1/chat/completions': {
        let body = '';
        for await (const chunk of request) body += chunk;
        const payload = JSON.parse(body) as (typeof requests)[number];
        requests.push(payload);
        if (payload.model === 'fixture-rate-limit' || payload.model === 'fixture-second-limit') {
          onRateLimit();
          response.writeHead(429, { 'Content-Type': 'application/json' });
          return response.end(JSON.stringify({ error: { message: 'fixture rate limit' } }));
        }
        if (payload.model === 'fixture-repeat' && !payload.messages.some(message => (message as { role: string }).role === 'tool')) {
          const argumentsText = JSON.stringify({
            taskKind: 'single_trend', deviceCodes: ['RHF-01'], metrics: ['temperature'],
          });
          return stream(response, payload.model, {
            tool_calls: [{ index: 0, id: 'call_repeat', type: 'function', function: { name: 'consult_data', arguments: argumentsText } }],
          }, 'tool_calls');
        }
        return stream(response, payload.model, {
          content: payload.model === 'fixture-provider/flash:free' ? '上一轮最高 1277.9 °C [H1E2]' : '炉温最高 1277.9 °C [E2]',
        }, 'stop');
      }
      default:
        response.writeHead(404);
        response.end();
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const model = { model: 'fixture-main', api_key: 'unused-local-key', base_url: origin + '/v1' };
  const config: Config = {
    port: 8093, industrialApiBaseUrl: origin + '/api', postgres: {}, mainModel: model, workerModel: model,
    availableModels: buildAvailableModels(model, model, ['fixture-provider/flash:free', 'fixture-repeat', 'fixture-rate-limit', 'fixture-second-limit']),
  };
  const store = { save: async (_task: Task) => {} } as TaskStore;
  async function run(modelId: string, history: Task[] = [], prompt = question, signal = new AbortController().signal,
    catalog = config.availableModels) {
    const chosen = resolveModelOption(config, modelId);
    assert.ok(chosen);
    const task: Task = {
      id: String(requests.length + 1), conversationId: 'same-conversation', owner: 'member', turn: history.length + 1,
      prompt, deviceCode: '', status: 'running', model: chosen.id, createdAt: '', updatedAt: '', result: '', error: '',
      evidence: [], events: [], usage: { input: 0, output: 0 },
    };
    await runTask(task, 'Bearer human', { ...config, availableModels: catalog, mainModel: chosen.mainModel, workerModel: chosen.workerModel },
      store, signal, undefined, { history, accessTag: 'same-scope' });
    return task;
  }

  const first = await run('fixture-main');
  assert.equal(first.status, 'completed', first.error);
  assert.equal(requests.length, 1);
  assert.match(JSON.stringify(requests[0].messages), /<untrusted_evidence>.*1277\.9/);
  assert.doesNotMatch(JSON.stringify(requests[0].messages), /\\"series\\"/);
  assert.deepEqual(calls, { catalog: 1, history: 1 });

  const second = await run('fixture-provider/flash:free', [first], '总结上一轮的结论');
  assert.equal(second.status, 'completed', second.error);
  assert.equal(second.conversationId, first.conversationId);
  assert.equal(second.turn, 2);
  assert.equal(requests.at(-1)?.model, 'fixture-provider/flash:free');
  assert.match(JSON.stringify(requests.at(-1)?.messages), /H1E2/);
  assert.match(second.result, /\[H1E2\]/);
  assert.deepEqual(calls, { catalog: 1, history: 1 });

  const repeated = await run('fixture-repeat');
  assert.equal(repeated.status, 'completed', repeated.error);
  assert.equal(repeated.evidence.filter(item => item.actor === 'data').length, 1);
  assert.equal(repeated.events.filter(event => event.type === 'delegate_start' && event.actor === 'data').length, 1);
  assert.deepEqual(calls, { catalog: 2, history: 2 });

  const beforeSwitch = { ...calls, requests: requests.length };
  const switched = await run('fixture-rate-limit');
  assert.equal(switched.status, 'completed', switched.error);
  assert.equal(switched.model, 'fixture-main');
  assert.equal(switched.requestedModel, 'fixture-rate-limit');
  assert.equal(switched.events.filter(event => event.type === 'model_switch').length, 1);
  assert.deepEqual(requests.slice(beforeSwitch.requests).map(request => request.model), ['fixture-rate-limit', 'fixture-main']);
  assert.match(switched.result, /\[E2\]/);
  assert.deepEqual(calls, { catalog: beforeSwitch.catalog + 1, history: beforeSwitch.history + 1 });

  const limitModels = config.availableModels.filter(option => option.id.endsWith('-limit'));
  const limited = await run('fixture-rate-limit', [], question, new AbortController().signal, limitModels);
  assert.equal(limited.status, 'failed');
  assert.equal(limited.model, 'fixture-second-limit');
  assert.equal(limited.events.filter(event => event.type === 'model_switch').length, 1);
  assert.match(limited.result, /\[E2\].*最高值 1277\.9 °C.*首次越限 2026-11-08 12:05/);
  assert.match(limited.error, /暂时限流.*保留/);

  const controller = new AbortController();
  onRateLimit = () => controller.abort(new TaskAccessError());
  const revoked = await run('fixture-rate-limit', [], question, controller.signal);
  assert.equal(revoked.status, 'cancelled');
  assert.equal(revoked.result, '');
});
