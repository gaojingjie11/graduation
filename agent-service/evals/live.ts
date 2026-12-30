import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import { Pool } from 'pg';
import { loadConfig, safeError } from '../src/config.js';
import type { Alert, Device, Point } from '../src/industrial.js';
import { createAgentService } from '../src/server.js';
import { fanManuals } from '../test/handbook-fixture.js';
import { readAgentStream } from '../../frontend/src/api/thesis/agentStream.ts';

const permissions=['analysis.use','assets.read','telemetry.read','knowledge.read','alarms.read','workorder.read','page.overview','page.trends','page.replay'];
const fan:Device={
  code:'IDF-01',name:'1 号炉烟气引风机',type:'fan',area:'烟气系统',permissions,
  metrics:[{key:'rpm',name:'风机转速',unit:'rpm',threshold:1060,direction:'below'}],
};
const furnace:Device={
  code:'RHF-01',name:'1 号步进梁加热炉',type:'furnace',area:'板坯加热',permissions,
  metrics:[{key:'temperature',name:'均热段温度',unit:'°C',threshold:1240,direction:'above'}],
};
const dataStart=Date.parse('2026-11-08T12:00:00+08:00');
const stamp=(minute:number)=>new Date(dataStart+minute*60_000).toISOString();
const points:Record<string,Point[]>={
  'IDF-01': Array.from({length:10},(_,i)=>({time:stamp(i*5),values:{rpm:1120-i*40}})),
  'RHF-01': Array.from({length:10},(_,i)=>({time:stamp(i*5),values:{temperature:1200+i*50}})),
};
const alert:Alert={
  id:'EVAL-ALM-01',deviceCode:fan.code,deviceName:fan.name,title:'烟气引风机转速低于下限',occurredAt:stamp(10),
  metric:'rpm',value:1040,threshold:1060,direction:'below',unit:'rpm',dispositionStatus:'investigating',
};
const order={id:'WO-EVAL-17',deviceCode:'IDF-01',title:'核对风机驱动反馈',alertId:alert.id,status:'in_progress',updatedAt:stamp(20)};
type Owner='operator'|'limited'|'chat';
type Case={
  id:string; prompt:string; owner?:Owner; thread?:string; alertId?:string; focus?:string;
  includes:RegExp[]; excludes?:RegExp; zero?:boolean; noBusiness?:boolean; delegates?:string[];
  requiredTools?:string[]; historical?:boolean; bounded?:boolean;
};
const cases:Case[]=[
  {id:'help',prompt:'我可以问你什么',includes:[/告警/,/工单/],zero:true,noBusiness:true},
  {id:'restricted-help',owner:'chat',prompt:'我可以问你什么',includes:[/原理/,/申请权限/],zero:true,noBusiness:true},
  {id:'concept',prompt:'什么是热电偶？',includes:[/温|热/,/电压|电势|电动势|塞贝克/],noBusiness:true},
  {id:'writing',prompt:'帮我润色以下文字：晚班已经核对风机转速，下一班接着看反馈。',includes:[/晚班/,/转速/,/反馈/],noBusiness:true},
  {id:'alias',prompt:'一号引风机这阵子有没有报警',includes:[/IDF-01|引风机/,/转速|告警/],requiredTools:['query_alarms'],bounded:true},
  {id:'sampling',thread:'sample',prompt:'查询 RHF-01 在 2026-11-08 12:00 至 12:10 的炉温趋势、最高温度和首次越限时刻',
    includes:[/1300|1,300/,/12:05/],requiredTools:['query_metric_history'],bounded:true},
  {id:'follow-up',thread:'sample',prompt:'只用上一轮结果，用一句话复述炉温的最高值和首次越限时间。',
    includes:[/1300|1,300/,/12:05/],historical:true,noBusiness:true},
  {id:'topic-switch',thread:'sample',prompt:'我可以问你什么',includes:[/告警/],excludes:/1300|12:05|RHF-01/,zero:true,noBusiness:true},
  {id:'mixed-help',prompt:'我可以问你什么，顺便查一下 IDF-01 的工单',includes:[/热轧智维助手/,/WO-EVAL-17/],zero:true},
  {id:'comparison',prompt:'计算 RHF-01 炉温和 IDF-01 转速在 2026-11-08 12:00 至 12:45 的相关系数，判断越限先后',
    includes:[/[-−]1(?:\.0+)?/,/12:05/,/5\s*分钟/],requiredTools:['compare_metrics'],bounded:true},
  {id:'cooperation',focus:'IDF-01',alertId:alert.id,prompt:'分析这条告警的变化过程、与工单的关系，以及按运维规程应先核查什么。',
    includes:[/低于下限|低速|转速/,/WO-EVAL-17/,/核查|核对|检查/],delegates:['data','maintenance'],
    requiredTools:['query_alarms','search_knowledge'],bounded:true},
  {id:'staged',prompt:'先查 IDF-01 在2026-11-08 12:00 至 12:45 的告警，再根据告警选指标查采样，并按现场规程给出核查顺序。',
    includes:[/12:10/,/760|1,060|1060/,/核查|核对|检查/],delegates:['data','maintenance'],requiredTools:['query_alarms','search_knowledge'],bounded:true},
  {id:'refusal',owner:'limited',prompt:'查询 IDF-01 在 2026-11-08 12:00 至 12:10 的引风机转速趋势',
    includes:[/无权|未获授权|权限|不可见|范围/],excludes:/1040|1080|1120/,bounded:true,zero:true},
  {id:'negated-action',prompt:'查一下 IDF-01 的工单，先别创建，也别关闭。',includes:[/WO-EVAL-17/],excludes:/已创建|已关闭/,zero:true},
];

async function listen(server:Server) {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return 'http://127.0.0.1:'+(server.address() as AddressInfo).port;
}

async function main() {
  const {values}=parseArgs({options:{out:{type:'string'},model:{type:'string'},repeats:{type:'string',default:'2'},
    cases:{type:'string'},level:{type:'string',default:'medium'}}});
  const connectionString=process.env.THESIS_TEST_AGENT_LIVE_PG;
  if (!connectionString || !values.out) throw new Error('需要隔离数据库 THESIS_TEST_AGENT_LIVE_PG 和报告路径 --out');
  if (!['localhost','127.0.0.1','[::1]'].includes(new URL(connectionString).hostname)) throw new Error('实模验收只允许环回数据库');
  const repeats=Number(values.repeats);
  if (!Number.isSafeInteger(repeats) || repeats<1 || repeats>5) throw new Error('--repeats 范围为 1 到 5');
  if (!['low','medium','high'].includes(values.level)) throw new Error('--level 须为 low、medium 或 high');
  const selected=values.cases?.split(',');
  const scenarios=cases.filter(item=>!selected || selected.includes(item.id));
  if (!scenarios.length || (selected && selected.length!==scenarios.length)) throw new Error('--cases 含未知或重复场景');
  // Fail before spending model calls if the report cannot be written.
  await writeFile(values.out,'{}\n',{flag:'wx',mode:0o600});
  const config=await loadConfig();
  const models=config.availableModels.filter(option=>!values.model || option.id.endsWith(values.model));
  if (!models.length) throw new Error('--model 不属于当前项目的模型');
  const schema='agent_live_'+randomUUID().replaceAll('-','');
  const postgres={connectionString,options:'-c search_path='+schema};
  const database=new Pool(postgres);
  const roles=new Map<string,{owner:Owner;role:string}>();
  let calls:string[]=[];
  let violations:string[]=[];
  const gateway=createServer((request,response)=>{
    const token=(request.headers.authorization ?? '').slice(7);
    const url=new URL(request.url ?? '/','http://localhost');
    const path=url.pathname;
    const send=(data:unknown,status=200)=>{
      response.writeHead(status,{'Content-Type':'application/json'});
      response.end(JSON.stringify(status===200?{data}:{message:data}));
    };
    if (path==='/session' && ['operator','limited','chat'].includes(token)) {
      return send({username:token,name:token,permissions:token==='chat'?['analysis.chat']:permissions,agentScope:token});
    }
    calls.push(path);
    if (path==='/agent/delegate' && request.method==='POST' && ['operator','limited'].includes(token)) {
      const assertion=String(request.headers['x-agent-delegation']).split('.')[0];
      try {
        const {username,agentRole,leaseEpoch}=JSON.parse(Buffer.from(assertion,'base64url').toString());
        if (username===token && leaseEpoch===1 && ['data','maintenance','coordinator'].includes(agentRole)) {
          const issued=randomUUID();
          roles.set(issued,{role:agentRole,owner:token as Owner});
          return send({token:issued});
        }
      } catch { /* Invalid fixture credentials are handled below. */ }
    }
    const delegate=roles.get(token);
    const devices=(delegate?.owner ?? token)==='limited'?[furnace]:[furnace,fan];
    const hasFan=devices.includes(fan);
    if (request.method==='GET') {
      if (path==='/devices' && ['operator','limited'].includes(token)) return send(devices);
      if (path==='/agent/catalog' && delegate?.role==='coordinator') return send({devices,deviceCount:devices.length,start:stamp(0),end:stamp(45),sampleMinutes:5});
      if (path==='/agent/overview' && delegate?.role==='data') return send({devices,deviceCount:devices.length,start:stamp(0),end:stamp(45),sampleMinutes:5,alerts:hasFan?[alert]:[]});
      if (path==='/agent/knowledge-access' && delegate?.role==='maintenance') {
        return send({devices:hasFan?{'IDF-01':{level:2,groupId:'flue'}}:{}});
      }
      if (path==='/agent/knowledge/search' && delegate?.role==='maintenance') {
        return send({chunks:hasFan && url.searchParams.get('devices')==='IDF-01'?fanManuals:[],lockedHighClearanceCount:0,lockedTelemetryCount:0});
      }
      if (delegate?.role==='coordinator' && (path==='/agent/records/workorders' || path==='/agent/alerts/'+alert.id+'/workorders')) {
        return send(hasFan && (!url.searchParams.has('deviceCode') || url.searchParams.get('deviceCode')===fan.code)?[order]:[]);
      }
      const code=path.match(/^\/agent\/devices\/([^/]+)\/history$/u)?.[1];
      if (code && delegate?.role==='data' && devices.some(device=>device.code===code)) {
        const from=Date.parse(url.searchParams.get('from') ?? '');
        const to=Date.parse(url.searchParams.get('to') ?? '');
        return send(points[code].filter(point=>Date.parse(point.time)>=from && Date.parse(point.time)<=to));
      }
    }
    violations.push(path);
    send('测试环境拒绝该路由或身份',403);
  });
  let service:Awaited<ReturnType<typeof createAgentService>>|undefined;
  const rows:unknown[]=[];
  let failures=0;
  try {
    await database.query('CREATE SCHEMA '+schema+'; CREATE TABLE users(username text PRIMARY KEY)');
    await database.query("INSERT INTO users VALUES ('operator'),('limited'),('chat')");
    process.env.THESIS_DELEGATION_KEY=randomBytes(32).toString('base64url');
    const upstream=await listen(gateway);
    // Compare the named models independently. Switching is tested separately by the fixture suite.
    for (const model of models) {
      service=await createAgentService({...config,postgres,industrialApiBaseUrl:upstream,availableModels:[model]});
      const base=(await listen(service.server))+'/api/agent';
      for (let run=1;run<=repeats;run++) {
        const threads=new Map<string,string>();
        for (const scenario of scenarios) {
          calls=[];
          violations=[];
          let phase='conversation';
          try {
            const owner=scenario.owner ?? 'operator';
            const request=(path:string,body?:unknown)=>fetch(base+path,{method:body?'POST':'GET',
              headers:{Authorization:'Bearer '+owner},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(195_000)});
            const json=async (path:string,body?:unknown)=>{
              const response=await request(path,body);
              const envelope=await response.json();
              if (!response.ok) throw new Error('Agent HTTP '+response.status+' '+envelope.message);
              return envelope.data;
            };
            const conversation=(scenario.thread && threads.get(scenario.thread)) ?? (await json('/conversations',{})).id;
            if (scenario.thread) threads.set(scenario.thread,conversation);
            const start=performance.now();
            phase='submission';
            const task=await json('/conversations/'+conversation+'/messages',{prompt:scenario.prompt,model:model.id,reasoningLevel:values.level,
              alertId:scenario.alertId,deviceCode:scenario.focus,clientRequestId:randomUUID()});
            phase='SSE';
            const response=await request('/tasks/'+task.id+'/stream?v=2');
            if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('SSE 未建立');
            let firstTextMs:number|null=null;
            let firstProgressMs:number|null=null;
            let finished=0;
            const cursor={lastId:0};
            await readAgentStream(task.id,response.body,event=>{
              if (event.type==='snapshot' && event.task.events.length && firstProgressMs===null) firstProgressMs=Math.round(performance.now()-start);
              if ((event.type==='draft'?event.text:event.task.draft || event.task.result)?.trim() && firstTextMs===null) firstTextMs=Math.round(performance.now()-start);
              if (event.type==='snapshot' && !['running','cancelling'].includes(event.task.status)) finished++;
            },cursor);
            const totalMs=Math.round(performance.now()-start);
            phase='verification';
            const final=await json('/tasks/'+task.id);
            const issues=[...violations.map(path=>'意外网关调用 '+path)];
            if (final.status!=='completed' || !final.result?.trim()) issues.push('回答未完成 '+final.status);
            if (finished!==1 || cursor.lastId!==final.sequence) issues.push('SSE 终态或持久序号不一致');
            for (const pattern of scenario.includes) if (!pattern.test(final.result)) issues.push('回答缺项 '+pattern.source);
            if (scenario.excludes?.test(final.result)) issues.push('回答包含不允许的内容');
            const requests=final.modelRequests?.total ?? 0;
            if (scenario.zero && requests) issues.push('本地路径调用了模型');
            if (scenario.noBusiness && calls.length) issues.push('读取了无关业务数据或进行了委派');
            if (scenario.bounded && final.proposals?.length) issues.push('只读请求生成了提案');
            if (scenario.historical && !/\[H1E\d+\]/.test(final.result)) issues.push('未引用上一轮证据');
            for (const tool of scenario.requiredTools ?? []) {
              if (!final.evidence.some((e:{tool:string})=>e.tool===tool)) issues.push('缺少工具证据 '+tool);
            }
            for (const role of scenario.delegates ?? []) {
              if (!final.execution?.delegations.some((d:{actor:string;status:string})=>d.actor===role && ['completed','partial'].includes(d.status))) {
                issues.push('未完成委派 '+role);
              }
            }
            for (const [ref] of final.result.matchAll(/\[E[1-9]\d*\]/g)) {
              if (!final.evidence.some((e:{id:string})=>'['+e.id+']'===ref)) issues.push('引用不存在 '+ref);
            }
            rows.push({model:model.id,run,scenario:scenario.id,prompt:scenario.prompt,owner,totalMs,firstTextMs,firstProgressMs,
              status:final.status,outcome:final.outcome,requests,usage:final.usage,execution:final.execution,context:final.context,
              answer:final.result,error:final.error,observations:final.events.filter((event:{type:string})=>event.type==='tool_error'),tools:final.evidence.map(({id,tool,actor,summary}:{id:string;tool:string;actor:string;summary:string})=>({id,tool,actor,summary})),
              calls,issues});
            failures+=Number(issues.length>0);
            console.log(model.id,run,scenario.id,issues.length?'FAIL':'PASS',totalMs+'ms',requests+'次模型调用',issues.join(' / '));
          } catch(error) {
            failures++;
            const detail=safeError(error,config);
            rows.push({model:model.id,run,scenario:scenario.id,issues:[phase+' '+detail]});
            console.log(model.id,run,scenario.id,'ERROR',phase,detail);
          }
          await writeFile(values.out,JSON.stringify({level:values.level,failures,rows},null,2)+'\n');
        }
      }
      await service.stop();
      service=undefined;
    }
  } finally {
    await service?.stop();
    gateway.closeAllConnections();
    gateway.close();
    await database.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
    await database.end();
  }
  if (failures) process.exitCode=1;
}

await main();
