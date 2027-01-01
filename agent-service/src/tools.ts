import { IndustrialToolError } from './tool-errors.js';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type, type Static, type TSchema } from 'typebox';
import { IndustrialClient, HttpError, correlateWithLag, samplingCoverage, minCorrelationSamples, metricSummary, type Device, type Point } from './industrial.js';
import { searchMaintenanceKnowledge, separateChecks } from './knowledge.js';
import { dataReadSchemas, instant, focus, limitDevices, metricKey, strict, windowFields, workstationCode } from './agent-contract.js';
import { exhaustPeer } from './alert-review.js';
import { deviceMentions, processPeers } from './evidence-policy.js';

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

  async function reviewSamples(code:string, metric:string, from?:string, to?:string, peerCodes?:string[]) {
    const overview = await api.overview();
    const primary = deviceFor(overview.devices,code);
    if (!primary.permissions?.includes('analysis.use') || !primary.permissions.includes('alarms.read')) {
      throw new HttpError(403,'当前账号无权分析这条告警');
    }
    const main = metricFor(primary,metric);
    const secondary = primary.metrics.find(item=>item.key!==metric);
    const fields = secondary ? [main,secondary] : [main];
    const window = bounds(from??overview.start,to??overview.end);
    const related = processPeers(code).filter(peer=>!peerCodes || peerCodes.includes(peer));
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
    defineTool('query_alarms','查询设备告警','查询授权告警和业务研判状态。省略 from/to 返回完整授权时间跨度内的全部告警及汇总统计。',
      Type.Object({deviceCode:Type.Optional(workstationCode),alertId:Type.Optional(Type.String({pattern:'^[A-Za-z0-9_-]{1,80}$'})),...windowFields},strict),
      async ({deviceCode,alertId,from,to})=>{
        const overview=await api.overview();
        const allowedCodes = new Set(overview.devices.filter(device => device.permissions?.includes('alarms.read')).map(device => device.code));
        if (deviceCode && !allowedCodes.has(deviceCode)) throw new HttpError(403, '当前账号无该设备告警权限');
        if (!allowedCodes.size) throw new HttpError(403, '当前账号无告警权限');
        if ((from !== undefined && !Number.isFinite(Date.parse(from))) ||
            (to !== undefined && !Number.isFinite(Date.parse(to))) ||
            (from !== undefined && to !== undefined && Date.parse(from) > Date.parse(to))) {
          throw new IndustrialToolError('INVALID_WINDOW');
        }
        const authorizedAlerts = overview.alerts.filter(alert => allowedCodes.has(alert.deviceCode) && (!deviceCode || alert.deviceCode === deviceCode));
        const earliestCandidates = [overview.datasetStart, overview.start, ...authorizedAlerts.map(alert => alert.occurredAt)]
          .filter((value): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value)));
        const earliestMs = earliestCandidates.length ? Math.min(...earliestCandidates.map(value => Date.parse(value))) : NaN;
        const earliestStart = Number.isFinite(earliestMs) ? new Date(earliestMs).toISOString() : overview.start;
        const datasetRange = {
          start: earliestStart,
          end: overview.end,
          ...(overview.datasetStart && overview.start && Date.parse(overview.datasetStart) < Date.parse(overview.start)
            ? { liveStart: overview.start } : {}),
        };
        const beforeDataset = !alertId && from === undefined && to !== undefined &&
          Number.isFinite(earliestMs) && Date.parse(to) < earliestMs;
        const window = alertId || beforeDataset ? undefined : bounds(from ?? earliestStart, to ?? overview.end);
        const alerts = beforeDataset ? [] : authorizedAlerts.filter(alert =>
          alertId ? alert.id === alertId
            : (!from || Date.parse(alert.occurredAt) >= Date.parse(from)) &&
              (!to || Date.parse(alert.occurredAt) <= Date.parse(to)));
        const byDeviceMap = new Map<string, { deviceCode: string; deviceName: string; count: number }>();
        let critical = 0, warning = 0, pendingCount = 0, resolvedCount = 0;
        for (const alert of alerts) {
          if (alert.severity === 'critical') critical++;
          else if (alert.severity === 'warning') warning++;
          if (alert.dispositionStatus === 'resolved') resolvedCount++;
          else pendingCount++;
          const row = byDeviceMap.get(alert.deviceCode) ?? { deviceCode: alert.deviceCode, deviceName: alert.deviceName, count: 0 };
          row.count++;
          byDeviceMap.set(alert.deviceCode, row);
        }
        const times = alerts.map(a => Date.parse(a.occurredAt)).filter(Number.isFinite);
        const byDevice = [...byDeviceMap.values()].sort((a, b) => b.count - a.count);
        return {kind:'alarms',title:'授权告警记录',source:'工业平台告警中心',url:'/alerts',
          summary:beforeDataset ? '查询截止时刻早于平台最早记录，共 0 条授权告警' : `共 ${alerts.length} 条授权告警`,
          alerts,deviceCode,...(alertId ? {alertId} : {}),...(window ?? (to ? { to } : {})),
          datasetRange,
          stats: {
            totalCount: alerts.length, pendingCount, resolvedCount,
            bySeverity: { critical, warning },
            byDevice,
            ...(times.length ? { earliestAt: new Date(Math.min(...times)).toISOString(), latestAt: new Date(Math.max(...times)).toISOString() } : {}),
          },
          redacted:alerts.some(alert=>alert.value===undefined)};
      }),
    defineTool('query_alert_samples','读取告警及关联设备采样','读取告警指标、同机辅助指标和工艺关联设备，同一时窗内逐设备鉴权。',
      Type.Object({deviceCode:workstationCode,metric:metricKey,...windowFields,
        peerCodes: Type.Optional(Type.Array(workstationCode,{maxItems:10,uniqueItems:true}))},strict),
      ({deviceCode,metric,from,to,peerCodes})=>reviewSamples(deviceCode,metric,from,to,peerCodes)),
    defineTool('query_metric_history','分析指标采样','计算区间统计、连续越限和变化速率。受限设备返回定性诊断。',
      dataReadSchemas.query_metric_history,async ({deviceCode,metric,from,to})=>{
        const [item] = await historyEvidence(deviceCode,[metric],from,to);
        return item;
      }),
    defineTool('query_device_history','读取同设备多项指标','在同一个时间窗口读取设备的多个指标。',
      dataReadSchemas.query_device_history,
      async ({deviceCode,metrics,from,to})=>({items:await historyEvidence(deviceCode,metrics,from,to)})),
    // Fixed coordinator plan only. A single delegation reads disjoint windows
    // for one device, preserving per-window permissions and evidence.
    defineTool('query_period_history','分时段核对设备采样','按指定时段分别汇总同一授权设备的采样。',
      Type.Object({deviceCode:workstationCode,metrics:Type.Array(metricKey,{minItems:1,maxItems:2,uniqueItems:true}),
        windows:Type.Array(Type.Object({from:instant,to:instant},strict),{minItems:2,maxItems:6})},strict),
      async ({deviceCode,metrics,windows},signal)=>{
        if (windows.length<2 || windows.length>6 || metrics.length<1 || metrics.length>2 || new Set(metrics).size!==metrics.length)
          throw new IndustrialToolError('INVALID_WINDOW');
        let last=-Infinity;
        for (const {from,to} of windows) {
          const a=Date.parse(from),b=Date.parse(to);
          if (!(last<a && a<b && b-a<=86400000)) throw new IndustrialToolError('INVALID_WINDOW');
          last=b;
        }
        const device=deviceFor((await api.overview()).devices,deviceCode);
        if (!raw(device)) throw new HttpError(403,'未授权读取该设备的数值采样');
        const specs=metrics.map(key=>metricFor(device,key));
        const items:Record<string,unknown>[]=[];
        for (const window of windows) {
          signal?.throwIfAborted();
          let rows:Point[];
          try { rows=await api.history(deviceCode,window.from,window.to); }
          catch (error) {
            signal?.throwIfAborted();
            if (error instanceof HttpError && [401,403].includes(error.status)) throw error;
            continue;
          }
          for (const spec of specs) {
            const result=historyResult(device,spec,rows,window);
            const {kind,title,source,summary,metric,coverage,sampleCount,from,to}=result;
            const facts={kind,title,source,summary,deviceCode,metric,coverage,sampleCount,from,to};
            items.push('average' in result?{...facts,unit:result.unit,average:result.average,minimum:result.minimum,
              maximum:result.maximum,lastValue:result.lastValue,firstBreach:result.firstBreach,
              sampleMinutes:result.sampleMinutes,breachCount:result.breachCount,
              threshold:result.threshold,thresholdDirection:result.thresholdDirection}:facts);
          }
        }
        return {items};
      }),
    defineTool('compare_metrics','对齐比较指标','计算同步相关与正负两小时的时滞相关。受限通道仅作先后顺序判断。',
      dataReadSchemas.compare_metrics,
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
      dataReadSchemas.scan_workshop_anomalies,async ({deviceCodes,from,to})=>{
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

function manualScope(focus: string, codes: string[], query: string) {
  if (!codes.length || !query || focus === '应急处置') return;
  // Shift and incident procedures can be relevant even when equipment is named.
  const generalProcedure = /工单|交班|交接|值班|巡检|验收|应急|停机|上报|通报|点检周期|通用|手册目录|全部规程|所有规程/;
  const dataQuality = /缺测|断档|缺口|漏采|没数据|没更新|不更新|断了|恢复|关闭|阈值|数据超时|不动了|没刷新|断点/;
  const workflow = /工单.{0,8}(?:关|完成).{0,6}告警|(?:没查完|未完成|没处理完).{0,8}交班|(?:数据|采样)(?:不更新|没更新)|历史告警.{0,6}关闭.{0,10}恢复|曲线.{0,5}缺一段.{0,10}恢复/;
  if (workflow.test(query) && !separateChecks(query) &&
      !/联锁|联动|应急|掉速|降速|反馈|超温|温度|过流|专项|排查步骤|点检|巡检|停机|阈值|故障|原因|压力|电流|流量|转速|验收/.test(query)) {
    return 'general' as const;
  }
  if (generalProcedure.test(query) || dataQuality.test(query)) return;
  const named = new Set(deviceMentions(query).map(item => item.code));
  // A separately requested check can be reduced to the one authorized
  // device by the coordinator. Never add the other names back to the scope.
  if (codes.length === 1) {
    if (named.has(codes[0]) && (named.size === 1 || separateChecks(query)) &&
        /掉速|降速|反馈不一致|反馈对不上|炉温过高|温度冲|过流|流量偏低/.test(query) &&
        !/关联|联动|联锁|因果|同时|权限|申请|审批/.test(query)) return 'individual' as const;
    return;
  }
  if ([...named].some(code => !codes.includes(code))) return;
  const related = codes.every(code => processPeers(code).some(peer => codes.includes(peer)));
  if (!related && separateChecks(query) && codes.every(code => named.has(code))) {
    return 'individual' as const;
  }
  if (!related || focus === '现场SOP') return;
  if (/联锁|转速|降速|掉速|烟道|炉温|静压|过流|电流|液压|除鳞|轧制|配方|供水|流量|变频|温度|压力|反馈|机理|复盘|越限判定|工艺关联/.test(query)) {
    return 'equipment' as const;
  }
}

export function maintenanceTools(api: IndustrialClient) {
  return [
    defineTool('search_knowledge','检索分级运维规程','在核验后的设备范围内查询规程。',
      Type.Object({focus,deviceCodes:limitDevices,query:Type.Optional(Type.String({maxLength:600}))},strict),async ({focus,deviceCodes,query})=>{
        const {devices}=await api.knowledgeAccess(deviceCodes);
        const scope = manualScope(focus, deviceCodes, query ?? '');
        const encrypted=await api.searchVaultKnowledge(focus, deviceCodes, scope);
        if (!Array.isArray(encrypted.chunks)) throw new Error('规程检索结果无效');
        const local=await searchMaintenanceKnowledge(focus,deviceCodes,devices,query,encrypted.chunks);
        const result={
          chunks:local.chunks,
          applicability:local.applicability,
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
