import type { Device } from './industrial.js';
import { deviceMentions } from './evidence-policy.js';

export type RecordKind = 'workorders' | 'notices';
export type QuickLookup = 'alarms' | 'devices' | RecordKind;

const recent = String.raw`(?:最近|近期|近来)(?:有(?:没有|哪些|什么|啥)?|的)?`;
const attention = String.raw`(?:值得(?:我)?关注的?|(?:我)?需要留意的?)`;
const recentAlarms = new RegExp(`^${recent}(?:${attention})?(?:告警|警告|警报)(?:吗|么)?(?:有哪些|有什么|${attention})?$`, 'u');
const recentRecords = new RegExp(`^${recent}(检修工单|工单|班次通报|交接班通报|通报)(?:吗|么|呢|有哪些|有什么)?$`, 'u');
const analysisDevices = /^(?:我(?:现在)?(?:能|可以)分析(?:哪些|哪几台)设备|(?:查看|列出)(?:我)?(?:当前)?(?:可|能)分析的设备)$/u;

export function quickLookup(prompt: string): QuickLookup | undefined {
  const question = prompt.replace(/[\s，。？！、,.?!]+/g, '')
    .replace(/^(?:请)?(?:(?:你)?帮我)?(?:查一下|查查|看一下|看看)?/u, '');
  if (recentAlarms.test(question)) return 'alarms';
  if (analysisDevices.test(question)) return 'devices';
  const record = recentRecords.exec(question)?.[1];
  if (record) return record.endsWith('工单') ? 'workorders' : 'notices';
}

const workorderRead = /^(?:(?:查看|查询|查一下|看看|列出)@(?:的)?(?:检修)?工单|@(?:最近|目前)?有(?:哪些|什么|没有)?(?:检修)?工单(?:吗|呢)?)$/u;
const createVerb = '(?:新建|创建|建|开|登记)';
const workorderNoun = '(?:检修工单|检修单|工单)';
const quantity = '(?:一?(?:个|条|张|份))?';
const workorderCreate = new RegExp(`^(?:(?:给|为)@${createVerb}${quantity}${workorderNoun}|${createVerb}${quantity}(?:关于|针对|给|为)?@(?:的)?${workorderNoun})$`, 'u');
const dispatchSuffix = /[，,。；;]\s*(?:(?:再|并)\s*)?(?:派人|安排人|安排人员)(?:去|到现场|现场)?(?:检查|核查|点检)\s*$/u;

export function deviceWorkorderRequest(prompt: string) {
  const question = prompt.trim().replace(/[？?。！!]+$/u, '');
  const devices = deviceMentions(question);
  if (!devices.length || new Set(devices.map(item=>item.code)).size !== 1 ||
      devices.some((item,index)=>index > 0 && !/^[\s()（）]*$/u.test(question.slice(devices[index-1].end,item.start)))) return;
  const [device] = devices;
  const before = question.slice(0,device.start).replace(/[（(]\s*$/u,'');
  const after = question.slice(devices.at(-1)!.end).replace(/^\s*[）)]/u,'');
  const shape = (before + '@' + after).replace(/\s+/gu,'').replace(/^(?:请|麻烦)?(?:你?帮我)?/u,'');
  if (workorderRead.test(shape)) return {mode:'read' as const, deviceCode:device.code};
  if (workorderCreate.test(shape.replace(dispatchSuffix,''))) return {mode:'create' as const, deviceCode:device.code};
}

const workorderStatus: Partial<Record<string, string>> = {
  open: '待处理',
  in_progress: '处理中',
  resolved: '已完成',
  closed: '已完成',
};
const localTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

function plain(value: unknown, limit: number) {
  return typeof value === 'string' ? value.replace(/[\r\n<>\[\]*_`]/g, ' ').trim().slice(0, limit) : '';
}

export function linkedWorkorderAdvice(records: Record<string, unknown>[], reference: string, hasMore: boolean, canManage: boolean) {
  const lines = records.slice(0,3).map(item=>{
    const id = plain(item.id,40);
    const status = workorderStatus[String(item.status)] ?? '状态待核对';
    return `**${id}**（${status}）`;
  });
  if (!lines.length) return `在可查看的${hasMore ? '近期' : ''}工单中未找到关联记录 [${reference}]。`;
  const next = records.some(item=>item.status==='open' || item.status==='in_progress')
    ? canManage ? '可在工单里记录核查结果。' : '可把核查结果交给负责处理工单的同事。'
    : '可打开工单查看原处理记录。';
  return `关联工单 ${lines.join('、')}${hasMore || records.length > lines.length ? '等' : ''} [${reference}]。${next}`;
}

export function recentRecordsSummary(kind: RecordKind, records: Record<string, unknown>[], reference: string, deviceCode?: string) {
  const label = kind === 'workorders' ? '检修工单' : '班次通报';
  const scope = deviceCode ? deviceCode + ' ' : '当前可见范围内';
  if (!records.length) return scope + '暂无' + label + ' [' + reference + ']。';
  const lines = records.slice(0, 3).map(item => {
    const time = Date.parse(String(kind === 'workorders' ? item.updatedAt : item.createdAt));
    const stamp = Number.isFinite(time) ? localTime.format(time) : '';
    const status = workorderStatus[String(item.status)];
    const details = kind === 'workorders'
      ? [plain(item.id, 40), plain(item.deviceCode, 32), status, stamp]
      : [stamp, plain(item.groupName, 40)];
    const title = plain(item.title, 100) || label;
    const summary = kind === 'notices' ? plain(item.content, 100) : '';
    return '- **' + title + '**' + (details.some(Boolean) ? ' · ' + details.filter(Boolean).join(' · ') : '') +
      (summary ? '\n  ' + summary : '');
  });
  return (deviceCode ? deviceCode + ' 最近 ' : '最近 ') + lines.length + ' 条可见' + label + '（UTC+8） [' + reference + ']\n\n' + lines.join('\n');
}

export function accessRequestsSummary(records: Record<string, unknown>[], reference: string) {
  if (!records.length) return `当前可见的协查申请为 0 条 [${reference}]。`;
  const statuses: Partial<Record<string,string>> = {pending:'待审批',approved:'已批准',rejected:'已拒绝'};
  const lines = records.slice(0,3).map(item=>{
    const scope = [plain(item.deviceCode,32), plain(item.groupName,60), plain(item.roleName,60)].filter(Boolean).join(' · ');
    const reason = plain(item.reason,120);
    const status = statuses[String(item.status)] ?? '状态待核对';
    return `- ${plain(item.id,32)} · ${scope ? scope+' · ' : ''}${status}${reason ? '。'+reason : ''}`;
  });
  return `最近 ${lines.length} 条可见协查申请 [${reference}]\n\n` + lines.join('\n');
}

export function analysisDevicesSummary(devices: Device[], reference: string, includeHistoryAccess = false) {
  const allowed = devices.filter(device => device.permissions?.includes('analysis.use'));
  if (!allowed.length) return '当前账号没有可分析的设备 [' + reference + ']。';
  const names = allowed.map(device => {
    const name = plain(device.name,80)+'（'+plain(device.code,32)+'）';
    if (!includeHistoryAccess) return name;
    return name + (device.permissions?.includes('telemetry.read') ? ' · 有历史采样读取权限' : ' · 无历史采样读取权限');
  });
  return '你可以分析这 ' + allowed.length + ' 台设备 [' + reference + ']\n\n- ' + names.join('\n- ');
}
