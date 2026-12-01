import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reasoningPayload, reasoningProfiles, isReasoningLevel } from '../src/reasoning.js';
import { prepareMemory, memoryPlan } from '../src/memory.js';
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

test('rolling compression retains recent turns, durable earlier goals and traceable evidence without raw samples', async () => {
  const history = Array.from({ length: 7 }, (_, i) => turn(i+1));
  assert.equal(memoryPlan({history:history.slice(0,6)}).older.length, 0);
  const first = await prepareMemory({history}, async input => { assert.ok(input.includes('回复简洁')); return '用户关注1号炉，要求简洁。温度首次越限1253.9°C [H1E1]，仍需核查压力。'; });
  assert.equal(first.memory?.throughTurn, 3); assert.equal(first.recentTurns, 4); assert.equal(first.changed, true);
  assert.ok(first.context.text.includes('用户关注1号炉')); assert.ok(first.context.text.includes('"turn":7'));
  assert.deepEqual(first.memory?.evidence.map(e=>e.id), ['H1E1']); assert.ok(!JSON.stringify(first.memory).includes('series'));
  const second = await prepareMemory({history:Array.from({length:7},(_,i)=>turn(i+4)),memory:first.memory}, async input => {
    assert.ok(input.includes('用户关注1号炉')); return '继续关注1号炉并保持简洁，温度证据 [H1E1]、[H4E1]，待核查压力。';
  });
  assert.equal(second.memory?.throughTurn, 6); assert.equal(second.memory?.sourceTurns,6);
  assert.deepEqual(second.memory?.evidence.map(e=>e.id),['H1E1','H4E1']);
});

test('compression rejects fabricated sources and propagates provider failure instead of storing fake memory', async () => {
  const history=Array.from({length:7},(_,i)=>turn(i+1));
  await assert.rejects(prepareMemory({history},async()=> '温度异常 [H99E1]'),/未记录/);
  await assert.rejects(prepareMemory({history},async()=>{throw new Error('provider offline');}),/provider offline/);
});
