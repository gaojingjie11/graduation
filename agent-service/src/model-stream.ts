import { createAssistantMessageEventStream, type AssistantMessage, type AssistantMessageEvent, type AssistantMessageEventStream } from '@earendil-works/pi-ai';

interface ModelAttempt {
  run: (signal: AbortSignal) => AssistantMessageEventStream;
  failed: (message: string) => AssistantMessage;
  admit?: () => ((outcome: 'success' | 'upstream_failure' | 'neutral') => void) | undefined;
  countIdleFailure?: boolean;
}

function recoverable(message = '') {
  return /^\s*(?:408|429|5\d{2})\b/.test(message)
    || /connection error|fetch failed|timed?\s*out|timeout|network error|ECONNRESET|ETIMEDOUT/i.test(message);
}

function untilAborted<T>(operation: () => Promise<T>, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<T>((resolve,reject) => {
    const cleanup = () => signal.removeEventListener('abort', abort);
    const abort = () => { cleanup(); reject(signal.reason); };
    signal.addEventListener('abort',abort,{once:true});
    void Promise.resolve().then(() => {
      signal.throwIfAborted();
      return operation();
    }).then(event=>{
      cleanup();
      resolve(event);
    }, cause=>{
      cleanup();
      reject(cause);
    });
  });
}

export function guardedModelStream(
  attempt: ModelAttempt,
  signal: AbortSignal,
  idleMs: number,
  switchModel: (reason: string) => Promise<ModelAttempt | undefined>,
) {
  const output = createAssistantMessageEventStream();
  async function forward(current: ModelAttempt, canSwitch: boolean): Promise<void> {
    const watchdog = new AbortController();
    const failure = () => watchdog.signal.aborted ? '模型响应超时' : '模型连接失败';
    const error = (message: string): AssistantMessageEvent => ({ type: 'error', reason: 'error', error: current.failed(message) });
    if (signal.aborted) {
      output.push(error(signal.reason instanceof Error ? signal.reason.message : '模型请求已取消'));
      return;
    }
    const release=current.admit?.();
    if (current.admit && !release) {
      output.push(error('模型上游暂时不可用，请稍后再试'));
      return;
    }
    let outcome: 'success' | 'upstream_failure' | 'neutral' = 'neutral';
    let upstreamError = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => watchdog.abort(), idleMs);
    };
    let start: AssistantMessageEvent | undefined;
    let visible = false;
    const prelude: AssistantMessageEvent[] = [];
    let final: AssistantMessageEvent = error('模型返回了空结果');
    let retryReason = '模型返回了空结果';
    let iterator: AsyncIterator<AssistantMessageEvent> | undefined;
    const attemptSignal = AbortSignal.any([signal,watchdog.signal]);
    resetTimer();
    try {
      attemptSignal.throwIfAborted();
      iterator = current.run(attemptSignal)[Symbol.asyncIterator]();
      while (true) {
        const {done,value:event} = await untilAborted(() => iterator!.next(),attemptSignal);
        if (done) break;
        if (event.type === 'start') {
          start = event;
        } else if (event.type === 'error') {
          final = watchdog.signal.aborted && !signal.aborted ? error(failure()) : event;
          upstreamError = recoverable(event.error.errorMessage);
          retryReason = watchdog.signal.aborted ? failure() : upstreamError ? '模型接口暂时不可用' : '';
          break;
        } else if (event.type === 'done') {
          outcome='success';
          if (event.reason === 'length' || event.message.content.some(part => part.type === 'toolCall' || (part.type === 'text' && part.text.trim()))) {
            if (start) output.push(start);
            for (const header of prelude) output.push(header);
            output.push(event);
            return;
          }
          break;
        } else {
          // Some providers open a text block before generating its first token.
          if (!visible && (event.type === 'text_start' || event.type === 'text_end')) {
            prelude.push(event);
            continue;
          }
          if (event.type === 'text_delta' && event.delta === '') continue;
          if (start) {
            output.push(start);
            start = undefined;
          }
          for (const header of prelude.splice(0)) output.push(header);
          visible = true;
          resetTimer();
          output.push(event);
        }
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      final = error(watchdog.signal.aborted ? failure() : message || failure());
      upstreamError = recoverable(message);
      retryReason = watchdog.signal.aborted || upstreamError ? failure() : '';
    } finally {
      clearTimeout(timer);
      if (!signal.aborted && ((watchdog.signal.aborted && current.countIdleFailure !== false) ||
          (!watchdog.signal.aborted && upstreamError))) {
        outcome='upstream_failure';
      }
      release?.(outcome);
      // Some transports keep waiting for a chunk after fetch is aborted.
      // The task must not depend on the provider finishing its iterator.
      if (attemptSignal.aborted && iterator?.return) void Promise.resolve().then(() => iterator?.return?.()).catch(() => {});
    }
    if (canSwitch && retryReason && !visible && !signal.aborted) {
      const backup = await untilAborted(() => switchModel(retryReason),signal);
      if (backup) return forward(backup, false);
    }
    output.push(final);
  }
  void forward(attempt, true).catch(cause => {
    const message = cause instanceof Error ? cause.message : '模型切换失败';
    output.push({ type: 'error', reason: 'error', error: attempt.failed(message) });
  });
  return output;
}
