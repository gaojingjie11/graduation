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
  else if (number(data.correlation)) channels.push(`相关系数 ${data.correlation}`);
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
