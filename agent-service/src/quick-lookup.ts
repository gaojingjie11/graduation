import type { Device } from './industrial.js';
import { deviceMentions } from './evidence-policy.js';

export type RecordKind = 'workorders' | 'notices';
export type QuickLookup = 'alarms' | 'devices' | 'device_access' | 'my_requests' | 'access_requests' | 'pending_requests' | RecordKind;

const recent = String.raw`(?:最近|近期|近来)(?:有(?:没有|哪些|什么|啥)?|的)?`;
const attention = String.raw`(?:值得(?:我)?关注的?|(?:我)?需要留意的?)`;
const recentAlarms = new RegExp(`^${recent}(?:${attention})?(?:告警|警告|警报)(?:吗|么)?(?:有哪些|有什么|${attention})?$`, 'u');
const recentRecords = new RegExp(`^${recent}(检修工单|工单|班次通报|交接班通报|通报|班次通知|通知)(?:吗|么|呢|有哪些|有什么)?$`, 'u');
const analysisDevices = /^(?:我(?:现在)?(?:能|可以)分析(?:哪些|哪几台)设备|(?:查看|列出)(?:我)?(?:当前)?(?:可|能)分析的设备)$/u;

export function quickLookup(prompt: string): QuickLookup | undefined {
  const question = prompt.replace(/[\s，。？！、,.?!]+/g, '')
    .replace(/^(?:请)?(?:(?:你)?帮我)?(?:查一下|查查|看一下|看看)?/u, '');
  if (recentAlarms.test(question) || /^(?:系统)?(?:最近|近期)(?:系统)?(?:有(?:没有|什么|哪些)|的)(?:报警|告警|警告|警报)(?:的)?(?:呢|呀|吗|么)?$/u.test(question)) return 'alarms';
  if (analysisDevices.test(question) ||
      /^(?:我|当前账号)(?:现在|目前)?(?:能|可以)(?:看到|看|查到|查看|看分析|分析)(?:多少|几)(?:个|台)?设备$/u.test(question)) return 'devices';
  if (/^(?:现在|目前)?我(?:现在|目前)?给你授权了?(?:什么|哪些|哪几台)设备$/u.test(question)) return 'device_access';
  if (/^(?:我|当前账号)(?:现在)?(?:能|可以)(?:查看|管理|管|查)(?:哪些|哪几台)设备$/u.test(question)) return 'device_access';
  if (/^(?:当前|现在|还有|有)?(?:有哪些|有没有|哪些|什么|啥)?(?:待审批|等我审批|待我审批|待审核)的?(?:协查|权限)申请[吗呢]?$|^(?:协查|权限)申请(?:还有|有)?哪些待审批的?$/u.test(question)) return 'pending_requests';
  if (/^(?:我提交的|我的)(?:协查|权限)申请(?:怎么样了|到哪一步了|通过了吗|进度如何|审批进度|进度|有哪些)?$/u.test(question)) return 'my_requests';
  if (/^(?:查询|查看|列出|最近的?|有哪些|有什么)?(?:协查|权限)申请(?:有哪些|进度|列表)?$/u.test(question)) return 'access_requests';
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
  // Keep a read request on its deterministic path when all trailing clauses
  // explicitly forbid mutations. A second business goal still needs planning.
  const clauses=shape.replace(/(别|不要|不必|无需|不用)(创建|新建|建单|关闭|更新|流转)(?:也|并且|同时)(?=别|不要|不必|无需|不用)/gu,'$1$2，').split(/[，,。；;！？]+/u).filter(Boolean);
  if (workorderRead.test(clauses[0] ?? '') &&
      clauses.slice(1).every(clause=>/^(?:(?:先|也)?(?:别|不要|不必|无需|不用)(?:创建|新建|建单|关闭|更新|流转)(?:任何)?(?:工单)?|只(?:做)?查询|只读)$/u.test(clause))) {
    return {mode:'read' as const, deviceCode:device.code};
  }
  if (workorderCreate.test(shape.replace(dispatchSuffix,''))) return {mode:'create' as const, deviceCode:device.code};
}

export const workorderStatus: Partial<Record<string, string>> = {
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

export function orderDetailSummary(record: Record<string, unknown>, reference: string) {
  const status = workorderStatus[String(record.status)] ?? '状态待核对';
  const time = Date.parse(String(record.updatedAt));
  const note = plain(record.completionNote,800);
  return [
    '**' + plain(record.id,64) + '** · ' + plain(record.deviceCode,32) + ' · ' + status + ' [' + reference + ']',
    plain(record.title,200),
    Number.isFinite(time) ? '上次更新于 ' + localTime.format(time) + '（UTC+8）。' : '',
    note ? '处理记录为“' + note + '”。' : '当前可见记录中没有结单说明。',
  ].filter(Boolean).join('\n\n');
}

// Device-wide orders are candidates for review, not proof of an incident link.
export function activeOrderAdvice(records:Record<string,unknown>[],ref:string,hasMore=false) {
  const first=records[0];
  if (!first) return '最近可见的工单中未发现未完成项 ['+ref+']。';
  const status=workorderStatus[String(first.status)] ?? '状态待核对';
  const others=records.length>1 || hasMore ? '等在途工单' : '';
  return '先核对已有工单 '+plain(first.id,64)+'（'+status+'）'+others+'是否覆盖这次异常，避免重复建单 ['+ref+']。';
}

export function linkedWorkorderAdvice(records: Record<string, unknown>[], reference: string, hasMore: boolean, canManage: boolean) {
  const lines = records.slice(0,3).map(item=>{
    const id = plain(item.id,64);
    const status = workorderStatus[String(item.status)] ?? '状态待核对';
    return `**${id}**（${status}）`;
  });
  if (!lines.length) return `在可查看的${hasMore ? '近期' : ''}工单中未找到关联记录 [${reference}]。`;
  const next = records.some(item=>item.status==='open' || item.status==='in_progress')
    ? canManage ? '可在工单里记录核查结果。' : '可把核查结果交给负责处理工单的同事。'
    : '可打开工单查看原处理记录。';
  return `关联工单 ${lines.join('、')}${hasMore || records.length > lines.length ? '等' : ''} [${reference}]。${next}`;
}

export function recentRecordsSummary(kind: RecordKind, records: Record<string, unknown>[], reference: string, deviceCode?: string, limit=3) {
  const label = kind === 'workorders' ? '检修工单' : '班次通报';
  const scope = deviceCode ? deviceCode + ' ' : '当前可见范围内';
  if (!records.length) return scope + '暂无' + label + ' [' + reference + ']。';
  const lines = records.slice(0, limit).map(item => {
    const time = Date.parse(String(kind === 'workorders' ? item.updatedAt : item.createdAt));
    const stamp = Number.isFinite(time) ? localTime.format(time) : '';
    const status = workorderStatus[String(item.status)];
    const details = kind === 'workorders'
      ? [plain(item.id, 64), plain(item.deviceCode, 32), status, stamp]
      : [stamp, plain(item.groupName, 40)];
    const title = plain(item.title, 100) || label;
    const summary = kind === 'notices' ? plain(item.content, limit===1 ? 50 : 100) : '';
    return '- **' + title + '**' + (details.some(Boolean) ? ' · ' + details.filter(Boolean).join(' · ') : '') +
      (summary ? '\n  ' + summary : '');
  });
  const prefix=deviceCode ? deviceCode+' ' : '';
  const heading=records.length>limit ? '仅展示最近 '+limit+' 条可见'+label : '最近 '+lines.length+' 条可见'+label;
  return prefix + heading + '（UTC+8） [' + reference + ']\n\n' + lines.join('\n');
}

export function accessRequestsSummary(records: Record<string, unknown>[], reference: string, pendingOnly = false,limit=3) {
  if (pendingOnly) {
    records = records.filter(item => item.status === 'pending');
    if (!records.length) return '当前可见的协查申请中没有待审批项 [' + reference + ']。';
  }
  if (!records.length) return `当前可见的协查申请为 0 条 [${reference}]。`;
  const statuses: Partial<Record<string,string>> = {pending:'待审批',approved:'已批准',rejected:'已拒绝'};
  const lines = records.slice(0,limit).map(item=>{
    const scope = [plain(item.requester,60), plain(item.deviceCode,32), plain(item.groupName,60), plain(item.roleName,60)].filter(Boolean).join(' · ');
    const reason = plain(item.reason,120);
    const status = statuses[String(item.status)] ?? '状态待核对';
    return `- ${plain(item.id,64)} · ${scope ? scope+' · ' : ''}${status}${reason ? '。'+reason : ''}`;
  });
  const label = pendingOnly ? '待审批的协查申请' : '可见协查申请';
  return `${label}（列出 ${lines.length} 条） [${reference}]\n\n` + lines.join('\n');
}

export function analysisDevicesSummary(devices: Device[], reference: string, includeHistoryAccess = false) {
  const allowed = devices.filter(device => device.permissions?.includes('analysis.use'));
  if (!allowed.length) return '当前账号没有可分析的设备 [' + reference + ']。';
  if (!includeHistoryAccess && allowed.length>4) {
    return '你可以分析 ' + allowed.length + ' 台设备 ['+reference+']。\n\n' +
      allowed.map(device=>plain(device.name,36)+'（'+plain(device.code,32)+'）').join('、');
  }
  const names = allowed.map(device => {
    const name = plain(device.name,80)+'（'+plain(device.code,32)+'）';
    if (!includeHistoryAccess) return name;
    return name + (device.permissions?.includes('telemetry.read') ? ' · 有历史采样读取权限' : ' · 无历史采样读取权限');
  });
  return '你可以分析这 ' + allowed.length + ' 台设备 [' + reference + ']\n\n- ' + names.join('\n- ');
}

export function deviceAccessSummary(devices: Device[], reference: string) {
  const scopes = [
    ['analysis.use', 'AI 分析'], ['telemetry.read', '历史采样'], ['workorder.read', '查看工单'], ['workorder.manage', '创建与处理工单'],
  ];
  const rows = scopes.map(([permission, label]) => {
    const codes = devices.filter(device => device.permissions?.includes(permission)).map(device => plain(device.code, 32));
    return '- ' + label + ' · ' + (codes.join('、') || '无');
  });
  return '当前分析目录内的设备权限 [' + reference + ']\n\n' + rows.join('\n');
}
