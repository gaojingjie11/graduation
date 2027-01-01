import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {Config} from '../src/config.js';
import {runTask} from '../src/runtime.js';
import type {Task,TaskStore} from '../src/store.js';

test('record planning distinguishes no grant, no model reply and a rejected plan without expanding tool access',async t=>{
  const before=process.env.THESIS_DELEGATION_KEY;
  process.env.THESIS_DELEGATION_KEY=Buffer.alloc(32,7).toString('base64url');
  t.after(()=>{
    if (before===undefined) delete process.env.THESIS_DELEGATION_KEY;
    else process.env.THESIS_DELEGATION_KEY=before;
  });
  const calls:string[]=[];
  let malformed=false;
  const replies:string[]=[];
  const server=createServer(async(req,res)=>{
    const path=req.url!;
    calls.push(path);
    const json=(data:unknown)=>{
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify({data}));
    };
    if (path==='/api/agent/delegate') return json({token:'coordinator'});
    if (path==='/api/agent/catalog') return json({devices:[{code:'IDF-01',permissions:['analysis.use','workorder.read','alarms.read'],metrics:[]}]});
    if (path==='/v1/chat/completions') {
      if (!malformed) {
        res.writeHead(400,{'Content-Type':'application/json'});
        return res.end(JSON.stringify({message:'Access denied, account diagnostic'}));
      }
      const chunk={id:'test',object:'chat.completion.chunk',created:1,model:'deepseek-v4.1-flash-1214',
        choices:[{index:0,delta:{role:'assistant',content:replies.shift()??'{"source":"records","action":"create_workorder"}'},finish_reason:'stop'}]};
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      return res.end('data: '+JSON.stringify(chunk)+'\n\ndata: [DONE]\n\n');
    }
    res.writeHead(403).end();
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const addr=server.address();
  assert.ok(addr && typeof addr!=='string');
  const base='http://127.0.0.1:'+addr.port;
  const model={model:'deepseek-v4.1-flash-1214',api_key:'local-only',base_url:base+'/v1'};
  const config:Config={port:8093,industrialApiBaseUrl:base+'/api',postgres:{},mainModel:model,workerModel:model,intentModel:model,availableModels:[]};
  const run=async(prompt:string,expected:number,catalog=true)=>{
    calls.length=0;
    const task:Task={id:'record-read',owner:'viewer',deviceCode:'',turn:1,prompt,model:model.model,reasoningLevel:'medium',
      status:'running',createdAt:'',updatedAt:'',result:'',error:'',events:[],evidence:[],usage:{input:0,output:0}};
    await runTask(task,'Bearer local',config,{save:async()=>{}} as TaskStore,new AbortController().signal);
    assert.deepEqual(calls,[...(catalog?['/api/agent/delegate','/api/agent/catalog']:[]),...Array(expected).fill('/v1/chat/completions')]);
    assert.equal(task.execution?.writeGate,'deny');
    assert.equal(task.evidence.length,0);
    assert.equal(task.proposals?.length??0,0);
    assert.doesNotMatch(task.result,/account diagnostic/);
    return task;
  };
  const denied=await run('想核对 FM-01 的末次告警当时有没有单子，能看吗？',0);
  assert.equal(denied.outcome,'denied');
  const missing=await run('那它的工单跟报警都帮我过一下。',0,false);
  assert.equal(missing.outcome,'clarification');
  assert.equal(missing.execution?.queryStopped,true);
  const question='一号风机这阵子工单怎么样了，报过警没？';
  const unavailable=await run(question,1);
  assert.equal(unavailable.outcome,'partial');
  assert.equal(unavailable.execution?.composition?.source,'unavailable');
  assert.match(unavailable.result,/暂时不可用/);
  malformed=true;
  const unsure=await run(question,2);
  assert.equal(unsure.outcome,'clarification');
  assert.equal(unsure.execution?.composition?.source,'clarify');

  // A structurally valid but unfiltered list must not be executed when
  // the semantic review detects an omitted predicate.
  const narrowed='一号风机工单和报警，分别只算已完结和未确认的。';
  const broad=JSON.stringify({source:'query',steps:['工单','报警'].map((quote,i)=>({
    resource:i?'alarms':'workorders',targets:['D1'],where:{},output:'list',quote}))});
  replies.push(broad,JSON.stringify({issues:['omission']}),broad);
  assert.equal((await run(narrowed,3)).outcome,'clarification');
  assert.equal(replies.length,0);

  const one='一号风机已经完工的检修任务有多少？';
  replies.push(JSON.stringify({source:'query',steps:[{resource:'workorders',targets:['D1'],
    where:{status:'closed'},quote:one,output:'list'}]}),JSON.stringify({issues:['format']}),JSON.stringify({issues:['unsafe']}));
  const format=await run(one,3,false);
  assert.equal(format.outcome,'clarification');
  assert.equal(format.execution?.queryStopped,true);
  assert.equal(replies.length,0);

  const split='一号风机任务单中，高优先级且已完成的，紧急且处理中的，各有几张？';
  const plan=JSON.stringify({source:'query',steps:[
    {priority:'high',status:'closed'},{priority:'urgent',status:'in_progress'},
  ].map(where=>({resource:'workorders',targets:['D1'],where,quote:split,output:'count'}))});
  replies.push(plan,JSON.stringify({issues:[],aggregation:'separate'}));
  const rejected=await run(split,2,false);
  assert.equal(rejected.outcome,'clarification');
  assert.equal(replies.length,0);
  assert.doesNotMatch(rejected.result,/共.*条/);

  // Repeating a plan that failed semantic review is not a repair.
  const wrong=JSON.stringify({source:'query',steps:[{resource:'workorders',targets:['D1'],
    where:{priority:['high','urgent'],status:['closed','in_progress']},quote:split,output:'count'}]});
  replies.push(wrong,JSON.stringify({issues:['predicate']}),wrong);
  assert.equal((await run(split,3,false)).outcome,'clarification');
  assert.equal(replies.length,0);
});
