import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Task } from './store.js';
import { HttpError } from './industrial.js';
import { taskAccessCheckMs } from './task-access.js';

type Snapshot = Task & { draft?: string };
type Subscriber = { update(task: Snapshot): void; end(message?: string): void };
const terminal = (task: Task) => task.status !== 'running' && task.status !== 'cancelling';
const revoked = '账号或授权已变更，任务已停止';
const drainTimeoutMs = 10000;

// A fresh snapshot covers any journal gap, including a takeover or a slow client.
// Only committed revisions advance the cursor. Transient text is replaceable.
export class TaskStream {
  private readonly clients = new Set<Subscriber>();

  constructor(private readonly heartbeatMs = taskAccessCheckMs) {}

  publish(task: Snapshot) {
    for (const client of this.clients) client.update(task);
  }

  close() {
    for (const client of this.clients) client.end();
  }

  revoke(message: string) {
    for (const client of this.clients) client.end(message);
  }

  subscribe(request: IncomingMessage, response: ServerResponse, initial: Snapshot,
      verify: () => Promise<void>, refresh?: () => Promise<Snapshot | undefined>) {
    if (response.destroyed || response.writableEnded) return;
    const v2 = new URL(request.url ?? '/', 'http://localhost').searchParams.get('v') === '2';
    const cursor = Number(request.headers['last-event-id']);
    let seq = Number.isSafeInteger(cursor) && cursor > 0 && cursor < 1e12 ? cursor : 0;
    let committed = 0;
    let revision: number | undefined;
    let events = 0, evidence = 0, draft = '', status = '';
    let blocked = false, closed = false;
    let pending: Snapshot | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let drainTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      closed = true;
      pending = undefined;
      clearTimeout(timer);
      clearTimeout(drainTimer);
      response.off('drain', drain);
      this.clients.delete(client);
    };
    const frame = (event: string, value: unknown) => {
      let id = '';
      if (v2 && !revision) id='id: '+(++seq)+'\n';
      else if (v2 && revision && revision>committed) {
        committed=revision;
        id='id: '+revision+'\n';
      }
      return id+'event: '+event+'\ndata: '+JSON.stringify(value)+'\n\n';
    };
    const finish = (lastFrame?: string) => {
      if (closed) return;
      cleanup();
      if (!response.destroyed && !response.writableEnded) response.end(lastFrame);
    };
    const write = (chunk: string) => {
      if (response.destroyed || response.writableEnded) return cleanup();
      if (!response.write(chunk)) {
        blocked = true;
        response.once('drain', drain);
        drainTimer = setTimeout(() => { cleanup(); response.destroy(); }, drainTimeoutMs);
      }
    };
    function drain() {
      clearTimeout(drainTimer);
      blocked = false;
      if (pending) {
        const task = pending;
        pending = undefined;
        client.update(task);
      }
    }

    const client: Subscriber = {
      update(task) {
        if (closed) return;
        revision=task.sequence;
        if (revision && revision<committed) return;
        // A terminal snapshot supersedes any buffered progress and is the last
        // frame even if the caller also publishes from its finally handler.
        if (terminal(task)) return finish(frame('snapshot', { ...task, draft: '' }));
        if (blocked) { pending = task; return; }
        const text = task.draft ?? task.verifiedSection ?? '';
        const changed = status !== task.status || events !== task.events.length || evidence !== task.evidence.length;
        const advanced=Boolean(revision && revision>committed);
        const reset = !status || Boolean(revision && revision>committed+1) || events > task.events.length || evidence > task.evidence.length;
        let chunk = '';
        if (reset || (!v2 && changed)) {
          chunk = frame('snapshot', {...task,draft:text});
        } else {
          if (changed || (v2 && advanced && text===draft)) {
            const { status, thinkingActive, updatedAt, model, requestedModel, reasoningUsed, modelRequests, context, usage } = task;
            chunk += frame('progress', {
              fields: { sequence:revision, status, thinkingActive, updatedAt, model, requestedModel, reasoningUsed, modelRequests, context, usage },
              events: task.events.slice(events), evidence: task.evidence.slice(evidence),
            });
          }
          if (text !== draft) {
            const append = text.startsWith(draft);
            chunk += v2
              ? frame(task.context?.ordinary ? 'answer.delta' : 'answer.section',
                { text: append ? text.slice(draft.length) : text, replace: !append })
              : frame('draft', { text });
          }
        }
        status = task.status;
        events = task.events.length;
        evidence = task.evidence.length;
        draft = text;
        if (chunk) write(chunk);
      },
      end(message) { finish(message ? frame('access_stopped', { message }) : undefined); },
    };

    const heartbeat = async () => {
      if (closed) return;
      try {
        // A connection to a different instance follows durable snapshots. Check
        // authorization again after the read before exposing any updated data.
        const next = await refresh?.();
        await verify();
        if (closed) return;
        if (refresh && !next) return client.end(revoked);
        if (next) client.update(next);
        if (closed) return;
        if (!blocked) write(': heartbeat\n\n');
        if (!closed) timer = setTimeout(heartbeat, this.heartbeatMs);
      } catch (error) {
        if (error instanceof HttpError && [401,403,404].includes(error.status)) client.end(revoked);
        else finish(); // transient outages allow an authenticated reconnect
      }
    };

    request.setTimeout(0);
    response.setTimeout(0);
    request.socket.setTimeout(0);
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    response.once('close', cleanup);
    response.flushHeaders();
    this.clients.add(client);
    client.update(initial);
    if (!closed) timer = setTimeout(heartbeat, this.heartbeatMs);
  }
}
