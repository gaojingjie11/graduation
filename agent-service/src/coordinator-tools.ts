import {recordWindow} from './business-context.js';
import type {BusinessStep} from './business-plan.js';
import { Type } from 'typebox';
import type { IndustrialClient, Device } from './industrial.js';
import { metricKey, strict, windowFields, workstationCode } from './agent-contract.js';
import { defineTool } from './tools.js';
import { navigationPagePermission } from './evidence-policy.js';
import type { MemoryFilter } from './memory.js';

const text= (maxLength:number) => Type.String({minLength:1,maxLength});
const action = Type.Union([
  Type.Object({actionType:Type.Literal('create_workorder'),payload:Type.Object({
    deviceCode:workstationCode,alertId:Type.Optional(text(80)),title:text(100),summary:text(800),
    priority:Type.Union([Type.Literal('low'),Type.Literal('medium'),Type.Literal('high'),Type.Literal('urgent')]),
    checklist:Type.Optional(Type.Array(text(120),{maxItems:12})),
  },strict)},strict),
  Type.Object({actionType:Type.Literal('update_workorder'),payload:Type.Object({
    deviceCode:workstationCode,workorderId:text(64),status:Type.Literal('in_progress'),
  },strict)},strict),
  Type.Object({actionType:Type.Literal('update_workorder'),payload:Type.Object({
    deviceCode:workstationCode,workorderId:text(64),status:Type.Literal('closed'),
    note:Type.String({minLength:1,maxLength:800,description:'用户提供的实际处理结果'}),
  },strict)},strict),
  Type.Object({actionType:Type.Literal('publish_notice'),payload:Type.Object({
    deviceCode:Type.Optional(workstationCode),groupId:Type.Optional(text(40)),title:text(100),content:text(1200),
    severity:Type.Union([Type.Literal('info'),Type.Literal('warning'),Type.Literal('important')]),
  },strict)},strict),
  Type.Object({actionType:Type.Literal('request_access'),payload:Type.Object({
    deviceCode:Type.Optional(workstationCode),groupId:Type.Optional(text(40)),roleId:text(40),reason:text(800),
  },strict)},strict),
  Type.Object({actionType:Type.Literal('approve_access_request'),payload:Type.Object({
    requestId:Type.String({pattern:'^[1-9][0-9]{0,17}$'}),decision:Type.Union([Type.Literal('approved'),Type.Literal('rejected')]),
  },strict)},strict),
]);

export interface NavigationCard { title:string; path:string; query:Record<string,string> }

export function recallMemoryTool(recall:(filter:MemoryFilter)=>Promise<unknown>) {
  return defineTool('recall_memory','回溯本会话早期记录',
    '调取同一会话的早期轮次和证据。可指定轮次号或关键词。全会话总结时可不传参数。',
    Type.Object({query:Type.Optional(Type.String({minLength:1,maxLength:160})),
      turns:Type.Optional(Type.Array(Type.Integer({minimum:1}),{minItems:1,maxItems:6,uniqueItems:true}))},strict), recall);
}

export function coordinatorTools(api:IndustrialClient, devices:()=>Promise<Device[]>,
  onProposal:(id:string)=>void, onNavigation:(card:NavigationCard)=>void,
  catalog:()=>ReturnType<IndustrialClient['catalog']> = () => api.catalog(),
  scope: { workorderId?: string; requester?: string; pendingOnly?:boolean; steps?:BusinessStep[]; listLimit?:number } = {}) {
  const delivered = new Set<string>();
  return [
    defineTool('get_catalog','读取授权目录','获取可分析设备、指标、回放边界及可申请的分组与角色组合。申请目录只用于填写协查提案。',
      Type.Object({},strict),async ()=>{
        const result = await catalog();
        return {kind:'overview',title:'授权设备目录',source:'工业平台',summary:`当前可分析 ${result.deviceCount} 台设备`,...result};
      }),
    defineTool('query_platform_records','查询业务记录','查阅授权工单、通报或协查申请。指定设备的工单查询应传 deviceCode。',
      Type.Object({kind:Type.Union([Type.Literal('workorders'),Type.Literal('notices'),Type.Literal('access_requests')]),
        deviceCode:Type.Optional(workstationCode)},strict),
      async ({kind,deviceCode})=>{
        const authorized = await api.records(kind, deviceCode);
        // Apply the trusted route's constraints before limiting model-visible rows.
        const records = authorized.filter(record =>
          (!deviceCode || record.deviceCode === deviceCode) &&
          (kind !== 'workorders' || !scope.workorderId || record.id === scope.workorderId) &&
          (kind !== 'access_requests' || !scope.requester || record.requester === scope.requester) &&
          (kind !== 'access_requests' || !scope.pendingOnly || record.status === 'pending'));
        const step=scope.steps?.find(s=>s.kind===kind && s.deviceCode===deviceCode);
        const page=scope.listLimit ? recordWindow(records,step ?? {kind,deviceCode},step?.page?.limit ?? scope.listLimit)
          : {records:records.slice(0,8),hasMore:records.length>8};
        return {kind:'platform_records',recordType:kind,title:'平台业务记录',source:'业务网关',
          summary:`返回 ${page.records.length} 条授权记录`,...(deviceCode ? {deviceCode} : {}),...page};
      }),
    defineTool('propose_action','生成待确认动作','仅生成待用户确认的动作，只有用户会话可以执行。完成工单需记录用户提供的实际处理结果。',
      action,async ({actionType,payload})=>{
        const proposal=await api.propose(actionType,payload);
        if (!proposal?.id || proposal.status !== 'pending' || proposal.actionType !== actionType) {
          throw new Error('未收到有效的待确认操作回执');
        }
        if (!delivered.has(proposal.id)) {
          onProposal(proposal.id);
          delivered.add(proposal.id);
        }
        return {kind:'proposal',title:proposal.title,source:'审批网关',summary:'等待用户确认执行',id:proposal.id};
      }),
    defineTool('propose_navigation','生成联动导航','根据授权目录生成站内导航，填写设备、指标和时间窗口。',
      Type.Object({target:Type.Union([Type.Literal('replay'),Type.Literal('trends'),Type.Literal('device'),Type.Literal('scene')]),
        deviceCode:workstationCode,metric:Type.Optional(metricKey),peerCode:Type.Optional(workstationCode),
        peerMetric:Type.Optional(metricKey),...windowFields},strict),async (input)=>{
        const permitted=await devices();
        const device=permitted.find(d=>d.code===input.deviceCode);
        const peer=input.peerCode ? permitted.find(d=>d.code===input.peerCode) : undefined;
        if (!device || (input.peerCode && !peer) || (input.metric && !device.metrics.some(m=>m.key===input.metric)) ||
          (input.peerMetric && !peer?.metrics.some(m=>m.key===input.peerMetric))) throw new Error('导航使用了未授权的设备或指标');
        const usesHistory=input.target==='trends' || input.target==='replay';
        const permission = navigationPagePermission[input.target];
        if (!device.permissions?.includes(permission) || (usesHistory && peer && !peer.permissions?.includes(permission))) {
          throw new Error('当前账号无权打开所选设备的对应页面');
        }
        if (usesHistory && (!device.permissions?.includes('telemetry.read') || (peer && !peer.permissions?.includes('telemetry.read')))) {
          throw new Error('历史趋势和回放链接需要对应设备的采样权限');
        }
        if ([input.from,input.to].some(value=>value!==undefined && !Number.isFinite(Date.parse(value))) ||
          (input.from && input.to && Date.parse(input.from)>Date.parse(input.to))) throw new Error('导航时间窗口无效');
        const target={
          replay:{path:'/replay',title:'时空回放'}, trends:{path:'/dataCenter',title:peer ? '双设备对照趋势' : '设备趋势'},
          device:{path:'/device/'+device.code,title:'设备档案'}, scene:{path:'/homePage',title:'三维产线定位'},
        }[input.target];
        const query:Record<string,string> = input.target==='replay' ? { device:device.code } : {code:device.code};
        if (input.metric) query.metric=input.metric;
        if (input.from) query.from=input.from;
        if (input.to) query.to=input.to;
        if (input.from && input.target==='replay') query.at=input.from;
        if (peer && usesHistory) {
          const chosen=input.peerMetric??peer.metrics[0]?.key;
          if (chosen) query.compare=peer.code+':'+chosen;
        }
        onNavigation({...target,query});
        return {kind:'navigation',title:target.title,summary:device.name,source:'工作台导航'};
      }),
  ];
}
