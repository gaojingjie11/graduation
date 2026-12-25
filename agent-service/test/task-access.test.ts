import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { HttpError, type Session } from '../src/industrial.js';
import { TaskAccessError, resolveTurnDeviceCode, watchTaskAccess } from '../src/task-access.js';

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

test('turn device focus switches freely across authorized devices and falls back when prior focus is revoked', () => {
  const devices = [
    { code: 'RHF-01', name: '1号加热炉', area: '加热区', type: 'furnace', metrics: [], permissions: ['assets.read', 'analysis.use'] },
    { code: 'IDF-01', name: '1号引风机', area: '烟气区', type: 'fan', metrics: [], permissions: ['assets.read', 'analysis.use'] },
    { code: 'CLP-01', name: '层流冷却泵', area: '冷却区', type: 'pump', metrics: [], permissions: ['assets.read'] },
  ];
  assert.equal(resolveTurnDeviceCode('', '', devices), '');
  assert.equal(resolveTurnDeviceCode('RHF-01', '', devices), 'RHF-01');
  assert.equal(resolveTurnDeviceCode('IDF-01', 'RHF-01', devices), 'IDF-01');
  assert.equal(resolveTurnDeviceCode('', 'IDF-01', devices), '');
  assert.equal(resolveTurnDeviceCode(undefined, 'RHF-01', devices), 'RHF-01');
  assert.equal(resolveTurnDeviceCode(undefined, 'CLP-01', devices), '');
  assert.throws(() => resolveTurnDeviceCode('CLP-01', '', devices), /无权分析该设备/);
  assert.throws(() => resolveTurnDeviceCode('RM-01', '', devices), /无权分析该设备/);
});

test('a verification after a tool read cannot reuse a lookup started before the read', async () => {
  const controller = new AbortController();
  let release!: (session: Session) => void;
  const old = new Promise<Session>(resolve => { release = resolve; });
  let first = true;
  const task = watchTaskAccess(async () => {
    if (first) { first = false; return old; }
    return { ...authorized, agentScope: 'revoked' };
  }, authorized.agentScope, controller);
  try {
    const earlier = task.verify();
    const afterTool = task.verify();
    release(authorized);
    await earlier;
    await assert.rejects(afterTool, TaskAccessError);
  } finally {
    task.stop();
  }
});
