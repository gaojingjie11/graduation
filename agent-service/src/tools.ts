import { IndustrialToolError } from './tool-errors.js';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type, type Static, type TSchema } from 'typebox';
import { IndustrialClient, HttpError, correlateWithLag, metricSummary, type Device } from './industrial.js';
import { searchMaintenanceKnowledge } from './knowledge.js';
import { focus, limitDevices, metricKey, strict, windowFields, workstationCode } from './agent-contract.js';

export function defineTool<P extends TSchema>(name: string, label: string, description: string, parameters: P,
  execute: (args: Static<P>, signal?: AbortSignal) => Promise<unknown>): AgentTool<P> {
  return {
    name, label, description, parameters,
    execute: async (_id, args, signal) => {
      const details = await execute(args, signal);
      return { content: [{ type: 'text', text: JSON.stringify(details) }], details };
    },
  };
}

export function industrialTools(api: IndustrialClient) {
  function bounds(from: string, to: string) {
    if (!Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to)) || Date.parse(from)>Date.parse(to)) {
      throw new IndustrialToolError('INVALID_WINDOW');
    }
    return {from,to};
  }
  function deviceFor(devices: Device[], code: string) {
    const device = devices.find(item=>item.code===code);
    if (!device) throw new HttpError(403,'当前账号无权读取该设备');
    return device;
  }
  function metricFor(device: Device,key: string) {
    const metric=device.metrics.find(item=>item.key===key);
    if (!metric) throw new IndustrialToolError('UNKNOWN_METRIC');
    return metric;
  }
  // Production devices always include permissions. A catalog missing policy is fail-closed.
  const raw = (device: Device) => device.permissions?.includes('telemetry.read') === true;
  const record = (device: Device, metric: string, window: {from:string;to:string}) =>
    api.diagnose(device.code,{metric,...window});

  return [
    defineTool('query_alarms','查询设备告警','查询授权告警和业务研判状态。',
      Type.Object({deviceCode:Type.Optional(workstationCode),...windowFields},strict),async ({deviceCode,from,to})=>{
        const overview=await api.overview();
        const window=bounds(from??overview.start,to??overview.end);
        if (deviceCode) {
          const device=deviceFor(overview.devices,deviceCode);
          if (!device.permissions?.includes('alarms.read')) throw new HttpError(403,'当前账号无该设备告警权限');
        } else if (!overview.devices.some(device=>device.permissions?.includes('alarms.read'))) {
          throw new HttpError(403,'当前账号无告警权限');
        }
        const alerts=overview.alerts.filter(alert=>(!deviceCode || alert.deviceCode===deviceCode) &&
          Date.parse(alert.occurredAt)>=Date.parse(window.from) && Date.parse(alert.occurredAt)<=Date.parse(window.to));
        return {kind:'alarms',title:'授权告警记录',source:'工业平台告警中心',url:'/alerts',
          summary:`共 ${alerts.length} 条授权告警`,alerts,redacted:alerts.some(alert=>alert.value===undefined)};
      }),
    defineTool('query_metric_history','分析指标采样','计算区间统计、连续越限和变化速率。受限设备返回定性诊断。',
      Type.Object({deviceCode:workstationCode,metric:metricKey,...windowFields},strict),async ({deviceCode,metric,from,to})=>{
        const overview=await api.overview();
        const device=deviceFor(overview.devices,deviceCode);
        const window=bounds(from??overview.start,to??overview.end);
        const spec=metricFor(device,metric);
        if (!raw(device)) return {
          kind:'diagnostic',title:`${device.name} · ${spec.name}`,source:'Go 受控诊断',
          summary:'已完成受控定性诊断',...await record(device,metric,window),...window,
        };
        const stats=metricSummary(await api.history(deviceCode,window.from,window.to),metric,spec.threshold,spec.direction);
        return {kind:'history',title:`${device.name} · ${spec.name}`,source:'工业平台历史采样',
          url:'/dataCenter?code='+encodeURIComponent(deviceCode),summary:`${stats.sampleCount} 个采样，范围 ${stats.minimum}–${stats.maximum} ${spec.unit}`,
          deviceCode,metric,unit:spec.unit,...stats};
      }),
    defineTool('compare_metrics','对齐比较指标','计算同步相关与正负两小时的时滞相关。受限通道仅作先后顺序判断。',
      Type.Object({leftCode:workstationCode,leftMetric:metricKey,rightCode:workstationCode,rightMetric:metricKey,...windowFields},strict),
      async ({leftCode,leftMetric,rightCode,rightMetric,from,to})=>{
        const overview=await api.overview();
        const left=deviceFor(overview.devices,leftCode),right=deviceFor(overview.devices,rightCode);
        const lm=metricFor(left,leftMetric),rm=metricFor(right,rightMetric);
        const window=bounds(from??overview.start,to??overview.end);
        const title=`${leftCode} ${lm.name} / ${rightCode} ${rm.name}`;
        if (!raw(left) || !raw(right)) {
          const result=await api.diagnose(leftCode,{metric:leftMetric,peerCode:rightCode,peerMetric:rightMetric,...window});
          return {kind:'diagnostic',title,source:'Go 受控诊断',summary:'已比较两通道越限先后',...result,...window};
        }
        const l=await api.history(leftCode,window.from,window.to);
        const r=leftCode===rightCode ? l : await api.history(rightCode,window.from,window.to);
        const leftStats=metricSummary(l,leftMetric,lm.threshold,lm.direction),rightStats=metricSummary(r,rightMetric,rm.threshold,rm.direction);
        const timing=correlateWithLag(l,leftMetric,r,rightMetric);
        if (timing.alignedSamples<2) throw new IndustrialToolError('NO_SAMPLES');
        const breachLeadMinutes=leftStats.firstBreach && rightStats.firstBreach
          ? (Date.parse(rightStats.firstBreach.time)-Date.parse(leftStats.firstBreach.time))/60000 : null;
        return {kind:'comparison',title,source:'工业平台对齐采样统计',
          summary:`${timing.alignedSamples} 个对齐采样，相关系数 ${timing.correlation??'无定义（恒定序列）'}`,
          ...timing,breachLeadMinutes,
          left:{deviceCode:leftCode,metric:leftMetric,unit:lm.unit,...leftStats},
          right:{deviceCode:rightCode,metric:rightMetric,unit:rm.unit,...rightStats}};
      }),
    defineTool('scan_workshop_anomalies','巡检产线异常','按授权设备巡检异常，返回越限区间及恢复状态。',
      Type.Object({deviceCodes:Type.Optional(limitDevices),...windowFields},strict),async ({deviceCodes,from,to})=>{
        const overview=await api.overview();
        const window=bounds(from??overview.start,to??overview.end);
        const devices=deviceCodes?.map(code=>deviceFor(overview.devices,code)) ?? overview.devices;
        const examined=await Promise.all(devices.map(async device=>{
          const spec=device.metrics.find(item=>item.direction) ?? device.metrics[0];
          if (!spec) return undefined;
          const state=await record(device,spec.key,window);
          if (!raw(device)) return { name:device.name,...state,redacted:true };
          const points=await api.history(device.code,window.from,window.to);
          if (!points.some(row=>Number.isFinite(row.values[spec.key]))) return { name:device.name,...state,redacted:false };
          const stats=metricSummary(points,spec.key,spec.threshold,spec.direction);
          return { name:device.name,...state,redacted:false,breachWindowCount:stats.breachWindows.length,
            breachMinutes:stats.breachWindows.reduce((sum,item)=>sum+item.durationMinutes,0) };
        }));
        const rank = (item:Record<string,unknown>) => item.recovery==='ongoing' ? (item.durationBand==='prolonged' ? 3 : 2) : item.state==='breach' ? 1 : 0;
        const results=examined.filter((item):item is NonNullable<typeof item>=>item!==undefined).sort((a,b)=>rank(b)-rank(a));
        return {kind:'scan',title:'设备异常巡检',source:'工业平台诊断',summary:`已巡检 ${results.length} 台授权设备`,
          redacted:results.some(item=>item.redacted),results, ...window};
      }),
  ];
}

export function maintenanceTools(api: IndustrialClient) {
  return [
    defineTool('search_knowledge','检索分级运维规程','在核验后的设备范围内查询规程。',
      Type.Object({focus,deviceCodes:limitDevices},strict),async ({focus,deviceCodes})=>{
        const {devices}=await api.knowledgeAccess(deviceCodes);
        const encrypted=await api.searchVaultKnowledge(focus, deviceCodes);
        const local=await searchMaintenanceKnowledge(focus,deviceCodes,devices);
        const result={
          chunks:[...encrypted.chunks,...local.chunks].slice(0,4),
          lockedHighClearanceCount:encrypted.lockedHighClearanceCount+local.lockedHighClearanceCount,
          lockedTelemetryCount:encrypted.lockedTelemetryCount,
          requiredClearance:[encrypted.requiredClearance,local.requiredClearance].filter(Boolean).sort()[0],
        };
        return {kind:'knowledge',title:'运维规程检索',source:'热轧分级运维规程',
          summary:result.chunks.length ? `命中 ${result.chunks.length} 个授权章节` : '当前范围内无可引用规程',
          ...result};
      }),
  ];
}
