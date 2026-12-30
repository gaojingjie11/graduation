import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {TaskStore,type Task} from '../src/store.js';
import type {Config} from '../src/config.js';

const connectionString=process.env.THESIS_TEST_AGENT_CHECKPOINT_PG;
test('independent stores deduplicate messages, fence stale writes, resume once and cancel across instances',{skip:!connectionString},async()=>{
  const schema='lease_'+randomUUID().replaceAll('-','');
  const postgres={connectionString, options:'-c search_path='+schema};
  const db=new Pool(postgres);
  const config={postgres} as unknown as Config;
  const a=new TaskStore(config,async()=>{}),b=new TaskStore(config,async()=>{});
  const owner=randomUUID(),conversationId=randomUUID(),tag='case';
  const req={id:randomUUID(),digest:'same'};
  const make=()=>({id:randomUUID(),owner,conversationId,prompt:'查看最近的告警',deviceCode:'',model:'fixture',
    createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),status:'running',usage:{input:0,output:0},
    result:'',error:'',evidence:[],events:[],deadline:Date.now()+120000} as Task);
  try {
    await db.query('CREATE SCHEMA '+schema);
    await db.query('CREATE TABLE IF NOT EXISTS users(username text PRIMARY KEY)');
    await db.query('INSERT INTO users(username) VALUES($1)',[owner]);
    await a.initialize();await b.initialize();
    await a.createConversation(conversationId,owner,'',tag);
    // A pre-lease task with no original deadline must never be resumed.
    const legacy=randomUUID(),legacyChat=randomUUID();
    await a.createConversation(legacyChat,owner,'',tag);
    await db.query(`INSERT INTO agent_tasks(id,conversation_id,owner,prompt,status,document)
      VALUES ($1,$2,$3,'旧会话','running','{"turn":1,"events":[],"evidence":[]}')`,[legacy,legacyChat,owner]);
    await b.expire();
    const stopped=await a.find(legacy,owner,[tag]);
    assert.equal(stopped?.status,'interrupted');
    assert.equal(stopped?.resumable,false);
    const x=make(),y=make();
    const [one,two]=await Promise.all([a.createTurn(x,tag,true,req),b.createTurn(y,tag,true,req)]);
    const [winner,loser,t]=one.existing?[b,a,y]:[a,b,x];
    assert.equal((one.existing??two.existing)?.id,t.id);
    assert.equal((await b.turns(conversationId,owner)).length,1);
    await assert.rejects(a.createTurn(make(),tag,true,{...req,digest:'changed'}),/请求号/);
    await assert.rejects(a.createTurn(make(),tag),/正在回复/);
    const otherConversation=randomUUID();
    await loser.createConversation(otherConversation,owner,'',tag);
    const second={...make(),conversationId:otherConversation};
    await loser.createTurn(second,tag);
    const freeConversation=randomUUID();
    await winner.createConversation(freeConversation,owner,'',tag);
    const help={...make(),conversationId:freeConversation,prompt:'我可以问你什么'};
    await assert.rejects(winner.createTurn(help,tag),/任务较多/);
    await winner.createTurn(help,tag,false,undefined,undefined,true);
    await winner.save({...help,status:'completed'});
    await loser.save({...second,status:'completed'});
    assert.equal(await winner.renew(t),true);
    assert.equal(await loser.renew(t),false);
    await assert.rejects(loser.save({...t,status:'completed'}));
    const execution={delegations:[{id:'D1',epoch:1,status:'running',actor:'data',refs:[]}]} as Task['execution'];
    await winner.save({...t,execution});
    await db.query("UPDATE agent_tasks SET lease_until=NOW()-interval '1 second' WHERE id=$1",[t.id]);
    await loser.expire();
    const prior=(await loser.find(t.id,owner,[tag]))!;
    assert.equal(prior.status,'interrupted');
    assert.ok(prior.resumable);
    const receipts=await db.query('SELECT receipt FROM agent_steps WHERE task_id=$1',[t.id]);
    assert.equal(receipts.rows[0].receipt.status,'interrupted');
    await assert.rejects(loser.createTurn({...prior},'other',true,undefined,prior));
    const next={...prior,status:'running' as const,resumeOnly:true,resumable:false,error:''};
    await loser.createTurn(next,tag,true,undefined,prior);
    assert.equal(next.leaseEpoch,2);
    await assert.rejects(winner.createTurn({...next},tag,true,undefined,prior));
    await assert.rejects(winner.save({...t,status:'completed'}));
    await winner.cancel(t.id,owner,tag);
    assert.equal(await loser.renew(next),false);
    await assert.rejects(loser.save({...next,status:'completed'}));
    await loser.save({...next,status:'cancelled'});
    assert.equal((await winner.find(t.id,owner,[tag]))?.status,'cancelled');
    await assert.rejects(loser.save({...next,status:'running'}));
    const follow=make();
    await winner.createTurn(follow,tag);
    assert.equal(follow.turn,2);
    await loser.deleteConversation(conversationId,owner);
    assert.equal(await winner.renew(follow),false);
    await loser.restoreConversation(conversationId,owner,[tag]);
    assert.equal((await winner.find(follow.id,owner,[tag]))?.status,'cancelled');
    await winner.purgeConversation(conversationId,owner,[tag]);
    for(const table of ['agent_steps','agent_task_events']) {
      assert.equal((await db.query('SELECT 1 FROM '+table+' WHERE task_id=$1',[t.id])).rowCount,0);
    }
  } finally {
    await Promise.allSettled([a.close(),b.close()]);
    await db.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
    await db.end();
  }
});
