import { IndustrialToolError } from './tool-errors.js';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type, type Static, type TSchema } from 'typebox';
import { IndustrialClient, HttpError, correlateWithLag, samplingCoverage, minCorrelationSamples, metricSummary, type Device, type Point } from './industrial.js';
import { searchMaintenanceKnowledge } from './knowledge.js';
import { focus, limitDevices, metricKey, strict, windowFields, workstationCode } from './agent-contract.js';
import { exhaustPeer } from './alert-review.js';
import { processPeers } from './evidence-policy.js';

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

  async function historyEvidence(code:string, metrics:string[], from?:string, to?:string) {
    const overview = await api.overview();
    const device = deviceFor(overview.devices,code);
    const window = bounds(from ?? overview.start,to ?? overview.end);
    const specs = metrics.map(metric=>metricFor(device,metric));
    if (!raw(device)) return Promise.all(specs.map(async spec=>({
      kind:'diagnostic',title:`${device.name} · ${spec.name}`,source:'Go 受控诊断',
      summary:'已完成受控定性诊断',...await record(device,spec.key,window),...window,
    })));
    const rows = await api.history(code,window.from,window.to);
    return specs.map(spec=>historyResult(device,spec,rows,window));
  }

  function historyResult(device:Device, spec:Device['metrics'][number], rows:Point[], window:{from:string;to:string}) {
    const {key:metric} = spec;
    const deviceCode = device.code;
    const title = device.name+' · '+spec.name;
    if (!rows.some(row=>Number.isFinite(row.values[metric]))) return {
      kind:'no_samples',title,source:'工业平台历史采样',summary:'该时窗无有效采样',
      deviceCode,metric,sampleCount:0,coverage:samplingCoverage([],window),...window,
    };
    const stats = metricSummary(rows,metric,spec.threshold,spec.direction,window);
    return {kind:'history',title,source:'工业平台历史采样',url:'/dataCenter?code='+encodeURIComponent(deviceCode),
      summary:stats.sampleCount+' 个采样，范围 '+stats.minimum+'–'+stats.maximum+' '+spec.unit,
      deviceCode,metric,unit:spec.unit,...stats};
  }

  type Metric = Device['metrics'][number];
  type Window = {from:string;to:string};

  function compareSamples(left:Device,lm:Metric,l:Point[],right:Device,rm:Metric,r:Point[],window:Window) {
    const {code:leftCode}=left, {code:rightCode}=right;
    const {key:leftMetric}=lm, {key:rightMetric}=rm;
    const title=`${leftCode} ${lm.name} / ${rightCode} ${rm.name}`;
    const timing=correlateWithLag(l,leftMetric,r,rightMetric);
    const rightTimes = new Map(r.filter(row => Number.isFinite(row.values[rightMetric])).map(row => [Date.parse(row.time), row]));
    const aligned = l.flatMap(row => {
      const peer = rightTimes.get(Date.parse(row.time));
      return peer && Number.isFinite(row.values[leftMetric])
        ? [{...row, sampleMinutes:Math.min(row.sampleMinutes ?? 5,peer.sampleMinutes ?? 5)}] : [];
    });
    const commonCoverage = samplingCoverage(aligned,window);
    const empty = {sampleCount:0,firstBreach:null,coverage:samplingCoverage([],window)};
    const leftStats = l.some(row => Number.isFinite(row.values[leftMetric]))
      ? metricSummary(l,leftMetric,lm.threshold,lm.direction,window) : empty;
    const rightStats = rightTimes.size ? metricSummary(r,rightMetric,rm.threshold,rm.direction,window) : empty;
    const channels = {
      left:{deviceCode:leftCode,metric:leftMetric,unit:lm.unit,...leftStats},
      right:{deviceCode:rightCode,metric:rightMetric,unit:rm.unit,...rightStats},
    };
    if (!leftStats.sampleCount || !rightStats.sampleCount) return {kind:'no_samples',title,
      source:'工业平台对齐采样统计',summary:'有效对齐采样不足',commonCoverage,alignedSamples:timing.alignedSamples,...channels,...window};
    const breachLeadMinutes=leftStats.firstBreach && rightStats.firstBreach
      ? (Date.parse(rightStats.firstBreach.time)-Date.parse(leftStats.firstBreach.time))/60000 : null;
    return {kind:'comparison',title,source:'工业平台对齐采样统计',
      summary:timing.alignedSamples < minCorrelationSamples ? `只有 ${timing.alignedSamples} 个对齐采样，无法判断相关性` : `${timing.alignedSamples} 个对齐采样，相关系数 ${timing.correlation??'无定义（恒定序列）'}`,
      commonCoverage,
      ...timing,breachLeadMinutes,...channels};
  }

  async function reviewSamples(code:string, metric:string, from?:string, to?:string) {
    const overview = await api.overview();
    const primary = deviceFor(overview.devices,code);
    if (!primary.permissions?.includes('analysis.use') || !primary.permissions.includes('alarms.read')) {
      throw new HttpError(403,'当前账号无权分析这条告警');
    }
    const main = metricFor(primary,metric);
    const secondary = primary.metrics.find(item=>item.key!==metric);
    const fields = secondary ? [main,secondary] : [main];
    const window = bounds(from??overview.start,to??overview.end);
    const related = processPeers(code);
    const exhaust = exhaustPeer(code);
    const peers = related.flatMap(peerCode=>{
      const device = overview.devices.find(item=>item.code===peerCode && item.permissions?.includes('analysis.use'));
      if (!device) return [];
      const spec = device.metrics.find(item=>peerCode===exhaust?.code && item.key===exhaust.metric)
        ?? device.metrics.find(item=>item.direction) ?? device.metrics[0];
      return spec ? [{device,spec}] : [];
    });

    const history = raw(primary) ? api.history(code,window.from,window.to) : undefined;
    const local = history
      ? history.then(rows=>fields.map(spec=>historyResult(primary,spec,rows,window)))
      : Promise.all(fields.map(async spec=>({
        kind:'diagnostic',title:`${primary.name} · ${spec.name}`,source:'Go 受控诊断',summary:'已完成受控定性诊断',
        ...await record(primary,spec.key,window),...window,
      })));
    const comparisons = peers.map(async ({device,spec})=>{
      const title=`${primary.code} ${main.name} / ${device.code} ${spec.name}`;
      if (!history || !raw(device)) {
        const data = await api.diagnose(code,{metric,peerCode:device.code,peerMetric:spec.key,...window});
        return {kind:'diagnostic',title,source:'Go 受控诊断',summary:'已比较两通道越限先后',...data,...window};
      }
      const [l,r] = await Promise.all([history,api.history(device.code,window.from,window.to)]);
      return compareSamples(primary,main,l,device,spec,r,window);
    });
    const [sampling,...results] = await Promise.allSettled([local,...comparisons] as const);
    return {
      items:sampling.status==='fulfilled' ? sampling.value : [],
      localIssue:sampling.status==='rejected' ? readIssue(sampling.reason) : undefined,
      restrictedPeerCount:related.length-peers.length,
      comparisons:results.map((result,index)=>result.status==='fulfilled' ? result.value : {
        kind:readIssue(result.reason),deviceCode:peers[index].device.code,
        title:`${peers[index].device.name} · ${peers[index].spec.name}`,source:'工业平台历史采样',
        summary:'关联采样查询未完成',...window,
      }),
    };
  }

  function readIssue(error:unknown) {
    return error instanceof HttpError && error.status===403 && error.message!=='DENY_GCM_AUTH' ? 'restricted' : 'unavailable';
  }

  return [
    defineTool('query_alarms','查询设备告警','查询授权告警和业务研判状态。',
      Type.Object({deviceCode:Type.Optional(workstationCode),alertId:Type.Optional(Type.String({pattern:'^[A-Za-z0-9_-]{1,80}$'})),...windowFields},strict),
      async ({deviceCode,alertId,from,to})=>{
        const overview=await api.overview();
        const window=alertId ? undefined : bounds(from??overview.start,to??overview.end);
        const allowedCodes = new Set(overview.devices.filter(device => device.permissions?.includes('alarms.read')).map(device => device.code));
        if (deviceCode && !allowedCodes.has(deviceCode)) throw new HttpError(403, '当前账号无该设备告警权限');
        if (!allowedCodes.size) throw new HttpError(403, '当前账号无告警权限');
        const alerts=overview.alerts.filter(alert=>allowedCodes.has(alert.deviceCode) && (!deviceCode || alert.deviceCode===deviceCode) &&
          (alertId ? alert.id===alertId : window && Date.parse(alert.occurredAt)>=Date.parse(window.from) && Date.parse(alert.occurredAt)<=Date.parse(window.to)));
        return {kind:'alarms',title:'授权告警记录',source:'工业平台告警中心',url:'/alerts',
          summary:`共 ${alerts.length} 条授权告警`,alerts,redacted:alerts.some(alert=>alert.value===undefined)};
      }),
    defineTool('query_alert_samples','读取告警及关联设备采样','读取告警指标、同机辅助指标和工艺关联设备，同一时窗内逐设备鉴权。',
      Type.Object({deviceCode:workstationCode,metric:metricKey,...windowFields},strict),
      ({deviceCode,metric,from,to})=>reviewSamples(deviceCode,metric,from,to)),
    defineTool('query_metric_history','分析指标采样','计算区间统计、连续越限和变化速率。受限设备返回定性诊断。',
      Type.Object({deviceCode:workstationCode,metric:metricKey,...windowFields},strict),async ({deviceCode,metric,from,to})=>{
        const [item] = await historyEvidence(deviceCode,[metric],from,to);
        return item;
      }),
    defineTool('query_device_history','读取同设备多项指标','在同一个时间窗口读取设备的多个指标。',
      Type.Object({deviceCode:workstationCode,metrics:Type.Array(metricKey,{minItems:1,maxItems:8,uniqueItems:true}),...windowFields},strict),
      async ({deviceCode,metrics,from,to})=>({items:await historyEvidence(deviceCode,metrics,from,to)})),
    defineTool('compare_metrics','对齐比较指标','计算同步相关与正负两小时的时滞相关。受限通道仅作先后顺序判断。',
      Type.Object({leftCode:workstationCode,leftMetric:metricKey,rightCode:workstationCode,rightMetric:metricKey,extraLeftMetric:Type.Optional(metricKey),...windowFields},strict),
      async ({leftCode,leftMetric,rightCode,rightMetric,extraLeftMetric,from,to})=>{
        const overview=await api.overview();
        const left=deviceFor(overview.devices,leftCode),right=deviceFor(overview.devices,rightCode);
        const lm=metricFor(left,leftMetric),rm=metricFor(right,rightMetric);
        const extraMetric = extraLeftMetric ? metricFor(left,extraLeftMetric) : undefined;
        const window=bounds(from??overview.start,to??overview.end);
        const title=`${leftCode} ${lm.name} / ${rightCode} ${rm.name}`;
        if (!raw(left) || !raw(right)) {
          const result=await api.diagnose(leftCode,{metric:leftMetric,peerCode:rightCode,peerMetric:rightMetric,...window});
          return {kind:'diagnostic',title,source:'Go 受控诊断',summary:'已比较两通道越限先后',...result,...window};
        }
        const leftRead = api.history(leftCode,window.from,window.to);
        const [l,r] = await Promise.all([leftRead,leftCode===rightCode ? leftRead : api.history(rightCode,window.from,window.to)]);
        const extraHistory = extraMetric ? historyResult(left,extraMetric,l,window) : undefined;
        return { ...compareSamples(left,lm,l,right,rm,r,window), extraHistory };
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
          const stats=metricSummary(points,spec.key,spec.threshold,spec.direction,window);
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
