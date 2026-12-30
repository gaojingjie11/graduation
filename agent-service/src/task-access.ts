import { HttpError, type Device, type Session } from './industrial.js';
import type { Task } from './store.js';

export const taskAccessCheckMs = 3000;

export class TaskAccessError extends Error {
  constructor(message = '账号或授权已变更，任务已停止') { super(message); }
}

export function discardRestrictedOutput(task: Task, reason: unknown) {
  if (!(reason instanceof TaskAccessError)) return;
  Object.assign(task, {
    result: '', evidence: [], events: [], proposals: undefined, navigation: undefined, context: undefined, execution: undefined, verifiedSection: undefined,
  });
}

export function resolveTurnDeviceCode(requested: string | undefined, saved: string, devices: Device[]): string {
  const authorized = new Set(devices.filter((d) => d.permissions?.includes('analysis.use')).map((d) => d.code));
  if (requested !== undefined) {
    if (requested.length > 40) throw new HttpError(400, '设备编码过长');
    if (requested && !authorized.has(requested)) throw new HttpError(403, '当前账号无权分析该设备');
    return requested;
  }
  if (!saved) return '';
  return authorized.has(saved) ? saved : '';
}

export function matchesTaskScope(session: Session, scope: string): boolean {
  return session.agentScope === scope &&
    (session.permissions.includes('analysis.use') || session.permissions.includes('analysis.chat'));
}

// A task owns the check until it finishes, even when it has no browser clients.
export function watchTaskAccess(
  lookup: () => Promise<Session>,
  scope: string,
  controller: AbortController,
  interval = taskAccessCheckMs,
) {
  let pending: Promise<void> | undefined;
  async function verify() {
    controller.signal.throwIfAborted();
    // An older in-flight lookup may predate the evidence we are about to publish.
    // Waiters can still share the first lookup started after they arrived.
    if (pending) await pending;
    controller.signal.throwIfAborted();
    return pending ??= (async () => {
      try {
        if (!matchesTaskScope(await lookup(), scope)) throw new TaskAccessError();
      } catch (error) {
        const reason = error instanceof TaskAccessError || (error instanceof HttpError && [401, 403].includes(error.status))
          ? new TaskAccessError()
          : new TaskAccessError('暂时无法核验当前账号权限，任务已停止');
        controller.abort(reason);
      }
      controller.signal.throwIfAborted();
    })().finally(() => { pending = undefined; });
  }

  const timer = setInterval(() => { if (!pending) void verify().catch(() => {}); }, interval);
  const stop = () => {
    clearInterval(timer);
    controller.signal.removeEventListener('abort', stop);
  };
  controller.signal.addEventListener('abort', stop, { once: true });
  if (controller.signal.aborted) stop();
  return { verify, stop };
}
