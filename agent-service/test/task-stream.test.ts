import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { test, type TestContext } from 'node:test';
import { TaskStream } from '../src/task-stream.js';
import { HttpError } from '../src/industrial.js';
import type { Task } from '../src/store.js';
import { AgentStreamError, readAgentStream, type AgentStreamEvent } from '../../frontend/src/api/thesis/agentStream.ts';
import { SubmissionTickets } from '../../frontend/src/api/thesis/agentSubmission.ts';

function sample() {
  return { id:'example', owner:'tester', prompt:'问题', deviceCode:'', status:'running', result:'', draft:'', error:'',
    model:'fixture', events:[], evidence:[], usage:{input:0,output:0}, createdAt:'', updatedAt:'' } as Task & {draft:string};
}
async function listen(t:TestContext, send:(stream:TaskStream,task:ReturnType<typeof sample>)=>void, options:{
  verify?:()=>Promise<void>;
  read?:()=>Promise<Task|undefined>;
  terminal?:boolean;
}={}) {
  const server=createServer((req,res)=>{
    const task=sample();
    if (options.terminal) { task.status='completed'; task.result='已完成'; }
    const stream=new TaskStream(20);
    stream.subscribe(req,res,task,options.verify??(async()=>{}),options.read);
    send(stream,task);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close()});
  const addr=server.address();
  assert.ok(addr && typeof addr!=='string');
  return 'http://127.0.0.1:'+addr.port+'/api/agent/tasks/example/stream';
}
const snapshot=(value:AgentStreamEvent)=>{assert.equal(value.type,'snapshot');return value.task};
const draft=(value:AgentStreamEvent)=>{assert.equal(value.type,'draft');return value.text};
function fragmented(text:string) {
  return new ReadableStream<Uint8Array>({start(c){
    for(const byte of new TextEncoder().encode(text)) c.enqueue(Uint8Array.of(byte));
    c.close();
  }});
}

test('v2 restarts from a snapshot, appends events and evidence, sends only changed text, terminates once',async t=>{
  const url=await listen(t,(stream,task)=>{
    task.events.push({id:1,type:'tool_start',title:'查告警',actor:'data',at:''});
    task.evidence.push({id:'E1',actor:'data',tool:'alarms',title:'告警',source:'source',summary:'摘要',data:{value:'PAYLOAD'}});
    stream.publish(task);
    task.draft='事实';stream.publish(task);
    task.draft+='和依据';stream.publish(task);
    task.draft='重置';stream.publish(task);
    task.status='completed';task.result='完成';task.draft='';
    stream.publish(task);stream.publish(task);stream.close();
  });
  const response=await fetch(url+'?v=2',{headers:{'Last-Event-ID':'9'}});
  assert.match(response.headers.get('content-type')!,/text\/event-stream/);
  assert.equal(response.headers.get('x-accel-buffering'),'no');
  const wire=await response.text();
  assert.equal(wire.match(/PAYLOAD/g)?.length,2);
  assert.equal(wire.match(/event: snapshot/g)?.length,2);
  assert.match(wire,/event: progress/);
  assert.match(wire,/event: answer.section/);
  assert.doesNotMatch(wire,/事实和依据/);
  const events:AgentStreamEvent[]=[];
  const cursor={lastId:9};
  await readAgentStream('example',fragmented(wire.replaceAll('\n','\r\n')),e=>events.push(e),cursor);
  assert.equal(cursor.lastId,15);
  assert.equal(events.length,6);
  assert.equal(snapshot(events[0]).events.length,0);
  assert.equal(snapshot(events[1]).evidence[0].id,'E1');
  assert.equal(snapshot(events[1]).events[0].title,'查告警');
  assert.deepEqual(events.slice(2,5).map(draft),['事实','事实和依据','重置']);
  assert.equal(snapshot(events.at(-1)!).result,'完成');
});
test('ordinary chat deltas and legacy cumulative drafts produce identical text',async t=>{
  const url=await listen(t,(stream,task)=>{
    task.context={ordinary:true,compressed:false,characters:0,throughTurn:0,recentTurns:0};
    task.draft='你';stream.publish(task);
    task.draft+='好';stream.publish(task);
    task.status='completed';task.result='你好';task.draft='';stream.publish(task);stream.close();
  });
  for (const version of ['','?v=2']) {
    const wire=await (await fetch(url+version)).text();
    assert.match(wire,version?/event: answer.delta/:/event: draft/);
    const events:AgentStreamEvent[]=[];
    await readAgentStream('example',fragmented(wire),e=>events.push(e));
    assert.deepEqual(events.filter(e=>e.type==='draft').map(draft),['你','你好']);
    assert.equal(snapshot(events.at(-1)!).status,'completed');
  }
});
test('sequence gaps and identity mismatch require resync, duplicate frames do not duplicate the answer',async()=>{
  const base='id: 1\nevent: snapshot\ndata: '+JSON.stringify(sample())+'\n\n: heartbeat\n\n';
  const delta='id: 2\nevent: answer.delta\ndata: {"text":"增量"}\n\n';
  const events:AgentStreamEvent[]=[];
  await assert.rejects(readAgentStream('example',fragmented(base+delta+delta+delta.replace('id: 2','id: 4')),e=>events.push(e)),/重新同步/);
  assert.equal(events.length,2);
  await assert.rejects(readAgentStream('different',fragmented(base),()=>{}),/重新同步/);
});
test('remote polling reads current authorized state, terminal reconnect and revoked streams close cleanly',async t=>{
  const next=sample();next.status='completed';next.result='远端完成';
  const url=await listen(t,()=>{},{read:async()=>next});
  const events:AgentStreamEvent[]=[];
  await readAgentStream('example',(await fetch(url+'?v=2')).body!,e=>events.push(e));
  assert.equal(snapshot(events.at(-1)!).result,'远端完成');
  const finished=await listen(t,()=>{},{terminal:true});
  const wire=await (await fetch(finished+'?v=2')).text();
  assert.equal(wire.match(/event: snapshot/g)?.length,1);
  for(const opts of [{read:async()=>undefined},{verify:async()=>{throw new HttpError(403,'撤权')}}]){
    const channel=await listen(t,()=>{},opts);
    await assert.rejects(readAgentStream('example',(await fetch(channel+'?v=2')).body!,()=>{}),
      (error:unknown)=>error instanceof AgentStreamError && error.status===403);
  }
});
test('backpressure coalesces pending updates, keeps the final answer and drops pending data on revoke',()=>{
  for (const stop of [false,true]){
    const stream=new TaskStream();
    const req={url:'/stream?v=2',headers:{},setTimeout(){},socket:{setTimeout(){}}} as unknown as IncomingMessage;
    const frames:string[]=[];
    const res=Object.assign(new EventEmitter(),{
      writeHead(){},flushHeaders(){},setTimeout(){},writableEnded:false,
      write(value:string){frames.push(value);return frames.length!==1;},
      end(value?:string){if (value)frames.push(value);this.writableEnded=true;this.emit('close');},
    });
    const task=sample();
    stream.subscribe(req,res as unknown as ServerResponse,task,async()=>{});
    for(let i=0;i<500;i++){task.draft='OLD'+i;stream.publish(task);}
    assert.equal(frames.length,1);
    if(stop)stream.revoke('授权变化');
    task.status='completed';task.draft='';task.result='FINAL';
    stream.publish(task);stream.close();
    res.emit('drain');
    assert.ok(res.writableEnded);
    assert.doesNotMatch(frames.join(''),/OLD/);
    assert.equal(frames.join('').includes('FINAL'),!stop);
    assert.equal(frames.join('').includes('access_stopped'),stop);
  }
});
test('ambiguous POST outcomes keep a logical id, explicit retries and new turns do not share it',()=>{
  const tickets=new SubmissionTickets();
  const original=tickets.begin('a',['prompt','medium']);
  assert.match(original,/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  assert.equal(tickets.begin('a',['prompt','medium']),original);
  assert.notEqual(tickets.begin('b',['prompt','medium']),original);
  assert.notEqual(tickets.begin('a',['prompt','high']),original);
  const changed=tickets.begin('a',['prompt','medium','retry-old-task']);
  assert.notEqual(changed,original);
  tickets.finish('a',original);
  assert.equal(tickets.begin('a',['prompt','medium','retry-old-task']),changed);
  tickets.finish('a',changed);
  assert.notEqual(tickets.begin('a',['prompt','medium','retry-old-task']),changed);
});
