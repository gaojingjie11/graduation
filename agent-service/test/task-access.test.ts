import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { HttpError, type Session } from '../src/industrial.js';
import { TaskAccessError, watchTaskAccess } from '../src/task-access.js';

const authorized: Session = {
  username: 'test-user', name: '测试', permissions: ['analysis.use'], agentScope: 'flue', legacyAgentScope: false,
};

for (const [name, next] of [
  ['expired credentials', async () => { throw new HttpError(401, 'session expired'); }],
  ['changed equipment scope', async () => ({ ...authorized, agentScope: 'production' })],
  ['revoked AI permission', async () => ({ ...authorized, permissions: [] })],
] as const) {
  test(`running task stops without stream subscribers on ${name}`, async () => {
    const controller = new AbortController();
    let lookup: () => Promise<Session> = async () => authorized;
    const task = watchTaskAccess(() => lookup(), authorized.agentScope, controller, 10);
    try {
      await task.verify();
      lookup = next;
      await once(controller.signal, 'abort', { signal: AbortSignal.timeout(1500) });
      assert.ok(controller.signal.reason instanceof TaskAccessError);
      await assert.rejects(task.verify(), TaskAccessError);
    } finally {
      task.stop();
    }
  });
}

test('the completion check discards output if access changed before the poll', async () => {
  const controller = new AbortController();
  const task = watchTaskAccess(async () => { throw new HttpError(401, 'session expired'); },
    authorized.agentScope, controller, 10000);
  try {
    await assert.rejects(task.verify(), /授权已变更/);
    assert.equal(controller.signal.aborted, true);
  } finally {
    task.stop();
  }
});
