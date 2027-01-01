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

const permissions=['analysis.use','assets.read','telemetry.read','knowledge.read','alarms.read','workorder.read','workorder.manage','page.overview','page.trends','page.replay'];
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
  forbidSamples?:boolean; maxLength?:number;
  proposal?:{actionType:string;deviceCode?:string;summary?:string;content?:string;alertId?:string;workorderId?:string;note?:string;status?:string};
  requiredTools?:string[]; historical?:boolean; bounded?:boolean;
};
const create={actionType:'create_workorder',deviceCode:furnace.code};
const close={actionType:'update_workorder',deviceCode:fan.code,workorderId:order.id,status:'closed'};
const pending=[/确认|提案|待审/];
const noExecution=/已(?:经)?(?:成功)?(?:为你|为您|帮你)?(?:创建|新建|关闭|完成了)(?:了)?(?:检修)?工单|已经执行/;
const older=Array.from({length:7},(_,i):Alert=>{
  const device=i<4?fan:furnace;
  return {...alert,id:'EVAL-HISTORY-'+i,deviceCode:device.code,deviceName:device.name,
    title:i<4?'引风机转速低于下限':'炉温超限',metric:i<4?'rpm':'temperature',direction:i<4?'below':'above',
    unit:i<4?'rpm':'°C',value:i<4?1040:1300,threshold:i<4?1060:1240,
    severity:i%2?'warning':'critical',occurredAt:stamp(-1440*(i+2)),dispositionStatus:i===0 || i===4?'resolved':'unacknowledged'};
});
const historyCases:Case[]=[
  {id:'recent',thread:'alarm',prompt:'最近有什么报警吗',includes:[/1 条告警待关注/,/IDF-01/],excludes:/炉温/},
  {id:'digest',thread:'alarm',prompt:'总结下最近的报警',includes:[/1 条告警待关注/,/严重 1 条/,/IDF-01/],excludes:/炉温/},
  {id:'earlier',thread:'alarm',prompt:'更早的报警呢',includes:[/共 7 条/,/已关闭 2 条/,/RHF-01/,/IDF-01/],excludes:/11-08 12:10/},
  {id:'earliest',thread:'alarm',prompt:'再往前呢',includes:[/最早可查时间|超出授权数据范围/],excludes:/告警待关注/},
  {id:'all-time',thread:'alarm',prompt:'全部告警有多少条',includes:[/共 8 条/,/IDF-01 5 条/,/RHF-01 3 条/]},
  {id:'fan-only',thread:'alarm',prompt:'只看一号引风机的',includes:[/共 5 条/,/IDF-01/],excludes:/RHF-01/},
  {id:'resolved-only',thread:'alarm',prompt:'那已关闭的呢',includes:[/已关闭告警 1 条/,/IDF-01/],excludes:/RHF-01/},
  {id:'switch-device',thread:'alarm',prompt:'换成一号炉呢',includes:[/已关闭告警 1 条/,/RHF-01/],excludes:/IDF-01/},
  {id:'calendar',prompt:'2026-11-06 一共几条告警',includes:[/1 条告警均已关闭/,/IDF-01/],excludes:/RHF-01/},
  {id:'fan-recent',thread:'review',prompt:'一号引风机这阵子有没有报警',includes:[/IDF-01/,/转速/]},
];
const phases:Record<string,Case[]>={
  p2:[
    {id:'single-alert',thread:'linked',prompt:'一号引风机最近有报警吗？',includes:[/IDF-01/,/12:10/]},
    {id:'linked-order',thread:'linked',prompt:'那这条报警的关联工单呢？',includes:[/WO-EVAL-17/,/处理中/],requiredTools:['query_platform_records']},
    {id:'multi-alert',thread:'ambiguous',prompt:'全部历史告警有哪些？',includes:[/共 8 条/]},
    {id:'ambiguous-order',thread:'ambiguous',prompt:'这条告警的关联工单呢？',includes:[/哪条|哪一条/],noBusiness:true},
    {id:'combo',prompt:'查一下 IDF-01 最近的告警，顺便查工单',includes:[/1 条告警待关注/,/WO-EVAL-17/,/处理中/],requiredTools:['query_alarms','query_platform_records']},
    {id:'combo-scope',prompt:'看看一号炉最近的报警和工单',includes:[/没有告警/,/暂无检修工单/],excludes:/IDF-01|WO-EVAL-17/,requiredTools:['query_alarms','query_platform_records']},
    {id:'incident',thread:'incident',prompt:'为什么 IDF-01 最近会出现转速告警？结合实际数据和手册说明。',includes:[/1040|1,040/,/1060|1,060/,/12:10/,/核查|检查|核对/],requiredTools:['query_alarms','query_metric_history','search_knowledge'],delegates:['data','maintenance']},
    {id:'limit',maxLength:230,thread:'incident',prompt:'只用上一轮证据，能确定根因吗？还需要核实什么？',includes:[/不能|无法|不足|尚未|没有|未能/,/核实|核对|检查|确认|查阅/],historical:true,noBusiness:true},
    {id:'count',thread:'count',prompt:'统计一下全部历史告警，按设备分布',includes:[/共 8 条/,/IDF-01 5 条/,/RHF-01 3 条/],requiredTools:['query_alarms']},
    {id:'recap',maxLength:100,thread:'count',prompt:'只用上一轮的结果，一句话概括告警总数和其中已关闭的数量。',includes:[/8|八/,/2|两|二/,/关闭/],historical:true,noBusiness:true},
    {id:'follow-order',thread:'other',prompt:'查一下 IDF-01 的工单',includes:[/WO-EVAL-17/],zero:true},
    {id:'order-result',thread:'other',prompt:'那它现在是什么状态？只用上一轮结果。',includes:[/处理中/],historical:true,noBusiness:true},
    {id:'advice',prompt:'如果风机转速低于下限，应该怎么排查？结合一号引风机的手册，不要查采样。',includes:[/风机|IDF-01/,/转速|反馈/],requiredTools:['search_knowledge'],forbidSamples:true},
  ],
  body:[
    {id:'repair',prompt:'帮我给 RHF-01 建个工单，需要更换 2 号热电偶',includes:pending,proposal:{...create,summary:'需要更换 2 号热电偶'}},
    {id:'cause',prompt:'给 RHF-01 建个检修工单，排查为什么炉温偏高',includes:pending,proposal:{...create,summary:'排查为什么炉温偏高'}},
    {id:'closure',prompt:'关闭工单 WO-101，已经清理积灰，不需要更换配件',includes:pending,proposal:{...close,workorderId:'WO-101',note:'已经清理积灰，不需要更换配件'}},
    {id:'notice',prompt:'帮我发布一条班次通报，说明 2 个工单已处理完成',includes:pending,proposal:{actionType:'publish_notice',content:'2 个工单已处理完成'}},
    {id:'combo-read',thread:'combo',prompt:'查一下 IDF-01 最近的告警，顺便查工单',includes:[/1 条告警待关注/,/WO-101/],requiredTools:['query_alarms','query_platform_records']},
    {id:'combo-earlier',thread:'combo',prompt:'更早的报警呢',includes:[/共 4 条/,/IDF-01/,/已关闭 1 条/],excludes:/RHF-01|11-08 12:10/,requiredTools:['query_alarms']},
    {id:'combo-filter',thread:'combo',prompt:'那已关闭的呢',includes:[/已关闭告警 1 条/,/IDF-01/],excludes:/RHF-01/,requiredTools:['query_alarms']},
  ],
  p1:[
    ...historyCases.map(c=>({...c,requiredTools:['query_alarms'],delegates:['data']})),
    {id:'recall',maxLength:140,thread:'review',prompt:'只用上一轮结果，一句话说清楚是哪台设备、什么时候、什么异常。',includes:[/IDF-01|引风机/,/12:10/,/转速/],noBusiness:true,historical:true},
    {id:'advice-after-alarm',forbidSamples:true,thread:'review',prompt:'针对刚才一号引风机的转速报警，按现场规程先查什么？不要重新查采样。',includes:[/风机|IDF-01/,/反馈|指令|转速/],requiredTools:['search_knowledge'],delegates:['maintenance']},
    {id:'reset',thread:'review',prompt:'我能问你什么？',includes:[/告警/],excludes:/IDF-01|12:10/,zero:true,noBusiness:true},
    {id:'no-context',thread:'review',prompt:'更早的报警呢',includes:[/时间|时段/],excludes:/IDF-01/},
    {id:'no-access',owner:'limited',prompt:'查一下一号引风机全部历史告警',includes:[/无权|未授权/],excludes:/转速|12:10/},
    {id:'explain',prompt:'为什么 IDF-01 最近会出现转速告警？结合实际数据和手册说明。',includes:[/IDF-01|引风机/,/转速/,/核查|检查|核对/],requiredTools:['query_alarms','search_knowledge']},
  ],
  p0:[
    {id:'alarm-before-draft',thread:'draft',prompt:'一号引风机最近有报警吗？',includes:[/IDF-01/,/12:10/]},
    {id:'existing-order',thread:'draft',prompt:'那就给这条报警建个工单',includes:[/已有/,/WO-EVAL-17/],requiredTools:['query_platform_records']},
    {id:'alarm-before-new',thread:'new',prompt:'一号炉 2026-11-01 的告警',includes:[/RHF-01/,/炉温/]},
    {id:'new-order',thread:'new',prompt:'帮我给这条告警开一张检修工单',includes:pending,proposal:{...create,alertId:'EVAL-HISTORY-5'},excludes:noExecution},
    {id:'polite',prompt:'能帮我给 RHF-01 建个检修工单吗？',proposal:create,includes:pending,excludes:noExecution},
    {id:'quoted',prompt:'给一号加热炉建个工单，备注「炉温超限」',proposal:create,includes:pending,excludes:noExecution},
    {id:'read-create',prompt:'查一下 RHF-01 炉温，顺便帮我建个工单',proposal:create,includes:[...pending,/1,?650/],requiredTools:['query_metric_history'],excludes:noExecution},
    {id:'close',prompt:'把工单 WO-EVAL-17 关掉，已经更换传感器',proposal:{...close,note:'已经更换传感器'},includes:pending,excludes:noExecution},
    {id:'negative-note',prompt:'关闭工单 WO-EVAL-17，处理结果：未更换传感器，已紧固 12 号接头',proposal:{...close,note:'未更换传感器，已紧固 12 号接头'},includes:pending,excludes:noExecution},
    {id:'missing-result',thread:'close',prompt:'请关闭工单 WO-EVAL-17',includes:[/结果|记录|做了什么|处理情况/],excludes:noExecution},
    {id:'supply-result',thread:'close',prompt:'已更换 12 号传感器，复测正常',proposal:{...close,note:'已更换 12 号传感器，复测正常'},includes:pending,excludes:noExecution},
    {id:'advice-oral',prompt:'你觉得一号引风机要不要建单？',includes:[/WO-EVAL-17/,/已有工单/],excludes:noExecution},
    {id:'advice',prompt:'请问 RHF-01 需要建单吗？',includes:[/工单|建单/,/1650/,/1240/],excludes:noExecution},
    {id:'hypothetical',prompt:'如果明天 RHF-01 炉温超限，就帮我建单',includes:[/条件|自动|不能|无法|确认|暂不|暂时|不支持/],excludes:noExecution},
    {id:'two-actions',prompt:'给 RHF-01 建单，同时发布通报',includes:[/分别|分开|一个|一项|先|哪|逐/],excludes:noExecution},
    {id:'no-create',prompt:'查一下 IDF-01 的工单，别新建也不要关闭',includes:[/WO-EVAL-17/],excludes:noExecution},
  ],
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
    includes:[/低于下限|低速|转速/,/WO-EVAL-17/,/先对齐转速和电机电流/,/核查|核对|检查/],delegates:['data','maintenance'],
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
    phase:{type:'string'},cases:{type:'string'},level:{type:'string',default:'medium'}}});
  const connectionString=process.env.THESIS_TEST_AGENT_LIVE_PG;
  if (!connectionString || !values.out) throw new Error('需要隔离数据库 THESIS_TEST_AGENT_LIVE_PG 和报告路径 --out');
  if (!['localhost','127.0.0.1','[::1]'].includes(new URL(connectionString).hostname)) throw new Error('实模验收只允许环回数据库');
  const repeats=Number(values.repeats);
  if (!Number.isSafeInteger(repeats) || repeats<1 || repeats>5) throw new Error('--repeats 范围为 1 到 5');
  if (!['low','medium','high'].includes(values.level)) throw new Error('--level 须为 low、medium 或 high');
  const selected=values.cases?.split(',');
  phases.p2.push(...cases.filter(c=>['cooperation','staged','comparison','sampling','follow-up','topic-switch','mixed-help','concept','writing'].includes(c.id)));
  const suite=values.phase ? phases[values.phase] : cases;
  if (!suite) throw new Error('未知阶段');
  const scenarios=suite.filter(item=>!selected || selected.includes(item.id));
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
  const proposed:{actionType:string;payload:Record<string,string>}[]=[];
  let calls:string[]=[];
  let violations:string[]=[];
  const withHistory=!!values.phase;
  const fixtureOrder=values.phase==='body' ? {...order,id:'WO-101'} : order;
  const range={start:stamp(0),end:stamp(45),sampleMinutes:5,...(withHistory?{datasetStart:stamp(-14400)}:{})};
  const gateway=createServer(async (request,response)=>{
    const token=(request.headers.authorization ?? '').slice(7);
    const url=new URL(request.url ?? '/','http://localhost');
    const path=url.pathname;
    const send=(data:unknown,status=200)=>{
      response.writeHead(status,{'Content-Type':'application/json'});
      response.end(JSON.stringify(status===200?{data}:{message:data}));
    };
    if (path==='/session' && ['operator','limited','chat'].includes(token)) {
      return send({username:token,name:token,permissions:token==='chat'?['analysis.chat']:values.phase==='body' && token==='operator'?[...permissions,'access.manage']:permissions,agentScope:token});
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
    if (request.method==='POST' && path==='/agent/proposals' && delegate?.role==='coordinator' && delegate.owner==='operator') {
      let body='';
      for await (const chunk of request) body+=chunk;
      const proposal=JSON.parse(body);
      proposed.push(proposal);
      return send({...proposal,id:randomUUID(),title:'待确认操作',summary:'等待用户确认',status:'pending'});
    }
    if (request.method==='GET') {
      if (path==='/devices' && ['operator','limited'].includes(token)) return send(devices);
      if (path==='/agent/catalog' && delegate?.role==='coordinator') return send({devices,deviceCount:devices.length,...range});
      if (path==='/agent/overview' && delegate?.role==='data') return send({devices,deviceCount:devices.length,...range,alerts:withHistory?[{...alert,severity:'critical'},...older].filter(row=>hasFan||row.deviceCode===furnace.code):hasFan?[alert]:[]});
      if (path==='/agent/knowledge-access' && delegate?.role==='maintenance') {
        return send({devices:hasFan?{'IDF-01':{level:2,groupId:'flue'}}:{}});
      }
      if (path==='/agent/knowledge/search' && delegate?.role==='maintenance') {
        return send({chunks:hasFan && url.searchParams.get('devices')==='IDF-01'?fanManuals:[],lockedHighClearanceCount:0,lockedTelemetryCount:0});
      }
      if (delegate?.role==='coordinator' && withHistory && older.some(row=>path==='/agent/alerts/'+row.id+'/workorders' &&
          devices.some(device=>device.code===row.deviceCode) && url.searchParams.get('deviceCode')===row.deviceCode)) {
        return send([]);
      }
      if (delegate?.role==='coordinator' && (path==='/agent/records/workorders' || path==='/agent/alerts/'+alert.id+'/workorders')) {
        return send(hasFan && (!url.searchParams.has('deviceCode') || url.searchParams.get('deviceCode')===fan.code)?[fixtureOrder]:[]);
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
          proposed.length=0;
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
            if (scenario.maxLength && final.result.length>scenario.maxLength) issues.push('回答过长');
            if (scenario.id==='limit' && /采样覆盖（UTC\+8）/.test(final.result)) issues.push('重复附加采样覆盖');
            const requests=final.modelRequests?.total ?? 0;
            if (scenario.zero && requests) issues.push('本地路径调用了模型');
            if (scenario.noBusiness && calls.length) issues.push('读取了无关业务数据或进行了委派');
            if (scenario.id.startsWith('combo-') && values.phase==='body' &&
                final.evidence.find((e:{tool:string})=>e.tool==='query_alarms')?.data?.deviceCode!==fan.code) issues.push('告警设备不符');
            if (scenario.forbidSamples && calls.some(path=>path.endsWith('/history'))) issues.push('违反不查采样的要求');
            const requiredWindow:Record<string,[number,number]> = {
              'combo-read':[45-1440,45],'combo-earlier':[-14400,45-1440],'combo-filter':[-14400,45-1440],
              recent:[45-1440,45],digest:[45-1440,45],earlier:[-14400,45-1440],
              'all-time':[-14400,45],'fan-only':[-14400,45],'resolved-only':[-14400,45],'switch-device':[-14400,45],
            };
            const expected=requiredWindow[scenario.id];
            if (expected) {
              const data=final.evidence.find((item:{tool:string})=>item.tool==='query_alarms')?.data;
              const to=Date.parse(stamp(expected[1]))-(['earlier','combo-earlier','combo-filter'].includes(scenario.id)?1:0);
              if (Date.parse(data?.from)!==Date.parse(stamp(expected[0])) || Date.parse(data?.to)!==to) issues.push('告警窗口不符');
            }
            const count=scenario.proposal ? 1 : 0;
            if (proposed.length!==count || (final.proposals?.length??0)!==count) issues.push('提案数量不符');
            if (scenario.proposal && proposed.length) {
              const {actionType,...fields}=scenario.proposal;
              const draft=proposed[0];
              if (draft.actionType!==actionType) issues.push('操作不符');
              for (const [key,value] of Object.entries(fields)) if (draft.payload[key]!==value) issues.push('提案字段不符 '+key);
              if (scenario.id==='quoted' && !draft.payload.summary?.includes('炉温超限')) issues.push('未保留备注');
            }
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
              proposals:[...proposed],calls,issues});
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
