import { fanManuals } from './handbook-fixture.js';
import { TaskAccessError } from '../src/task-access.js';
import assert from 'node:assert/strict';
import { createServer, type ServerResponse } from 'node:http';
import { test } from 'node:test';
import type { Config } from '../src/config.js';
import { checkInvestigationRead, investigationScope, stagedLookupSummary, stagedMaintenanceLookup } from '../src/data-investigation.js';
import type { Device } from '../src/industrial.js';
import { runTask } from '../src/runtime.js';
import type { Task, TaskStore } from '../src/store.js';

const fan: Device = {
  code:'IDF-01',name:'1 号炉烟气引风机',area:'烟气',type:'引风机',
  permissions:['analysis.use','alarms.read','telemetry.read','workorder.read'],
  metrics:[{key:'rpm',name:'风机转速',unit:'rpm',direction:'below',threshold:1000}],
};
const furnace: Device = {...fan,code:'RHF-01',name:'1 号加热炉',metrics:[{key:'temperature',name:'炉温',unit:'°C'}]};
const restricted: Device = {...furnace,code:'RHF-02',permissions:['workorder.read']};
const start = '2026-11-08T06:00:00Z', end = '2026-11-08T07:00:00Z';
const overview = {start,end,sampleMinutes:5,devices:[fan,furnace,restricted],alerts:[{
  id:'ALM-001',deviceCode:'IDF-01',deviceName:fan.name,title:'转速低于下限',metric:'rpm',
  occurredAt:'2026-11-08T06:30:00Z',severity:'warning',direction:'below',
}]};

function task(prompt: string): Task {
  return {id:'data-investigation',owner:'viewer',prompt,deviceCode:'',status:'running',model:'fixture-main',
    createdAt:'',updatedAt:'',result:'',error:'',events:[],evidence:[],usage:{input:0,output:0}};
}

test('adaptive tool scopes devices, metric names, permissions and requested time before accessing MCP', () => {
  const input = task('先查 IDF-01 2026-11-08 14:20 到 14:40 的告警，再根据结果选指标查采样。');
  const scope = investigationScope(input,overview);
  assert.ok(scope);
  assert.deepEqual(scope.devices.map(device=>device.code),['IDF-01']);
  assert.deepEqual(checkInvestigationRead('query_metric_history',{deviceCode:'IDF-01',metric:'rpm'},scope),{
    deviceCode:'IDF-01',metric:'rpm',from:'2026-11-08T06:20:00.000Z',to:'2026-11-08T06:40:00.000Z',
  });
  assert.throws(()=>checkInvestigationRead('query_metric_history',{deviceCode:'RHF-01',metric:'temperature'},scope),/排查范围/);
  assert.throws(()=>checkInvestigationRead('query_metric_history',{deviceCode:'IDF-01',metric:'temperature'},scope),/没有此指标/);
  assert.throws(()=>checkInvestigationRead('query_metric_history',{deviceCode:'IDF-01',metric:'rpm',from:start},scope),/时间超出/);
  assert.throws(()=>checkInvestigationRead('query_metric_history',{deviceCode:'IDF-01',metric:'rpm',url:'http://localhost'},scope),/参数无效/);
  assert.equal(investigationScope(task('查 一号设备'),overview),undefined);
  assert.equal(investigationScope(task('查 RHF-02 的异常'),overview),undefined);
  const wholeLine = investigationScope(task('巡检全线设备'),overview);
  assert.ok(wholeLine);
  assert.deepEqual(checkInvestigationRead('scan_workshop_anomalies',{},wholeLine).deviceCodes,['IDF-01','RHF-01']);
  const noAlarms = investigationScope(input,{...overview,devices:[{...fan,permissions:['analysis.use']}]});
  assert.ok(noAlarms);
  assert.throws(()=>checkInvestigationRead('query_alarms',{deviceCode:'IDF-01'},noAlarms),/无该设备告警权限/);
});

function stream(response: ServerResponse, model: string, delta: Record<string, unknown>, finish: string) {
  const chunk = (body: unknown, finish_reason: string | null) => JSON.stringify({
    id:'chatcmpl-data-test',object:'chat.completion.chunk',created:1,model,choices:[{index:0,delta:body,finish_reason}],
  });
  response.writeHead(200,{'Content-Type':'text/event-stream'});
  response.end(`data: ${chunk({role:'assistant',...delta},null)}\n\ndata: ${chunk({},finish)}\n\ndata: [DONE]\n\n`);
}
const call = (name: string, args: Record<string,unknown>, index: number) =>
  ({index,id:'call_'+index,type:'function',function:{name,arguments:JSON.stringify(args)}});

test('Pi data worker chooses a follow-up read from the first tool result while simple lookup skips the model', async t => {
  const originalKey = process.env.THESIS_DELEGATION_KEY;
  process.env.THESIS_DELEGATION_KEY = Buffer.alloc(32,21).toString('base64url');
  t.after(()=>{
    if (originalKey === undefined) delete process.env.THESIS_DELEGATION_KEY;
    else process.env.THESIS_DELEGATION_KEY = originalKey;
  });
  const modelCalls: string[] = [];
  const dataReads: string[] = [];
  let denyHistory = false;
  let workerDown = false;
  let delegateFromCoordinator = false;
  let checkHandoff = false;
  let composeAnswer = false;
  let reviewedOrders = false;
  let manualReads = 0;
  let diagnosticsRead = false;
  let mainRounds = 0;
  let dataRounds = 0;
  const server = createServer(async (request,response)=>{
    const url = new URL(request.url ?? '/','http://local.invalid');
    const json = (data: unknown) => {
      response.setHeader('Content-Type','application/json');
      response.end(JSON.stringify({data}));
    };
    if (url.pathname === '/api/agent/delegate') {
      const [assertion] = String(request.headers['x-agent-delegation']).split('.');
      const {agentRole} = JSON.parse(Buffer.from(assertion,'base64url').toString());
      return json({token:agentRole});
    }
    if (url.pathname === '/api/agent/catalog') {
      assert.equal(request.headers.authorization,'Bearer coordinator');
      return json(checkHandoff ? {...overview,devices:[{...fan,permissions:[...fan.permissions!,'knowledge.read']},furnace]} : overview);
    }
    if (url.pathname === '/api/agent/overview') {
      assert.equal(request.headers.authorization,'Bearer data');
      return json(overview);
    }
    if (url.pathname.endsWith('/history')) {
      assert.equal(request.headers.authorization,'Bearer data');
      dataReads.push(url.pathname);
      assert.equal(url.searchParams.get('from'),delegateFromCoordinator ? '2026-11-08T06:00:00.000Z' : '2026-11-08T06:20:00.000Z');
      assert.equal(url.searchParams.get('to'),delegateFromCoordinator ? '2026-11-08T07:00:00.000Z' : '2026-11-08T06:40:00.000Z');
      if (denyHistory) {
        response.writeHead(403,{'Content-Type':'application/json'});
        return response.end(JSON.stringify({message:'DENY_POLICY'}));
      }
      return json([{time:'2026-11-08T06:30:00Z',values:{rpm:765.9},sampleMinutes:5}]);
    }
    if (url.pathname === '/api/agent/records/workorders') {
      assert.equal(request.headers.authorization,'Bearer coordinator');
      assert.equal(url.searchParams.get('deviceCode'),'IDF-01');
      return json([{id:'WO-1',deviceCode:'IDF-01',title:'风机巡检',status:'open'}]);
    }
    if (url.pathname.startsWith('/api/agent/knowledge')) {
      assert.ok(checkHandoff);
      assert.equal(request.headers.authorization,'Bearer maintenance');
      assert.equal(url.searchParams.get('devices'),'IDF-01');
      if (url.pathname.endsWith('-access')) return json({devices:{'IDF-01':{level:1}}});
      manualReads++;
      assert.equal(url.searchParams.get('focus'),'现场SOP');
      return json({lockedHighClearanceCount:0,chunks:fanManuals});
    }
    if (url.pathname === '/v1/chat/completions') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body);
      modelCalls.push(payload.model);
      const messages = JSON.stringify(payload.messages);
      if (checkHandoff && payload.tools.some((entry:{function:{name:string}})=>entry.function.name==='review_diagnostics')) {
        if (composeAnswer && !reviewedOrders) {
          reviewedOrders = true;
          return stream(response,payload.model,{tool_calls:[call('review_workorders',{},0)]},'tool_calls');
        }
        if (!diagnosticsRead) {
          if (composeAnswer) assert.match(messages,/\bopen\b/);
          diagnosticsRead = true;
          return stream(response,payload.model,{tool_calls:[call('review_diagnostics',{},0)]},'tool_calls');
        }
        assert.match(messages,/765\.9/);
        return stream(response,payload.model,{tool_calls:[call('search_knowledge',{focus:'现场SOP'},0)]},'tool_calls');
      }
      if (payload.model === 'fixture-data') {
        if (workerDown) {
          response.writeHead(429,{'Content-Type':'application/json'});
          return response.end(JSON.stringify({error:{message:'fixture service unavailable'}}));
        }
        const names = payload.tools.map((tool:{function:{name:string}})=>tool.function.name);
        assert.ok(names.includes('query_alarms') && names.includes('query_metric_history') && names.includes('compare_metrics'));
        assert.ok(!names.some((name:string)=>/propose|knowledge|records/.test(name)));
        assert.equal(payload.tool_choice === undefined || payload.tool_choice === 'auto',true);
        dataRounds++;
        if (dataRounds === 1) return stream(response,payload.model,{tool_calls:[
          call('query_metric_history',{deviceCode:'RHF-02',metric:'temperature'},0),
          call('query_alarms',{deviceCode:'IDF-01'},1),
        ]},'tool_calls');
        if (dataRounds === 2) {
          const messages = JSON.stringify(payload.messages);
          assert.match(messages,/ALM-001/);
          assert.match(messages,/未获授权|排查范围/);
          const metric = /ALM-001[\s\S]*rpm/.test(messages) ? 'rpm' : 'unseen_result';
          return stream(response,payload.model,{tool_calls:[
            call('query_metric_history',{deviceCode:'IDF-01',metric},0),
          ]},'tool_calls');
        }
        return stream(response,payload.model,{content:'伪造读数 999999 [E99]'},'stop');
      }
      if (delegateFromCoordinator) {
        mainRounds++;
        if (mainRounds === 1) return stream(response,payload.model,{tool_calls:[call('get_catalog',{},0)]},'tool_calls');
        if (mainRounds === 2) return stream(response,payload.model,{tool_calls:[call('investigate_data',{},1)]},'tool_calls');
      }
      assert.doesNotMatch(messages,/伪造读数|999999/);
      if (checkHandoff) {
        assert.equal(composeAnswer,false,'read-only composition should skip the coordinator model');
        mainRounds++;
        if (mainRounds===1) return stream(response,payload.model,{tool_calls:[
          call('query_platform_records',{kind:'workorders',deviceCode:'RHF-01'},0),
        ]},'tool_calls');
        if (mainRounds===2) {
          assert.match(messages,/WO-1/);
          return stream(response,payload.model,{tool_calls:[
            call('consult_maintenance',{deviceCodes:['IDF-01'],focus:'异常机理',evidenceIds:['E2','E3']},0),
          ]},'tool_calls');
        }
        assert.match(messages,/一号烟气引风机转速/);
        return stream(response,payload.model,{content:'风机告警 [E2]，已复核采样 [E3]。工单 WO-1 待处理 [E4]。查阅一号烟气引风机转速规程，核对运行记录 [E5]。'},'stop');
      }
      if (workerDown) return stream(response,payload.model,{content:'设备目录已核对 [E1]，本轮采样未能取得。'},'stop');
      if (denyHistory) {
        assert.doesNotMatch(messages,/765\.9/);
        return stream(response,payload.model,{content:'已查到风机告警 [E2]，采样未能取得。'},'stop');
      }
      assert.match(messages,/765\.9/);
      return stream(response,payload.model,{content:'已查到风机告警 [E2]，并核对了同一时段采样 [E3]。'},'stop');
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const model = {api_key:'local-test',base_url:origin+'/v1'};
  const config: Config = {
    postgres:{},port:0,industrialApiBaseUrl:origin+'/api',
    mainModel:{...model,model:'fixture-main'},workerModel:{...model,model:'fixture-data'},availableModels:[],
  };
  const store = {save:async ()=>{}} as TaskStore;
  const run = async (prompt: string) => {
    const current = task(prompt);
    await runTask(current,'Bearer fixture',config,store,new AbortController().signal);
    return current;
  };

  const simple = await run('查看 IDF-01 的工单');
  assert.match(simple.result,/WO-1/);
  assert.deepEqual(modelCalls,[]);

  const prompt = '先查 IDF-01 2026-11-08 14:20 到 14:40 的告警，再根据告警选择指标查采样。';
  const result = await run(prompt);
  assert.equal(result.status,'completed',result.error);
  assert.deepEqual(result.evidence.map(item=>[item.actor,item.tool]),[
    ['coordinator','get_catalog'],['data','query_alarms'],['data','query_metric_history'],
  ]);
  assert.deepEqual(dataReads,['/api/agent/devices/IDF-01/history']);
  assert.deepEqual(modelCalls,['fixture-data','fixture-data']);
  assert.match(result.result,/转速低于下限.*14:30.*E2/s);
  assert.match(result.result,/765\.9.*E3/s);
  const [,alarm,history] = result.evidence;
  assert.equal(stagedLookupSummary(task(prompt+'同时分析原因。'),alarm,[history]),undefined);
  assert.equal(stagedLookupSummary(task(prompt.replace('14:40','14:50')),alarm,[history]),undefined);
  for (const changed of [{metric:'current'},{deviceCode:'RHF-02'},{redacted:true},{coverage:undefined}]) {
    assert.equal(stagedLookupSummary(result,alarm,[{...history,data:{...history.data as object,...changed}}]),undefined);
  }

  denyHistory = true;
  dataRounds = 0;
  const denied = await run(prompt);
  assert.equal(denied.status,'completed',denied.error);
  assert.doesNotMatch(denied.result,/765\.9|999999|E99/);
  assert.deepEqual(denied.evidence.map(item=>item.tool),['get_catalog','query_alarms']);

  denyHistory = false;
  workerDown = true;
  const fallback = await run(prompt);
  assert.equal(fallback.status,'completed',fallback.error);
  assert.match(fallback.result,/本轮采样未能取得/);
  assert.deepEqual(fallback.evidence.map(item=>item.tool),['get_catalog']);

  workerDown = false;
  delegateFromCoordinator = true;
  dataRounds = 0;
  modelCalls.length = 0;
  const delegated = await run('查查 IDF-01 的异常有没有连贯的证据，给出排查依据。');
  assert.equal(delegated.status,'completed',delegated.error);
  assert.deepEqual(modelCalls,['fixture-main','fixture-main','fixture-data','fixture-data','fixture-data','fixture-main']);
  assert.deepEqual(delegated.evidence.map(item=>item.tool),['get_catalog','query_alarms','query_metric_history']);

  checkHandoff = true;
  delegateFromCoordinator = false;
  mainRounds = dataRounds = 0;
  const compoundPrompt = prompt+'查看 IDF-01 的工单，参考 IDF-01 规程说明怎么核查。只做查询。';
  const combined = await run(compoundPrompt+'另外给一条待验证的原因。');
  assert.equal(combined.status,'completed',combined.error);
  assert.equal(manualReads,1);
  assert.equal(diagnosticsRead,true);
  assert.match(combined.result,/WO-1 待处理/);
  assert.match(combined.result,/一号烟气引风机转速/);
  assert.deepEqual(combined.evidence.map(item=>item.tool),
    ['get_catalog','query_alarms','query_metric_history','query_platform_records','search_knowledge']);
  composeAnswer = true;
  diagnosticsRead = false;
  dataRounds = mainRounds = 0;
  const composed = await run(compoundPrompt);
  assert.equal(composed.status,'completed',composed.error);
  assert.equal(mainRounds,0);
  assert.equal(diagnosticsRead,true);
  assert.match(composed.result,/765\.9.*E3/s);
  assert.match(composed.result,/WO-1.*待处理/);
  assert.match(composed.result,/一号烟气引风机转速/);
  assert.equal(composed.proposals?.length ?? 0,0);
  assert.equal(stagedMaintenanceLookup(task(compoundPrompt))?.deviceCode,'IDF-01');
  for (const changed of [compoundPrompt.replace('查看 IDF-01','查看 RHF-02'),compoundPrompt+'然后建单。',
    compoundPrompt.replace('的工单','昨天的工单'),compoundPrompt.replace('说明怎么核查','说明怎么核查并派工')]) {
    assert.equal(stagedMaintenanceLookup(task(changed)),undefined);
  }
});

test('maintenance Pi reads status through coordinator, then chooses a manual, with no cross-device or write access', async t=>{
  const key=process.env.THESIS_DELEGATION_KEY;
  process.env.THESIS_DELEGATION_KEY=Buffer.alloc(32,23).toString('base64url');
  t.after(()=>{if (key) process.env.THESIS_DELEGATION_KEY=key; else delete process.env.THESIS_DELEGATION_KEY});
  let permissions=['analysis.use','workorder.read','knowledge.read'];
  let mode='normal', requests=0, orderReads=0;
  let controller=new AbortController();
  const topics:string[]=[];
  const server=createServer(async (request,response)=>{
    const url=new URL(request.url!,'http://local.invalid');
    const json=(data:unknown)=>{response.setHeader('Content-Type','application/json');response.end(JSON.stringify({data}))};
    if (url.pathname==='/api/agent/delegate') {
      const [assertion]=String(request.headers['x-agent-delegation']).split('.');
      return json({token:JSON.parse(Buffer.from(assertion,'base64url').toString()).agentRole});
    }
    if (url.pathname==='/api/agent/catalog') return json({...overview,devices:[{...fan,permissions},furnace],alerts:[]});
    if (url.pathname==='/api/agent/records/workorders') {
      orderReads++;
      assert.equal(request.headers.authorization,'Bearer coordinator');
      assert.equal(url.searchParams.get('deviceCode'),'IDF-01');
      if (mode==='revoke') controller.abort(new TaskAccessError());
      if (mode==='deny') {response.writeHead(403);return response.end('{}')}
      return json([{deviceCode:'IDF-01',id:'WO-1',status:'in_progress',title:'风机点检',summary:'非必要详情'},
        {deviceCode:'RHF-01',id:'WO-2',status:'open',title:'其他设备'}]);
    }
    if (url.pathname.startsWith('/api/agent/knowledge')) {
      assert.equal(request.headers.authorization,'Bearer maintenance');
      assert.equal(url.searchParams.get('devices'),'IDF-01');
      if (url.pathname.endsWith('-access')) return json({devices:{'IDF-01':{level:1}}});
      topics.push(url.searchParams.get('focus')!);
      return json({lockedHighClearanceCount:0,chunks:fanManuals});
    }
    if (url.pathname==='/v1/chat/completions') {
      let body='';
      for await (const chunk of request) body+=chunk;
      const payload=JSON.parse(body);
      assert.equal(payload.model,'worker');
      assert.deepEqual(payload.tools.map((x:any)=>x.function.name).sort(),['review_workorders','search_knowledge']);
      const messages=JSON.stringify(payload.messages);
      assert.doesNotMatch(messages,/其他设备|风机点检|非必要详情|WO-1/);
      requests++;
      if (mode==='down') {response.writeHead(429);return response.end('{}')}
      if (mode==='fabricated') return stream(response,payload.model,{content:'已建单 WO-777 [E99]'},'stop');
      if (requests===1) return stream(response,payload.model,{tool_calls:[call('review_workorders',{},0)]},'tool_calls');
      const focus=messages.includes('in_progress')?'联锁核查':'现场SOP';
      return stream(response,payload.model,{tool_calls:[call('search_knowledge',{focus},0)]},'tool_calls');
    }
    assert.fail('Unexpected request '+url.pathname);
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  const addr=server.address();
  assert.ok(addr && typeof addr!=='string');
  const origin='http://127.0.0.1:'+addr.port;
  const model={api_key:'test',base_url:origin+'/v1'};
  const config:Config={postgres:{},port:0,industrialApiBaseUrl:origin+'/api',mainModel:{...model,model:'main'},
    workerModel:{...model,model:'worker'},availableModels:[]};
  const run=async (scenario:string)=>{
    mode=scenario;requests=orderReads=topics.length=0;
    controller=new AbortController();
    const current=task('查看 IDF-01 最近工单，结合点检规程列出核查步骤，只做查询。');
    await runTask(current,'Bearer fixture',config,{save:async()=>{}} as TaskStore,controller.signal);
    assert.equal(current.proposals?.length??0,0);
    assert.doesNotMatch(JSON.stringify(current.evidence),/其他设备|非必要详情|核对风机记录/);
    assert.doesNotMatch(current.result,/其他设备|WO-2|WO-777|E99/);
    return current;
  };
  const complete=await run('normal');
  assert.equal(complete.status,'completed',complete.error);
  assert.match(complete.result,/WO-1.*处理中/);
  assert.match(complete.result,/一号烟气引风机转速.*E3/);
  assert.deepEqual(topics,['联锁核查']);
  assert.equal(requests,2);
  assert.equal(orderReads,1);
  for (const scenario of ['down','fabricated']) {
    const fallback=await run(scenario);
    assert.match(fallback.result,/WO-1.*处理中/);
    assert.deepEqual(topics,['现场SOP']);
    assert.equal(orderReads,1);
  }
  const denied=await run('deny');
  assert.doesNotMatch(denied.result,/暂无|WO-1/);
  assert.match(denied.result,/一号烟气引风机转速/);
  assert.equal(orderReads,1);
  const revoked=await run('revoke');
  assert.equal(revoked.status,'cancelled');
  assert.equal(revoked.result,'');
  assert.deepEqual(topics,[]);
  permissions=['analysis.use','knowledge.read'];
  assert.match((await run('no-orders')).result,/没有查看/);
  assert.equal(orderReads+requests,0);
  permissions=['analysis.use','workorder.read'];
  assert.match((await run('no-manual')).result,/无权查阅/);
  assert.equal(requests+topics.length,0);
});
