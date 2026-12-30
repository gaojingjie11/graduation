import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { createAgentService } from '../src/server.js';
import { readAgentStream } from '../../frontend/src/api/thesis/agentStream.ts';

const connectionString = process.env.THESIS_TEST_AGENT_CHECKPOINT_PG;
async function listen(server:Server) {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const addr=server.address();
  assert.ok(addr && typeof addr!=='string');
  return 'http://127.0.0.1:'+addr.port;
}
async function until(check:()=>boolean|Promise<boolean>) {
  for (let n=0;n<250;n++) {
    if (await check()) return;
    await delay(30);
  }
  assert.fail('condition timed out');
}
const event=(content:string,finish=false)=>'data: '+JSON.stringify({
  id:'chatcmpl-test',object:'chat.completion.chunk',created:1,model:'fixture',
  choices:[{index:0,delta:{role:'assistant',content},finish_reason:finish?'stop':null}],
})+'\n\n';

test('two HTTP instances share admission, SSE recovery, cancellation and authorized resumption',
    {skip:!connectionString,timeout:35000},async t=>{
  const schema='http_'+randomUUID().replaceAll('-','');
  const postgres={connectionString:connectionString!,options:'-c search_path='+schema};
  const db=new Pool(postgres);
  const calls:ServerResponse[]=[];
  const unexpected:string[]=[];
  const key=process.env.THESIS_DELEGATION_KEY;
  process.env.THESIS_DELEGATION_KEY=Buffer.alloc(32,9).toString('base64url');
  let secondRead:ServerResponse|undefined;
  let firstRead:ServerResponse|undefined;
  const api=createServer((req,res)=>{
    if (req.url==='/session') {
      const auth=req.headers.authorization;
      res.end(JSON.stringify({data:{username:auth==='Bearer other'?'other':'member',
        permissions:auth==='Bearer denied'?[]:['analysis.use','alarms.read'],
        agentScope:auth==='Bearer changed'?'new':'scope'}}));
    } else if (req.url==='/agent/delegate') {
      res.end(JSON.stringify({data:{token:'worker'}}));
    } else if (req.url==='/agent/records/workorders?deviceCode=RHF-01') {
      firstRead=res;
    } else if (req.url==='/agent/records/workorders?deviceCode=RHF-02') {
      secondRead=res;
    } else if (req.url==='/v1/chat/completions') {
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      res.flushHeaders();
      calls.push(res);
    } else {
      unexpected.push(req.url!);
      res.writeHead(404).end('{}');
    }
  });
  const services=new Set<Awaited<ReturnType<typeof createAgentService>>>();
  t.after(async()=>{
    if (key===undefined) delete process.env.THESIS_DELEGATION_KEY;
    else process.env.THESIS_DELEGATION_KEY=key;
    await Promise.all([...services].map(service=>service.stop()));
    api.closeAllConnections();
    api.close();
    await db.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
    await db.end();
  });
  const base=await listen(api);
  await db.query('CREATE SCHEMA '+schema+';CREATE TABLE users(username text PRIMARY KEY)');
  await db.query("INSERT INTO users VALUES ('member'), ('other')");
  const model={model:'fixture',api_key:'test',base_url:base+'/v1'};
  const config={port:0,postgres,industrialApiBaseUrl:base,mainModel:model,workerModel:model,
    availableModels:[
      {id:'fixture',label:'fixture',subtitle:'',mainModel:model,workerModel:model,isDefault:true},
      {id:'backup',label:'backup',subtitle:'',mainModel:{...model,model:'backup'},workerModel:model,isDefault:false},
    ]};
  const start=async()=>{
    const service=await createAgentService(config);
    services.add(service);
    const url=await listen(service.server)+'/api/agent';
    const request=(path:string,body?:unknown,token='member')=>fetch(url+path,{
      headers:token?{Authorization:'Bearer '+token}:{},method:body?'POST':'GET',
      body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(12000),
    });
    return {request,service,async json(path:string,body?:unknown,token='member',status=body?202:200) {
      const result=await request(path,body,token);
      const data=await result.json();
      assert.equal(result.status,status,JSON.stringify(data));
      return data.data;
    }};
  };
  const a=await start(), b=await start();
  await a.json('/status',undefined,'',401);
  await a.json('/status',undefined,'denied',403);
  const conversation=async()=>'/conversations/'+(await a.json('/conversations',{},'member',201)).id;
  const chat=await conversation(), msg=chat+'/messages';
  await a.json(msg,{prompt:'你好',clientRequestId:'invalid'},'member',400);
  const message={prompt:'我可以问你什么',clientRequestId:randomUUID()};
  const [one,two]=await Promise.all([a.json(msg,message),b.json(msg,message)]);
  assert.equal(one.id,two.id);
  const path='/tasks/'+one.id;
  await until(async()=> (await b.json(path)).status==='completed');
  const answer=await b.json(path);
  assert.match(answer.result,/告警/);
  assert.equal(answer.modelRequests.total,0);
  assert.equal(calls.length,0);
  assert.deepEqual(unexpected,[]);
  assert.equal((await a.json(chat)).turns.length,1);
  await b.json(msg,{...message,prompt:'再看一下'},'member',409);
  await b.json(path+'/stream',undefined,'other',404);
  await b.json(path+'/resume',{},'member',409);
  const records=await a.json((await conversation())+'/messages',{prompt:'分别查一下 RHF-01 和 RHF-02 的工单'});
  const streamPath='/tasks/'+records.id+'/stream?v=2';
  const sections:string[]=[];
  const feed=await a.request(streamPath);
  const consume=readAgentStream(records.id,feed.body!,e=>sections.push(e.type==='draft'?e.text:e.task.result));
  await until(()=>!!firstRead);
  firstRead!.end(JSON.stringify({data:[{id:'WO-17',deviceCode:'RHF-01',title:'检查炉温',status:'open'}]}));
  await until(()=>!!secondRead && sections.some(part=>part.includes('WO-17')));
  const reconnect=await b.request(streamPath);
  const reader=reconnect.body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value),/WO-17/);
  await reader.cancel();
  secondRead!.writeHead(403).end(JSON.stringify({message:'无权限'}));
  await consume;
  assert.match(sections.at(-1)!,/WO-17/);
  assert.match(sections.at(-1)!,/没有查看 RHF-02 工单的权限/);
  assert.equal((await b.json('/tasks/'+records.id)).outcome,'partial');
  assert.equal(calls.length,0);
  firstRead=undefined;
  const combined=await b.json((await conversation())+'/messages',{prompt:'我可以问你什么，顺便查一下 RHF-01 的工单'});
  await until(()=>!!firstRead);
  firstRead!.end(JSON.stringify({data:[{id:'WO-19',deviceCode:'RHF-01',title:'热电偶巡检',status:'open'}]}));
  const combinedPath='/tasks/'+combined.id;
  await until(async()=>(await a.json(combinedPath)).status==='completed');
  const both=await a.json(combinedPath);
  assert.match(both.result,/热轧智维助手/);
  assert.match(both.result,/WO-19/);
  assert.equal(both.modelRequests.total,0);
  const ask={prompt:'什么是热电偶'};
  const first=await a.json(msg,ask);
  const task='/tasks/'+first.id;
  await until(()=>calls.length===1);
  const stream=await a.request(task+'/stream?v=2');
  assert.match(stream.headers.get('content-type')!,/text\/event-stream/);
  const seen:string[]=[];
  const cursor={lastId:0};
  const read=readAgentStream(first.id,stream.body!,e=>seen.push(e.type==='draft'?e.text:e.task.status),cursor);
  const remote=await b.request(task+'/stream?v=2');
  calls[0].write(event('热电偶'));
  await until(()=>seen.includes('热电偶'));
  assert.ok(!seen.includes('completed'));
  calls[0].end(event('用于测温。',true)+'data: [DONE]\n\n');
  await read;
  assert.equal(seen.at(-1),'completed');
  assert.equal(seen.filter(v=>v==='completed').length,1);
  const wire=await remote.text();
  assert.match(wire,/热电偶用于测温/);
  const stored=await b.json(task);
  assert.ok(stored.sequence>1);
  assert.equal(cursor.lastId,stored.sequence);
  assert.equal(wire.match(/^id: .+$/gm)?.at(-1),'id: '+stored.sequence);
  const rows=await db.query('SELECT seq,status FROM agent_task_events WHERE task_id=$1 ORDER BY seq',[first.id]);
  assert.deepEqual(rows.rows.map(r=>Number(r.seq)),Array.from({length:stored.sequence},(_,i)=>i+1));
  assert.equal(rows.rows.at(-1).status,'completed');
  const second=await a.json(msg,ask);
  const next='/tasks/'+second.id;
  await until(()=>calls.length===2);
  await b.json(next+'/cancel',{},'member',200);
  await until(async()=> (await b.json(next)).status==='cancelled');
  const third=await a.json(msg,ask);
  const paused='/tasks/'+third.id;
  await until(()=>calls.length===3);
  await a.service.stop();
  services.delete(a.service);
  assert.equal((await b.json(paused)).status,'interrupted');
  await b.json(paused+'/resume',{},'changed',404);
  const resumed=await b.json(paused+'/resume',{});
  assert.equal(resumed.id,third.id);
  assert.equal(resumed.leaseEpoch,2);
  await b.json(paused+'/resume',{},'member',409);
  await until(()=>calls.length===4);
  calls[3].end(event('已恢复。',true)+'data: [DONE]\n\n');
  await until(async()=> (await b.json(paused)).status==='completed');
  assert.equal((await b.json(chat)).turns.length,4);
  const fallback=await b.json(msg,ask);
  await until(()=>calls.length===5);
  calls[4].write('data: '+JSON.stringify({error:{message:'503 temporarily unavailable',type:'server_error',code:'503'}})+'\n\n');
  calls[4].end();
  await until(()=>calls.length===6);
  calls[5].end(event('备用模型回答。',true)+'data: [DONE]\n\n');
  const finalPath='/tasks/'+fallback.id;
  await until(async()=>(await b.json(finalPath)).status==='completed');
  const switched=await b.json(finalPath);
  assert.equal(switched.modelRequests.total,2);
  assert.equal(switched.model,'backup');
  assert.equal(switched.events.filter((e:{type:string})=>e.type==='model_switch').length,1);

  const failing=await b.json(msg,ask);
  const unavailable=(reply:ServerResponse)=>reply.end(
    'data: '+JSON.stringify({error:{message:'503 temporarily unavailable',type:'server_error',code:'503'}})+'\n\n');
  await until(()=>calls.length===7);
  unavailable(calls[6]);
  await until(()=>calls.length===8);
  unavailable(calls[7]);
  await until(async()=>(await b.json('/tasks/'+failing.id)).status==='failed');
  const trip=await b.json(msg,ask);
  await until(()=>calls.length===9);
  unavailable(calls[8]);
  await until(async()=>(await b.json('/tasks/'+trip.id)).status==='failed');
  assert.equal((await b.json('/status')).modelConnection,'temporarily_unavailable');
  const blocked=await b.json(msg,ask);
  await until(async()=>(await b.json('/tasks/'+blocked.id)).status==='failed');
  assert.equal((await b.json('/tasks/'+blocked.id)).modelRequests.total,0);
  const local=await b.json(msg,{prompt:'我可以问你什么'});
  await until(async()=>(await b.json('/tasks/'+local.id)).status==='completed');
  firstRead=undefined;
  const query=await b.json(msg,{prompt:'查一下 RHF-01 的工单，先别创建，也别关闭。'});
  await until(()=>!!firstRead);
  firstRead!.end(JSON.stringify({data:[]}));
  await until(async()=>(await b.json('/tasks/'+query.id)).status==='completed');
  assert.equal(calls.length,9);
  assert.deepEqual(unexpected,[]);
});

test('a killed process releases no work until the database lease expires, then another process can resume',
    {skip:!connectionString,timeout:45000},async t=>{
  const schema='crash_'+randomUUID().replaceAll('-','');
  const postgres={connectionString:connectionString!,options:'-c search_path='+schema};
  const db=new Pool(postgres);
  const pending:ServerResponse[]=[];
  const upstream=createServer((req,res)=>{
    if (req.url==='/session') res.end(JSON.stringify({data:{username:'tester',permissions:['analysis.chat'],agentScope:'chat'}}));
    else if (req.url==='/v1/chat/completions') pending.push(res);
    else res.writeHead(404).end();
  });
  const base=await listen(upstream);
  const model={model:'fixture',api_key:'test',base_url:base+'/v1'};
  const config={port:0,postgres,industrialApiBaseUrl:base,mainModel:model,workerModel:model,
    availableModels:[{id:'fixture',label:'fixture',subtitle:'',mainModel:model,workerModel:model,isDefault:true}]};
  const child=fork(new URL('./fixtures/http-child.ts',import.meta.url),[],{execArgv:['--import','tsx']});
  let survivor:Awaited<ReturnType<typeof createAgentService>>|undefined;
  t.after(async()=>{
    if (!child.killed) child.kill();
    await survivor?.stop();
    upstream.closeAllConnections();
    upstream.close();
    await db.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
    await db.end();
  });
  await db.query('CREATE SCHEMA '+schema+';CREATE TABLE users(username text PRIMARY KEY)');
  await db.query("INSERT INTO users VALUES ('tester')");
  const started=once(child,'message',{signal:AbortSignal.timeout(10000)});
  child.send(config);
  const [port]=await started;
  const send=async(url:string,body?:unknown,status=200)=>{
    const res=await fetch(url,{method:body?'POST':'GET',headers:{Authorization:'Bearer test'},
      body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(5000)});
    const json=await res.json();
    assert.equal(res.status,status,json.message);
    return json.data;
  };
  const task=await send('http://127.0.0.1:'+port+'/api/agent/tasks',{prompt:'什么是温度传感器'},202);
  await until(()=>pending.length===1);
  survivor=await createAgentService(config);
  const url=await listen(survivor.server)+'/api/agent/tasks/'+task.id;
  const exited=once(child,'exit');
  child.kill('SIGKILL');
  await exited;
  assert.equal((await send(url)).status,'running');
  await send(url+'/resume',{},409);
  const before=Date.now();
  while ((await send(url)).status==='running' && Date.now()-before<25000) await delay(500);
  const paused=await send(url);
  assert.equal(paused.status,'interrupted');
  assert.equal(paused.modelRequests.total,1);
  assert.equal(pending.length,1);
  const next=await send(url+'/resume',{},202);
  assert.equal(next.leaseEpoch,2);
  assert.equal(next.deadline,paused.deadline);
  await until(()=>pending.length===2);
  pending[1].writeHead(200,{'Content-Type':'text/event-stream'});
  pending[1].end(event('温度传感器用于测温。',true)+'data: [DONE]\n\n');
  await until(async()=>(await send(url)).status==='completed');
  assert.equal((await send(url)).modelRequests.total,2);
});
