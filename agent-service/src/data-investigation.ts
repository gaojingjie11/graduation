import { Type } from 'typebox';
import { Compile } from 'typebox/compile';
import { dataReadSchemas, strict, windowFields, workstationCode } from './agent-contract.js';
import { deviceMentions, impliedRelatedScope, requestedWindow } from './evidence-policy.js';
import type { Alert, Device } from './industrial.js';
import { replaySamplingSummary } from './sampling-summary.js';
import type { Evidence, Task } from './store.js';

export const dataInvestigationLimits = { tools: 4, modelRequests: 4, timeoutMs: 10000 };

export const investigationTools = {
  query_alarms: {label:'查询设备告警', description:'按单台设备和时间范围查告警。告警指标与时间可作为下一步选择采样的依据。',
    schema:Type.Object({deviceCode:workstationCode,...windowFields},strict)},
  query_metric_history: {label:'分析指标采样', description:'读取一台设备的一个指标，得到覆盖范围、越限和变化统计。',
    schema:dataReadSchemas.query_metric_history},
  query_device_history: {label:'分析同设备多项采样', description:'一次读取同台设备的多项指标，共享同一时间范围。',
    schema:dataReadSchemas.query_device_history},
  compare_metrics: {label:'对齐比较指标', description:'比较两个指标的同窗采样、越限先后和时间相关性。',
    schema:dataReadSchemas.compare_metrics},
  scan_workshop_anomalies: {label:'巡检设备状态', description:'检查授权范围内指定设备的越限和恢复状态。',
    schema:dataReadSchemas.scan_workshop_anomalies},
};
type InvestigationTool = keyof typeof investigationTools;
const validators = new Map(Object.entries(investigationTools).map(([name, tool]) => [name, Compile(tool.schema)]));

export function investigationQuestion(task: Task) {
  return task.prompt.split('【工况：',1)[0].trim();
}

export function requestsStagedInvestigation(task: Task) {
  const question = investigationQuestion(task);
  return /先.{0,48}(?:再|然后|接着)|(?:根据|按).{0,32}(?:告警|异常|采样|查到).{0,22}(?:选择|挑|决定|补查)|逐步排查|自行排查/u.test(question)
    && /告警|越限|趋势|采样|异常|波动/u.test(question);
}

const stagedSamplingLookup = /^(?:请|帮我)?先(?:查|看)(?:一下)?[A-Z][A-Z0-9]*-\d{2}(?:在)?[\d:年月日到至~—-]+的?告警[，,]?(?:再|然后)(?:根据|按)(?:告警|结果)(?:选择|选|挑)指标(?:查|看|查询)采样[。？?]?$/u;

export function stagedMaintenanceLookup(task:Task) {
  const question=investigationQuestion(task).replace(/\s/gu,'').replace(/[。？！]+$/u,'');
  const manual=question.match(/^(.*)[，,](?:并|再)?(?:按|参考|结合)(?:现场|运维|点检)?(?:规程|手册)(?:给出|列出)(?:核查顺序|核查步骤|排查步骤)$/u);
  if (manual && stagedSamplingLookup.test(manual[1])) {
    const devices=deviceMentions(manual[1]);
    if (devices.length===1) return {deviceCode:devices[0].code,sampling:manual[1],orders:false};
  }
  const [sampling,orders,readOnly,...extra] = task.prompt.split(/[。！？]/u).map(clause=>clause.trim());
  if (!sampling || !orders || !/^只(?:做)?查询$/u.test(readOnly ?? '') ||
      extra.some(Boolean) || !stagedSamplingLookup.test(sampling.replace(/\s/g,''))) return;
  const [workorderClause,manualClause,...other] = orders.split(/[，,]/u);
  const [device,...otherDevices] = deviceMentions(workorderClause);
  if (!device || otherDevices.length || !manualClause || other.length) return;
  const orderShape = workorderClause.slice(0,device.start)+'@'+workorderClause.slice(device.end);
  const manualShape = manualClause.replace(new RegExp(device.code,'ig'),'').replace(/\s/g,'');
  if (!/^(?:查看|查询|查一下|列出)@(?:的|最近)?(?:检修)?工单$/u.test(orderShape.replace(/\s/g,'')) ||
      !/^(?:参考|查阅|结合)(?:的)?(?:点检|运维|联锁)?(?:规程|手册|SOP)(?:说明怎么核查|列出核查步骤|给出核查建议)$/iu.test(manualShape)) return;
  const codes = [...new Set(deviceMentions(sampling).map(item=>item.code))];
  if (codes.length!==1 || codes[0]!==device.code) return;
  return {deviceCode:codes[0],sampling,orders:true};
}

// Only close a bounded, read-only lookup. Broader analysis still needs the planner.
export function stagedLookupSummary(task: Task, alarms: Evidence, samples: Evidence[]) {
  const question = task.prompt.replace(/\s/g,'');
  if (!stagedSamplingLookup.test(question)) return;
  const window = requestedWindow(task);
  const records = alarms.data as {alerts?: Alert[];deviceCode?:string;from?:string;to?:string};
  if (!window || alarms.actor !== 'data' || alarms.tool !== 'query_alarms' || records.alerts?.length !== 1 ||
      Date.parse(records.from ?? '') !== window.start || Date.parse(records.to ?? '') !== window.end) return;
  const [alarm] = records.alerts;
  const at = Date.parse(alarm.occurredAt);
  if (!(at >= window.start && at <= window.end) || alarm.deviceCode !== records.deviceCode ||
      deviceMentions(task.prompt)[0]?.code !== alarm.deviceCode) return;
  const selected = samples.find(item => {
    const row = item.data as {kind?:string; deviceCode?:string; metric?:string; redacted?:boolean;
      coverage?:{requestedFrom:string;requestedTo:string}; sampleCount?:number};
    return item.actor === 'data' && item.tool === 'query_metric_history' && row.kind === 'history' &&
      !row.redacted && row.deviceCode === alarm.deviceCode && row.metric === alarm.metric && (row.sampleCount ?? 0)>0 &&
      Date.parse(row.coverage?.requestedFrom ?? '') === window.start && Date.parse(row.coverage?.requestedTo ?? '') === window.end;
  });
  if (!selected) return;
  const title = alarm.title.replace(/[\r\n<>[\]*_`]/g,' ').trim();
  const local = (ms:number) => new Date(ms+8*3600000).toISOString().slice(0,16).replace('T',' ');
  return [
    `**${alarm.deviceCode} · ${title}**，告警时间 ${local(at)}（UTC+8） [${alarms.id}]。`,
    `核对时段为 ${local(window.start)} 至 ${local(window.end)}（UTC+8）。`,
    ...replaySamplingSummary([selected]),
  ].join('\n\n');
}

export function investigationScope(task: Task, catalog: {devices: Device[]; start: string; end: string}) {
  const question = investigationQuestion(task);
  const related = impliedRelatedScope(task);
  const named = deviceMentions(question).map(device => device.code);
  const wholeLine = /全厂|全线|全产线|全车间|所有设备|整条产线/u.test(question);
  const allowed = related ?? new Set(named.length ? named : task.deviceCode ? [task.deviceCode] : []);
  if (!wholeLine && !allowed.size) return;
  const devices = catalog.devices.filter(device => device.permissions?.includes('analysis.use') &&
    (wholeLine || allowed.has(device.code)));
  if (!devices.length) return;
  const window = requestedWindow({...task,prompt:question},catalog.end);
  const start = window?.start ?? Date.parse(catalog.start);
  const end = window?.end ?? Date.parse(catalog.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return;
  return {devices, start, end, defaultStart:window ? start : Math.max(start,end-86400000)};
}

export function checkInvestigationRead(name: InvestigationTool, input: unknown, scope: NonNullable<ReturnType<typeof investigationScope>>) {
  if (!validators.get(name)?.Check(input)) throw new Error('数据工具参数无效，请使用目录中的设备、指标和时间范围');
  const args = input as Record<string, unknown>;
  const deviceFor = (value: unknown) => {
    const device = scope.devices.find(item => item.code === value);
    if (!device) throw new Error('该设备未获授权或超出本次排查范围');
    return device;
  };
  const checkMetric = (device: Device, key: unknown) => {
    if (!device.metrics.some(metric => metric.key === key)) throw new Error('该设备没有此指标');
  };
  switch (name) {
    case 'query_alarms': {
      const device = deviceFor(args.deviceCode);
      if (!device.permissions?.includes('alarms.read')) throw new Error('当前账号无该设备告警权限');
      break;
    }
    case 'query_metric_history':
    case 'query_device_history': {
      const device = deviceFor(args.deviceCode);
      for (const metric of Array.isArray(args.metrics) ? args.metrics : [args.metric]) checkMetric(device,metric);
      break;
    }
    case 'compare_metrics': {
      const left = deviceFor(args.leftCode);
      checkMetric(left,args.leftMetric);
      checkMetric(deviceFor(args.rightCode),args.rightMetric);
      if (args.extraLeftMetric) checkMetric(left,args.extraLeftMetric);
      break;
    }
    case 'scan_workshop_anomalies':
      for (const code of (args.deviceCodes as string[] | undefined) ?? []) deviceFor(code);
      break;
  }
  const from = typeof args.from === 'string' ? Date.parse(args.from) : scope.defaultStart;
  const to = typeof args.to === 'string' ? Date.parse(args.to) : scope.end;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < scope.start || to > scope.end || from > to) {
    throw new Error('查询时间超出本次排查范围');
  }
  return {...args, from:new Date(from).toISOString(), to:new Date(to).toISOString(),
    ...(name==='scan_workshop_anomalies' ? {deviceCodes:args.deviceCodes ?? scope.devices.map(device=>device.code)} : {})};
}
