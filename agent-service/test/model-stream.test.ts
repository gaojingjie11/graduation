import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAssistantMessageEventStream, type AssistantMessage } from '@earendil-works/pi-ai';
import { guardedModelStream } from '../src/model-stream.js';
import { ModelCircuit } from '../src/model-circuit.js';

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


test('an upstream stream that never acknowledges the deadline cannot hold the task open', { timeout: 1000 }, async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('本轮已到时限')), 25);
  try {
    const stream = guardedModelStream({
      failed:reason=>failed('primary',reason),
      run:()=>createAssistantMessageEventStream(),
    },controller.signal,5000,async()=>assert.fail('deadline must not trigger fallback'));
    const response = await stream.result();
    assert.equal(response.stopReason,'error');
    assert.equal(response.errorMessage,'本轮已到时限');
  } finally {
    clearTimeout(timer);
  }
});

test('cancellation interrupts a pending backup selection', {timeout:1000}, async () => {
  const controller = new AbortController();
  const selecting = Promise.withResolvers<void>();
  const stream = guardedModelStream(stalls(),controller.signal,15,async () => {
    selecting.resolve();
    return new Promise(() => {});
  });
  await selecting.promise;
  controller.abort(new Error('用户取消了任务'));
  assert.equal((await stream.result()).errorMessage,'用户取消了任务');
});

test('empty text updates do not extend the idle limit after a partial reply', {timeout:1000}, async () => {
  const primary = {
    failed: (reason: string) => failed('primary',reason),
    run: (signal: AbortSignal) => {
      const stream = createAssistantMessageEventStream();
      const partial = message('primary','初稿');
      stream.push({type:'text_delta',contentIndex:0,delta:'初稿',partial});
      const timer = setInterval(() => stream.push({type:'text_delta',contentIndex:0,delta:'',partial}),4);
      signal.addEventListener('abort', () => clearInterval(timer), {once:true});
      return stream;
    },
  };
  const outer = AbortSignal.timeout(500);
  const stream = guardedModelStream(primary,outer,25,async () => assert.fail('already received partial text'));
  assert.equal((await stream.result()).errorMessage,'模型响应超时');
  assert.equal(outer.aborted,false);
});

test('a shared endpoint opens, admits one probe and ignores pre-outage successes',async()=>{
  let now=100;
  const circuit=new ModelCircuit(3,15000,()=>now);
  const endpoint='https://fixture.invalid/v1';
  const earlier=circuit.acquire(endpoint)!;
  let started=0, selections=0;
  const unavailable={
    admit:()=>circuit.acquire(endpoint+'/'),
    failed:(error:string)=>failed('primary',error),
    run:()=>{
      started++;
      const stream=createAssistantMessageEventStream();
      stream.push({type:'error',reason:'error',error:failed('primary','503 provider unavailable')});
      return stream;
    },
  };
  for(let i=0;i<3;i++) {
    await guardedModelStream(unavailable,new AbortController().signal,100,async()=>{
      selections++;
      return undefined;
    }).result();
  }
  earlier('success');
  assert.equal(circuit.isOpen(endpoint),true);
  const stopped=await guardedModelStream(unavailable,new AbortController().signal,100,async()=>{
    assert.fail('an open endpoint must not switch models');
  }).result();
  assert.match(stopped.errorMessage ?? '',/模型上游暂时不可用/);
  assert.equal(started,3);
  assert.equal(selections,3);
  assert.ok(circuit.acquire('https://other.invalid/v1'));
  now+=15000;
  const probe=circuit.acquire(endpoint);
  assert.ok(probe);
  assert.equal(circuit.acquire(endpoint),undefined);
  probe('neutral');
  const afterCancel=circuit.acquire(endpoint);
  assert.ok(afterCancel);
  afterCancel('success');
  assert.equal(circuit.isOpen(endpoint),false);
  assert.ok(circuit.acquire(endpoint));
});

test('classification budgets and client cancellation do not trip the model circuit',async()=>{
  const circuit=new ModelCircuit(1);
  const endpoint='https://fixture.invalid/v1';
  const route={...stalls(),admit:()=>circuit.acquire(endpoint),countIdleFailure:false};
  await guardedModelStream(route,new AbortController().signal,10,async()=>undefined).result();
  assert.equal(circuit.isOpen(endpoint),false);
  const controller=new AbortController();
  const stream=guardedModelStream({...route,countIdleFailure:true},controller.signal,500,async()=>undefined);
  controller.abort(new Error('用户取消了任务'));
  await stream.result();
  assert.equal(circuit.isOpen(endpoint),false);
});
