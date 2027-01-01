import { directSamplingTask, explicitComparisonDevices } from './evidence-policy.js';
import type { Evidence, Task } from './store.js';

const orderQuestion = /^(?:(?:并)?(?:说明|告诉我|说说))?(?:谁|哪台(?:设备)?)先越限$|^(?:(?:并)?(?:说明|告诉我|复述|说说))?(?:越限先后(?:顺序)?|首次越限的先后(?:顺序)?)$/u;
const pointsQuestion = /^(?:(?:并)?(?:说明|给出|告诉我|统计))?(?:有效)?对齐(?:采样)?点数$/u;
const trendQuestion = /^(?:有权限时|如有权限(?:时)?|如果有权限(?:的话)?)?(?:并|再)?(?:给出|提供|附上|生成|给我)(?:同一(?:时间)?窗口的|同一时段的|同窗的|该时段的)?(?:双设备|双机)?(?:对照|对比)?趋势(?:链接|入口)$/u;

export function comparisonTrendRequest(task: Task) {
  const [target,...requests] = task.prompt.split(/[、，。；！？\r\n,;!?]+/u).map(clause=>clause.trim()).filter(Boolean);
  if (!/^(?:请|帮我|请帮我)?\s*(?:对比|比较|对照)/u.test(target ?? '') ||
      /然后|顺便|一并|并(?:查|解释|分析|说明|告诉|提供|生成)|再查|原因|影响|预测|是否恢复/u.test(target)) return;
  const withGaps=/^(?:说明|比较|对比)?(?:谁|哪台设备)先越限(?:和|及|以及)(?:两条曲线|两台设备|两个指标|各自)的?缺测(?:情况|时长)?$/u;
  const known = [orderQuestion,pointsQuestion,trendQuestion,withGaps,/^(?:只读|只查询|只做查询|只查询和导航|仅查询)$/u];
  if (!requests.some(clause=>trendQuestion.test(clause) || orderQuestion.test(clause) || withGaps.test(clause)) ||
      requests.some(clause=>!known.some(pattern=>pattern.test(clause)))) return;
  const sampling = directSamplingTask({...task,prompt:target+' 的趋势'});
  const codes = explicitComparisonDevices(target);
  if (sampling?.taskKind!=='lead_lag' || !sampling.deviceCodes || !sampling.metrics || !sampling.from || !sampling.to ||
      !codes) return;
  const {deviceCodes,metrics} = sampling;
  const channel = (deviceCode: string) => ({deviceCode,metric:metrics[deviceCodes.indexOf(deviceCode)]});
  const [left,right] = codes.map(channel);
  return {left,right,from:sampling.from,to:sampling.to,
    ...(requests.some(clause=>withGaps.test(clause)) && !requests.some(clause=>trendQuestion.test(clause)) ? {coverageOnly:true as const} : {}),
    ...(requests.some(clause=>trendQuestion.test(clause)) ? {} : {includeNavigation:false as const})};
}

export function comparisonFollowUpQuestion(prompt: string) {
  const parts = prompt.split(/[、，。；！？\r\n,;!?]+/u).map(clause=>clause.trim()).filter(Boolean)
    .map(clause=>clause.replace(/^(?:刚才|上一轮|前一轮|那)\s*/u,'').trim());
  const ordering = /^(?:请)?(?:用[两二2]句话)?(?:简单)?/u;
  const metadata = /^(?:你)?查的是哪两台(?:设备)?$|^(?:哪段时间|哪一段时间|哪个(?:时间)?窗口)$/u;
  const reuse = /^(?:只用(?:上一轮|刚才)(?:已经)?核验(?:过)?的证据|(?:不|不用|不要)重新(?:查|查询|取数)|也不要只答告警列表)$/u;
  return parts.some(clause=>orderQuestion.test(clause.replace(ordering,''))) &&
    parts.every(clause=>orderQuestion.test(clause.replace(ordering,'')) || metadata.test(clause) || reuse.test(clause));
}

function timestamp(value: unknown) {
  return typeof value==='string' ? Date.parse(value) : NaN;
}

interface ComparisonChannel {
  deviceCode: string;
  metric: string;
  sampleCount?: number;
  coverage?:{missingMinutes?:number};
  from?: string;
  to?: string;
  unit?: string;
  firstValue?: number;
  lastValue?: number;
  minimum?: number;
  maximum?: number;
  breachCount?: number;
  firstBreach?: {time?:string; value?:number} | null;
}

interface ComparisonData {
  kind?: string;
  redacted?: boolean;
  from?: string;
  to?: string;
  left?: ComparisonChannel;
  right?: ComparisonChannel;
  sequence?: string;
  alignedSamples?: number;
  commonCoverage?: {requestedFrom?:string;requestedTo?:string;coveredMinutes?:number;missingMinutes?:number};
}

export function readComparison(evidence: Evidence) {
  if (evidence.actor!=='data' || evidence.tool!=='compare_metrics' || !/^E[1-9]\d*$/u.test(evidence.id)) return;
  const data = evidence.data as ComparisonData|null;
  if (!data || !['comparison','no_samples','diagnostic'].includes(data.kind ?? '')) return;
  const {left,right} = data;
  if (!left?.deviceCode || !right?.deviceCode || left.deviceCode===right.deviceCode || !left.metric || !right.metric) return;
  const from = timestamp(data.commonCoverage?.requestedFrom ?? data.from);
  const to = timestamp(data.commonCoverage?.requestedTo ?? data.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from>=to) return;
  return {data,left,right,from,to,reference:evidence.id};
}

export function comparisonFollowUp(task: Task, previous?: Task) {
  if (!previous || task.benchmarkScheme || task.alertId || previous.benchmarkScheme || previous.status!=='completed' ||
      previous.owner!==task.owner || previous.conversationId!==task.conversationId || !previous.turn ||
      task.turn!==previous.turn+1 || !comparisonFollowUpQuestion(task.prompt)) return;
  const evidence = previous.evidence.filter(item=>item.tool==='compare_metrics' && item.actor==='data');
  const [item] = evidence;
  if (!item || evidence.length!==1 || !previous.result.includes(`[${item.id}]`)) return;
  const comparison = readComparison(item);
  if (!comparison || comparison.data.redacted || comparison.data.kind==='diagnostic') return;
  const pair = [comparison.left.deviceCode,comparison.right.deviceCode];
  const named = explicitComparisonDevices(previous.prompt);
  if ((task.deviceCode && !pair.includes(task.deviceCode)) || named?.some(code=>!pair.includes(code))) return;
  return {...comparison,reference:`H${previous.turn}${item.id}`};
}

type VerifiedComparison = NonNullable<ReturnType<typeof readComparison>>;

const localTime = new Intl.DateTimeFormat('sv-SE',{
  timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',
});
const formatMinutes = (minutes: number) => String(Number(minutes.toFixed(2)));

export function comparisonWindow(from: number, to: number) {
  const start = localTime.format(from), end = localTime.format(to);
  return start+'–'+(start.slice(0,10)===end.slice(0,10) ? end.slice(11) : end)+'（UTC+8）';
}

export function comparisonOrder(comparison: VerifiedComparison) {
  const {data,left,right,reference,from,to} = comparison;
  const cite = ` [${reference}]。`;
  if (data.redacted || data.kind==='diagnostic') {
    const lead = data.sequence==='first_leads' ? left.deviceCode : data.sequence==='second_leads' ? right.deviceCode : '';
    return (lead ? `定性诊断显示 **${lead}** 先越限` : data.sequence==='simultaneous'
      ? '定性诊断显示两台设备同时越限' : '定性诊断无法判断越限先后') + cite;
  }

  const time = (channel: ComparisonChannel) => {
    const ms = timestamp(channel.firstBreach?.time);
    return ms>=from && ms<=to ? ms : NaN;
  };
  const leftAt = time(left), rightAt = time(right);
  const clock = (ms: number) => {
    const formatted = localTime.format(ms);
    return formatted.slice(0,10)===localTime.format(from).slice(0,10) ? formatted.slice(11) : formatted;
  };
  if (Number.isFinite(leftAt) && Number.isFinite(rightAt)) {
    if (leftAt===rightAt) return `两台设备都在 **${clock(leftAt)}** 首次采到越限`+cite;
    const [first,second,early,late] = leftAt<rightAt
      ? [left,right,leftAt,rightAt] as const : [right,left,rightAt,leftAt] as const;
    return `**${first.deviceCode}** 在 **${clock(early)}** 先采到越限，${second.deviceCode} 在 ${clock(late)}，相差 **${formatMinutes((late-early)/60000)} 分钟**`+cite;
  }
  const first = Number.isFinite(leftAt) ? left : right;
  const firstAt = time(first);
  if (Number.isFinite(firstAt)) {
    const other = first===left ? right : left;
    const reason = other.breachCount===0 ? '可用采样未越限'
      : (other.sampleCount ?? 0)>0 ? '缺少可确认的越限记录' : '缺少有效采样';
    return `${first.deviceCode} 在 ${clock(firstAt)} 首次采到越限，${other.deviceCode} ${reason}，无法比较两次越限的先后`+cite;
  }
  return (left.breachCount===0 && right.breachCount===0 ? '两台设备在该窗口的可用采样均未越限'
    : '现有采样无法判断越限先后') + cite;
}

export function comparisonAlignment({data,reference}: VerifiedComparison) {
  if (data.redacted || data.kind==='diagnostic') return '当前权限仅提供定性诊断，无法读取对齐采样点数。';
  if (typeof data.alignedSamples!=='number') return '本次未取得有效对齐点数。';
  const gaps=[data.left,data.right].map(c=>c?.coverage?.missingMinutes);
  const detail=gaps.every((g):g is number=>typeof g==='number' && Number.isFinite(g) && g>=0)
    ? gaps.every(g=>g===0)?'，两条曲线均无缺测':'，两条曲线分别缺测 '+gaps.map(formatMinutes).join('、')+' 分钟' : '';
  const {coveredMinutes,missingMinutes} = data.commonCoverage ?? {};
  const coverage = typeof coveredMinutes==='number' && typeof missingMinutes==='number'
    ? `，共同覆盖 ${formatMinutes(coveredMinutes)} 分钟，缺测 ${formatMinutes(missingMinutes)} 分钟` : '';
  return `有效对齐 **${data.alignedSamples} 点**${coverage}${detail} [${reference}]。`;
}


export function comparisonTrends(pair: VerifiedComparison, labels: [string, string]) {
  if (pair.data.redacted || pair.data.kind==='diagnostic') return '';
  const lines = [pair.left,pair.right].flatMap((channel,index) => {
    const {firstValue,lastValue,minimum,maximum,unit,from,to,sampleCount}=channel;
    if (!sampleCount || firstValue === undefined || lastValue === undefined ||
        minimum === undefined || maximum === undefined || ![firstValue,lastValue,minimum,maximum].every(Number.isFinite)) return [];
    const validTime=from && to && Number.isFinite(Date.parse(from)) && Number.isFinite(Date.parse(to));
    const time = validTime ? '（'+comparisonWindow(Date.parse(from),Date.parse(to))+'）' : '';
    const values = (unit ? ' '+unit : '');
    return ['- '+labels[index]+time+'，首末读数 '+firstValue+' → '+lastValue+values+
      '，观测范围 '+minimum+'–'+maximum+values+' ['+pair.reference+']。'];
  });
  return lines.length ? '**各通道观测变化**\n\n'+lines.join('\n') : '';
}
