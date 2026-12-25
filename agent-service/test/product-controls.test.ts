import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reasoningPayload, reasoningProfiles, isReasoningLevel, thinkingMode } from '../src/reasoning.js';
import { backupFor, buildAvailableModels, resolveModelOption, safeError, type Config } from '../src/config.js';
import { memoryState, recallMemory, updateMemory, archiveQuestion } from '../src/memory.js';
import { conversationContext } from '../src/context.js';
import { completionIssues } from '../src/runtime.js';
import type { Task } from '../src/store.js';
const model = { model: 'deepseek-v4.1-flash-1017', api_key: 'not-used', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1' };
const turn = (n: number): Task => ({ id: String(n), owner: 'owner-a', conversationId: 'conv-a', turn: n, prompt: `第${n}轮关注1号炉，回复简洁`,
  deviceCode: 'RHF-01', status: 'completed', model: 'test', result: '温度首次越限1253.9°C [E1]', error: '', events: [],
  evidence: [{ id: 'E1', actor: 'coordinator', tool: 'query_metric_history', title: '温度采样', source: '历史采样', summary: '温度首次越限1253.9°C', data: { metric: 'temperature', firstBreach: { value: 1253.9 }, series: [{ value: 1 }] } }],
  usage: { input: 0, output: 0 }, createdAt: '', updatedAt: '' });

test('DeepSeek 1017 sends distinct effort levels, while mandatory tools never conflict with thinking', () => {
  for (const level of ['low','medium','high'] as const) {
    const payload = reasoningPayload({ max_tokens: 1, reasoning_effort: 'high' }, model, level) as any;
    assert.equal(payload.enable_thinking, true); assert.equal(payload.reasoning_effort, {low:'low', medium:'high', high:'max'}[level]);
    assert.equal(payload.max_tokens, 1);
    assert.ok(!('thinking_budget' in payload));
    const forced = reasoningPayload(payload, model, level, 'query_metric_history') as any;
    assert.equal(forced.enable_thinking, false); assert.equal(forced.reasoning_effort, undefined); assert.ok(!('thinking_budget' in forced));
    assert.equal(forced.tool_choice.function.name, 'query_metric_history');
  }
  assert.equal(isReasoningLevel('__proto__'), false); assert.equal(isReasoningLevel('ultra'), false);
});

test('a chat-only model receives no provider thinking parameters', () => {
  const payload = reasoningPayload(
    { enable_thinking: true, thinking_budget: 8192, reasoning_effort: 'high', messages: [] },
    { ...model, model: 'chat-only' }, 'medium',
  );
  assert.deepEqual(payload, { messages: [], max_tokens: reasoningProfiles.medium.maxTokens });
});

test('DeepSeek maps the three analysis strengths and disables thinking for mandatory tools', () => {
  const deepSeek = { ...model, model: 'deepseek-v4.1-flash-1214' };
  for (const [level, effort] of [['low', 'low'], ['medium', 'high'], ['high', 'max']] as const) {
    const payload = reasoningPayload({}, deepSeek, level) as Record<string, unknown>;
    assert.equal(payload.enable_thinking, true);
    assert.equal(payload.reasoning_effort, effort);
    assert.ok(!('thinking_budget' in payload));
    const forced = reasoningPayload(payload, deepSeek, level, 'get_catalog') as Record<string, unknown>;
    assert.equal(forced.enable_thinking, false);
    assert.ok(!('reasoning_effort' in forced));
    assert.deepEqual(forced.tool_choice, { type: 'function', function: { name: 'get_catalog' } });
  }
});

test('memory index reports the same five turns as the default coordinator context', () => {
  const history = Array.from({length:9},(_,i)=>turn(i+1));
  const archive = history.slice(0,4);
  const memory=updateMemory(undefined,archive);
  const index=history.map(task=>({turn:task.turn!,question:task.prompt,deviceCodes:[task.deviceCode],evidenceIds:[`H${task.turn}E1`]}));
  const state=memoryState(index,memory);
  assert.equal(state.shortTerm.windowSize,5);
  assert.deepEqual(state.shortTerm.turns.map(item=>item.turn),[5,6,7,8,9]);
  assert.equal(state.longTerm.archivedTurnCount,4);
  assert.equal(state.longTerm.throughTurn,4);
  assert.match(state.longTerm.summary??'',/H1E1/);
  const context=conversationContext(history);
  assert.equal(context.evidence.length,5);
  assert.ok(!context.text.includes('H1E1') && !context.text.includes('series'));
});

test('archive summary batches four records and recall adds only retrieved evidence anchors', () => {
  const history=Array.from({length:12},(_,i)=>turn(i+1));
  const archived=history.slice(0,7);
  assert.equal(updateMemory(undefined,archived.slice(0,3)),undefined);
  const memory=updateMemory(undefined,archived.slice(0,4));
  assert.equal(memory?.throughTurn,4);
  assert.equal(updateMemory(memory,archived.slice(4)),memory);
  const filter=archiveQuestion('回顾第 1 轮和第 3 轮的早期证据',{count:7,firstTurn:1,lastTurn:7,deviceCodes:['RHF-01'],pending:3});
  assert.deepEqual(filter,{turns:[1,3]});
  const recalled=recallMemory(archived,memory,filter!);
  assert.deepEqual(recalled.references.map(item=>item.id),['H1E1','H3E1']);
  assert.ok(!JSON.stringify(recalled).includes('series'));
  assert.deepEqual(recallMemory(archived,memory,{turns:[8]}).missing,[8]);
  assert.ok(recallMemory(archived,memory,{query:'关注1号炉'}).turns.length>0);
  const context=conversationContext(history);
  context.evidence.push(...recalled.references);
  const task={...turn(13),prompt:'回顾第1轮早期证据',evidence:[]};
  assert.deepEqual(completionIssues(task,'早期证据 [H1E1]',context,true),[]);
  assert.ok(completionIssues(task,'无对应证据 [H2E1]',context,true).some(item=>item.includes('不存在')));
});

test('production models are allowlisted for selection, workers and same-endpoint fallback', () => {
  const main = { ...model, model: 'retired', api_key: 'primary-key' };
  const worker = { ...model, api_key: 'worker-key' };
  const catalog = buildAvailableModels(main, worker);
  const ids = ['deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash-1017'];
  assert.deepEqual(catalog.map(item => item.id), ids);
  assert.deepEqual(catalog.map(item => item.workerModel.model), ids);
  assert.deepEqual(catalog.map(item => item.mainModel.model), ids);
  assert.ok(catalog.every(item => thinkingMode(item.mainModel) === 'effort'));
  const cfg: Config = { port: 8093, industrialApiBaseUrl: 'http://127.0.0.1:8092/api/thesis', postgres: {},
    mainModel: catalog[0].mainModel, workerModel: catalog[0].workerModel, availableModels: catalog };
  assert.equal(resolveModelOption(cfg)?.id, ids[0]);
  assert.equal(resolveModelOption(cfg, ids[1])?.id, ids[1]);
  assert.equal(resolveModelOption(cfg, 'retired'), undefined);
  assert.equal(resolveModelOption(cfg, '__proto__'), undefined);
  assert.deepEqual(backupFor(cfg, cfg.workerModel, 'maintenance'), worker);
  assert.equal(backupFor(cfg, { ...main, base_url: 'https://other.invalid' }, 'coordinator'), undefined);
  assert.equal(buildAvailableModels(worker, worker)[0].id, ids[1]);
  assert.equal(safeError(new Error('primary-key worker-key'), cfg), '[redacted] [redacted]');
});
