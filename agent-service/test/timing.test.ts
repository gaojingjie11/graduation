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
    totalMs: 50, storageMs: 5, llmMs: 15, mcpTransportMs: 10, otherMs: 20, abeDecMs: 0, aesDecMs: 0,
  });
});
