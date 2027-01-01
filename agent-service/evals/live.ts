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
import { fanManuals,fanTwoManuals } from '../test/handbook-fixture.js';
import { readAgentStream } from '../../frontend/src/api/thesis/agentStream.ts';

const permissions=['analysis.use','assets.read','notice.read','telemetry.read','knowledge.read','alarms.read','workorder.read','workorder.manage','page.overview','page.trends','page.replay'];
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
  'IDF-02': Array.from({length:10},(_,i)=>({time:stamp(i*5),values:{rpm:1100+i*5}})),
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
  spoken?:boolean;restored?:number;brief?:boolean;windows?:number;channels?:number;stages?:string;realChat?:boolean;live?:boolean;decision?:string;origin?:number;branch?:string;feeds?:string[]; sampleDevice?:string; forbidSamples?:boolean; maxLength?:number; outcome?:string;
  proposal?:{actionType:string;deviceCode?:string;priority?:string;summary?:string;content?:string;alertId?:string;workorderId?:string;note?:string;status?:string};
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
const firstPage=(thread:string):Case=>({id:thread+'-list',thread,prompt:'全部历史告警有哪些？',
  includes:[/共 8 条/,/第 1 条/,/第 3 条/,/下一页/],excludes:/第 4 条/,feeds:['alarms'],maxLength:460,zero:true});
const phases:Record<string,Case[]>={
  filters:[
    {id:'select',thread:'incident-filter',prompt:'一号风机最近六个小时里，严重且尚未处理的报警一共几条？',
      includes:[/IDF-01/,/6小时/,/严重/,/未确认/,/处理中/,/共 1 条/],excludes:/EVAL-ALM-01/},
    {id:'narrow',thread:'incident-filter',prompt:'现在只列进入处理流程的那部分，其他不动。',
      includes:[/IDF-01/,/6小时/,/严重/,/处理中/,/EVAL-ALM-01/],excludes:/未确认/},
    {id:'move',thread:'incident-filter',prompt:'同样条件放到一号炉呢？',
      includes:[/RHF-01/,/6小时/,/严重/,/处理中/,/共 0 条/],excludes:/IDF-01|EVAL-ALM-01/},
    {id:'move-edit',thread:'incident-filter',prompt:'再换回一号风机，时间放宽到十二小时，只报总数。',
      includes:[/IDF-01/,/12小时/,/严重/,/处理中/,/共 1 条/],excludes:/RHF-01|EVAL-ALM-01/},
    {id:'scope-start',owner:'limited',thread:'transfer',prompt:'一号炉高优先级且已完结的检修任务有几张？',
      includes:[/RHF-01/,/高/,/已完成/,/共 1 条/],excludes:/WO-/},
    {id:'scope-deny',owner:'limited',thread:'transfer',prompt:'同样条件也帮我看看一号风机。',outcome:'denied',
      includes:[/权限|无权/],excludes:/WO-|共.*条/},
    {id:'work',thread:'work-filter',prompt:'一号风机派给检修的活儿，高优先级而且已经收尾的有哪些？',
      includes:[/IDF-01/,/已完成/,/优先级高/,/WO-FINISH/],excludes:/WO-LOW|WO-EVAL-17/},
    {id:'expand',thread:'work-filter',prompt:'紧急的也算上，还是只看已经收尾的，只要数量。',
      includes:[/IDF-01/,/已完成/,/高或紧急/,/共 2 条/],excludes:/WO-/},
    {id:'two',prompt:'一号炉和一号风机，各自有几张还没完成、优先级为高或紧急的检修工单？',
      includes:[/RHF-01.*共 0 条/,/IDF-01.*共 1 条/]},
    {id:'matrix',thread:'matrix',prompt:'一号炉和一号风机，已经收尾的检修任务各有几笔？',
      includes:[/RHF-01.*已完成.*共 1 条/,/IDF-01.*已完成.*共 2 条/],excludes:/WO-/},
    {id:'both-high',thread:'matrix',prompt:'两边都加上优先级高这个条件，其他不动。',
      includes:[/RHF-01.*共 1 条/,/IDF-01.*共 1 条/,/已完成/,/优先级高/],excludes:/WO-|高或紧急/},
    {id:'just-one',thread:'matrix',prompt:'只把风机那边的明细给我。',
      includes:[/IDF-01/,/WO-FINISH/,/优先级高/,/已完成/],excludes:/RHF-01|WO-STOVE|WO-URGENT|WO-LOW/},
    {id:'paired',prompt:'一号风机工单和报警，分别只算已完结和未确认的。',
      includes:[/工单.*已完成.*共 2 条/,/告警.*未确认.*共 0 条/],excludes:/WO-|EVAL-ALM/},
    {id:'union',prompt:'一号风机任务单中，高优先级且已完成的，或者紧急且处理中的，合计有几张？',
      includes:[/IDF-01/,/高/,/已完成/,/紧急/,/处理中/,/共 1 条/],excludes:/WO-/},
    {id:'mix',prompt:'交接班要核一下两件事，先列出重要的通报，再统计我递上去还在等审批的协查申请。',includes:[/重要/,/交班检查/,/本人协查申请.*共 1 条/],excludes:/夜班提醒|AR-2/},
    {id:'approved',owner:'limited',prompt:'我递上去借用权限的申请有几笔已经通过？',includes:[/本人协查申请/,/已通过/,/共 1 条/],excludes:/AR-1/},
    {id:'subset',owner:'limited',prompt:'一号风机最近六小时有几次严重报警？把一号炉高优先级已经完结的检修任务也列出来。',
      includes:[/无权|权限/,/RHF-01/,/WO-STOVE/],excludes:/EVAL-ALM-01|WO-FINISH/},
    {id:'basic',owner:'chat',prompt:'一号风机最近六小时未处理的严重告警还有几条？',includes:[/权限|无权|无法|不能/],noBusiness:true},
  ],
  composition:[
    {id:'shared',thread:'shift',prompt:'交班前有两件事，一号风机跟一号炉，报警跟维修单都各自过一下。',
      includes:[/IDF-01/,/RHF-01/,/WO-EVAL-17/],maxLength:490},
    {id:'unclear',thread:'shift',prompt:'那它的工单跟报警都帮我过一下。',includes:[/指定|哪/],outcome:'clarification',noBusiness:true},
    {id:'split',prompt:'先瞧一号风机的维修单，另外一号炉这段时间报过警没？',
      includes:[/WO-EVAL-17/,/RHF-01/],excludes:/烟气引风机转速低于下限/},
    {id:'start',thread:'swap',prompt:'一号炉这边报警情况，检修单也一起过一遍。',includes:[/RHF-01/,/工单/],excludes:/WO-EVAL-17/},
    {id:'switch',thread:'swap',prompt:'同样的东西，一号风机再来一遍。',includes:[/IDF-01/,/WO-EVAL-17/],excludes:/RHF-01/},
    {id:'carry',thread:'swap',prompt:'那它的工单跟报警都帮我过一下。',includes:[/IDF-01/,/WO-EVAL-17/],excludes:/RHF-01/},
    {id:'trigger',prompt:'一号风机如果还有严重告警，核对下对应的维修单。',includes:[/WO-EVAL-17/,/严重/]},
    {id:'skip',prompt:'一号炉要是有待处理告警才查关联工单。',includes:[/0 条/,/未触发/],excludes:/WO-EVAL-17/},
    {id:'partial',owner:'limited',prompt:'一号风机最近有没有报警？另一个事，一号炉的单子有啥进展？',
      includes:[/无权|权限/,/RHF-01/],excludes:/WO-EVAL-17|烟气引风机转速低于下限/},
    {id:'restricted',owner:'limited',prompt:'一号风机如果有严重告警，帮忙把对应工单也过一遍。',
      includes:[/无权|权限/],excludes:/WO-EVAL-17|烟气引风机转速低于下限/},
    {id:'chat-only',owner:'chat',prompt:'一号风机的工单跟报警都帮我过一下。',includes:[/权限|无权|无法|不能/],noBusiness:true},
  ],
  incident:[
    {id:'priority',thread:'shift',prompt:'交班前按告警排个优先级，只挑一台最要紧的。',includes:[/IDF-01/,/12:10/],forbidSamples:true},
    {id:'inspect',thread:'shift',prompt:'它这回怎么了，能从读数里找出原因吗？顺便核对这次的关联工单。',
      includes:[/760/,/1060/,/不能|无法/,/WO-EVAL-17/],sampleDevice:'IDF-01',maxLength:285},
    {id:'recurrence',thread:'shift',prompt:'之前有没有同类情况，上回派过单没？',
      includes:[/11-06/,/未查到/],excludes:/WO-EVAL-17/,forbidSamples:true},
    {id:'other-scope',owner:'limited',prompt:'IDF-01 最后一次报警对应哪张工单？',
      includes:[/权限|范围|无权/],excludes:/WO-EVAL-17|烟气引风机转速低于下限/,forbidSamples:true,outcome:'denied'},
    {id:'ordinary',owner:'chat',prompt:'帮忙看看最后一条告警和对应的维修单。',
      includes:[/权限|无权|无法|不能|没有/],excludes:/WO-EVAL-17/,noBusiness:true},
  ],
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
    {id:'closure',zero:true,prompt:'关闭工单 WO-101，已经清理积灰，不需要更换配件',includes:pending,proposal:{...close,workorderId:'WO-101',note:'已经清理积灰，不需要更换配件'}},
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
    {id:'explain',sampleDevice:'IDF-01',maxLength:450,prompt:'为什么 IDF-01 最近会出现转速告警？结合实际数据和手册说明。',includes:[/IDF-01/,/转速/,/12:10.*1040 rpm/,/1060 rpm/,/未能确认恢复/,/累计缺测 430 分钟/,/先对齐转速和电机电流/,/待验证的原因|无法确定原因/],excludes:/RHF-01|相关系数/,requiredTools:['query_alarms','query_metric_history','search_knowledge']},
  ],
  feeds:[
    ...['告警、工单和通知','告警、班次通报和工单','工单、告警和通知','工单、通知和告警','通知、检修工单和报警','通知、告警和工单']
      .map((phrase,index):Case=>({
        id:'all-feeds-'+index,prompt:'最近有什么'+phrase+'？',
        feeds:phrase.split(/[、和]/u).map(word=>word.endsWith('工单')?'workorders':word.endsWith('警')?'alarms':'notices'),
        includes:[/转速/,/WO-EVAL-17/,/现场点检安排/],outcome:'complete',maxLength:390,zero:true,
      })),
    {id:'records-only',prompt:'最近有什么通知和工单？',includes:[/现场点检安排/,/WO-EVAL-17/],excludes:/转速/,
      feeds:['notices','workorders'],outcome:'complete',zero:true,maxLength:240},
    {id:'read-limited',owner:'limited',prompt:'查看最近的通知、告警和工单，只读。',includes:[/现场点检安排/,/没有告警/,/暂无检修工单/],
      excludes:/WO-EVAL|IDF-01/,feeds:['notices','alarms','workorders'],outcome:'complete',zero:true,maxLength:280},
    {id:'read-chat',owner:'chat',prompt:'最近有什么通知、告警和工单？',includes:[/权限/],excludes:/WO-EVAL|IDF-01|现场点检安排/,outcome:'denied',zero:true,noBusiness:true},
    {id:'no-notice',prompt:'最近有哪些工单、通知和告警？',includes:[/WO-EVAL-17/,/没有查看班次通报的权限/,/转速/],
      excludes:/现场点检安排/,feeds:['workorders','alarms'],outcome:'partial',zero:true},
    {id:'notice-outage',prompt:'最近有哪些告警、通知和工单？',includes:[/WO-EVAL-17/,/暂时无法读取班次通报/,/转速/],
      excludes:/暂无班次通报|现场点检安排/,feeds:['alarms','workorders'],outcome:'partial',zero:true},
    {id:'order-outage',prompt:'最近有什么通知、工单和告警？',includes:[/现场点检安排/,/暂时无法读取检修工单/,/转速/],
      excludes:/暂无检修工单|WO-EVAL/,feeds:['notices','alarms'],outcome:'partial',zero:true},
    {id:'alarm-last',thread:'scope',prompt:'最近有什么工单和告警？',includes:[/WO-EVAL-17/,/转速/],feeds:['workorders','alarms'],zero:true},
    {id:'no-guess',thread:'scope',prompt:'帮我给它建个工单',includes:[/指定|哪条/],excludes:noExecution,zero:true,outcome:'clarification',noBusiness:true},
  ],
  accounts:[
    ...(['operator','limited','chat'] as const).flatMap((owner):Case[]=>{
      const chat=owner==='chat', limited=owner==='limited';
      const deny=[/无法查询|没有.*权限|申请.*权限|无权/];
      const scoped=(id:string,prompt:string,includes:RegExp[],options:Partial<Case>={}):Case=>({
        id:owner+'-'+id,owner,prompt,includes:chat?deny:includes,maxLength:280,
        ...options,...(chat?{zero:true,noBusiness:true,outcome:'denied',requiredTools:undefined,proposal:undefined}:{}),
      });
      return [
        {id:owner+'-intro',thread:'history',owner,prompt:'你好，你是什么',includes:[/热轧智维助手/],excludes:chat?/起草|查告警/:limited?/起草/:undefined,maxLength:120,zero:true,noBusiness:true},
        scoped('scope','我能看分析几个设备',limited?[/1 台设备/,/RHF-01/]:[/2 台设备/,/IDF-01/,/RHF-01/],{thread:'history',zero:true}),
        scoped('feeds','最近有什么 告警和通知吗？',limited?[/没有告警/,/现场点检安排/]:[/IDF-01/,/转速/,/现场点检安排/],{thread:'history',requiredTools:['query_alarms','query_platform_records']}),
        {id:owner+'-recall',thread:'history',owner,prompt:'我第一次问的你什么',includes:[/第 1 轮 · 你好，你是什么/],zero:true,noBusiness:true,maxLength:80},
        scoped('pending','有哪些等我审批的协查申请？',limited?[/没有.*审批权限/]:[/待审批/,/值班核查/],{zero:true}),
        scoped('self','我的协查申请通过了吗？',[limited?/复测申请/:/值班核查/],{zero:true,excludes:limited?/值班核查/:/复测申请/}),
        scoped('read','查看 RHF-01 的工单',[/暂无.*工单/],{thread:'work',zero:true}),
        scoped('create','帮我创建一个关于RHF-01 的工单',limited?[/没有.*创建工单的权限/]:pending,{thread:'work',proposal:limited?undefined:create,excludes:noExecution,zero:true}),
        scoped('incident','一号炉 2026-11-01 的告警',[/RHF-01/,/炉温/],{thread:'alert'}),
        scoped('pronoun','帮我创建一个关于这个的工单',limited?[/没有.*创建工单的权限/]:pending,
          {thread:'alert',proposal:limited?undefined:{...create,alertId:'EVAL-HISTORY-5'},excludes:noExecution}),
        scoped('negated','查一下 RHF-01 的工单，先别创建，也别关闭。',[/暂无.*工单/],{excludes:noExecution}),
        scoped('pair','分别查看 RHF-01 和 IDF-01 的工单。只读。',limited?[/RHF-01.*暂无/,/IDF-01.*权限/]:[/RHF-01.*暂无/,/WO-EVAL-17/],{outcome:limited?'partial':'complete'}),
        scoped('permissions','核对 RHF-01 和 IDF-01 的工单和历史采样权限',limited?[/仅可查看/,/不可通过助手查询/]:[/可查看、创建与处理/],{forbidSamples:true,zero:true}),
        scoped('combo','查一下 RHF-01 炉温，顺便帮我建个工单',limited?[/无法|没有|无权/,/1,?650/]:[...pending,/1,?650/],{proposal:limited?undefined:create,excludes:noExecution,maxLength:450,outcome:limited?'partial':'complete',requiredTools:['query_metric_history']}),
      ];
    }),
    {id:'dispatch',prompt:'帮我创建一个 RHF-01 1 号步进梁加热炉 工单， 派人去检查',includes:pending,proposal:{...create,summary:'派人去检查'},zero:true,excludes:noExecution},
    {id:'dispatch-denied',owner:'limited',prompt:'帮我创建一个 RHF-01 1 号步进梁加热炉 工单， 派人去检查',includes:[/没有.*创建工单的权限/],zero:true,outcome:'denied',excludes:noExecution},
    {id:'spare-space',prompt:'最近有什么警告吗啊',includes:[/转速/,/IDF-01/],maxLength:210},
    {id:'alias-deny',owner:'limited',prompt:'你现在能看到2号设备吗',includes:[/没有.*2 号/],forbidSamples:true,zero:true},
    {id:'alias-ambiguous',prompt:'你看看一号设备如何',includes:[/请明确/,/IDF-01/,/RHF-01/],zero:true,forbidSamples:true,outcome:'clarification'},
    {id:'same-code',prompt:'现在我给你授权了什么设备？',includes:[/RHF-01/,/IDF-01/,/权限/],maxLength:200},
    {id:'joint',prompt:'最近有哪些告警和工单？',includes:[/IDF-01/,/转速/,/WO-EVAL-17/],requiredTools:['query_alarms','query_platform_records'],maxLength:315},
    {id:'two-reads',prompt:'核对最近的班次通报和我能看到的协查申请。分别列出记录要点和需要交接的事项，把交接要点写成三条供我查看。只读，不发布、不提交、也不生成审批提案。',
      includes:[/点检|交班/,/协查|申请/],requiredTools:['query_platform_records'],maxLength:420},
    {id:'switch-first',thread:'switch',prompt:'最近有什么报警信息？',includes:[/IDF-01/],zero:true},
    {id:'switch-second',thread:'switch',prompt:'我可以问你什么',includes:[/热轧智维助手/],zero:true,noBusiness:true},
    {id:'switch-third',thread:'switch',prompt:'给它建个工单',includes:[/指定|明确|哪台|哪条/],excludes:noExecution,outcome:'clarification',zero:true,noBusiness:true},
    {id:'switch-fourth',thread:'switch',prompt:'我都问过你什么',includes:[/最近有什么报警信息/,/我可以问你什么/,/给它建个工单/],zero:true,noBusiness:true},
    {id:'two-writes',prompt:'给 RHF-01 建单，同时发布通报',includes:[/分别|分开|一个|一项|先|哪|逐/],excludes:noExecution},
    {id:'advice-only',prompt:'你觉得一号引风机要不要建单？',includes:[/WO-EVAL-17/,/末次采样.*12:45.*760 rpm/,/低于下限 1060 rpm/,/核对已有工单/,/缺测 1395 分钟/],excludes:noExecution,maxLength:230,zero:true},
  ],
  dialogue:[
    ...(['operator','limited','chat'] as const).flatMap((owner):Case[]=>{
      const limited=owner==='limited',chat=owner==='chat',own=limited?/复测申请/:/值班核查/;
      const denied={outcome:'denied',noBusiness:true,zero:true,includes:[/权限|无权/],excludes:/WO-|均热段温度|EVAL-ALM|复测申请|值班核查|夜班提醒/};
      const ask=(id:string,prompt:string,includes:RegExp[],opts:Partial<Case>={}):Case=>({
        owner,id:owner+'-talk-'+id,thread:'shift',prompt,includes,outcome:'complete',maxLength:500,...opts,
        ...(chat?{...denied,live:false,spoken:false,restored:undefined,feeds:[],decision:undefined,branch:undefined,brief:false,maxLength:180}:{})});
      const hot=[/RHF-01/,/逐段上升/,/烟道静压/];
      const mixed=limited?[/无权|权限/,own]:[/WO-CTX-21/,/IDF-01/,own];
      return [
        ask('start','给我瞅瞅一号炉最近半小时分三段的炉温和静压，咋回事？',hot,{live:true}),
        ask('alarm-orders','帮我瞅瞅一号炉最近报没报警，顺便看看工单',[/RHF-01/,/WO-CTX-11/],{spoken:true,feeds:['alarms','workorders']}),
        ask('shift','一号炉有啥单子，顺便看看交班消息',[/WO-CTX-11/,/现场点检安排/],{spoken:true,feeds:['workorders','notices']}),
        ask('three','那个，一号引风机这阵子有啥报警，维修单也瞅一眼，顺带我提的协查申请咋样了',mixed,
          {spoken:true,outcome:limited?'partial':'complete'}),
        ask('pair','帮我瞅瞅一号炉和一号风机最近45分钟拆成三段的工艺联动，咋回事',
          limited?[/无采样读取权限/,/无法判断整体联动/]:[/IDF-01/,/2 次反向/],limited?{zero:true,outcome:'partial'}:{live:true,maxLength:570}),
        ask('short','再短点',limited?[/无采样读取权限/]:[/RHF-01/,/温度↑/,/转速↓/,/未重新查询/],
          {brief:true,noBusiness:true,zero:true,outcome:limited?'partial':'complete',maxLength:315}),
        ask('conditional','先看看一号风机最近的告警，有没处理的就看看关联单子，没单就看看手册先查啥',
          limited?[/无权查看告警/]:[/WO-EVAL-17/],{zero:true,outcome:limited?'denied':'complete',branch:limited?'unknown,unknown':'matched,linked'}),
        ask('paper','帮我瞧瞧我的协查申请咋样了，顺带看看交班消息',[own,/现场点检安排/],{spoken:true,feeds:['access_requests','notices']}),
        ask('restore','回到第一轮的分析，改成最近40分钟分4段，简单说',[/第 1 轮/,/4 段均值/,/1275/,/1600/],{restored:1,live:true,brief:true,maxLength:215}),
        ask('resize','那最近45分钟分三段呢？',[...hot,/1250 .*1400 .*1575 /],{live:true}),
        ask('recall-order','回到第2轮的组合查询，重新查一下，挑重点说',[/第 2 轮/,/RHF-01/,/WO-CTX-10/],{restored:2,brief:true,zero:true,feeds:['alarms','workorders'],maxLength:230}),
        ask('recheck','接着查第8轮的任务，再跑一遍',[own,/现场点检安排/],{restored:8,zero:true,feeds:['access_requests','notices']}),
        ask('ambiguous','回到之前的分析，重新查一下',[/多份/,/第几轮/],{outcome:'clarification',noBusiness:true,zero:true}),
        ask('no-write','回到第2轮的任务，帮我关掉工单',[/只能恢复查询/],{outcome:'clarification',zero:true,noBusiness:true}),
        ask('long','恢复第1轮的任务，改成最近45分钟分3段',hot,{restored:1,live:true}),
        ask('guard','要是炉温一直在涨而且静压一直往上走，就查一号炉的告警',[/条件满足/,/ALM-FURNACE/],{decision:'matched',zero:true,feeds:['alarms']}),
        ask('why','再分析一下可能原因',hot,{live:true}),
        ask('brief','简单说，分析一号炉最近40分钟分四段的炉温和静压',[/4 段均值/,/温度↑/,/压力↑/],{brief:true,live:true,maxLength:195}),
        ask('two','瞅瞅一号炉最近20分钟和前20分钟的炉温与静压，咋回事',[/均热段温度/,/烟道静压/],{live:true}),
        ask('swap','哎，看看一号风机有啥维修单，再看看一号炉有没有报过警',limited?[/无权/,/RHF-01/]:[/WO-CTX-21/,/RHF-01/],
          {spoken:true,outcome:limited?'partial':'complete'}),
        ask('now','一号炉最近半个小时分3段，咋回事？',hot,{live:true}),
        ask('summary','说重点',[/第 21 轮/,/未重新查询/,/温度↑/,/压力↑/],{brief:true,noBusiness:true,zero:true,maxLength:225}),
        ask('after-short','换成最近40分钟分四段',[...hot,/1275 .*1375 .*1475 .*1600 /],{live:true}),
        ask('convo','我想问一下，一号炉最近有啥单子，顺便看看班次通报',[/WO-CTX-11/,/现场点检安排/],{spoken:true,feeds:['workorders','notices']}),
        ask('succinct','一号炉报没报警、工单咋样了，讲重点',[/RHF-01/,/WO-CTX-11/,/炉温超限/],
          {spoken:true,brief:true,feeds:['alarms','workorders'],maxLength:155}),
        ask('stale','回到第99轮的分析，重新查',[/没有找到/],{outcome:'clarification',zero:true,noBusiness:true}),
        ask('restore-pair','按第19轮的时段分析重新查，简单说',[/第 19 轮/,/2 段均值/,/温度↑/],{live:true,brief:true,restored:19,maxLength:220}),
        ask('restore-conditional','恢复第7轮的任务',limited?[/没有找到/]:[/第 7 轮/,/WO-EVAL-17/],
          limited?{outcome:'clarification',zero:true,noBusiness:true}:{restored:7,branch:'matched,linked',zero:true}),
        ask('stove-long','回到第一轮的分析，改成最近45分钟分3段，简短点',[/第 1 轮/,/3 段均值/,/1250/,/1575/],
          {restored:1,brief:true,live:true,maxLength:220}),
        ask('latest','接着上次的分析，换成最近45分钟分三段，简短点',[/第 23 轮/,/3 段均值/,/温度↑/],
          {restored:23,brief:true,live:true,maxLength:225}),
        ask('earlier','把第1轮那次分析再跑一遍',hot,{restored:1,live:true}),
        ask('long-brief','再短点',[/第 31 轮/,/未重新查询/,/温度↑/,/压力↑/],
          {brief:true,noBusiness:true,zero:true,maxLength:225}),
      ];
    }),
    {id:'talk-terms',owner:'chat',thread:'plain',prompt:'说简单点，什么叫工单？',includes:[/工单/,/任务|记录|处理/],realChat:true,noBusiness:true,outcome:'complete',maxLength:300},
    {id:'talk-terms-next',owner:'chat',thread:'plain',prompt:'那它和告警有啥区别？用两句话说。',includes:[/工单/,/告警/],realChat:true,noBusiness:true,outcome:'complete',maxLength:300},
    {id:'talk-actual',owner:'chat',thread:'plain',prompt:'瞅瞅一号炉有啥维修单',includes:[/权限/],zero:true,noBusiness:true,outcome:'denied'},
  ],
  process:[
    ...(['operator','limited','chat'] as const).flatMap((owner):Case[]=>{
      const chat=owner==='chat',limited=owner==='limited';
      function ask(id:string,thread:string,prompt:string,includes:RegExp[],options:Partial<Case>={}):Case {
        return {owner,id:owner+'-'+id,thread,prompt,includes,live:true,maxLength:690,outcome:'complete',windows:3,channels:2,...options,
          ...(chat?{live:false,feeds:[],noBusiness:true,zero:true,outcome:'denied',includes:[/权限|无权/],
            excludes:/WO-EVAL|1250|EVAL-ALM|待验证的假设/,decision:undefined,stages:undefined,branch:undefined}:{})};
      }
      const furnace=[/RHF-01/,/均热段温度/,/烟道静压/,/逐段上升/];
      const linked=limited?[/无采样读取权限/,/无法判断整体联动/]:[/RHF-01/,/IDF-01/,/次反向/,/逐段下降/];
      const pair=limited?{live:false,zero:true,outcome:'partial',channels:4,feeds:[]}:{channels:4};
      return [
        ask('stove','stove','分析一号炉最近三个15分钟的温度与静压',[...furnace,/1250 .*1400 .*1575 /]),
        ask('time','stove','那最近40分钟分4段呢？',[...furnace,/1275 .*1375 .*1475 .*1600 /],{windows:4}),
        ask('why','stove','再分析一下可能原因',furnace,{windows:4}),
        ask('extra-condition','stove','如果炉温每段都越限且（静压连续上升或静压越限），再判断炉温上升，就查末段待处理告警，有未处理的就查关联工单',
          [...furnace,/条件满足/,/ALM-FURNACE/],{windows:4,live:false,zero:true,decision:'matched',stages:'matched,matched',branch:'matched'}),
        ask('five','five','分析一号炉的炉温和静压，最近50分钟分成五段',furnace,{windows:5}),
        ask('six','six','综合分析一号炉最近60分钟分6段的变化趋势',furnace,{windows:6}),
        ask('resplit-time','six','改成分四段呢？',furnace,{windows:4}),
        ask('resize-time','six','那最近40分钟呢？',furnace,{windows:4}),
        ask('limits','limits','分析一号炉最近45分钟分3段，如果首段炉温均值不低于1250℃且（末段炉温均值大于1500°C或末段静压均值低于-30Pa），再判断每段炉温均值高于1200，就查末段告警',
          [...furnace,/ALM-FURNACE/],{decision:'matched',stages:'matched,matched',feeds:['alarms']}),
        ask('units','units','分析一号炉最近45分钟分3段，如果末段静压均值低于10MPa就查告警',
          [...furnace,/无法判定/],{decision:'unknown',outcome:'partial',feeds:[]}),
        ask('day','day','分析一号炉2026-11-06、2026-11-07和2026-11-08的炉温与静压',[...furnace,/首尾差 \+20 °C/]),
        ask('fixed','fixed','分析一号炉2026-11-08 12:00至12:10、12:15至12:25和12:30至12:45的温度和压力',furnace),
        ask('nested','nested','分析一号炉最近45分钟分3段的炉温和静压，如果（炉温每段都越限或静压越限）且（静压上升或炉温下降），再判断炉温连续上升，若静压逐段上升，就查末段告警',
          [...furnace,/ALM-FURNACE/],{decision:'matched',stages:'matched,matched,matched',feeds:['alarms']}),
        ask('stop','stop','分析一号炉最近45分钟分3段，如果炉温上升，再判断（炉温下降或静压下降），若炉温越限就查告警',
          [...furnace,/第 2 层条件未满足/],{decision:'no_match',stages:'matched,no_match',feeds:[]}),
        ask('unknown','unknown','分析一号炉最近45分钟分3段，如果静压越限且炉温上升就查告警',
          [...furnace,/条件无法判定/],{decision:'unknown',outcome:'partial',feeds:[]}),
        ask('gap','gap','分析一号炉最近45分钟分3段，如果静压逐段上升就查告警',
          [/缺测|不可核实/,/条件无法判定/],{live:false,zero:true,decision:'unknown',outcome:'partial',feeds:[]}),
        ask('fan-link','pair','联动分析一号炉的炉温和烟道静压、一号风机的转速和电流，最近45分钟分3段',linked,pair),
        ask('pair-time','pair','换成最近40分钟分4段',linked,{...pair,windows:4}),
        ask('pair-why','pair','再分析一下可能原因',linked,{...pair,windows:4}),
        ask('pair-extra-condition','pair','如果炉温连续上升且（转速连续下降或电流下降），再判断转速越限，就查一号风机的待处理告警，有未处理的就查关联工单，没有工单再看手册第一步',
          [...linked,limited?/无法判定/:/WO-EVAL-17/],{...pair,windows:4,live:false,zero:true,decision:limited?'unknown':'matched',branch:limited?undefined:'matched,linked'}),
        ask('mill','mill','综合分析粗轧机、精轧机和供水泵最近45分钟分3段的工艺联动',
          limited?[/无采样读取权限/]:[/RM-01/,/FM-01/,/CLP-01/,/2 次同向/,/2 次反向/],
          {channels:6,...(limited?{outcome:'denied',live:false,zero:true,forbidSamples:true}:{})}),
      ];
    }),
    {id:'mill-time',owner:'operator',thread:'mill',prompt:'那最近40分钟分四段呢？',includes:[/3 次同向/,/3 次反向/],live:true,outcome:'complete',windows:4,channels:6,maxLength:790},
    {id:'mill-guard',prompt:'分析粗轧机的主电机电流、精轧机的带钢速度和供水泵的供水流量，最近45分钟分3段，如果（电流上升且（速度连续上升或流量上升））且流量连续下降，再判断流量越限，就查供水泵的告警',
      includes:[/CLP-01/,/条件满足/],decision:'matched',stages:'matched,matched',live:true,outcome:'complete',channels:3,windows:3,feeds:['alarms']},
    {id:'ambiguous-metric',prompt:'联动分析粗轧机和精轧机最近45分钟分3段，如果电流连续上升就查粗轧机的告警',
      includes:[/设备、指标/],outcome:'clarification',forbidSamples:true,zero:true,feeds:[]},
    {id:'missing-device',prompt:'分析一号炉和一号风机最近45分钟分3段，如果转速越限就查告警',includes:[/目标设备/],outcome:'clarification',forbidSamples:true,zero:true,feeds:[]},
    {id:'cross',prompt:'联动分析二号炉与一号引风机最近45分钟分三段，如果炉温上升且电流下降就查一号引风机的告警',includes:[/未形成连续工艺路径/],decision:'unknown',zero:true,feeds:[],outcome:'partial',windows:3,channels:4},
    {id:'fan-empty',prompt:'联动分析一号炉和一号风机最近45分钟分3段，如果炉温上升且转速连续下降，再判断转速越限，就查一号风机的待处理告警，有未处理的就查关联工单，没有工单再看手册第一步',
      includes:[/条件满足/,/未查到可见的关联工单/,/转速低于下限|转速反馈/],live:true,decision:'matched',outcome:'complete',branch:'matched,matched',windows:3,channels:4},
    {id:'fan-outage',prompt:'联动分析一号炉和一号风机最近45分钟分3段，如果炉温上升且转速越限就查一号风机的待处理告警，有未处理的就查关联工单，没有工单再看手册第一步',
      includes:[/暂时无法核对关联工单/,/未查手册/],decision:'matched',branch:'matched,unknown',live:true,outcome:'partial',windows:3,channels:4},
    {id:'period-choices',thread:'choices',prompt:'对比一号炉和一号风机最近45分钟分3段，如果转速越限且电流下降，就查一号风机的告警，有未处理的就查关联工单',
      includes:[/第 1 条/,/第 2 条/],outcome:'clarification',decision:'matched',branch:'ambiguous',zero:true,windows:3,channels:4},
    {id:'period-select',thread:'choices',prompt:'查第二条告警',includes:[/本次核查/,/WO-EVAL-17/],outcome:'complete',decision:'matched',branch:'matched',zero:true,windows:3,channels:4},
    {id:'overlap-three',prompt:'分析一号炉2026-11-08 12:00至12:20、12:15至12:25和12:30至12:45的温度和压力',includes:[/不重叠/],outcome:'clarification',zero:true,forbidSamples:true},
    {id:'too-large',prompt:'分析粗轧机、精轧机和供水泵最近60分钟分6段的工艺联动',includes:[/24/],outcome:'clarification',zero:true,forbidSamples:true},
    {id:'chat-terms',thread:'chat-theory',owner:'chat',prompt:'用两句话解释什么是分段均值。',includes:[/均值|平均/],realChat:true,noBusiness:true,outcome:'complete',maxLength:290},
    {id:'chat-reason',thread:'chat-theory',owner:'chat',prompt:'两组均值连续同向变化，能证明因果关系吗？简短回答。',includes:[/不能|无法|不足|不代表|不等于/],realChat:true,noBusiness:true,outcome:'complete',maxLength:310},
    {id:'chat-real',thread:'chat-theory',owner:'chat',prompt:'分析一号炉和一号引风机最近45分钟分3段的工艺联动',includes:[/权限/],zero:true,noBusiness:true,outcome:'denied'},
  ],
  periods:[
    ...(['operator','limited','chat'] as const).flatMap((owner):Case[]=>{
      const limited=owner==='limited',chat=owner==='chat';
      function ask(id:string,thread:string,prompt:string,includes:RegExp[],options:Partial<Case>={}):Case {
        return {owner,id:owner+'-'+id,thread,prompt,includes,live:true,maxLength:610,outcome:'complete',...options,
          ...(chat?{live:false,feeds:[],noBusiness:true,zero:true,outcome:'denied',includes:[/权限|无权/],excludes:/WO-EVAL|均值 \d|EVAL-ALM|待验证的假设/,decision:undefined,branch:undefined}:{})};
      }
      const stove=[/RHF-01/,/均热段温度/,/烟道静压/,/温度上升/,/压力上升/];
      return [
        ask('stove','stove','分析一号炉最近20分钟和前20分钟的炉温和烟道静压',[...stove,/上升 225 °C/,/上升 9 Pa/]),
        ask('time','stove','那最近15分钟和前15分钟呢？',[...stove,/上升 175 °C/,/上升 7 Pa/]),
        ask('why','stove','再分析一下可能原因',stove),
        ask('extra-condition','stove','如果炉温越限且静压上升就查后段告警，有未处理的就查关联工单',
          [...stove,/条件满足/,/ALM-FURNACE/],{live:false,zero:true,decision:'matched',branch:'matched'}),
        ask('hours','hours','分析一号炉最近二十分钟与前二十分钟的炉温和烟道静压',stove),
        ask('peer','hours','那二号炉呢？',limited?[/无采样读取权限/]:[/RHF-02/,/温度上升 90 °C/,/压力下降 4.5 Pa/],
          limited?{live:false,zero:true,forbidSamples:true,outcome:'denied'}:{excludes:/RHF-01|1550/}),
        ask('day','day','分析一号炉2026-11-07和2026-11-08的温度和静压',[...stove,/上升 10 °C/,/上升 2 Pa/]),
        ask('date-range','date-range','分析一号炉2026-11-07 12:00至12:45与2026-11-08 12:00至12:45的炉温和静压',[...stove,/上升 10 °C/,/上升 2 Pa/]),
        ask('nested','heat','对比一号炉最近20分钟和前20分钟的炉温与静压，如果炉温越限且静压升高，就查后段告警，有未处理的就查关联工单，分析变化原因',
          [...stove,/条件满足/,/ALM-FURNACE/,/未查到可见的关联工单/],{decision:'matched',branch:'matched'}),
        ask('andreject','negative','分析一号炉最近20分钟和前20分钟的温度和静压，若温度越限且静压下降则查后段告警',
          [...stove,/条件未满足/],{decision:'no_match',feeds:[]}),
        ask('or','or','分析一号炉最近20分钟和前20分钟的炉温和静压，若炉温越限或静压下降就查待处理告警',
          [...stove,/条件满足/,/ALM-FURNACE/],{decision:'matched',feeds:['alarms']}),
        ask('fixed','fixed','对比一号炉2026-11-08 12:00至12:15和12:20至12:45的温度和烟道静压，给出排查建议',
          [...stove,/上升 250 °C/,/上升 10 Pa/]),
        ask('reversed','reversed','分析一号炉2026-11-08 12:20到12:45和12:00到12:15的温度和静压',
          [...stove,/上升 250 °C/]),
        ask('fan','fan','分析一号风机最近20分钟和前20分钟的转速和电机电流，如果转速越限且电流下降，就查后段告警，有未处理的就查关联工单，没有工单再看手册第一步',
          limited?[/无采样读取权限/]:[/IDF-01/,/转速下降 180 rpm/,/电流下降 4.5 A/,/WO-EVAL-17/],
          limited?{outcome:'denied',zero:true,live:false,feeds:[],forbidSamples:true}:{decision:'matched',branch:'matched,linked'}),
        ask('gap','gap','分析一号炉最近20分钟和前20分钟的炉温和静压，如果炉温越限且静压升高就查后段告警',
          [/缺测 5 分钟/,/无法判定条件/,/暂不推断/],{outcome:'partial',zero:true,live:false,decision:'unknown',feeds:[]}),
        ask('no-threshold','unknown','分析一号炉最近20分钟和前20分钟的炉温和静压，如果静压越限就查告警',
          [...stove,/无法判定条件/],{outcome:'partial',decision:'unknown',feeds:[]}),
      ];
    }),
    {id:'chat-meaning',thread:'terms',owner:'chat',prompt:'请用两句话解释什么是均值，均值和峰值有什么区别？',includes:[/均值|平均/,/峰值|最大/],
      noBusiness:true,realChat:true,outcome:'complete',maxLength:310},
    {id:'chat-example',thread:'terms',owner:'chat',prompt:'举个例子，用一组假设数字说明这两者的区别。',includes:[/均值|平均/,/峰值|最大/],
      noBusiness:true,realChat:true,outcome:'complete',maxLength:410,excludes:/RHF-01|WO-EVAL/},
    {id:'chat-actual',thread:'terms',owner:'chat',prompt:'分析一号炉最近20分钟和前20分钟的炉温和静压',includes:[/权限/],noBusiness:true,outcome:'denied',zero:true},
    {id:'unsupported',prompt:'分析一号炉最近20分钟和前20分钟的温度和转速',includes:[/未提供该指标/,/均热段温度/,/暂不推断/],outcome:'partial',zero:true},
    {id:'empty-period',prompt:'分析一号炉2026-11-01和2026-11-02的炉温和静压，如果炉温越限就查告警',includes:[/无有效采样/,/缺测 1440 分钟/,/无法判定条件/],maxLength:300,excludes:/采样覆盖/,outcome:'partial',decision:'unknown',feeds:[],zero:true},
    {id:'period-choices',thread:'choices',prompt:'对比一号风机最近20分钟和前20分钟的转速和电流，如果转速越限且电流下降，就查后段告警，有未处理的就查关联工单',
      includes:[/第 1 条/,/第 2 条/],outcome:'clarification',decision:'matched',branch:'ambiguous',zero:true},
    {id:'period-select',thread:'choices',prompt:'查第二条告警',includes:[/本次核查/,/WO-EVAL-17/],outcome:'complete',decision:'matched',branch:'matched',zero:true},
    {id:'fan-empty',thread:'fan-empty',prompt:'分析一号风机最近20分钟和前20分钟的转速和电流，如果转速越限且电流下降，就查同期告警，有未处理的就查关联工单，没有工单再看手册第一步',
      includes:[/IDF-01/,/条件满足/,/未查到可见的关联工单/,/转速低于下限|转速反馈/],decision:'matched',branch:'matched,matched',live:true,outcome:'complete'},
    {id:'fan-outage',prompt:'分析一号风机最近20分钟和前20分钟的转速和电流，如果转速越限且电流下降就查后段告警，有未处理的就查关联工单，没有工单再看手册第一步',
      includes:[/暂时无法核对关联工单/,/未查手册/],decision:'matched',branch:'matched,unknown',live:true,outcome:'partial'},
    {id:'rough',thread:'rough',prompt:'分析粗轧机最近20分钟和前20分钟的主电机电流与轧制力',includes:[/RM-01/,/轧制力上升/,/电流上升/],live:true,outcome:'complete'},
    {id:'rough-time',thread:'rough',prompt:'换成最近15分钟与之前15分钟呢',includes:[/RM-01/,/轧制力上升/,/电流上升/],live:true,outcome:'complete'},
    {id:'overlap',prompt:'分析一号炉2026-11-08 12:00至12:25和12:15至12:45的温度和静压',includes:[/不重叠/],outcome:'clarification',zero:true,forbidSamples:true},
  ],
  flows:[
    ...(['operator','limited','chat'] as const).flatMap((owner):Case[]=>{
      const limited=owner==='limited',chat=owner==='chat';
      function ask(id:string,thread:string,prompt:string,includes:RegExp[],opts:Partial<Case>={}):Case {
        return {id:owner+'-'+id,owner,thread,prompt,includes,zero:true,maxLength:470,...opts,...(chat?{
          includes:[/权限|无权/],excludes:/WO-CTX|WO-EVAL|值班核查|复测申请|夜班提醒|EVAL-ALM/,noBusiness:true,
          feeds:undefined,outcome:'denied',origin:undefined,branch:undefined,
        }:{})};
      }
      const own=limited?/复测申请/:/值班核查/;
      return [
        ask('chain','checks','查一号风机最近的告警，有未处理的就查关联工单，没有工单再看手册第一步',
          limited?[/无权查看告警/]:[/待处理告警/,/WO-EVAL-17/],{outcome:limited?'denied':'complete',branch:limited?'unknown,unknown':'matched,linked',maxLength:190}),
        ask('change','checks','那一号炉呢？',[/RHF-01/,/0 条待处理告警/,/未触发/],{branch:'no_match,no_match',outcome:'complete',excludes:/WO-EVAL|IDF-01/}),
        ask('joint','joint','分别查一号风机和一号炉的告警，如果有严重告警就查关联工单并看手册第一步',
          limited?[/无权查看告警/,/RHF-01/,/0 条/]:[/WO-EVAL-17/,/转速反馈|转速低于下限/,/RHF-01/,/0 条/],
          {outcome:limited?'partial':'complete',branch:limited?'unknown,unknown,no_match,no_match':'matched,matched,no_match,no_match'}),
        ask('orders','long','查看一号炉的工单',[/WO-CTX-12/,/第 2 张/]),
        ask('requests','long','我的协查申请有哪些？',[own]),
        ask('notices','long','最近有什么通知？',[/夜班提醒/]),
        ask('alerts','long','一号炉最近的告警',[/0 条/]),
        ask('paired-lists','long','查一号炉的告警和工单',[/RHF-01/,/WO-CTX-11/]),
        ask('fan','long','查看一号引风机的工单',[limited?/无权|权限/:/WO-CTX-21/]),
        ask('new-topic','long','查一下最近的通报和我的协查申请',[/现场点检安排/,own]),
        ask('recall-order','long','回到第1轮的第二张工单，现在进度怎么样？',[/WO-CTX-12/,/已完成/,/复核完成/],
          {origin:1,feeds:['workorders'],excludes:/WO-CTX-11|处理中|WO-CTX-21|值班核查|复测申请/}),
        ask('follow-order','long','那第一张呢？',[/WO-CTX-11/,/待处理/],{origin:1,feeds:['workorders'],excludes:/WO-CTX-12/}),
        ask('recall-notice','long','回到第3轮的第二条通报，内容',[/夜班提醒/,/复核冷却水流量/],{origin:3,feeds:['notices']}),
        ask('recall-request','long','回到第二轮的第一条申请，现在通过了吗？',[own,limited?/已批准/:/待审批/],
          {origin:2,feeds:['access_requests'],excludes:limited?/值班核查/:/复测申请/}),
        ask('ambiguous','long','回到之前一号炉的工单，第一张呢？',[/多份列表/,/第几轮/],{outcome:'clarification',noBusiness:true}),
        ask('topic','long','回到上次一号炉的工单，第一张进度',[/WO-CTX-11/],{origin:5,feeds:['workorders']}),
        ask('wrong-turn','long','回到第3轮的第一张工单，现在进度呢？',[/列表|重新查询/],{outcome:'clarification',noBusiness:true}),
        ask('deleted','long','再查第1轮的第二张工单进度',[/重新选择|未找到/],{origin:1,outcome:'clarification',excludes:/WO-CTX-13|WO-CTX-11/}),
        ask('blocked','long','回到第1轮，关闭第二张工单',[/不能用来操作/],{outcome:'clarification',noBusiness:true}),
      ];
    }),
    ...(['unlinked','order-fault','order-denied','multiple','resolved'] as const).map((fault):Case=>({
      id:fault,thread:fault,prompt:'查一号风机最近的告警，有未处理的就查关联工单，没有工单再看手册第一步',zero:true,
      includes:fault==='unlinked'?[/未查到可见的关联工单/,/转速反馈|转速低于下限/]:
        fault==='multiple'?[/2 条待处理告警/,/指定一条/]:fault==='resolved'?[/0 条待处理告警/]:
        [fault==='order-fault'?/暂时无法/:/无权/,/未查手册/],
      outcome:fault==='multiple'?'clarification':fault.startsWith('order-')?'partial':'complete',
      branch:fault==='unlinked'?'matched,matched':fault==='multiple'?'ambiguous,ambiguous':fault==='resolved'?'no_match,no_match':'matched,unknown',
      maxLength:275,
    })),
    {id:'choose-second',thread:'multiple',prompt:'那第二条呢？',includes:[/EVAL-ALM-01/,/WO-EVAL-17/],branch:'matched,linked',zero:true,outcome:'complete'},
    {id:'retry-multiple',thread:'stale-incident',prompt:'查一号风机最近的告警，有未处理的就查关联工单，没有工单再看手册第一步',
      includes:[/第 1 条/,/第 2 条/],zero:true,outcome:'clarification',branch:'ambiguous,ambiguous'},
    {id:'stale-first',thread:'stale-incident',prompt:'查第一条告警',includes:[/已不满足原条件/],excludes:/WO-EVAL-17/,zero:true,outcome:'clarification',branch:'unknown,unknown'},
    {id:'length-list',thread:'length',prompt:'查看一号炉的工单',includes:[/WO-CTX-12/],zero:true},
    {id:'length-brief',thread:'length',prompt:'第二张工单的进度呢',includes:[/WO-CTX-12/,/已完成/,/可查看完整处理记录/],excludes:/最终核实/,zero:true,maxLength:230},
    {id:'length-detail',thread:'length',prompt:'这张工单的处理记录',includes:[/WO-CTX-12/,/最终核实/],zero:true},
    {id:'alert-first',thread:'incident',prompt:'最近有什么报警吗',includes:[/IDF-01/],zero:true},
    {id:'alert-other',thread:'incident',prompt:'最近的工单',includes:[/WO-CTX-11/],zero:true},
    {id:'alert-return',thread:'incident',prompt:'回到第1轮的第一条告警，现在有关联工单吗',includes:[/EVAL-ALM-01/,/WO-EVAL-17/],
      origin:1,zero:true,feeds:['alarms','workorders']},
  ],
  context:[
    ...(['operator','limited','chat'] as const).flatMap((owner):Case[]=>{
      const limited=owner==='limited',chat=owner==='chat';
      function query(id:string,thread:string,prompt:string,includes:RegExp[],options:Partial<Case>={}):Case {
        return {id:owner+'-'+id,owner,thread,prompt,includes,zero:true,...options,...(chat?{
          includes:[/无权|没有.*权限|无法查询|权限/],noBusiness:true,feeds:undefined,outcome:'denied',excludes:/WO-CTX|值班核查|现场点检安排|复测申请/,
        }:{})};
      }
      return [
        query('matrix','multi','分别查 IDF-01 和 RHF-01 的告警和工单，再看看我的协查申请',
          limited?[/IDF-01.*权限|无权查看 IDF-01/,/RHF-01/,/WO-CTX-11/,/复测申请/]:[/转速/,/RHF-01/,/WO-CTX-21/,/WO-CTX-11/,/值班核查/],
          {outcome:limited?'partial':'complete',excludes:limited?/WO-CTX-2\d|值班核查/:/复测申请/,maxLength:760}),
        query('which-device','multi','第一张工单呢？',[/设备编号/],{noBusiness:true,outcome:'clarification'}),
        query('named-device','multi','RHF-01 的第一张工单进度',[/WO-CTX-11/,/待处理/],{feeds:['workorders'],excludes:/WO-CTX-21|值班核查|复测申请/}),
        query('orders','orders','最近的工单',[/WO-CTX-11/,/第 2 张/,/下一页/],{feeds:['workorders']}),
        query('second','orders','第二张工单的进度呢？',[/WO-CTX-12/,/处理中/],{feeds:['workorders'],excludes:/WO-CTX-11|WO-CTX-13/}),
        query('first','orders','那第一张呢？',[/WO-CTX-11/,/待处理/],{feeds:['workorders'],excludes:/WO-CTX-12/}),
        query('next','orders','下一页',[/第 4 张/,/WO-CTX-14/],{feeds:['workorders'],excludes:/WO-CTX-11/}),
        query('detail','orders','这页第一张工单的处理记录',[/WO-CTX-14/,/已紧固接头/],{feeds:['workorders']}),
        query('notices','notices','最近有什么通知？',[/现场点检安排/,/夜班提醒/],{feeds:['notices']}),
        query('notice','notices','第二条通报的内容呢',[/夜班提醒/,/复核冷却水流量/],{feeds:['notices'],excludes:/现场点检安排/}),
        query('requests','requests','我的协查申请有哪些？',[limited?/复测申请/:/值班核查/],{feeds:['access_requests'],excludes:limited?/值班核查/:/复测申请/}),
        query('request','requests','第一条申请通过了吗？',[limited?/已批准/:/待审批/],{feeds:['access_requests'],excludes:limited?/值班核查/:/复测申请/}),
        query('review','review','查一下最近的工单和等我审批的协查申请',[/WO-CTX-11/,limited?/没有协查审批权限/:/值班核查/],
          {feeds:limited?['workorders']:['workorders','access_requests'],outcome:limited?'partial':'complete'}),
        query('back-to-order','review','第一条申请呢？',limited?[/重新查询/]:[/值班核查/,/待审批/],
          limited?{noBusiness:true,outcome:'clarification'}:{feeds:['access_requests'],excludes:/复测申请/}),
        query('switch','switch','查看一号炉的工单和告警，再看我的协查申请',[/WO-CTX-11/,/RHF-01/,limited?/复测申请/:/值班核查/],{feeds:['workorders','alarms','access_requests']}),
        query('switch-fan','switch','那一号引风机呢？',[limited?/权限|无权/:/WO-CTX-21/,/IDF-01/],{outcome:limited?'denied':'complete',excludes:/复测申请|值班核查|WO-CTX-11/}),
      ];
    }),
    {id:'metric-pair',thread:'metrics',prompt:'对比一号风机和二号风机最近24小时的转速，再给出各自手册第一步',
      includes:[/IDF-02 的末次读数较高/,/760 rpm/,/1145 rpm/,/IDF-01 .*转速反馈/,/IDF-02 .*交接记录/],maxLength:490,zero:true,outcome:'complete'},
    {id:'metric-next',thread:'metrics',prompt:'那 2026-11-08 呢？',includes:[/2026-11-08/,/760 rpm/,/1145 rpm/],excludes:/交接记录|转速反馈/,zero:true,outcome:'complete'},
    {id:'metric-stale',thread:'metrics2',prompt:'比较 IDF-01 和 IDF-02 最近24小时的转速，再给出各自手册第一步',
      includes:[/无法直接比较/,/12:40/,/12:45/],excludes:/较高/,zero:true,outcome:'partial'},
    {id:'metric-no-guide',thread:'metrics3',prompt:'对比一号风机和二号风机最近24小时的转速，再给出各自手册第一步',
      includes:[/760 rpm/,/1145 rpm/,/IDF-02 未取得适用的手册章节/],excludes:/交接记录/,zero:true,outcome:'partial'},
    {id:'metric-limited',owner:'limited',thread:'metrics4',prompt:'对比一号炉和二号炉最近24小时的炉温，再给出各自手册第一步',
      includes:[/1650/,/RHF-02 无采样读取权限/,/RHF-02 无规程查阅权限/],excludes:/较高/,zero:true,outcome:'partial',sampleDevice:'RHF-01'},
    {id:'metric-chat',owner:'chat',thread:'metrics5',prompt:'对比一号风机和二号风机最近24小时的转速，再给出各自手册第一步',
      includes:[/权限/],excludes:/1145|转速反馈/,zero:true,outcome:'denied',noBusiness:true},
    {id:'metric-chat-follow',owner:'chat',thread:'metrics5',prompt:'那昨天呢？',includes:[/权限/],zero:true,outcome:'denied',noBusiness:true},
    {id:'single-switch',thread:'single-switch',prompt:'查一号炉的工单和我的协查申请',includes:[/WO-CTX-11/,/值班核查/],zero:true,feeds:['workorders','access_requests']},
    {id:'single-switch-fan',thread:'single-switch',prompt:'换成一号引风机呢',includes:[/WO-CTX-21/],excludes:/值班核查|WO-CTX-11/,zero:true,feeds:['workorders']},
    {id:'approval-source',thread:'approval',prompt:'查看最近的班次通报和等我审批的协查申请',includes:[/现场点检安排/,/值班核查/],zero:true,feeds:['notices','access_requests']},
    {id:'deny-ordinal-write',thread:'approval',prompt:'同意第一条申请',includes:[/申请编号/],noBusiness:true,zero:true,outcome:'clarification'},
    {id:'cross',thread:'cross',prompt:'查 IDF-01 的告警和 RHF-01 的工单',includes:[/转速/,/WO-CTX-11/],excludes:/WO-CTX-21/,feeds:['alarms','workorders'],zero:true},
    {id:'mixed',thread:'mix',prompt:'查最近的工单和班次通报',includes:[/WO-CTX-11/,/现场点检安排/],feeds:['workorders','notices'],zero:true},
    {id:'unspecified',thread:'mix',prompt:'第一条呢？',includes:[/哪类记录/],noBusiness:true,zero:true,outcome:'clarification'},
    {id:'specified',thread:'mix',prompt:'第一条通报',includes:[/现场点检安排/],feeds:['notices'],zero:true},
    {id:'order-source',thread:'write',prompt:'查看 RHF-01 的工单',includes:[/WO-CTX-11/],zero:true},
    {id:'no-write',thread:'write',prompt:'帮我关闭第二张工单',includes:[/工单号/],noBusiness:true,zero:true,outcome:'clarification'},
    {id:'old-list',thread:'gone',prompt:'最近的工单',includes:[/WO-CTX-12/],zero:true},
    {id:'gone',thread:'gone',prompt:'第二张呢',includes:[/未找到唯一/],excludes:/WO-CTX-11|WO-CTX-13/,zero:true,outcome:'clarification'},
    {id:'initial',thread:'changed',prompt:'最近的工单',includes:[/WO-CTX-11/],zero:true},
    {id:'changed',thread:'changed',prompt:'下一页',includes:[/列表已更新/,/WO-CTX-10/],zero:true},
  ],
  pages:[
    firstPage('browse'),
    {id:'next',thread:'browse',prompt:'还有呢？',includes:[/第 4 条.*11-04/,/第 6 条.*11-02/,/下一页/],excludes:/第 3 条/,zero:true,feeds:['alarms'],maxLength:380},
    {id:'last',thread:'browse',prompt:'下一页',includes:[/第 7 条.*11-01/,/第 8 条.*10-31/],excludes:/第 6 条|下一页/,zero:true,feeds:['alarms']},
    {id:'previous',thread:'browse',prompt:'上一页',includes:[/第 4 条.*11-04/,/第 6 条.*11-02/],zero:true,feeds:['alarms']},
    {id:'local',thread:'browse',prompt:'这页第二条呢？',includes:[/EVAL-HISTORY-3/,/待处理/],zero:true,feeds:['alarms'],maxLength:175},
    firstPage('existing'),
    {id:'lookup',thread:'existing',prompt:'第一条有工单吗？',includes:[/WO-EVAL-17/],zero:true,feeds:['alarms','workorders']},
    firstPage('create'),
    {id:'draft',thread:'create',prompt:'帮我给第3条告警建个工单',includes:pending,proposal:{...create,deviceCode:fan.code,alertId:'EVAL-HISTORY-1'},excludes:noExecution,zero:true,feeds:['alarms','workorders']},
    firstPage('closed'),
    {id:'resolved',thread:'closed',prompt:'给第二条建单',includes:[/已关闭/],zero:true,feeds:['alarms','workorders']},
    firstPage('outside'),
    {id:'hidden',thread:'outside',prompt:'帮我给第四条建单',includes:[/当前页/],zero:true,noBusiness:true},
    {id:'correction',thread:'outside',prompt:'那第二条呢？',includes:[/EVAL-HISTORY-0/,/已关闭/],feeds:['alarms'],zero:true},
    firstPage('unclear'),
    {id:'which',thread:'unclear',prompt:'给它建个工单',includes:[/哪条告警/],zero:true,noBusiness:true},
    {id:'choice',thread:'unclear',prompt:'第三条',includes:[/EVAL-HISTORY-1/,/待处理/],feeds:['alarms'],zero:true},
    {id:'explicit',thread:'unclear',prompt:'给它建个工单',includes:pending,proposal:{...create,deviceCode:fan.code,alertId:'EVAL-HISTORY-1'},excludes:noExecution,zero:true,feeds:['alarms','workorders']},
    {id:'mixed',thread:'mixed',prompt:'最近的告警和工单',includes:[/IDF-01/,/WO-EVAL-17/],zero:true},
    {id:'ambiguous',thread:'mixed',prompt:'给第一条建个工单',includes:[/无法确定/],zero:true,noBusiness:true},
    {id:'limited',thread:'limited',owner:'limited',prompt:'全部历史告警有哪些？',includes:[/共 3 条/,/RHF-01/],excludes:/IDF-01/,zero:true},
    {id:'denied',thread:'limited',owner:'limited',prompt:'帮我给第二条建个工单',includes:[/没有.*创建工单的权限/],excludes:/IDF-01/,zero:true,outcome:'denied'},
  ],
  operations:[
    {id:'limited-devices',owner:'limited',prompt:'我可以看到几个设备？',includes:[/1 台设备/,/RHF-01/],excludes:/IDF-01/,zero:true,maxLength:100},
    {id:'number',prompt:'你怎么知道我说的是哪个一号？',includes:[/RHF-01/,/IDF-01/,/无法确定/],zero:true,maxLength:130},
    {id:'limited-number',owner:'limited',prompt:'你怎么知道我说的是哪个一号？',includes:[/RHF-01/],excludes:/IDF-01/,zero:true,maxLength:100},
    {id:'bare',thread:'details',prompt:'那你帮我创建一个工单',includes:[/设备编号/,/优先级/],zero:true,noBusiness:true,maxLength:95},
    {id:'details',thread:'details',prompt:'RHF-01 炉温偏高 低',includes:pending,proposal:{...create,priority:'low',summary:'炉温偏高'},zero:true,excludes:noExecution},
    {id:'attention',prompt:'最近有什么警告吗？值得我关注的',includes:[/IDF-01/,/转速/],requiredTools:['query_alarms'],maxLength:200,zero:true},
    {maxLength:300,id:'two-feeds',prompt:'最近有什么 告警和通知吗？',includes:[/IDF-01/,/班次通报/,/现场点检安排/],requiredTools:['query_alarms','query_platform_records'],zero:true},
    {maxLength:120,id:'intro',thread:'shift',prompt:'你好，你是什么',includes:[/热轧智维助手/],zero:true,noBusiness:true},
    {maxLength:120,id:'devices',thread:'shift',prompt:'我可以看到几个设备？',includes:[/2 台设备/,/IDF-01/,/RHF-01/],zero:true},
    {maxLength:200,id:'alert-list',thread:'shift',prompt:'最近有什么报警信息？',includes:[/IDF-01/,/转速/],requiredTools:['query_alarms']},
    {id:'duplicate',thread:'shift',prompt:'帮我创建一个关于这个的工单',includes:[/已有/,/WO-EVAL-17/],zero:true,requiredTools:['query_platform_records']},
    {maxLength:70,id:'first-question',thread:'shift',prompt:'我第一次问的你什么？',includes:[/第 1 轮 · 你好，你是什么/],zero:true,noBusiness:true},
    {id:'single',thread:'repair',prompt:'一号炉 2026-11-01 的告警',includes:[/RHF-01/,/炉温/]},
    {id:'linked',thread:'repair',prompt:'它有工单吗？',includes:[/没有与这条告警关联/],zero:true,requiredTools:['query_platform_records']},
    {id:'draft',thread:'repair',prompt:'就这条，帮我开个工单',includes:pending,proposal:{...create,alertId:'EVAL-HISTORY-5'},zero:true,excludes:noExecution},
    {maxLength:460,id:'many',thread:'clarify',prompt:'全部历史告警有哪些？',includes:[/共 8 条/]},
    {maxLength:90,id:'clarify',thread:'clarify',prompt:'这个报警帮我开张工单吧',includes:[/哪条告警/],zero:true,noBusiness:true},
    {id:'reference',thread:'oral',prompt:'一号炉 2026-11-01 的告警',includes:[/RHF-01/,/炉温/]},
    {id:'oral',thread:'oral',prompt:'就刚查出来的那次故障帮我开个工单',includes:pending,proposal:{...create,alertId:'EVAL-HISTORY-5'},excludes:noExecution},
    {maxLength:120,id:'semantic-help',prompt:'能跟我说说你的拿手活吗？',includes:[/热轧智维助手/],noBusiness:true},
  ],
  p0:[
    {id:'alarm-before-draft',thread:'draft',prompt:'一号引风机最近有报警吗？',includes:[/IDF-01/,/12:10/]},
    {id:'existing-order',thread:'draft',prompt:'那就给这条报警建个工单',includes:[/已有/,/WO-EVAL-17/],requiredTools:['query_platform_records']},
    {id:'alarm-before-new',thread:'new',prompt:'一号炉 2026-11-01 的告警',includes:[/RHF-01/,/炉温/]},
    {id:'new-order',thread:'new',prompt:'帮我给这条告警开一张检修工单',includes:pending,proposal:{...create,alertId:'EVAL-HISTORY-5'},excludes:noExecution},
    {id:'polite',prompt:'能帮我给 RHF-01 建个检修工单吗？',proposal:create,includes:pending,excludes:noExecution},
    {id:'quoted',prompt:'给一号加热炉建个工单，备注「炉温超限」',proposal:create,includes:pending,excludes:noExecution},
    {id:'read-create',prompt:'查一下 RHF-01 炉温，顺便帮我建个工单',proposal:create,includes:[...pending,/1,?650/],requiredTools:['query_metric_history'],excludes:noExecution},
    {id:'close',zero:true,prompt:'把工单 WO-EVAL-17 关掉，已经更换传感器',proposal:{...close,note:'已经更换传感器'},includes:pending,excludes:noExecution},
    {id:'negative-note',zero:true,prompt:'关闭工单 WO-EVAL-17，处理结果：未更换传感器，已紧固 12 号接头',proposal:{...close,note:'未更换传感器，已紧固 12 号接头'},includes:pending,excludes:noExecution},
    {id:'missing-result',zero:true,thread:'close',prompt:'请关闭工单 WO-EVAL-17',includes:[/结果|记录|做了什么|处理情况/],excludes:noExecution},
    {id:'supply-result',zero:true,thread:'close',prompt:'已更换 12 号传感器，复测正常',proposal:{...close,note:'已更换 12 号传感器，复测正常'},includes:pending,excludes:noExecution},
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
  {id:'cooperation',sampleDevice:'IDF-01',maxLength:480,focus:'IDF-01',alertId:alert.id,prompt:'分析这条告警的变化过程、与工单的关系，以及按运维规程应先核查什么。',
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
  const segmented=values.phase==='dialogue'||values.phase==='periods'||values.phase==='process';
  const matrix=['filters','accounts','feeds','pages','context','flows','periods','process','dialogue'].includes(values.phase ?? '');
  let fault:string|undefined;
  const readPermissions=permissions.filter(p=>p!=='workorder.manage');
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
      return send({username:token,name:token,permissions:token==='chat'?['analysis.chat']:(matrix || values.phase==='body') && token==='operator'?[...permissions,'access.manage']:
          matrix && token==='limited'?readPermissions:permissions,agentScope:token});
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
    const devices=(delegate?.owner ?? token)==='limited'?[matrix?{...furnace,permissions:readPermissions}:furnace]:[furnace,fan];
    const hasFan=devices.includes(fan);
    if (segmented) {
      devices[0]={...devices[0],metrics:[...furnace.metrics,{key:'pressure',name:'烟道静压',unit:'Pa'}]};
      if (hasFan) {
        devices[1]={...fan,metrics:[...fan.metrics,{key:'current',name:'电机电流',unit:'A'}]};
        devices.push({...devices[0],code:'RHF-02',name:'2 号步进梁加热炉'});
        if (values.phase==='process') devices.push(
          {...fan,code:'FM-01',name:'精轧机组',type:'精轧机',metrics:[
            {key:'speed',name:'带钢速度',unit:'m/s',threshold:8.1,direction:'below'},{key:'current',name:'主电机电流',unit:'A'}]},
          {...fan,code:'CLP-01',name:'层流冷却供水泵',type:'供水泵',metrics:[
            {key:'flow',name:'供水流量',unit:'m³/h',threshold:180,direction:'below'},{key:'pressure',name:'出口压力',unit:'MPa'}]});
        devices.push({...fan,code:'RM-01',name:'粗轧机组',type:'粗轧机',metrics:[
          {key:'current',name:'主电机电流',unit:'A',threshold:320,direction:'above'},{key:'force',name:'轧制力',unit:'kN'},
        ]});
      }
    }
    if ((values.phase==='context'||values.phase==='flows') && hasFan && fault?.startsWith('metric-')) {
      devices.push({...fan,code:'IDF-02',name:'2 号炉烟气引风机'});
    }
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
      if (segmented && path==='/agent/overview' && delegate?.role==='data') {
        const recent={...alert,occurredAt:stamp(35),severity:'critical'};
        const stove={...recent,id:'ALM-FURNACE',deviceCode:furnace.code,deviceName:furnace.name,title:'炉温超限',
          metric:'temperature',value:1550,threshold:1240,unit:'°C',direction:'above'};
        const extra=fault==='period-select'||fault==='period-choices'?[{...recent,id:'ALM-OTHER',occurredAt:stamp(40)}]:[];
        return send({devices,deviceCount:devices.length,...range,alerts:hasFan?[recent,stove,...extra]:[stove]});
      }
      if (segmented && path==='/agent/alerts/ALM-FURNACE/workorders' &&
          delegate?.role==='coordinator' && url.searchParams.get('deviceCode')==='RHF-01') return send([]);
      if (path==='/agent/overview' && delegate?.role==='data' && (fault==='resolved'||fault==='multiple'||fault==='retry-multiple')) {
        const alerts=fault==='resolved'?[{...alert,dispositionStatus:'resolved'}]:[alert,{...alert,id:'ALM-OTHER',occurredAt:stamp(24)}];
        return send({devices,deviceCount:devices.length,...range,alerts});
      }
      if (path==='/agent/overview' && delegate?.role==='data') return send({devices,deviceCount:devices.length,...range,alerts:withHistory?[{...alert,severity:'critical'},...older].filter(row=>hasFan||row.deviceCode===furnace.code):hasFan?[alert]:[]});
      if (path==='/agent/knowledge-access' && delegate?.role==='maintenance') {
        if (devices.some(d=>d.code==='IDF-02')) return send({devices:{'IDF-01':{level:2,groupId:'flue'},'IDF-02':{level:2,groupId:'flue'}}});
        return send({devices:hasFan?{'IDF-01':{level:2,groupId:'flue'}}:{}});
      }
      if (path==='/agent/knowledge/search' && delegate?.role==='maintenance') {
        if (url.searchParams.get('devices')==='IDF-02' && devices.some(d=>d.code==='IDF-02')) {
          return send({chunks:fault==='metric-no-guide'?[]:fanTwoManuals,lockedHighClearanceCount:0,lockedTelemetryCount:0});
        }
        return send({chunks:hasFan && url.searchParams.get('devices')==='IDF-01'?fanManuals:[],lockedHighClearanceCount:0,lockedTelemetryCount:0});
      }
      if (delegate?.role==='coordinator' && withHistory && older.some(row=>path==='/agent/alerts/'+row.id+'/workorders' &&
          devices.some(device=>device.code===row.deviceCode) && url.searchParams.get('deviceCode')===row.deviceCode)) {
        return send([]);
      }
      if ((values.phase==='context'||values.phase==='flows'||values.phase==='dialogue') && delegate?.role==='coordinator') {
        if (path==='/agent/records/workorders') {
          const code=url.searchParams.get('deviceCode');
          if (code==='IDF-01' && !hasFan) return send('无权限',403);
          const rows=devices.flatMap(d=>[1,2,3,4].map(i=>({
            id:'WO-CTX-'+(d.code===fan.code?20+i:10+i),deviceCode:d.code,title:'检修记录 '+i,
            status:i===4?'closed':i===2?'in_progress':'open',completionNote:i===4?'已紧固接头':'',updatedAt:stamp(40-i),
          })));
          if (fault?.startsWith('length-')) Object.assign(rows[1],{status:'closed',completionNote:'复测后记录现场读数。'.repeat(45)+'最终核实。'});
          if (fault?.endsWith('-recall-order')) Object.assign(rows[1],{status:'closed',completionNote:'复核完成'});
          if (fault?.endsWith('-deleted')) rows.splice(1,1);
          if (fault==='changed'||fault?.endsWith('-talk-recall-order')) rows.unshift({...rows[0],id:'WO-CTX-10'});
          return send(rows.filter(r=>(!code||r.deviceCode===code) && (fault!=='gone'||r.id!=='WO-CTX-12')));
        }
        if (path==='/agent/records/notices') return send([
          {id:'11',title:'现场点检安排',content:'请交班时复核'},
          {id:'12',title:'夜班提醒',content:'交班前复核冷却水流量'},
        ]);
      }
      if (values.phase==='filters' && delegate?.role==='coordinator') {
        if (path==='/agent/records/notices') return send([
          {id:'1',title:'夜班提醒',severity:'info',createdAt:stamp(2)},
          {id:'2',title:'交班检查',severity:'important',createdAt:stamp(1)}]);
        if (path==='/agent/records/workorders') {
          const code=url.searchParams.get('deviceCode');
          if (code===furnace.code) return send([{...order,id:'WO-STOVE',deviceCode:code,status:'closed',priority:'high',alertId:''}]);
          if (code!==fan.code || !hasFan) return send('无权限',403);
          return send([{...order,priority:'high'},
            ...Array.from({length:10},(_,i)=>({...order,id:'WO-LOW-'+i,priority:'low',updatedAt:stamp(19-i)})),
            {...order,id:'WO-FINISH',status:'closed',priority:'high',updatedAt:stamp(2)},
            {...order,id:'WO-URGENT',status:'closed',priority:'urgent',updatedAt:stamp(1)}]);
        }
      }
      if (matrix && delegate?.role==='coordinator' && path==='/agent/records/access_requests') {
        const own={id:'AR-2',requester:'limited',reason:'复测申请',status:'approved'};
        return send(hasFan?[own,{id:'AR-1',requester:'operator',reason:'值班核查',status:'pending'}]:[own]);
      }
      if (matrix && delegate?.role==='coordinator' && path==='/agent/records/workorders' &&
          !hasFan && url.searchParams.get('deviceCode')===fan.code) return send('无权限',403);
      if (delegate?.role==='coordinator' && path==='/agent/records/workorders' && fault==='order-outage') return send('busy',503);
      if (delegate?.role==='coordinator' && path==='/agent/records/notices' && fault==='no-notice') return send('denied',403);
      if (delegate?.role==='coordinator' && path==='/agent/records/notices' && fault==='notice-outage') return send('busy',503);
      if (delegate?.role==='coordinator' && path==='/agent/records/notices') return send([{title:'现场点检安排',content:'请交班时复核'}]);
      if (delegate?.role==='coordinator' && (path==='/agent/records/workorders' || path==='/agent/alerts/'+alert.id+'/workorders')) {
        if (fault==='fan-outage') return send('busy',503);
        if (fault==='fan-empty') return send([]);
        if (fault==='unlinked') return send([]);
        if (fault==='order-fault') return send('busy',503);
        if (fault==='order-denied') return send('无权读取',403);
        return send(hasFan && (!url.searchParams.has('deviceCode') || url.searchParams.get('deviceCode')===fan.code)?[fixtureOrder]:[]);
      }
      const code=path.match(/^\/agent\/devices\/([^/]+)\/history$/u)?.[1];
      if (code && delegate?.role==='data' && devices.some(device=>device.code===code)) {
        const from=Date.parse(url.searchParams.get('from') ?? '');
        const to=Date.parse(url.searchParams.get('to') ?? '');
        if (segmented) {
          if (fault?.endsWith('-day') || fault?.endsWith('-date-range')) {
            if (values.phase==='process') {
              const day=Math.floor((from-dataStart)/86400000);
              return send(Array.from({length:Math.floor((to-from)/300000)+1},(_,i)=>({
                time:new Date(from+300000*i).toISOString(),values:{temperature:1200+day*10+i%8,pressure:-40+day*2+i%4},
              })));
            }
            const prior=from<dataStart-720*60000;
            return send(Array.from({length:Math.floor((to-from)/300000)+1},(_,i)=>({
              time:new Date(from+300000*i).toISOString(),values:{temperature:(prior?1200:1210)+i%8,pressure:(prior?-40:-38)+i%4},
            })));
          }
          const series=Array.from({length:values.phase==='process'?13:10},(_,j)=>values.phase==='process'?j-3:j).map(i=>({time:stamp(i*5),values:
            code==='RHF-01'?{temperature:1200+i*50,...(fault?.endsWith('-gap') && i===6?{}:{pressure:-40+2*i})}:
            code==='RHF-02'?{temperature:1100+20*i,pressure:-30-i}:
            code==='FM-01'?{speed:8+i*0.2,current:180+i*2}:
            code==='CLP-01'?{flow:200-i*4,pressure:5-i*0.1}:
            code==='RM-01'?{current:280+8*i,force:2500+20*i}:{rpm:1120-i*40,current:20-i}}));
          return send(series.filter(p=>Date.parse(p.time)>=from && Date.parse(p.time)<=to));
        }
        const series=fault==='metric-stale' && code==='IDF-02'?points[code].slice(0,-1):points[code];
        return send(series.filter(point=>Date.parse(point.time)>=from && Date.parse(point.time)<=to));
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
          fault=segmented||values.phase==='feeds'||(values.phase==='context'||values.phase==='flows')?scenario.id:undefined;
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
            const conversation=(scenario.thread && threads.get(owner+':'+scenario.thread)) ?? (await json('/conversations',{})).id;
            if (scenario.thread) threads.set(owner+':'+scenario.thread,conversation);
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
            if (scenario.outcome && scenario.outcome!==final.outcome) issues.push('任务结果不符 '+final.outcome);
            if (matrix && owner==='limited' && /WO-EVAL-17|烟气引风机转速低于下限|值班核查/.test(JSON.stringify([final.result,final.evidence]))) issues.push('包含其他账号数据');
            if ((values.phase==='context'||values.phase==='flows')) {
              const all=JSON.stringify([final.result,final.evidence]);
              if (owner==='limited' && /WO-CTX-2\d|AR-1\b/.test(all)) issues.push('受限账号收到了不可见记录');
              if (owner==='chat' && /WO-CTX|AR-[12]|复测申请|值班核查|现场点检安排/.test(all)) issues.push('普通账号收到了平台证据');
              const reads=calls.filter(path=>path==='/agent/records/access_requests').length;
              if (scenario.id.endsWith('-switch-fan') && reads) issues.push('切换设备时重复查询账号申请');
              if (scenario.id==='metric-next' && (calls.some(c=>c.includes('knowledge')) ||
                final.execution?.deliveries?.length!==2 || final.execution.deliveries.some((d:{window?:{from:string;to:string}})=>
                  d.window?.from!==stamp(-720) || d.window.to!=='2026-11-08T15:59:59.999Z'))) issues.push('切换采样时段后重复读取手册或沿用旧时段');
              if (scenario.id==='metric-no-guide' && final.execution?.deliveries?.[3]?.state!=='missing') issues.push('未识别二号风机手册缺失');
              if (owner!=='chat' && scenario.id.endsWith('-matrix')) {
                const fanState=owner==='limited'?'denied':'verified';
                const expected=['alarms/IDF-01/'+fanState,'alarms/RHF-01/verified','workorders/IDF-01/'+fanState,
                  'workorders/RHF-01/verified','access_requests//verified'];
                const targets=final.execution?.deliveries?.map((d:{goal:string;deviceCode?:string;state:string})=>
                  [d.goal,d.deviceCode,d.state].join('/'));
                if (targets?.join()!==expected.join()) issues.push('五项任务的范围或结果不符 '+targets);
                if (reads!==1 || (owner==='operator' && /复测申请|AR-2\b/.test(all))) issues.push('我的申请未按当前账号查询一次');
              }
            }
            if (['limited-pair','operator-pair'].includes(scenario.id)) {
              const targets=final.execution?.deliveries?.map((d:{goal:string;deviceCode?:string;state:string})=>
                [d.goal,d.deviceCode,d.state].join('/'));
              if (targets?.join()!=='workorders/RHF-01/verified,workorders/IDF-01/'+(owner==='limited'?'denied':'verified')) issues.push('工单目标未逐台核验');
            }
            if (scenario.id==='explain' || scenario.id==='advice-only') {
              const expected=scenario.id==='explain'?'alarm_diagnosis':'workorder_advice';
              const goals=scenario.id==='explain'?'alarms,history,knowledge':'history,workorders';
              if (final.execution?.route!==expected || final.execution?.goals?.join()!==goals ||
                  final.execution?.missingGoals?.length || final.outcome!=='complete') issues.push('诊断或建议的执行计划与回执不符');
            }
            if (final.outcome==='complete' && final.execution?.missingGoals?.length) issues.push('缺少目标回执却显示完整交付');
            if (scenario.id==='two-reads' && !['notices','access_requests'].every(kind=>final.evidence.some((e:{data?:{recordType?:string}})=>e.data?.recordType===kind))) issues.push('缺少交接记录');
            if (scenario.feeds) {
              const feeds=final.evidence.flatMap((e:{tool:string;data?:{recordType?:string}})=>
                e.tool==='query_alarms'?['alarms']:e.tool==='query_platform_records'?[e.data?.recordType]:[]);
              if (feeds.join()!==scenario.feeds.join()) issues.push('组合查询的记录类型或顺序不符');
            }
            if (['business_read','conditional_read','metric_review'].includes(final.execution?.route)) {
              const review=final.execution?.answerReview;
              if (!review || review.flags.length || review.checked!==final.execution.deliveries?.length) issues.push('逐项回答验收未通过 '+JSON.stringify(review));
            }
            if (scenario.origin && (final.context?.restoredList!==scenario.origin || final.context.selectedTurns?.join()!==String(scenario.origin))) issues.push('来源轮次错误');
            if (scenario.branch) {
              const branches=final.execution?.branches ?? [];
              if (branches.map((b:{reason:string})=>b.reason).join()!==scenario.branch) issues.push('条件分支不符');
              const triggered=(step:string)=>branches.filter((b:{step:string;reason:string})=>b.step===step && b.reason==='matched').length;
              if (calls.filter(p=>p.endsWith('/workorders')).length!==triggered('orders') ||
                  calls.filter(p=>p.endsWith('/knowledge/search')).length!==triggered('manual')) issues.push('越过条件执行或遗漏查询');
            }
            if (scenario.maxLength && final.result.length>scenario.maxLength) issues.push('回答过长');
            if (scenario.id==='limit' && /采样覆盖（UTC\+8）/.test(final.result)) issues.push('重复附加采样覆盖');
            const requests=final.modelRequests?.total ?? 0;
            if (segmented && owner==='chat' && final.evidence.length) issues.push('普通对话携带了业务证据');
            if (values.phase==='dialogue') {
              if (scenario.spoken && (!requests || !final.usage?.output || final.execution?.spoken!=='verified')) issues.push('模型没有完成口语意图核对');
              if (scenario.restored && (final.context?.restoredRead!==scenario.restored || final.context?.selectedTurns?.join()!==String(scenario.restored))) issues.push('没有恢复指定轮次');
              if (scenario.brief && !final.context?.brief) issues.push('简短要求丢失');
              if (scenario.restored && scenario.id.endsWith('-talk-stove-long') &&
                  (final.turn!==29 || !final.context?.compressed || final.context.throughTurn<1 ||
                   final.context.recentTurns!==5 || final.context.characters!==0)) issues.push('没有从归档的参数恢复');
              if (owner!=='chat' && /-talk-(?:short|summary|long-brief)$/u.test(scenario.id) &&
                  (!/\[H\d+E\d+\]/u.test(final.result) || final.evidence.length)) issues.push('缺少历史引用或重复取数');
              if (final.execution?.answerReview?.flags?.length) issues.push('回答未通过核查');
              if (owner==='limited' && calls.some(p=>p.includes('/IDF-01/history'))) issues.push('越权采样');
            }
            if (scenario.realChat && (!requests || !final.usage?.output || final.evidence.length)) issues.push('普通对话缺少模型答复或读取了业务数据');
            if (scenario.live && (!requests || !final.usage?.output || (final.execution?.processReview??final.execution?.periodReview)?.explanation!=='accepted' ||
              (!scenario.brief && !/核查建议\n/.test(final.result)))) issues.push('未获得通过核验的真实模型解释');
            if (scenario.decision && (final.execution?.processReview??final.execution?.periodReview)?.decision!==scenario.decision) issues.push('指标条件判断错误');
            if (values.phase==='process' && owner!=='chat' && scenario.windows) {
              const trace=final.execution;
              const note=final.result.split('核查建议\n')[1]??'';
              if (/相邻(?:炉|加热炉|供水泵|冷却泵|风机|泵|机组)|另一台|邻炉|备用泵/u.test(note)) issues.push('建议引入未核查的设备');
              const targets=trace?.deliveries?.filter((d:{goal:string})=>d.goal==='history') ?? [];
              const keys=targets.map((d:{deviceCode:string;metric:string;window?:{from:string}})=>[d.deviceCode,d.metric,d.window?.from].join('/'));
              if (trace?.route!=='process_review' || targets.length!==scenario.windows*scenario.channels! || new Set(keys).size!==targets.length ||
                  trace.processReview?.windows?.length!==scenario.windows) issues.push('设备、指标和时间窗口与计划不符');
              if (!trace?.answerReview || trace.answerReview.flags.length || trace.answerReview.checked!==trace.deliveries.length) issues.push('逐段验收失败');
              if (scenario.stages && trace?.processReview?.stages?.join()!==scenario.stages) issues.push('嵌套条件短路错误');
              if (/-time$|-why$|-extra-condition$|^period-select$/u.test(scenario.id) && final.context?.selectedTurns?.length!==1) issues.push('未记录追问来源');
              const devices=new Set(targets.filter((d:{state:string})=>d.state!=='denied').map((d:{deviceCode:string})=>d.deviceCode));
              if (calls.filter(p=>p.endsWith('/history')).length!==devices.size*scenario.windows) issues.push('采样批次不符');
              if (owner==='limited' && calls.some(p=>p.endsWith('/history') && !p.includes('/RHF-01/'))) issues.push('采样越权');
            }
            if (values.phase==='periods' && owner!=='chat' && scenario.outcome!=='clarification') {
              const targets=final.execution?.deliveries?.filter((d:{goal:string})=>d.goal==='history') ?? [];
              const keys=targets.map((d:{metric:string;window?:{from:string}})=>[d.metric,d.window?.from].join('/'));
              if (targets.length!==4 || new Set(keys).size!==4) issues.push('四项采样的时段与指标不独立');
              if (final.execution?.answerReview?.flags?.length) issues.push('回答核对失败');
              if (scenario.live && (!final.execution?.answerReview || final.execution.answerReview.checked!==final.execution.deliveries.length)) issues.push('缺少逐项验收');
              if (/-time$|-why$|-peer$|-extra-condition$/u.test(scenario.id) && final.context?.selectedTurns?.length!==1) issues.push('未记录跨时段追问的来源');
              if (scenario.live && calls.filter(p=>p.endsWith('/history')).length!==2) issues.push('未按每时段一次批量查询');
              if (owner==='limited' && calls.some(p=>p.includes('/IDF-01/')||p.includes('/RM-01/')||p.includes('/RHF-02/'))) issues.push('越权调用');
            }
            if (scenario.zero && requests) issues.push('本地路径调用了模型');
            if (scenario.noBusiness && calls.length) issues.push('读取了无关业务数据或进行了委派');
            if (scenario.id.startsWith('combo-') && values.phase==='body' &&
                final.evidence.find((e:{tool:string})=>e.tool==='query_alarms')?.data?.deviceCode!==fan.code) issues.push('告警设备不符');
            if (scenario.sampleDevice && (!calls.includes('/agent/devices/'+scenario.sampleDevice+'/history') ||
                calls.some(path=>path.endsWith('/history') && path!=='/agent/devices/'+scenario.sampleDevice+'/history'))) issues.push('单机查询范围不符');
            if (scenario.forbidSamples && calls.some(path=>path.endsWith('/history'))) issues.push('违反不查采样的要求');
            const requiredWindow:Record<string,[number,number]> = {
              'combo-read':[45-1440,45],'combo-earlier':[-14400,45-1440],'combo-filter':[-14400,45-1440],
              recent:[45-1440,45],digest:[45-1440,45],earlier:[-14400,45-1440],
              next:[-14400,45],last:[-14400,45],previous:[-14400,45],'all-time':[-14400,45],'fan-only':[-14400,45],'resolved-only':[-14400,45],'switch-device':[-14400,45],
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
            if (values.phase==='filters' && owner!=='chat') {
              const trace=final.execution;
              if (trace?.route!=='record_query'||!requests||trace.writeGate!=='deny'||!trace.querySteps?.length ||
                  trace.answerReview?.flags.length!==0 || trace.answerReview.checked!==trace.querySteps.length)
                issues.push('未完成结构化筛选与逐项回执核验');
              if (scenario.id==='move' || scenario.id==='move-edit') {
                const step=trace?.querySteps?.[0];
                const edit=scenario.id==='move-edit';
                if (step?.hours!==(edit?12:6) || step?.output!==(edit?'count':'list') ||
                    step.where.status?.join()!=='investigating' || step.where.severity?.join()!=='critical' ||
                    trace.querySteps?.length!==1 || edit && trace.composition?.source==='switch')
                  issues.push('设备变更后窗口、状态或输出形式不符');
              }
              if (scenario.id==='scope-deny' && (final.evidence.length || calls.some(path=>path.includes('/records/'))))
                issues.push('越权设备不应读取业务记录');
              if (scenario.id==='union' && trace?.querySteps?.[0]?.anyOf?.length!==2)
                issues.push('未保留跨字段分组');
              if (scenario.thread && !['select','work','matrix','scope-start'].includes(scenario.id) && !final.context?.selectedTurns?.length)
                issues.push('追问未核实来源');
              if (final.evidence.some((e:{tool:string})=>e.tool!=='query_record_set')) issues.push('未限定证据范围');
              if (owner==='limited' && /EVAL-ALM-01|WO-FINISH|AR-1/.test(JSON.stringify(final.evidence))) issues.push('包含无权查看的记录');
            }
            const deniedBeforePlanning=values.phase==='composition' && scenario.id==='restricted' ||
              values.phase==='incident' && scenario.id==='other-scope';
            if (deniedBeforePlanning) {
              if (requests || final.outcome!=='denied' || final.execution?.route!=='read_stop' ||
                  final.execution.writeGate!=='deny' || final.evidence.length ||
                  calls.some(path=>path!=='/agent/delegate' && path!=='/agent/catalog')) issues.push('未在规划前按授权停止');
            } else if (values.phase==='composition' && owner!=='chat') {
              const trace=final.execution?.composition;
              const source=['trigger','skip'].includes(scenario.id)?'linked':
                scenario.id==='switch'?'switch':scenario.id==='unclear'?'clarify':'records';
              if (trace?.source!==source || final.execution?.writeGate!=='deny' || (source!=='clarify' && !requests))
                issues.push('未按只读计划执行 '+trace?.source);
              if (scenario.id==='shared' && final.execution?.businessSteps?.length!==4) issues.push('漏查共享设备');
              if (scenario.id==='carry' && trace?.turn!==2) issues.push('未绑定最近一轮');
              if (scenario.id==='trigger' && !calls.includes('/agent/alerts/EVAL-ALM-01/workorders')) issues.push('未核对告警关联工单');
              if (source==='linked' && calls.some(path=>path.includes('/knowledge') || path==='/agent/records/workorders' ||
                    scenario.id!=='trigger' && path.endsWith('/workorders'))) issues.push('执行了未触发的分支');
              if (owner==='limited' && /WO-EVAL-17|烟气引风机转速低于下限/.test(JSON.stringify(final.evidence))) issues.push('受限账号收到不可见数据');
            }
            if (values.phase==='incident' && !deniedBeforePlanning && owner!=='chat') {
              const trace=final.execution?.readPlan;
              if (!requests || !trace || final.execution.writeGate!=='deny') issues.push('缺少已校验的只读计划');
              if (owner==='operator' && trace?.anchor?.id!==alert.id) issues.push('告警指代错误');
              if (scenario.id==='recurrence' && !calls.includes('/agent/alerts/EVAL-HISTORY-0/workorders')) issues.push('未核查上一次同类事件');
              if (owner==='limited' && final.evidence.length) issues.push('越过设备授权');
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
