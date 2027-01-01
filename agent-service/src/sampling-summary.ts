import {observed} from './condition-facts.js';
import type {Reading} from './period-reader.js';
import { minCorrelationSamples } from './industrial.js';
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
    const coverage=[object(data.left),object(data.right)].map(side=>object(side.coverage));
    if (coverage.every(c=>number(c.missingMinutes) && c.missingMinutes>=0)) {
      const missing=coverage.map(c=>Number((c.missingMinutes as number).toFixed(2)));
      channels.push(coverage.every(c=>c.missingMinutes===0)?'两条曲线均无缺测':'两条曲线分别缺测 '+missing.join('、')+' 分钟');
    }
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
      if (number(data.threshold) && ['above','below'].includes(String(data.thresholdDirection)) &&
          number(data.breachCount) && data.breachCount>0 && number(data.sampleCount) &&
          data.breachCount<=data.sampleCount && number(data.lastValue)) {
        const above=data.thresholdDirection==='above';
        const over=above?data.lastValue>data.threshold:data.lastValue<data.threshold;
        summary+='，'+(above?'上限':'下限')+' '+data.threshold+' '+label(data.unit)+
          '，'+data.breachCount+' 点越限，末点'+(over?'仍越限':'在阈值内');
        if (over && data.breachCount===1) summary+='，单点不能确定持续时长';
      }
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

// Exact statistics already computed by the data agent need no second interpretation.
// Keep open-ended analyses, other requested metrics and additional tasks in the planner.
export function directStatistics(question:string, evidence:Evidence[]) {
  if (evidence.length!==1) return;
  const item=evidence[0];
  const data=object(item.data);
  const text=question.replace(/\s/gu,'').replace(/[，,。！？?、]/gu,'');
  const intent=text.replace(/[A-Z]{2,5}-\d{2}/giu,'')
    .replace(/\d{4}-\d\d-\d\d\d{1,2}:\d\d(?:至|到|~|～|—|-)(?:\d{4}-\d\d-\d\d)?\d{1,2}:\d\d/u,'')
    .replace(/均热段温度|炉温|(?<!最高)温度|风机转速|转速|压力|电流|频率|流量|速度|轧制力|查询|计算|对比|比较|查一下|看看|请|帮我|在|的|和|与|及|并|判断|说明|给出/gu,'');
  if (item.tool==='compare_metrics' && data.kind==='comparison' && !data.redacted &&
      intent==='相关系数越限先后' && number(data.correlation) && number(data.alignedSamples) &&
      data.alignedSamples>=minCorrelationSamples && number(data.breachLeadMinutes) && data.breachLeadMinutes!==0) {
    const left=object(data.left),right=object(data.right);
    const first=data.breachLeadMinutes>0 ? left : right;
    const second=first===left ? right : left;
    const firstTime=Date.parse(String(object(first.firstBreach).time));
    const secondTime=Date.parse(String(object(second.firstBreach).time));
    if (!Number.isFinite(firstTime) || !Number.isFinite(secondTime) ||
        secondTime-firstTime!==Math.abs(data.breachLeadMinutes)*60000) return;
    const time=(ms:number)=>new Date(ms+8*3600000).toISOString().slice(0,16).replace('T',' ');
    return '两项指标有 '+data.alignedSamples+' 个对齐采样点，**相关系数为 '+data.correlation+'** ['+item.id+']。'+
      '\n\n'+label(first.deviceCode)+' 在 '+time(firstTime)+' 先采到越限，比 '+label(second.deviceCode)+'（'+time(secondTime)+'）早 **'+Math.abs(data.breachLeadMinutes)+
      ' 分钟**（UTC+8）['+item.id+']。这个先后顺序和相关系数无法单独证明因果关系。';
  }
  if (item.tool!=='query_metric_history' || data.kind!=='history' || data.redacted ||
      !/^趋势最高(?:温度|值)?首次越限(?:时刻|时间)$/u.test(intent) ||
      !number(data.firstValue) || !number(data.lastValue) || !number(data.maximum) || !number(data.sampleCount) ||
      data.sampleCount<2 || Number(object(data.coverage).gapCount)>0) return;
  const first=object(data.firstBreach);
  const at=typeof first.time==='string' ? Date.parse(first.time) : NaN;
  if (!Number.isFinite(at)) return;
  const unit=label(data.unit);
  const time=new Date(at+8*3600000).toISOString().slice(0,16).replace('T',' ');
  const change=data.firstValue===data.lastValue ? '首末读数相同' : data.firstValue<data.lastValue ? '首末读数上升' : '首末读数下降';
  return label(item.title)+'的 '+data.sampleCount+' 个采样点中，'+change+'，由 '+data.firstValue+' '+unit+' 变为 '+data.lastValue+' '+unit+
    '，**最高值 '+data.maximum+' '+unit+'** ['+item.id+']。\n\n首次采到越限的时刻为 **'+time+'（UTC+8）** ['+item.id+']。';
}

// Only fill a missing reference limit when there is one cited measurement.
// A threshold from another channel or a redacted receipt cannot be used.
export function withBreachLimit(text:string,evidence:readonly Evidence[]) {
  const series=evidence.filter(e=>e.actor==='data' && e.tool==='query_metric_history');
  if (series.length!==1 || !/越限|超限|超标/u.test(text) || /上限|下限|阈值/u.test(text)) return text;
  const [item]=series;
  if (!/^E[1-9]\d*$/u.test(item.id) || !text.includes('['+item.id+']')) return text;
  const row=item.data as Reading;
  const state=row && observed(row);
  if (!state?.n) return text;
  const raw=text.replace(/\s/gu,'');
  const measured=String(row.threshold)+row.unit;
  if (raw.split(measured).slice(0,-1).some(prefix=>!/[\d.\-]$/u.test(prefix))) return text;
  return text+'\n'+state.limit+' ['+item.id+']。';
}
