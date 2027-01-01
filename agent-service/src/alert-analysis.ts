import { minCorrelationSamples, type Alert } from './industrial.js';
import { verifiedSamplingSummary } from './sampling-summary.js';
import type { Evidence } from './store.js';

export interface AlertSamples {
  items: Record<string, unknown>[];
  comparisons: Record<string, unknown>[];
  localIssue?: 'restricted' | 'unavailable';
  restrictedPeerCount: number;
}

function object(value: unknown) {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function number(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function label(value: unknown) {
  return typeof value === 'string' ? value.replace(/[\r\n<>[\]*_`]/g,' ').trim().slice(0,160) : '';
}

const date = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit',
});
const local = (value: string) => date.format(Date.parse(value));
const displayNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });

function eventTime(value: string, occurredAt: string) {
  const timestamp = local(value);
  return timestamp.slice(0,10) === local(occurredAt).slice(0,10) ? timestamp.slice(11) : timestamp;
}

function sentence(value: string) {
  return value.trim().replace(/[。！？.!?；;、，,\s]+$/u,'');
}

// Asking for the linked workorder alone does not authorize an inference about
// another device. Decide the data scope before dispatching the sampling tool.
export function alertReviewPlan(question:string) {
  const peers=/关联设备|相关设备|其他设备|其它设备|上下游|联动|相关性|相关系数|对比|比较|影响了哪些|受影响|波及/u.test(question) &&
    !/(?:不要|不用|别|无需|不必|不)(?:查询|分析|查|看|核对)?(?:关联设备|相关设备|其他设备|上下游)|只看本机/u.test(question);
  const detailed=/详细|展开|逐项|逐条|完整|全过程|每一步|分别说明|全部原因|列出.*原因|变化过程|变化趋势|变化幅度|变化量|下降了多少|上升了多少/u.test(question);
  return {peers,compact:!peers && !detailed};
}

export function alertHeading(alert: Alert, source: string) {
  const state = alert.dispositionStatus === 'resolved' ? '已关闭' :
    ['unacknowledged','investigating'].includes(alert.dispositionStatus ?? '') ? '待处理' : '状态待核对';
  return [
    `**${label(alert.title)}**`,
    `${label(alert.deviceName)}（${alert.deviceCode}） · ${local(alert.occurredAt)}（UTC+8） · ${state} [${source}]。`,
  ].join('\n\n');
}

function samplingTimeline(alert: Alert, series: Record<string, unknown>, compact:boolean) {
  const unit = label(series.unit);
  const withUnit = (value: number|string) => [value,unit].filter(Boolean).join(' ');
  const ref = `[${series.evidenceId}]`;
  const change = object(series.changePoint);
  const onset = object(series.firstBreach);
  const formatTime = (value: string) => eventTime(value,alert.occurredAt);
  const validTime = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
  const at = Date.parse(alert.occurredAt);
  const timeline: {time: number; text: string}[] = [];
  const direction = series.thresholdDirection;
  const delta = validTime(change.time) && number(change.delta) && Math.abs(change.delta) >= 0.005
    ? `较上一采样${change.delta < 0 ? '下降' : '上升'} ${withUnit(displayNumber.format(Math.abs(change.delta)))}` : '';
  const changeIsOnset = validTime(change.time) && validTime(onset.time) && Date.parse(change.time) === Date.parse(onset.time);
  if (validTime(change.time) && delta && !changeIsOnset && (!compact || !validTime(onset.time))) {
    timeline.push({time:Date.parse(change.time),text:`**${formatTime(change.time)}**，${delta}`});
  }
  if (validTime(onset.time) && number(onset.value)) {
    const threshold = number(series.threshold) && (direction === 'below' || direction === 'above')
      ? `，${direction === 'below' ? '低于' : '高于'} **${withUnit(series.threshold)}** ${direction === 'below' ? '下限' : '上限'}` : '';
    timeline.push({ time:Date.parse(onset.time), text:`**${formatTime(onset.time)}** 首次采到越限，读数为 **${withUnit(onset.value)}**${threshold}${changeIsOnset && delta ? '，'+delta : ''}` });
  }
  const changes = timeline.sort((left,right)=>left.time-right.time).map(item=>item.text);
  const lines = [changes.length
    ? `${changes.join('。')} ${ref}。`
    : `已取得告警指标的采样，具体曲线见证据 ${ref}。`];

  if (validTime(series.to)) {
    const last = Date.parse(series.to);
    if (last <= at) {
      const lastSample = last < at ? `末次采样在 ${formatTime(series.to)}。` : '';
      lines.push(`${lastSample}告警后缺少采样，恢复情况待核实 ${ref}。`);
    } else if (Array.isArray(series.breachWindows)) {
      const window = series.breachWindows.map(object).find(item=>
        validTime(item.start) && validTime(item.end) && Date.parse(item.start) <= at && at <= Date.parse(item.end));
      if (window && validTime(window.start) && validTime(window.end) && Date.parse(window.end) > Date.parse(window.start)) {
        const minutes = (Date.parse(window.end) - Date.parse(window.start)) / 60000;
        lines.push(`从 ${formatTime(window.start)} 到 ${formatTime(window.end)} 的连续采样均越限，观测跨度 ${displayNumber.format(minutes)} 分钟 ${ref}。`);
      }
      if (window?.recovered === true) lines.push(`该次越限后的连续采样已回到阈值内 ${ref}。`);
      else if (window) lines.push(`截至 ${formatTime(series.to)} 的采样仍未能确认恢复 ${ref}。`);
      else lines.push(`已有告警后的采样，恢复情况待核实 ${ref}。`);
    }

    const coverage = object(series.coverage);
    const tailOnly = last <= at && coverage.gapCount === 1 && validTime(coverage.requestedFrom) &&
      validTime(series.from) && Date.parse(series.from) === Date.parse(coverage.requestedFrom);
    if (number(coverage.missingMinutes) && coverage.missingMinutes > 0 && !tailOnly) {
      lines.push(`查询时段内累计缺测 ${displayNumber.format(coverage.missingMinutes)} 分钟 ${ref}。`);
    }
  }
  if (compact) {
    // One citation for adjacent facts from the same sampling receipt.
    return lines.map(line=>line.replace(' '+ref+'。','。')).join('').replace(/。$/u,'')+' '+ref+'。';
  }
  return lines.join('\n\n');
}

export function alertSamplingFacts(alert: Alert, sampling: AlertSamples | undefined, evidence: Evidence[], plan:ReturnType<typeof alertReviewPlan>) {
  const refs = (ids: unknown) => evidence.filter(e=>e.id===ids);
  const series = sampling?.items.find(item=>item.metric===alert.metric);
  const diagnostic = sampling?.items.find(item=>item.kind === 'diagnostic');
  let observations: string;
  if (series?.kind === 'history') observations = samplingTimeline(alert,series,plan.compact);
  else if (series?.kind === 'no_samples') observations = `告警前后未查到该指标的有效采样 [${series.evidenceId}]。`;
  else if (diagnostic) observations = verifiedSamplingSummary(refs(diagnostic.evidenceId))?.split('\n').at(-1)
    ?? `可查看该指标的定性诊断 [${diagnostic.evidenceId}]。`;
  else observations = sampling?.localIssue === 'restricted'
    ? '当前权限允许查看告警记录，采样未获授权。' : '本机采样暂未取得。';

  if (!plan.peers) return '**变化过程**\n\n'+observations;
  const related = sampling?.comparisons.map(item=>{
    const ref = `[${item.evidenceId}]`;
    const title = label(item.title).split(' / ').at(-1);
    if (item.kind === 'restricted') return `- ${title}，当前权限无法读取相关采样 ${ref}。`;
    if (item.kind === 'unavailable') return `- ${title}，查询未完成 ${ref}。`;
    if (item.kind === 'diagnostic') {
      return verifiedSamplingSummary(refs(item.evidenceId))?.split('\n').at(-1)
        ?? `- ${title}，当前权限仅允许查看定性诊断 ${ref}。`;
    }
    const count = number(item.alignedSamples) ? item.alignedSamples : 0;
    if (count < minCorrelationSamples) return `- ${title}，对齐 ${count} 点，样本不足 ${ref}。`;
    return `- ${title}，对齐 ${count} 点${number(item.correlation) ? `，相关系数 ${item.correlation}` : '，无法计算相关系数'} ${ref}。`;
  }) ?? [];
  if (sampling?.restrictedPeerCount) related.push('- 部分工艺关联设备超出本次授权范围。');
  const hasComparisons = sampling?.comparisons.some(item => item.kind === 'comparison' && number(item.correlation));
  return ['**变化过程**',observations,'**关联设备**',related.length ? related.join('\n')
    : sampling ? '工艺目录中暂无可联查的关联设备。' : '关联设备的采样查询暂未完成。',
    hasComparisons ? '设备之间是否相互影响，仍需核实。' : '',
  ].filter(Boolean).join('\n\n');
}

export function alertChecks(alert: Alert, source: string, sampling: AlertSamples | undefined, knowledge?: Record<string, unknown>, compact=false) {
  const action = sentence(label(alert.action));
  const history = sampling?.items.filter(item=>item.kind === 'history') ?? [];
  const primary = history.find(item=>item.metric === alert.metric);
  const secondary = history.find(item=>item.metric !== alert.metric);
  const chapters = Array.isArray(knowledge?.chunks) ? knowledge.chunks.map(object) : [];
  const topics = chapters.map(item=>label(item.title)).filter(Boolean).slice(0,3);
  const title = label(alert.title);
  const relevant = title ? chapters.find(item=>label(item.title).endsWith(title)) : undefined;
  const content = typeof relevant?.content==='string' ? relevant.content.split('。')[0] : '';
  const firstStep = content.length<=160 ? sentence(label(content)) : '';
  const steps = [action ? `${action} [${source}]。` : '核对告警前后的当班运行记录，确认是否有工况切换。'];
  if (firstStep) {
    if (!action && compact) steps.length=0;
    const chapter=compact?'':'《'+label(relevant?.title)+'》 ';
    steps.unshift(chapter+firstStep+' ['+knowledge?.evidenceId+']。');
  }
  if (primary && secondary && (!compact || !firstStep)) {
    const metricName = (item: Record<string, unknown>) => label(item.title).split(' · ').at(-1);
    steps.push(`对照本机的${metricName(primary)}和${metricName(secondary)}曲线，检查两项读数是否同步变化 [${primary.evidenceId}][${secondary.evidenceId}]。`);
  }
  const text=['**排查步骤**',
    steps.map((step,index)=>`${index + 1}. ${step}`).join('\n'),
    topics.length && !firstStep ? `可参考「${topics.join('」「')}」 [${knowledge?.evidenceId}]。` : '',
  ].filter(Boolean).join('\n\n');
  return {text,hasFirstStep:Boolean(firstStep)};
}

export function alertHypotheses(raw: string, evidence: Evidence[], limit:1|2=2) {
  const usableIds = new Set(evidence.filter(item=>['query_metric_history','compare_metrics','search_knowledge'].includes(item.tool)
    && !['no_samples','restricted','unavailable'].includes(String(object(item.data).kind))).map(item=>item.id));
  let value: unknown;
  try { value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'')); }
  catch { return; }
  if (!Array.isArray(value) || value.length > 2) return;
  const lines: string[] = [];
  for (const item of value) {
    const {hypothesis, check, sources} = object(item);
    if (!Array.isArray(sources) || !sources.length || sources.length > 4 ||
      !sources.every(id=>typeof id==='string' && usableIds.has(id))) return;
    if (![hypothesis,check].every(t=>typeof t==='string' && t.trim() && t.length<=100 &&
      !/[\d<>\[\]\r\n*`_]/u.test(t))) return;
    const reason = sentence(hypothesis as string);
    const action = sentence((check as string).replace(/^\s*建议(?:核查(?=查阅|核对|查看|复核|检查|对照))?\s*/u,''));
    if (!reason || !action) return;
    lines.push(`- ${reason}。${action} ${[...new Set(sources)].map(id=>`[${id}]`).join('')}。`);
  }
  return lines.length ? '**待验证的原因**\n\n'+lines.slice(0,limit).join('\n') : '';
}

// A question about what the previous incident proved needs the recorded
// observation and the missing checks, without a fresh diagnostic request.
export function incidentLimits(question:string, evidence:Evidence[]) {
  if (!/(?:能|可以|是否|能否|可否).{0,5}(?:确定|确认|判断|查明|证实)(?:故障)?(?:根因|原因)/u.test(question) ||
      /对比|比较|逐条|分别|列出|工单|通报|查询|重新|最新|再查|读数|最高|最低|趋势|计算|多少|几条|原因是|是不是/u.test(question)) return;
  const alarms=evidence.filter(e=>e.tool==='query_alarms');
  if (alarms.length!==1) return;
  const rows=(alarms[0].data as {alerts?:Alert[]}).alerts;
  if (rows?.length!==1) return;
  const alert=rows[0];
  const sample=evidence.find(e=>{
    const data=object(e.data);
    return e.tool==='query_metric_history' && data.deviceCode===alert.deviceCode && data.metric===alert.metric &&
      data.kind==='history' && !data.redacted;
  });
  if (!sample) return;
  const data=object(sample.data);
  const manual=evidence.find(e=>e.tool==='search_knowledge' && (object(e.data).deviceCodes as string[]|undefined)?.includes(alert.deviceCode));
  const title=label(alert.title);
  const warning=Number(object(data.coverage).gapCount)>0 ? '采样还有空档，' : '';
  const checks=alert.metric==='rpm'
    ? '先核实当班运行记录、变频器指令与反馈，再对照同一时段的电机电流和转速，区分工况变化与测量偏差。'
    : '先核对当班操作记录、设备运行状态和测点质量，再结合现场检查判断异常原因。';
  return '不能确定根因。上一轮记录了 '+alert.deviceCode+' 的“'+title+'” ['+alarms[0].id+']。'+warning+
    '现有读数只能说明观测到的变化 ['+sample.id+']。\n\n'+checks+
    (manual ? ' 规程提供了排查线索 ['+manual.id+']。' : '');
}
