import { Type, type Static } from 'typebox';
import { Compile } from 'typebox/compile';

export const strict = { additionalProperties: false } as const;
export const workstationCode = Type.String({ pattern: '^[A-Z][A-Z0-9]*-[0-9]{2}$', maxLength: 16 });
export const metricKey = Type.String({ pattern: '^[a-z][a-zA-Z0-9_]{0,31}$' });
export const instant = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,9})?(?:Z|[+-]\\d{2}:\\d{2})$', maxLength: 40 });
export const windowFields = { from: Type.Optional(instant), to: Type.Optional(instant) };
export const limitDevices = Type.Array(workstationCode, { minItems: 1, maxItems: 10, uniqueItems: true });
// The adaptive worker can choose these reads. MCP enforces the same argument schemas.
export const dataReadSchemas = {
  query_metric_history: Type.Object({deviceCode:workstationCode,metric:metricKey,...windowFields}, strict),
  query_device_history: Type.Object({
    deviceCode:workstationCode,metrics:Type.Array(metricKey,{minItems:1,maxItems:8,uniqueItems:true}),...windowFields,
  }, strict),
  compare_metrics: Type.Object({
    leftCode:workstationCode,leftMetric:metricKey,rightCode:workstationCode,rightMetric:metricKey,
    extraLeftMetric:Type.Optional(metricKey),...windowFields,
  }, strict),
  scan_workshop_anomalies: Type.Object({deviceCodes:Type.Optional(limitDevices),...windowFields}, strict),
};
export const focus = Type.Union([Type.Literal('异常机理'), Type.Literal('联锁核查'), Type.Literal('现场SOP'), Type.Literal('应急处置')]);
const channel = Type.Object({deviceCode:workstationCode,metric:metricKey},strict);
const legacyDataTask = Type.Object({
  taskKind: Type.Union([Type.Literal('workshop_scan'), Type.Literal('single_trend'), Type.Literal('lead_lag'), Type.Literal('alarms')]),
  deviceCodes: Type.Optional(Type.Array(workstationCode, { minItems: 1, maxItems: 10 })),
  metrics: Type.Optional(Type.Array(metricKey, { minItems: 1, maxItems: 2 })),
  ...windowFields,
}, strict);
export const dataTask = Type.Union([
  Type.Object({taskKind:Type.Literal('lead_lag'),left:channel,right:channel,...windowFields},strict),
  legacyDataTask,
]);
export type DataTask = Static<typeof legacyDataTask>;
export const maintenanceTask = Type.Object({
  focus, deviceCodes: limitDevices,
  evidenceIds: Type.Array(Type.String({pattern: '^E[1-9][0-9]{0,2}$'}), { maxItems: 8, uniqueItems: true }),
}, strict);
export type MaintenanceTask = Static<typeof maintenanceTask>;
const dataValidator = Compile(dataTask), maintenanceValidator = Compile(maintenanceTask);

export function checkDataTask(input: unknown): DataTask {
  if (!dataValidator.Check(input)) throw new Error('数据委派参数不符合设备、指标和时间字段约束');
  if ('left' in input) {
    const {left,right,...request} = input;
    return checkDataTask({...request,deviceCodes:[left.deviceCode,right.deviceCode],metrics:[left.metric,right.metric]});
  }
  const count = input.deviceCodes?.length ?? 0;
  const metrics = input.metrics?.length ?? 0;
  if ((input.taskKind === 'single_trend' && (count !== 1 || metrics !== 1)) ||
    (input.taskKind === 'lead_lag' && (count !== 2 || metrics !== 2)) ||
    ((input.taskKind === 'workshop_scan' || input.taskKind === 'alarms') && metrics !== 0) ||
    (input.taskKind === 'alarms' && count > 1) ||
    [input.from,input.to].some(value => value !== undefined && !Number.isFinite(Date.parse(value))) ||
    (input.from && input.to && Date.parse(input.from) > Date.parse(input.to))) throw new Error('诊断类型、通道数或时间范围不匹配');
  return input;
}

export function checkMaintenanceTask(input: unknown): MaintenanceTask {
  if (!maintenanceValidator.Check(input)) throw new Error('运维委派参数不符合设备、核查类型或证据编号约束');
  return input;
}

// JSON escaping prevents data from closing this marker and becoming surrounding instructions.
export function untrustedEvidence(value: unknown): string {
  return '<untrusted_evidence>\n' + JSON.stringify(value).replace(/[<>&]/g, c => ({'<':'\\u003c','>':'\\u003e','&':'\\u0026'}[c]!)) + '\n</untrusted_evidence>';
}
