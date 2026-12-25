import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { Pool } from 'pg';
import type { Config } from '../src/config.js';
import { runTask } from '../src/runtime.js';
import { TaskStore, type Task } from '../src/store.js';
import { taskCheckpoints } from '../src/task-checkpoints.js';
import { watchTaskAccess } from '../src/task-access.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test('progress writes coalesce and the terminal save waits for the last in-flight checkpoint', async () => {
  const started = deferred(), release = deferred();
  let writes = 0;
  const checkpoints = taskCheckpoints(async () => {
    writes++;
    started.resolve();
    await release.promise;
  }, () => assert.fail('unexpected progress save error'), 0);
  for (let event = 0; event < 32; event++) checkpoints.changed();
  await started.promise;
  assert.equal(writes, 1);
  checkpoints.changed();
  let drained = false;
  const closing = checkpoints.stop().then(() => { drained = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(drained, false);
  release.resolve();
  await closing;
  assert.equal(writes, 1);
});

test('a fast task publishes a completed answer only after saving it, and cancellation during save supersedes completion', async t => {
  const previousKey = process.env.THESIS_DELEGATION_KEY;
  process.env.THESIS_DELEGATION_KEY = Buffer.alloc(32, 7).toString('base64url');
  t.after(() => {
    if (previousKey === undefined) delete process.env.THESIS_DELEGATION_KEY;
    else process.env.THESIS_DELEGATION_KEY = previousKey;
  });
  let revokeBeforeResponse: (() => void) | undefined;
  const api = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/agent/delegate') {
      response.end(JSON.stringify({data:{token:'coordinator'}}));
    } else if (request.url === '/agent/records/workorders') {
      revokeBeforeResponse?.();
      response.end(JSON.stringify({data:[{id:'WO-1',deviceCode:'IDF-01',title:'风机巡检',status:'open'}]}));
    } else {
      response.statusCode = 404;
      response.end(JSON.stringify({message:'unexpected test route'}));
    }
  });
  await new Promise<void>(resolve => api.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise<void>(resolve => api.close(() => resolve())));
  const address = api.address();
  assert.ok(address && typeof address !== 'string');
  const model = {model:'fixture',api_key:'test',base_url:'http://127.0.0.1'};
  const config: Config = {port:0,postgres:{},industrialApiBaseUrl:`http://127.0.0.1:${address.port}`,
    mainModel:model,workerModel:model,availableModels:[]};

  for (const interruption of ['none','cancel','revoke','revokeBeforeResponse'] as const) {
    const task = newTask();
    const controller = new AbortController();
    const saved: Task[] = [];
    const pendingSave = deferred(), release = deferred();
    let scope = 'initial';
    const access = watchTaskAccess(async () => ({
      username:task.owner, name:'测试', permissions:['analysis.use'], agentScope:scope, legacyAgentScope:false,
    }),scope,controller,10000);
    t.after(access.stop);
    revokeBeforeResponse = interruption === 'revokeBeforeResponse' ? () => { scope = 'revoked'; } : undefined;
    let exposed = false;
    const published: Task['status'][] = [];
    const store = {save: async (item: Task) => {
      if (item.status === 'completed') {
        pendingSave.resolve();
        await release.promise;
      }
      saved.push(structuredClone(item));
    }} as TaskStore;
    const running = runTask(task,'Bearer fixture',config,store,controller.signal,undefined,undefined,() => {
      if (task.status === 'completed') assert.equal(saved.at(-1)?.status,'completed');
      if (scope === 'revoked' && !controller.signal.aborted && JSON.stringify(task).includes('WO-1')) exposed = true;
      published.push(task.status);
    }, access.verify);
    if (interruption === 'revokeBeforeResponse') {
      await Promise.race([running, pendingSave.promise.then(() => assert.fail('attempted to save a revoked result'))]);
      assert.equal(exposed, false, 'revoked work order was present in a progress snapshot');
      assert.equal(task.status, 'cancelled');
      assert.deepEqual(saved.at(-1)?.evidence, []);
      access.stop();
      continue;
    }
    await Promise.race([pendingSave.promise, running.then(() => assert.fail('task did not attempt completion'))]);
    assert.equal(task.status,'running');
    assert.equal(task.result,'');
    const eventCount = task.events.length;
    if (interruption === 'cancel') controller.abort(new Error('用户取消了任务'));
    if (interruption === 'revoke') scope = 'revoked';
    release.resolve();
    await running;
    assert.ok(eventCount > 1);
    assert.ok(saved.filter(item => item.status === 'running').length < eventCount);
    access.stop();
    if (interruption !== 'none') {
      assert.equal(task.status,'cancelled');
      assert.equal(saved.at(-1)?.result,'');
      assert.ok(!published.includes('completed'));
      if (interruption === 'revoke') {
        assert.deepEqual(saved.at(-1)?.evidence,[]);
        assert.deepEqual(saved.at(-1)?.events,[]);
        assert.match(task.error,/授权已变更/);
      }
    } else {
      assert.equal(task.status,'completed');
      assert.match(saved.at(-1)?.result ?? '', /WO-1/);
      assert.equal(saved.at(-1)?.events.at(-1)?.type,'finish');
    }
  }
});

function newTask(): Task {
  const now = new Date().toISOString();
  return {id:randomUUID(), owner:'checkpoint-user', prompt:'最近有什么工单？', deviceCode:'', model:'fixture',
    status:'running', result:'', error:'', events:[], evidence:[], usage:{input:0,output:0}, createdAt:now, updatedAt:now};
}

const postgres = process.env.THESIS_TEST_AGENT_CHECKPOINT_PG;
test('PostgreSQL restart preserves the durable checkpoint and marks the unfinished task interrupted', {skip: !postgres}, async () => {
  const connectionString = postgres!;
  const pool = new Pool({connectionString});
  const model = {model:'fixture',api_key:'test',base_url:'http://127.0.0.1'};
  const config: Config = {port:0,postgres:{connectionString},industrialApiBaseUrl:'http://127.0.0.1',
    mainModel:model,workerModel:model,availableModels:[]};
  const task = newTask();
  task.conversationId = randomUUID();
  const scope = 'test-scope';
  const first = new TaskStore(config,async () => {});
  const restarted = new TaskStore(config,async () => {});
  try {
    await pool.query('CREATE TABLE IF NOT EXISTS users (username text PRIMARY KEY)');
    await pool.query('INSERT INTO users (username) VALUES ($1) ON CONFLICT DO NOTHING',[task.owner]);
    await first.initialize();
    await first.createConversation(task.conversationId,task.owner,'',scope);
    await first.createTurn(task,scope);
    task.events.push({actor:'coordinator',type:'start',title:'开始分析',id:1,at:task.createdAt});
    await first.save(task);
    await first.close();
    await restarted.initialize();
    const found = await restarted.find(task.id,task.owner,[scope]);
    assert.equal(found?.status,'interrupted');
    assert.deepEqual(found.events,task.events);
    assert.equal(await restarted.find(task.id,task.owner,['different-scope']),undefined);
    for (let i=2;i<=16;i++) {
      const item={...newTask(),conversationId:task.conversationId,prompt: i===4 ? '早期引风机' : '话题'+i};
      await restarted.createTurn(item,scope);
      item.status='completed';
      item.result='第'+i+'次检查';
      await restarted.save(item);
    }
    const recall = (filter: {turns?:number[];query?:string},tag=scope) =>
      restarted.recallTurns(task.conversationId!,task.owner,tag,11,filter).then(records=>records.map(r=>r.turn));
    assert.deepEqual(await recall({turns:[1,2,6,11,12]}),[2,6,11]);
    assert.deepEqual(await recall({turns:[2]},'expired'),[]);
    assert.deepEqual(await recall({}),[2,3,8,9,10,11]);
    assert.ok((await recall({query:'引风机'})).includes(4));
    const history = await restarted.previousQuestions(task.conversationId,task.owner,scope,16);
    assert.equal(history.total,15);
    assert.deepEqual(history.questions.map(item=>item.turn),Array.from({length:15},(_,i)=>i+1));
    assert.equal(history.questions[3].question,'早期引风机');
    assert.equal((await restarted.previousQuestions(task.conversationId,task.owner,'expired',16)).total,0);

  } finally {
    await restarted.close();
    await first.close();
    await pool.end();
  }
});
