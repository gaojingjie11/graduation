import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TaskTiming } from '../src/timing.js';

test('timing partitions elapsed time even when storage overlaps a model request', () => {
  let time = 0;
  const timing = new TaskTiming(() => time);
  time = 10;
  const llm = timing.begin('llmMs');
  time = 20;
  const storage = timing.begin('storageMs');
  time = 25;
  storage();
  time = 30;
  llm();
  const mcp = timing.begin('mcpTransportMs');
  time = 40;
  mcp();
  time = 50;
  assert.deepEqual(timing.snapshot(), {
    totalMs: 50, storageMs: 5, llmMs: 15, mcpTransportMs: 10, otherMs: 20, keyIssueMs: 0, abeDecMs: 0, aesDecMs: 0,
  });
});

test('gateway vault timings are moved out of the MCP round trip', async () => {
  let time = 0;
  const timing = new TaskTiming(() => time);
  await timing.measureMcp(trace => {
    time = 20;
    trace({storageMs:4, abeAlgoMs:3, abeRpcMs:2, aesDecMs:0.02, keyIssueMs:6});
    return Promise.resolve();
  });
  const result = timing.snapshot();
  assert.equal(result.abeDecMs, 5);
  assert.equal(result.aesDecMs, 0.02);
  assert.equal(result.storageMs, 4);
  assert.equal(result.keyIssueMs, 6);
  assert.equal(result.mcpTransportMs, 4.98);
  assert.equal(result.otherMs, 0);
});
