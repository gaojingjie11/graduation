import type { Evidence } from './store.js';

const states = new Map([
  ['normal', '阈值内'], ['breach', '出现越限'], ['unmonitored', '未设阈值'], ['no_data', '无数据'],
]);
const trends = new Map([['rising', '上升'], ['falling', '下降'], ['stable', '平稳']]);
const order = new Map([
  ['first_leads', '前一通道先越限'], ['second_leads', '后一通道先越限'], ['simultaneous', '两通道同时越限'],
  ['insufficient', '现有数据不足以比较越限先后'],
]);

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function label(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\r\n<>[\]*_`]/g, '').slice(0, 100) : '';
}

function number(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function describeSeries(series: Record<string, unknown>): string {
  const unit = label(series.unit);
  const value = (raw: number) => String(raw) + (unit ? ' ' + unit : '');
  const first = object(series.firstBreach);
  const milliseconds = typeof first.time === 'string' ? Date.parse(first.time) : NaN;
  const firstAt = Number.isFinite(milliseconds)
    ? new Date(milliseconds + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
    : '';
  const hasThreshold = number(series.threshold) && (series.thresholdDirection === 'above' || series.thresholdDirection === 'below');
  return [
    number(series.sampleCount) ? `${series.sampleCount} 个采样点` : '',
    number(series.minimum) ? `最低值 ${value(series.minimum)}` : '',
    number(series.maximum) ? `最高值 ${value(series.maximum)}` : '',
    number(series.average) ? `均值 ${value(series.average)}` : '',
    number(series.firstValue) && number(series.lastValue) && Number(series.sampleCount)>1
      ? `首值 ${value(series.firstValue)}，末值 ${value(series.lastValue)}` : '',
    firstAt ? `首次越限 ${firstAt}（UTC+8）` : hasThreshold && series.breachCount === 0 ? '该时段未越限' : '',
  ].filter(Boolean).join('，');
}

function describeDiagnostic(series: Record<string, unknown>): string {
  const state = states.get(String(series.state));
  const trend = trends.get(String(series.trend));
  return [state, trend && `趋势${trend}`].filter(Boolean).join('，');
}

function describeComparison(data: Record<string, unknown>, redacted: boolean): string {
  const describe = redacted ? describeDiagnostic : describeSeries;
  const channels = [object(data.left), object(data.right)].map(channel => {
    const result = describe(channel);
    return result ? `${label(channel.deviceCode)} ${result}`.trim() : '';
  });
  if (redacted) channels.push(order.get(String(data.sequence)) ?? '');
  else {
    if (number(data.alignedSamples)) channels.push(`${data.alignedSamples} 个对齐采样点`);
    if (number(data.correlation)) channels.push(`相关系数 ${data.correlation}`);
    if (number(data.breachLeadMinutes) && data.breachLeadMinutes!==0) {
      const earlier=object(data.breachLeadMinutes>0?data.left:data.right);
      if (label(earlier.deviceCode)) channels.push(`${label(earlier.deviceCode)} 先采到越限，间隔 ${Math.abs(data.breachLeadMinutes)} 分钟`);
    }
  }
  return channels.filter(Boolean).join('；');
}

export function verifiedSamplingSummary(evidence: readonly Evidence[]): string | undefined {
  const items: string[] = [];
  for (const item of evidence) {
    if (item.actor !== 'data' || !/^E[1-9]\d*$/.test(item.id) ||
        !['query_metric_history', 'compare_metrics'].includes(item.tool)) continue;
    const data = object(item.data);
    let summary = '';
    if (data.redacted === true || data.kind === 'diagnostic') {
      summary = item.tool === 'compare_metrics' ? describeComparison(data, true) : describeDiagnostic(data);
    } else if (data.kind === 'comparison') {
      summary = describeComparison(data, false);
    } else if (data.kind === 'history') {
      summary = describeSeries(data);
    }
    if (summary) items.push(`- ${label(item.title)} [${item.id}]：${summary}。`);
  }
  return items.length ? ['## 已核验的采样证据', '', ...items].join('\n') : undefined;
}

export function replaySamplingSummary(evidence: readonly Evidence[]) {
  return evidence.map(item=>{
    const data = object(item.data);
    if (data.kind === 'no_samples') return `- ${label(item.title)}在该窗口没有有效采样 [${item.id}]。`;
    if (data.kind !== 'history' || data.redacted === true) {
      return verifiedSamplingSummary([item])?.split('\n').at(-1);
    }
    const change = object(data.changePoint);
    const clockAt = (value: unknown) => {
      const ms = typeof value === 'string' ? Date.parse(value) : NaN;
      return Number.isFinite(ms) ? new Date(ms+8*3_600_000).toISOString().slice(5,16).replace('T',' ') : '';
    };
    const unit = label(data.unit);
    const value = (raw: number) => String(raw)+(unit ? ' '+unit : '');
    const changes = [number(data.firstValue) && number(data.lastValue) &&
      `从 ${value(data.firstValue)} 变为 ${value(data.lastValue)}`];
    const at = clockAt(change.time);
    if (at && number(change.delta) && change.delta!==0) {
      changes.push(`${at} 较上一采样${change.delta<0 ? '下降' : '上升'} ${value(Number(Math.abs(change.delta).toFixed(3)))}`);
    }
    const firstBreach = object(data.firstBreach);
    if (clockAt(firstBreach.time) && number(firstBreach.value)) {
      changes.push(`${clockAt(firstBreach.time)} 首次采到越限，读数为 ${value(firstBreach.value)}`);
    }
    const missing = object(data.coverage).missingMinutes;
    if (number(missing) && missing>0) changes.push(`此窗口缺测 ${Number(missing.toFixed(2))} 分钟`);
    const detail = changes.filter(Boolean).join('。');
    return `- **${label(item.title)}**。${detail ? detail+' ' : ''}[${item.id}]。`;
  }).filter(Boolean);
}

// Numeric claims for recent lookups come straight from the authorized
// history receipts. Each row uses its own last observation, never the catalog date.
export function recentReadings(evidence: readonly Evidence[], expected = 2) {
  const rows = [];
  const minute = (value: number) => new Date(value + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
  const timestamp = (value: unknown) => typeof value === 'string' ? Date.parse(value) : NaN;
  for (const item of evidence) {
    if (item.actor !== 'data' || item.tool !== 'query_metric_history') continue;
    const s = object(item.data);
    const from = timestamp(s.from), to = timestamp(s.to);
    const device = label(s.deviceCode);
    if (s.kind !== 'history' || s.redacted === true || !number(s.lastValue) || !device ||
        !Number.isFinite(from) || !Number.isFinite(to) || from > to) return;
    const firstAt = timestamp(object(s.firstBreach).time);
    const observedBreach = Number.isFinite(firstAt) && firstAt >= from && firstAt <= to;
    const state = observedBreach ? '采到越限' : !number(s.threshold) ? '未提供监测阈值'
      : s.breachCount === 0 ? '已采到的读数未越限' : '未核实越限情况';
    const status = observedBreach ? '首次越限 ' + minute(firstAt) : state;
    const coverage = object(s.coverage);
    rows.push({
      device, reference: item.id, firstAt: observedBreach ? firstAt : NaN,
      requestedFrom: timestamp(coverage.requestedFrom ?? s.from),
      requestedTo: timestamp(coverage.requestedTo ?? s.to),
      text: '- **' + device + ' · ' + label(item.title) + '** [' + item.id + ']：' + minute(from) + ' 至 ' + minute(to) +
        '，末值 ' + s.lastValue + ' ' + label(s.unit) + '，' + status + '。',
      observation: { deviceCode: device, channel: label(item.title), evidenceId: item.id, state },
    });
  }
  if (rows.length !== expected || (expected !== 1 && expected !== 2)) return;
  const [left, right] = rows;
  const sameWindow = right && left.requestedFrom === right.requestedFrom && left.requestedTo === right.requestedTo &&
    left.requestedFrom < left.requestedTo;
  let sequence = '';
  if (sameWindow && left.device !== right.device && Number.isFinite(left.firstAt) && Number.isFinite(right.firstAt)) {
    const refs = ' [' + left.reference + '][' + right.reference + ']。';
    if (left.firstAt === right.firstAt) {
      sequence = left.device + ' 与 ' + right.device + ' 在同一采样时刻首次越限' + refs;
    } else {
      const [earlier, later] = left.firstAt < right.firstAt ? [left, right] : [right, left];
      sequence = earlier.device + ' 先采到越限，随后是 ' + later.device + '。观察到的先后关系仍需结合现场记录判断原因' + refs;
    }
  }
  return {
    text: ['**近期采样（UTC+8）**', rows.map(row => row.text).join('\n'), sequence].filter(Boolean).join('\n\n'),
    observations: rows.map(row => row.observation),
  };
}
