import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deniedFollowUp, deniedRecall, requestsProtectedData } from '../src/general-chat.js';
import { matchesTaskScope } from '../src/task-access.js';
import type { Session } from '../src/industrial.js';
import type { Task } from '../src/store.js';

import { conversationIntent, helpAnswer } from '../src/assistant-help.js';
import { scopedHistory } from '../src/turn-plan.js';
const task = (prompt: string, extras: Partial<Task> = {}) =>
  ({ prompt, deviceCode: '', evidence: [], ...extras } as Task);

test('ordinary chat accepts explanations and rejects identifiable operational queries', () => {
  for (const prompt of ['你好', '烟气引风机有什么作用？', '如何申请设备权限？']) {
    assert.equal(requestsProtectedData(task(prompt)), false, prompt);
  }
  for (const prompt of [
    'IDF-01 最近的转速如何？',
    '最近有什么告警？',
    '一号炉 2026-11-01 的告警',
    '查一下 RHF-01 炉温，顺便帮我建个工单',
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

test('independent conceptual questions stay tool-free without swallowing attached or mixed requests', () => {
  for (const prompt of ['你好，你是什么', '你是什么', '你是什么助手？', '你是啥', '你好，你是什么，能帮我做什么？']) {
    assert.equal(conversationIntent(task(prompt)), 'capabilities', prompt);
    assert.equal(requestsProtectedData(task(prompt)), false, prompt);
  }
  assert.equal(conversationIntent(task('你好，你是什么，帮我查一下 RHF-01 温度')), undefined);
  for (const prompt of ['通俗解释一下什么是温度传感器，不查平台数据。','不要查询设备数据，简单说说烟气引风机有什么作用？','请解释一下热电偶的工作原理']) {
    assert.equal(conversationIntent(task(prompt)), 'concept', prompt);
    assert.equal(requestsProtectedData(task(prompt)), false, prompt);
  }
  for (const prompt of ['什么是温度传感器，再查今天的告警', '查一下 RHF-02 的工单', '解释一号炉的状态是什么', '什么是温度传感器，同时查告警，不查平台数据']) {
    assert.equal(conversationIntent(task(prompt)), undefined, prompt);
  }
  assert.equal(conversationIntent(task('什么是温度传感器', {deviceCode:'RHF-02'})), undefined);
});

test('spoken permission help links to the actual application path without submitting a request', () => {
  for (const prompt of ['那我应该怎么申请设备权限？','设备权限怎么申请呀','在哪儿协查申请？','请问我该在哪儿提交协查申请呢？']) {
    assert.equal(conversationIntent(task(prompt)), 'apply',prompt);
    assert.equal(requestsProtectedData(task(prompt)),false);
  }
  assert.match(helpAnswer('apply',['access.request.self']), /运维协同 → 协查申请 → 发起协查申请/);
  assert.match(helpAnswer('apply',[]), /没有发起协查申请的权限/);
  assert.equal(conversationIntent(task('帮我提交协查申请')), undefined);
});

test('a denied read can only carry the topic into an adjacent device switch in the same scope', () => {
  const previous = task('查看 RHF-02 的工单',{owner:'new',conversationId:'same',turn:1,status:'completed',
    context:{ordinary:true,deniedTopic:'工单',compressed:false,throughTurn:0,recentTurns:0,characters:0}});
  const next = task('那 RHF-01 呢？',{owner:'new',conversationId:'same',turn:2});
  const resolve = (p:Task) => deniedFollowUp(next,scopedHistory(next,[p]).at(-1));
  assert.deepEqual(resolve(previous),{code:'RHF-01',topic:'工单'});
  for(const change of [{owner:'other'},{conversationId:'other'},{turn:0},{status:'failed' as const},{context:undefined}]){
    assert.equal(resolve({...previous,...change}),undefined);
  }
  assert.equal(deniedFollowUp({...next,prompt:'那一号炉呢？'},previous)?.code,'RHF-01');
  assert.equal(deniedFollowUp({...next,prompt:'那一号炉的原理是什么？'},previous),undefined);
});

test('a reference to denied samples never invents readings or exposes context fields', () => {
  const denied = task('查一号风机和二号炉最近的转速和炉温', { turn:1, status:'completed',
    context:{ ordinary:true, deniedTopic:'采样', compressed:false, throughTurn:0, recentTurns:0, characters:0 } });
  const prompt = '只根据第1轮，风机转速和二号炉温度的末值分别是多少？引用当时证据，不要重新查询。';
  assert.match(deniedRecall(prompt, [denied])!, /未取得采样数据/);
  assert.equal(deniedRecall(prompt, []), undefined);
  assert.equal(deniedRecall(prompt, [{...denied, context:undefined}]), undefined);
  assert.equal(deniedRecall('概括第1轮的问题', [denied]), undefined);
  assert.equal(deniedRecall('第1轮和第2轮末值是多少？', [denied]), undefined);
});
