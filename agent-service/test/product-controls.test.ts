import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reasoningPayload, reasoningProfiles, isReasoningLevel, thinkingMode } from '../src/reasoning.js';
import { backupFor, buildAvailableModels, resolveModelOption, safeError, type Config } from '../src/config.js';
import { memoryState, recallMemory, updateMemory, archiveQuestion } from '../src/memory.js';
import { conversationContext } from '../src/context.js';
import { completionIssues } from '../src/runtime.js';
import type { Task } from '../src/store.js';
const model = { model: 'qwen-flash', api_key: 'not-used', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1' };
const turn = (n: number): Task => ({ id: String(n), owner: 'owner-a', conversationId: 'conv-a', turn: n, prompt: `第${n}轮关注1号炉，回复简洁`,
  deviceCode: 'RHF-01', status: 'completed', model: 'test', result: '温度首次越限1253.9°C [E1]', error: '', events: [],
  evidence: [{ id: 'E1', actor: 'coordinator', tool: 'query_metric_history', title: '温度采样', source: '历史采样', summary: '温度首次越限1253.9°C', data: { metric: 'temperature', firstBreach: { value: 1253.9 }, series: [{ value: 1 }] } }],
  usage: { input: 0, output: 0 }, createdAt: '', updatedAt: '' });

test('three reasoning levels send real distinct budgets, while mandatory tools never conflict with thinking', () => {
  for (const level of ['low','medium','high'] as const) {
    const payload = reasoningPayload({ max_tokens: 1, reasoning_effort: 'high' }, model, level) as any;
    assert.equal(payload.enable_thinking, true); assert.equal(payload.thinking_budget, reasoningProfiles[level].thinkingBudget);
    assert.ok(!('reasoning_effort' in payload));
    const forced = reasoningPayload(payload, model, level, 'query_metric_history') as any;
    assert.equal(forced.enable_thinking, false); assert.ok(!('thinking_budget' in forced));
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
  const deepSeek = { ...model, model: 'deepseek-v4.1-flash' };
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

test('model catalog deduplicates presets, resolves allowed choices, rejects unknown IDs, and redacts keys', () => {
  const base = { model: 'deepseek-v4.1-flash', api_key: 'sk-primary-secret', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1' };
  const catalog = buildAvailableModels(base, base, [
    { id: 'custom-fast', label: '自定义高速模型', api_key: 'sk-custom-secret' },
  ]);
  assert.deepEqual(catalog.map((item) => item.id), ['deepseek-v4.1-flash', 'custom-fast', 'qwen-flash', 'qwen-plus', 'qwen3-max', 'deepseek-v3.2']);
  assert.equal(catalog[0].isDefault, true);
  assert.equal(thinkingMode(catalog[0].mainModel), 'effort');
  assert.equal(thinkingMode(catalog[1].mainModel), 'none');
  assert.equal(thinkingMode(catalog[2].mainModel), 'budget');
  assert.equal(thinkingMode(catalog[4].mainModel), 'budget');
  assert.equal(thinkingMode(catalog[5].mainModel), 'budget');

  const cfg: Config = {
    port: 8093,
    industrialApiBaseUrl: 'http://127.0.0.1:8092/api/thesis',
    postgres: {},
    mainModel: base,
    workerModel: base,
    availableModels: catalog,
  };
  assert.equal(resolveModelOption(cfg)?.id, 'deepseek-v4.1-flash');
  assert.equal(resolveModelOption(cfg, 'qwen-flash')?.id, 'qwen-flash');
  assert.equal(resolveModelOption(cfg, 'gpt-nonexistent'), undefined);
  assert.equal(resolveModelOption(cfg, '__proto__'), undefined);

  const versioned = { ...base, model: 'deepseek-v4.1-flash-1017' };
  const versionedConfig = { ...cfg, mainModel: versioned, workerModel: versioned,
    availableModels: buildAvailableModels(versioned, versioned) };
  assert.equal(resolveModelOption(versionedConfig)?.id, versioned.model);
  assert.equal(resolveModelOption(versionedConfig, base.model)?.mainModel.model, versioned.model);
  assert.equal(resolveModelOption(versionedConfig, base.model)?.workerModel.model, versioned.model);
  assert.equal(thinkingMode(versioned), 'effort');
  assert.ok(!versionedConfig.availableModels.some(item => item.id === base.model));
  assert.equal(safeError(new Error('leak sk-custom-secret and sk-primary-secret'), cfg), 'leak [redacted] and [redacted]');
});

test('an OpenRouter model variant can be explicitly selected without changing the default provider', () => {
  const id = 'baidu/ernie-5.5-flash-preview:free';
  const variant = { id, base_url: 'https://openrouter.ai/api/v1', api_key: 'fixture-openrouter-key' };
  const availableModels = buildAvailableModels(model, model, [variant, { ...variant, id: id + ':extra' }]);
  const config: Config = {
    port: 8093, industrialApiBaseUrl: 'http://127.0.0.1:8092/api/thesis',
    postgres: {}, mainModel: model, workerModel: model, availableModels,
  };
  const selected = resolveModelOption(config, id);
  assert.deepEqual(selected?.mainModel, { model: id, base_url: variant.base_url, api_key: variant.api_key });
  assert.deepEqual(selected?.workerModel, selected?.mainModel);
  assert.equal(resolveModelOption(config)?.id, model.model);
  assert.equal(resolveModelOption(config, id + ':extra'), undefined);
  assert.ok(selected);
  assert.deepEqual(backupFor(config, selected.mainModel, 'coordinator'), model);
  assert.notEqual(backupFor(config, model, 'coordinator')?.model, id);
});
