import type { Task, Evidence } from './store.js';
import type { ConversationContext } from './context.js';
import type { Overview } from './industrial.js';
import type { DataTask } from './agent-contract.js';

const metrics: [string, RegExp][] = [
  ['pressure', /烟道静压|烟道压力|出口压力|压力|静压|(?:系统)?油压|\bpressure\b/gi],
  ['temperature', /炉温|均热段温度|温度|(?:液压)?油温|\btemperature\b/gi],
  ['rpm', /转速|\brpm\b/gi], ['current', /电流|\bcurrent\b/gi],
  ['frequency', /频率|\bfrequency\b/gi], ['flow', /流量|\bflow\b/gi],
  ['speed', /带钢速度|输送速度|线速度|速度|\bspeed\b/gi], ['force', /轧制力|\bforce\b/gi],
];

export function evidenceRequest(prompt = '') {
  const lookup = /查询|继续查|再查|补查|调取|拉取|查一下|查下|检索|计算|对比|比较/.test(prompt);
  const contextOnly = !lookup && /总结|摘要|整理|归纳|复述|解释|刚才.*(?:什么|哪个|哪台|说)|上一轮.*(?:结论|结果)/.test(prompt);
  const correlation = !contextOnly && /相关系数|相关性|计算.*相关|关联分析/.test(prompt);
  const history = !contextOnly && (correlation || /历史|同期|采样|曲线|趋势|变化|窗口|分布|昨天|昨日|首次越限|越限先后/.test(prompt));
  return { contextOnly, correlation, metrics: history ? metrics.filter(([, re]) => [...prompt.matchAll(re)].length).map(([key]) => key) : [],
    trend: !contextOnly && (correlation || /变化|趋势|曲线/.test(prompt)) };
}

interface Mention { code: string; start: number; end: number }
function deviceMentions(prompt: string): Mention[] {
  const names = /\b[A-Z]{2,5}-\d{2}\b|(?:[12一二]\s*号\s*)(?:炉\s*)?(?:烟气)?引风机|[12一二]\s*号\s*风机|[12一二]\s*号\s*(?:步进梁)?(?:加热)?炉|(?:出炉)?输送辊道|(?:高压)?除鳞泵|(?:粗轧)?液压站|粗轧(?:机组?)?|精轧(?:机组?)?|(?:层流冷却)?供水泵/gi;
  return Array.from(prompt.matchAll(names), (m) => {
    const name = m[0];
    let code = name.toUpperCase();
    if (/号/.test(name)) code = (/风机/.test(name) ? 'IDF-' : 'RHF-') + (/^[1一]/.test(name) ? '01' : '02');
    else if (/辊道/.test(name)) code = 'RLT-01';
    else if (/除鳞泵/.test(name)) code = 'HPP-01';
    else if (/液压站/.test(name)) code = 'HYD-01';
    else if (/粗轧/.test(name)) code = 'RM-01';
    else if (/精轧/.test(name)) code = 'FM-01';
    else if (/供水泵/.test(name)) code = 'CLP-01';
    return { code, start: m.index!, end: m.index! + name.length };
  });
}

interface Channel { metric: string; code?: string }
function requestedChannels(task: Task): Channel[] {
  const prompt = task.prompt ?? '';
  const request = evidenceRequest(prompt);
  const devices = deviceMentions(prompt);
  const catalog = overviewFor(task)?.devices ?? [];
  const channels: Channel[] = [];
  for (const [metric, re] of metrics) {
    if (!request.metrics.includes(metric)) continue;
    for (const match of prompt.matchAll(re)) {
      const previous = devices.filter(d => d.start <= match.index!);
      const nearest = previous.at(-1) ?? devices[0];
      const codes = new Set<string>();
      if (nearest) {
        codes.add(nearest.code);
        // A shared metric after a list such as “1号炉和2号炉的炉温”.
        for (let i = previous.length - 2; i >= 0; i--) {
          if (!/^[\s、与和及跟，,（）()]*$/.test(prompt.slice(previous[i].end, previous[i + 1].start))) break;
          codes.add(previous[i].code);
        }
      } else if (task.deviceCode) {
        const focus = catalog.find(d => d.code === task.deviceCode);
        // A focused furnace can still be compared with a fan channel.
        if (!request.correlation || !focus?.metrics || focus.metrics.some(m => m.key === metric)) codes.add(task.deviceCode);
      }
      for (const code of codes.size ? codes : [undefined]) {
        if (!channels.some(c => c.metric === metric && c.code === code)) channels.push({ metric, code });
      }
    }
  }
  return channels;
}

function overviewFor(task: Task) {
  return task.evidence.find(e => (e.tool === 'get_overview' || e.tool === 'get_catalog'))?.data as Partial<Overview> | undefined;
}

const explicitInterval = /(\d{4}-\d\d-\d\d)[ T](\d{1,2}:\d\d(?::\d\d(?:\.\d+)?)?)(Z|[+-]\d\d:\d\d)?\s*(?:至|到|~|～|—|-)\s*(?:(\d{4}-\d\d-\d\d)[ T])?(\d{1,2}:\d\d(?::\d\d(?:\.\d+)?)?)(Z|[+-]\d\d:\d\d)?/gi;

function requestedWindow(task: Task): { start: number; end: number } | undefined {
  const prompt = task.prompt ?? '';
  const interval = [...prompt.matchAll(explicitInterval)][0];
  if (interval) {
    const [, day, start, startZone = '+08:00', endDay = day, end, endZone = startZone] = interval;
    const parseTime = (date: string, time: string, zone: string) =>
      Date.parse(`${date}T${time.replace(/^\d:/, '0$&')}${zone}`);
    return { start: parseTime(day, start, startZone), end: parseTime(endDay, end, endZone) };
  }
  const stamps: string[] = prompt.match(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?/gi) ?? [];
  const parse = (stamp: string) => Date.parse(stamp.replace(' ', 'T') + (/Z$|[+-]\d\d:\d\d$/i.test(stamp) ? '' : '+08:00'));
  if (stamps.length >= 2) return { start: parse(stamps[0]), end: parse(stamps[1]) };
  const dates = prompt.match(/\d{4}-\d\d-\d\d/g) ?? [];
  if (!stamps.length && dates.length === 2) return { start: parse(dates[0] + 'T00:00'), end: parse(dates[1] + 'T00:00') + 86400000 - 1 };
  let day = dates.length ? dates[0] : undefined;
  if (/昨天|昨日/.test(prompt)) {
    const end = Date.parse(overviewFor(task)?.end ?? '');
    if (!Number.isFinite(end)) return { start: NaN, end: NaN };
    day = new Date(end + 8 * 3600000 - 86400000).toISOString().slice(0, 10);
  }
  if (day) {
    const hours = prompt.match(/(\d{1,2}:\d{2})\s*(?:至|到|~|～|—|-)\s*(\d{1,2}:\d{2})/);
    if (hours) return { start: parse(day + 'T' + hours[1].padStart(5, '0')), end: parse(day + 'T' + hours[2].padStart(5, '0')) };
    if (stamps.length) return;
    const start = parse(day + 'T00:00');
    return { start, end: start + 86400000 - 1 };
  }
}

interface Series { deviceCode?: string; metric?: string; sampleCount?: number; from?: string; to?: string }
interface Comparison { left?: Series; right?: Series; alignedSamples?: number; redacted?: boolean }
function supports(task: Task, item: Evidence, channel: Channel): boolean {
  const minimum = evidenceRequest(task.prompt).trend ? 2 : 1;
  const data = item.data as Series & Comparison;
  const window = requestedWindow(task);
  const cadence = (overviewFor(task)?.sampleMinutes ?? 5) * 60000;
  const series = item.tool === 'query_metric_history' ? [data] :
    item.tool === 'compare_metrics' && ((data.alignedSamples ?? 0) >= minimum || data.redacted) ? [data.left, data.right] : [];
  return series.some(s => {
    if (!s || s.metric !== channel.metric || (channel.code && s.deviceCode !== channel.code) || (!data.redacted && (s.sampleCount ?? 0) < minimum)) return false;
    if (!window) return true;
    const overview = overviewFor(task);
    const start = overview?.start ? Math.max(window.start, Date.parse(overview.start)) : window.start;
    const end = overview?.end ? Math.min(window.end, Date.parse(overview.end)) : window.end;
    const first = Date.parse(s.from ?? (data.redacted ? data.from ?? '' : '')) - start, last = end - Date.parse(s.to ?? (data.redacted ? data.to ?? '' : ''));
    return first >= 0 && first < cadence && last >= 0 && last < cadence;
  });
}

function available(task: Task, c: Channel) {
  const catalog = overviewFor(task)?.devices;
  if (!catalog) return true;
  return catalog.some(d => (!c.code || c.code === d.code) && d.metrics.some(m => m.key === c.metric));
}

export function unavailableScope(task: Task) {
  const window = requestedWindow(task);
  const overview = overviewFor(task);
  return {
    outside: !!window && !!overview?.start && !!overview.end &&
      (window.start > Date.parse(overview.end) || window.end < Date.parse(overview.start)),
    channels: requestedChannels(task).filter(c => !available(task, c)),
  };
}

export function missingChannels(task: Task, records: Evidence[]) {
  if (unavailableScope(task).outside) return [];
  return requestedChannels(task).filter(c => available(task, c) && !records.some(e => supports(task, e, c))).map(c => [c.code, c.metric].filter(Boolean).join(' '));
}

function replayTime(ms: number) {
  return new Date(ms + 8 * 3600000).toISOString().slice(0, -1) + '+08:00';
}

// Only prefetch an explicit, single replay window. Ambiguous follow-ups use the existing planner.
export function directSamplingTask(task: Task): DataTask | undefined {
  const prompt = task.prompt ?? '';
  if (evidenceRequest(prompt).contextOnly ||
      /账号|权限|协查|工单|通报|审批|提案|导航|规程|手册|联锁|最近|昨天|昨日|今天|刚才|上一轮|历史会话|分别查|另(?:查|一)|不要查|无需查|不用查/.test(prompt)) return;
  if ([...prompt.matchAll(explicitInterval)].length !== 1 ||
      /\d{4}-\d\d-\d\d|\d{1,2}:\d\d/.test(prompt.replace(explicitInterval, ''))) return;
  const window = requestedWindow(task);
  if (!window || !Number.isFinite(window.start) || !Number.isFinite(window.end) || window.start >= window.end) return;
  const channels = requestedChannels(task);
  const codes = new Set(deviceMentions(prompt).map(item => item.code));
  if (!channels.every(item => item.code && codes.has(item.code)) ||
      new Set(channels.map(item => item.code)).size !== codes.size) return;
  const comparison = evidenceRequest(prompt).correlation || /对比|比较|对照|先后|时滞/.test(prompt);
  if (channels.length !== (comparison ? 2 : 1)) return;
  return {
    taskKind: comparison ? 'lead_lag' : 'single_trend',
    deviceCodes: channels.map(item => item.code!),
    metrics: channels.map(item => item.metric),
    from: replayTime(window.start),
    to: replayTime(window.end),
  };
}

// Resolve explicit user windows before the MCP query so a provider cannot shift
// a Chinese calendar day a second time while converting between UTC and UTC+8.
export function scopedQueryArgs(task: Task, tool: string, args: Record<string, unknown>) {
  if (tool !== 'query_metric_history' && tool !== 'compare_metrics') return args;
  const window = requestedWindow(task);
  if (!window || !Number.isFinite(window.start) || !Number.isFinite(window.end)) return args;
  const channels = requestedChannels(task);
  const matches = (code: unknown, metric: unknown) => channels.some(c => c.metric === metric && (!c.code || c.code === code));
  const relevant = tool === 'query_metric_history' ? matches(args.deviceCode, args.metric)
    : matches(args.leftCode, args.leftMetric) && matches(args.rightCode, args.rightMetric);
  return relevant ? { ...args, from: replayTime(window.start), to: replayTime(window.end) } : args;
}

export function pendingEvidenceHint(task: Task) {
  const missing = missingChannels(task, task.evidence);
  if (!missing.length) return;
  const window = requestedWindow(task);
  const range = window && Number.isFinite(window.start) && Number.isFinite(window.end)
    ? '，请求窗口 ' + replayTime(window.start) + ' 至 ' + replayTime(window.end) : '';
  return '还需查询 ' + missing.join('、') + range;
}

export function matchingComparison(task: Task, records: Evidence[]) {
  const channels = requestedChannels(task);
  return records.filter(e => e.tool === 'compare_metrics' && channels.every(c => supports(task, e, c)));
}

function requestsMaintenance(prompt = '') {
  return !/(?:不要|无需|不用|禁止).{0,10}(?:委派|运维.{0,3}Agent|consult_maintenance)/i.test(prompt) &&
    /(?:委派|请|调用|交给|让)(?:专业)?运维\s*(?:Agent|智能体)|调用\s*consult_maintenance/i.test(prompt);
}

export function requestedRecordKinds(prompt = '') {
  if (/(?:新建|创建|生成|发布|提交|更新|填写|关闭|撤销|批准|拒绝)(?:一个|一份|一条|这条|本次)?\s*(?:检修工单|工单|班次通报|交接班通报|协查申请|权限申请)/.test(prompt)) return [];
  if (!/最近|有(?:哪些|什么|没有)|有哪些|查看|查(?:询|一下|下)|列出|待审批|待处理|进度|状态|内容|详情/.test(prompt)) return [];
  const kinds = [];
  if (/协查申请|权限申请/.test(prompt)) kinds.push('access_requests');
  if (/通报/.test(prompt)) kinds.push('notices');
  if (/工单/.test(prompt)) kinds.push('workorders');
  return kinds;
}

export function matchingPlatformRecords(records: Evidence[], kind: string) {
  return records.some(item => item.tool === 'query_platform_records' &&
    (item.data as { recordType?: string } | null)?.recordType === kind);
}

export function requiredEvidenceTool(task: Task, history: ConversationContext): string | undefined {
  const records = requestedRecordKinds(task.prompt);
  if (records.some(kind => !matchingPlatformRecords(task.evidence, kind))) return 'query_platform_records';
  if (records.length && !requestNeedsDeviceEvidence(task.prompt)) return;
  const request = evidenceRequest(task.prompt);
  if (request.contextOnly && history.evidence.length) return;
  if (!task.evidence.some(e => (e.tool === 'get_overview' || e.tool === 'get_catalog'))) return 'get_overview';
  const unavailable = unavailableScope(task);
  if (request.correlation && !unavailable.outside && !unavailable.channels.length && !matchingComparison(task, task.evidence).length) return 'compare_metrics';
  if (missingChannels(task, task.evidence).length) return 'query_metric_history';
  if (requestsMaintenance(task.prompt) && !unavailable.outside && !unavailable.channels.length &&
      task.evidence.some(e => e.tool === 'query_metric_history' || e.tool === 'compare_metrics') &&
      !task.events?.some(event => event.type === 'delegate_end' && event.actor === 'maintenance')) return 'consult_maintenance';
}

function requestNeedsDeviceEvidence(prompt: string) {
  const request = evidenceRequest(prompt);
  return request.correlation || request.metrics.length > 0 || requestsMaintenance(prompt);
}
