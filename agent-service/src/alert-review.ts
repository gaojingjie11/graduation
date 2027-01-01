import { matchesAlarmFilter, type AlarmPlan } from './alarm-plan.js';
import type { Alert } from './industrial.js';
import type { Task } from './store.js';

const minute = 60_000;
const hour = 60 * minute;

const disposition = { unacknowledged: '待处理', investigating: '待处理', resolved: '已关闭' };
const severity = { critical: '严重', warning: '预警' };
const shanghaiTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

export function recentAlertSummary(alarms: Alert[], end: number, reference: string, requested?: {from:string;to:string}, deviceCode?: string) {
  const pending = alarms.filter(item => item.dispositionStatus !== 'resolved');
  pending.sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical') ||
    Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  const window = requested
    ? (deviceCode ? deviceCode + ' · ' : '') + shanghaiTime.format(Date.parse(requested.from)) + ' 至 ' + shanghaiTime.format(Date.parse(requested.to)) + '（UTC+8）'
    : '截至最近一次采样（' + shanghaiTime.format(end) + '，UTC+8），回看 24 小时';
  if (!pending.length) {
    return window + (alarms.length ? '，' + alarms.length + ' 条告警均已关闭' : '，授权范围内没有告警') + ' [' + reference + ']。';
  }
  const lines = pending.slice(0, 3).map(alert => {
    const level = severity[alert.severity as keyof typeof severity];
    const state = disposition[alert.dispositionStatus as keyof typeof disposition];
    const details = [level, shanghaiTime.format(Date.parse(alert.occurredAt)), state].filter(Boolean).join(' · ');
    return '- **' + alert.deviceName + '（' + alert.deviceCode + '）** ' + alert.title + '。' + details;
  });
  return window + '，有 **' + pending.length + ' 条告警待关注** [' + reference + ']。\n\n' + lines.join('\n') +
    (pending.length > lines.length ? '\n\n其余 ' + (pending.length - lines.length) + ' 条可在告警中心查看。' : '');
}

export interface AlertReference {
  question: string;
  deviceCode: string;
  title?: string;
  occurredMinute?: number;
  statusOnly?:true;
  occurredAt?:string;
  alertId?: string;
}

export function alertReference(prompt: string): AlertReference | undefined {
  const [question, context] = prompt.split('\n\n【工况：', 2);
  const match = /^([A-Z][A-Z0-9]*-\d{2}) · [^｜\n]+｜告警「([^」\n]+)」，[^\n]+?触发时刻 (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})，[^\n]*】\s*$/.exec(context ?? '');
  if (!match) return;
  const [, deviceCode, title, day, clock] = match;
  const occurredMinute = Date.parse(`${day}T${clock}:00+08:00`);
  if (!Number.isFinite(occurredMinute)) return;
  const alertId = /｜告警编号 ([A-Za-z0-9_-]{1,80})】\s*$/.exec(context ?? '')?.[1];
  return { question, deviceCode, title, occurredMinute, alertId };
}

const defaultReview = /^(?:分析该越限告警的变化过程|分析异常变化过程)、关联设备影响及排查步骤$/u;
const diagnosticQuestion = /^(?:请帮我|帮我|请)?(?:说说|看看|解释一下)?(?:这条告警|这个告警|这次告警|这次异常|这个问题|这是|这个|它)?(?:我)?(?:应该|可以)?(?:发生了什么(?:事)?|怎么(?:处理|解决|排查)|如何(?:处理|解决|排查)|为什么(?:会)?(?:告警|报警|越限)|是什么原因)(?:呢|吗)?$/u;

export function isAlertReviewQuestion(question: string) {
  const clauses = question.split(/[，。？！；,.?!;\r\n]+/u).map(clause => clause.trim()).filter(Boolean);
  return clauses.length > 0 && clauses.every(clause => defaultReview.test(clause) || diagnosticQuestion.test(clause));
}

export function isLinkedWorkorderLookup(question: string, deviceCode: string) {
  const namedDevices = question.match(/\b[A-Z][A-Z0-9]*-\d{2}\b/gi) ?? [];
  return /告警|报警|越限/u.test(question) &&
    /(?:关联|对应|相关)(?:的)?(?:检修|维修)?(?:工单|单子)/u.test(question) &&
    /查|核对|状态|进度|有没有|有无/u.test(question) &&
    namedDevices.every(code => code.toUpperCase() === deviceCode) &&
    !/根因|原因|影响|变化过程|趋势|排查步骤|怎么处理|创建|新建|派工|生成|提交|关闭(?:这|该|告警|工单)|撤销|更新/u.test(question);
}

export function alertStatusSummary(alert: Alert, lastSample: string, reference: string) {
  const state = disposition[alert.dispositionStatus as keyof typeof disposition] ?? '状态待核对';
  const eventTime = shanghaiTime.format(Date.parse(alert.occurredAt));
  const last = Date.parse(lastSample);
  return [
    `${alert.deviceCode} · ${alert.title}（${alert.id}）[${reference}]`,
    `- 告警处理状态为${state}，触发于 ${eventTime}（UTC+8）。[${reference}]`,
    Number.isFinite(last)
      ? `- 平台末次采样批次为 ${shanghaiTime.format(last)}（UTC+8）。[${reference}]`
      : '- 暂时无法确定平台末次采样时间。',
  ].join('\n');
}

export function referencedAlert(results: unknown, ref: NonNullable<ReturnType<typeof alertReference>>) {
  if (!Array.isArray(results)) return;
  const matches = (results as Alert[]).filter(alert => ref.occurredMinute === undefined
    ? ref.alertId === alert.id && (!ref.occurredAt || (ref.occurredAt===alert.occurredAt && ref.title===alert.title && ref.deviceCode===alert.deviceCode))
    : alert.deviceCode === ref.deviceCode && (!ref.alertId || alert.id === ref.alertId) &&
      alert.title === ref.title && Math.floor(Date.parse(alert.occurredAt) / minute) * minute === ref.occurredMinute);
  if (matches.length === 1) return matches[0];
}

const adviceQuestion = /^(?:那[，,]?|所以[，,]?)?(?:你觉得)?(?:接下来|下一步)?(?:这条告警|这个告警|这件事)?(?:我)?(?:该|应该|可以|要)?(?:怎么(?:办|做|排查|处理)|如何(?:排查|处理)|先做什么|下一步(?:呢)?)(?:呢|好)?$/u;

// A list can supply a single incident only when its displayed filter is unambiguous.
export function singleListedAlarm(previous:Task) {
  if (previous.outcome && previous.outcome !== 'complete') return;
  const reads=previous.evidence.filter(e=>e.tool==='query_alarms' && e.actor==='data');
  if (reads.length!==1) return;
  const data=reads[0].data as {alerts?:Alert[];filter?:AlarmPlan['filter'];alertsTruncated?:boolean;stats?:{totalCount:number}};
  if (!Array.isArray(data?.alerts) || data.alertsTruncated || (data.stats && data.stats.totalCount!==data.alerts.length)) return;
  const rows=data.alerts.filter(row=>matchesAlarmFilter(row,data.filter));
  if (rows.length !== 1 || !rows[0].id || !/^[A-Za-z0-9_-]{1,80}$/u.test(rows[0].id)) return;
  const alert = rows[0];
  // A linked-order check keeps the same incident. General device workorders
  // or additional measurements introduce a second possible subject.
  for (const item of previous.evidence) {
    if (item === reads[0] || item.tool === 'get_catalog') continue;
    const record = item.data as {recordType?:string; deviceCode?:string; alertId?:string};
    if (item.tool !== 'query_platform_records' || item.actor !== 'coordinator' ||
        record?.recordType !== 'workorders' || record.alertId !== alert.id || record.deviceCode !== alert.deviceCode) return;
  }
  return alert;
}

export type AlarmContext =
  | { kind: 'none' }
  | { kind: 'unresolved'; turn: number }
  | { kind: 'single'; turn: number; alert: Alert };

// Rebuild from the scoped evidence on each turn. Never persist a second,
// potentially stale copy of the user's last selected incident.
export function previousAlarm(task: Task, previous?: Task): AlarmContext {
  if (!previous?.turn || task.turn !== previous.turn + 1 || previous.status !== 'completed' ||
      previous.owner !== task.owner || previous.conversationId !== task.conversationId ||
      task.alertId || task.resumeOnly || task.benchmarkScheme || previous.benchmarkScheme ||
      task.prompt.includes('【工况') ||
      !previous.evidence.some(item => item.actor === 'data' && item.tool === 'query_alarms')) {
    return {kind:'none'};
  }
  const alert = singleListedAlarm(previous);
  if (!alert || (task.deviceCode && task.deviceCode !== alert.deviceCode)) {
    return {kind:'unresolved', turn:previous.turn};
  }
  return {kind:'single', turn:previous.turn, alert};
}

export function alertAdviceReference(task: Task, previous?: Task): AlertReference | undefined {
  if (!previous || previous.status !== 'completed' || task.alertId || task.benchmarkScheme ||
    previous.benchmarkScheme || previous.owner !== task.owner || previous.conversationId !== task.conversationId ||
    (task.turn !== undefined && previous.turn !== task.turn - 1) ||
    !adviceQuestion.test(task.prompt.trim().replace(/[？?。！!]+$/u,''))) return;

  const attachment = alertReference(previous.prompt);
  const ref = previous.alertId
    ? {question:'', deviceCode:previous.deviceCode, alertId:previous.alertId} : attachment;
  const alarms = previous.evidence.flatMap(item=>{
    if (item.actor !== 'data' || item.tool !== 'query_alarms') return [];
    const data = item.data as {alerts?: unknown} | null;
    return Array.isArray(data?.alerts) ? data.alerts : [];
  });
  const alarm = ref ? referencedAlert(alarms,ref) : singleListedAlarm(previous);
  if (!alarm || !/^[A-Za-z0-9_-]{1,80}$/.test(alarm.id) ||
    (task.deviceCode && alarm.deviceCode !== task.deviceCode)) return;
  return {question:task.prompt,deviceCode:alarm.deviceCode,alertId:alarm.id};
}

export function alertAdviceSummary(alert: Alert, reference: string) {
  const time = shanghaiTime.format(Date.parse(alert.occurredAt));
  const subject = `**${alert.deviceCode} · ${time}（UTC+8）** 这次告警`;
  const check = '对照告警前后的采样和当班记录，核实当时的运行工况';
  return alert.dispositionStatus === 'resolved'
    ? `${subject}已关闭。复盘时可${check} [${reference}]。`
    : `建议先复核 ${subject}，${check} [${reference}]。`;
}

// The two exhaust branches in the line schematic each pair one furnace with its own fan.
export function exhaustPeer(code: string): { code: string; metric: string } | undefined {
  const match = /^(IDF|RHF)-(0[12])$/.exec(code);
  if (!match) return;
  return match[1] === 'IDF' ? { code: 'RHF-' + match[2], metric: 'pressure' }
    : { code: 'IDF-' + match[2], metric: 'rpm' };
}

export function alertLookupWindow(occurredMinute: number) {
  return { from: new Date(occurredMinute).toISOString(), to: new Date(occurredMinute + minute - 1).toISOString() };
}

export function alertSamplingWindow(alert: Alert) {
  const at = Date.parse(alert.occurredAt);
  return { from: new Date(at - 4 * hour).toISOString(), to: new Date(at + 4 * hour).toISOString() };
}

