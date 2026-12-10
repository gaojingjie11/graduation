import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAssistantMessageEventStream, type AssistantMessage } from '@earendil-works/pi-ai';
import { guardedModelStream } from '../src/model-stream.js';

function message(model: string, text: string): AssistantMessage {
  return {
    role: 'assistant', api: 'openai-completions', provider: 'fixture', model,
    content: text ? [{ type: 'text', text }] : [], stopReason: 'stop', timestamp: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}
const failed = (model: string, errorMessage: string): AssistantMessage => ({ ...message(model, ''), stopReason: 'error', errorMessage });

function stalls(afterText = false, openText = false) {
  return {
    failed: (reason: string) => failed('primary', reason),
    run: (signal: AbortSignal) => {
      const stream = createAssistantMessageEventStream();
      const partial = message('primary', '');
      stream.push({ type: 'start', partial });
      if (openText) stream.push({ type:'text_start', contentIndex:0, partial });
      if (afterText) stream.push({ type: 'text_delta', contentIndex: 0, delta: '未完成内容', partial });
      signal.addEventListener('abort', () => {
        stream.push({ type: 'error', reason: 'aborted', error: failed('primary', 'aborted') });
      }, { once: true });
      return stream;
    },
  };
}

const backup = {
  failed: (reason: string) => failed('backup', reason),
  run: () => {
    const stream = createAssistantMessageEventStream();
    const answer = message('backup', '备选回答');
    stream.push({ type: 'start', partial: answer });
    stream.push({ type: 'done', reason: 'stop', message: answer });
    return stream;
  },
};

test('headers alone do not prevent first-output timeout and backup', async () => {
  const events: string[] = [];
  const stream = guardedModelStream(stalls(), new AbortController().signal, 15, async reason => {
    assert.equal(reason, '模型响应超时');
    return backup;
  });
  for await (const event of stream) events.push(event.type);
  assert.deepEqual(events, ['start', 'done']);
  assert.equal((await stream.result()).model, 'backup');
});

test('a stalled reply after visible output ends without appending another model response', async () => {
  const stream = guardedModelStream(stalls(true), new AbortController().signal, 15, async () => {
    assert.fail('must not switch once content has been emitted');
  });
  assert.equal((await stream.result()).errorMessage, '模型响应超时');
});

test('authentication failures do not route the same input to a backup', async () => {
  const stream = guardedModelStream({
    failed: (reason: string) => failed('primary', reason),
    run: () => {
      const result = createAssistantMessageEventStream();
      result.push({ type: 'error', reason: 'error', error: failed('primary', '401 unauthorized') });
      return result;
    },
  }, new AbortController().signal, 15, async () => assert.fail('unexpected fallback'));
  assert.equal((await stream.result()).errorMessage, '401 unauthorized');
});

test('opening an empty text block still permits timeout fallback before the first token', async () => {
  const stream = guardedModelStream(stalls(false,true),new AbortController().signal,15,async () => backup);
  const events = [];
  for await (const event of stream) events.push(event.type);
  assert.deepEqual(events,['start','done']);
  assert.equal((await stream.result()).model,'backup');
});
