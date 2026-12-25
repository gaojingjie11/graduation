import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requestsProtectedData } from '../src/general-chat.js';
import { matchesTaskScope } from '../src/task-access.js';
import type { Session } from '../src/industrial.js';
import type { Task } from '../src/store.js';

const task = (prompt: string, extras: Partial<Task> = {}) =>
  ({ prompt, deviceCode: '', evidence: [], ...extras } as Task);

test('ordinary chat accepts explanations and rejects identifiable operational queries', () => {
  for (const prompt of ['你好', '烟气引风机有什么作用？', '如何申请设备权限？']) {
    assert.equal(requestsProtectedData(task(prompt)), false, prompt);
  }
  for (const prompt of [
    'IDF-01 最近的转速如何？',
    '最近有什么告警？',
    '帮我查一下 RHF-02 的工单',
    '帮我创建一个检修工单',
  ]) {
    assert.equal(requestsProtectedData(task(prompt)), true, prompt);
  }
  assert.equal(requestsProtectedData(task('看看这台设备', { deviceCode: 'RHF-01' })), true);
});

test('general chat is isolated from the scope of previously authorized analysis', () => {
  const session: Session = { username: 'test-user', name: '测试',
    permissions: ['analysis.chat'], agentScope: 'general-chat:v1', legacyAgentScope: false };
  assert.equal(matchesTaskScope(session, 'general-chat:v1'), true);
  assert.equal(matchesTaskScope(session, 'former-device-scope'), false);
  assert.equal(matchesTaskScope({ ...session, permissions: [] }, 'general-chat:v1'), false);
  assert.equal(matchesTaskScope({ ...session, permissions: ['analysis.use'], agentScope: 'new-device-scope' }, 'general-chat:v1'), false);
});
