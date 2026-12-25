import type { Evidence } from './store.js';
import { minCorrelationSamples } from './industrial.js';

interface Coverage {
  requestedFrom:string; requestedTo:string; coveredMinutes:number; missingMinutes:number; gapCount:number;
}
interface Facts {
  deviceCode?:string; metric?:string; unit?:string; redacted?:boolean; threshold?:number;
  maximum?:number; minimum?:number; average?:number; firstBreach?:{time?:string;value?:number};
  from?:string; to?:string; sampleCount?:number; sampleMinutes?:number; coverage?:Coverage;
}
type Payload = Facts & {left?:Facts; right?:Facts; alerts?:Facts[]; results?:Facts[]; kind?:string;
  commonCoverage?:Coverage; alignedSamples?:number; sequence?:string};

function sources(record: Evidence): Facts[] {
  const data = record.data as Payload | undefined;
  if (!data || data.redacted || data.kind === 'diagnostic') return [];
  switch (record.tool) {
    case 'query_metric_history': return [data];
    case 'compare_metrics': return [data.left,data.right].filter((v):v is Facts => !!v && !v.redacted);
    case 'query_alarms': return data.alerts ?? [];
    case 'scan_workshop_anomalies': return (data.results ?? []).filter(v => !v.redacted);
    default: return [];
  }
}

const columns = [
  ['maximum','最高(?:值|温度|转速|读数)?|最大值|峰值'],
  ['minimum','最低(?:值|温度|转速|读数)?|最小值|谷值'],
  ['average','平均(?:值|温度|转速|读数)?|均值'],
  ['threshold','阈值|上限|下限'],
] as const;
const numberText = '([-+−]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?)';
const units = '(rpm|°C|℃|kPa|MPa|Pa|kN|m³/h|m/s|A)?';
const join = '\\s*(?:为|是|达到|约为|约|达|在|[:：=])?\\s*';
const ids = (text:string):string[] => text.match(/\b(?:H\d+)?E\d+\b/g) ?? [];
const localMinute = (stamp:string) => new Date(Date.parse(stamp) + 8*3600000).toISOString().slice(0,16).replace('T',' ');

function breachOrders(records: Evidence[]) {
  const orders: {first:string;second:string;simultaneous:boolean}[] = [];
  function compare(first?:Facts, second?:Facts, sequence?:string) {
    if (!first?.deviceCode || !second?.deviceCode || first.deviceCode===second.deviceCode) return;
    const left = Date.parse(first.firstBreach?.time ?? '');
    const right = Date.parse(second.firstBreach?.time ?? '');
    const both = Number.isFinite(left) && Number.isFinite(right);
    const position = sequence ?? (both ? left===right ? 'simultaneous' : left<right ? 'first_leads' : 'second_leads' : '');
    if (position==='first_leads' || position==='simultaneous') {
      orders.push({first:first.deviceCode,second:second.deviceCode,simultaneous:position==='simultaneous'});
    } else if (position==='second_leads') {
      orders.push({first:second.deviceCode,second:first.deviceCode,simultaneous:false});
    }
  }
  const history = records.filter(item=>item.tool==='query_metric_history').flatMap(sources);
  for (const item of records.filter(row=>row.tool==='compare_metrics')) {
    const data = item.data as Payload|null;
    if (data?.redacted) {
      if (data.sequence) compare(data.left,data.right,data.sequence);
    } else if (data?.kind!=='diagnostic') compare(data?.left,data?.right);
  }
  const coverageKey = (row: Facts) => {
    const from = Date.parse(row.coverage?.requestedFrom ?? row.from ?? '');
    const to = Date.parse(row.coverage?.requestedTo ?? row.to ?? '');
    return Number.isFinite(from) && from<to ? `${from}:${to}` : undefined;
  };
  history.forEach((first,index)=>{
    const key = coverageKey(first);
    if (!key) return;
    for (const second of history.slice(index+1)) if (coverageKey(second)===key) compare(first,second);
  });
  return orders;
}

function breachOrderClaimIssue(line: string, records: Evidence[]) {
  if (!/(?:先|后|同时|早)(?:发生|采到|出现|触发)?(?:越限|超限)|(?:早于|先于).{0,18}(?:越限|超限)/u.test(line) ||
      /(?:无法|不能|未能|尚未|不足以|待核实).{0,18}(?:先后|先|后|同时)/u.test(line)) return false;
  const mentioned = [...new Set(line.match(/\b[A-Z]{2,5}-\d{2}\b/gi)?.map(code=>code.toUpperCase()) ?? [])];
  if (!mentioned.length) return false;
  const orders = breachOrders(records);
  const available = orders.filter(order=>mentioned.length!==2 || mentioned.every(code=>[order.first,order.second].includes(code)));
  const codeOrder = /\b([A-Z]{2,5}-\d{2})\b(?:(?!\b[A-Z]{2,5}-\d{2}\b)[^，、；。\n]){0,45}?(先|后)(?:发生|采到|出现|触发)?(?:越限|超限)/giu;
  const named = [...line.matchAll(codeOrder)];
  if (named.some(([,code,position])=>!available.some(order=>
    !order.simultaneous && order[position==='先' ? 'first' : 'second']===code.toUpperCase()))) return true;
  const firstClaim = /(?:先|最先)(?:越限|超限)的是\s*([A-Z]{2,5}-\d{2})\b/iu.exec(line)?.[1];
  if (firstClaim && !available.some(order=>!order.simultaneous && order.first===firstClaim.toUpperCase())) return true;
  const compared = /\b([A-Z]{2,5}-\d{2})\b\s*(比|先于|早于)\s*([A-Z]{2,5}-\d{2})\b(?:\s*(?:更)?早)?\s*(?:越限|超限)/iu.exec(line);
  if (compared && !available.some(order=>!order.simultaneous && order.first===compared[1].toUpperCase() &&
    order.second===compared[3].toUpperCase())) return true;
  return mentioned.length===2 && /(?:同时|同一时刻)(?:发生|采到|出现|触发)?(?:越限|超限)/u.test(line) &&
    !available.some(order=>order.simultaneous);
}

export function samplingClaimIssues(text:string, records:Evidence[], cadence:number) {
  const issues = new Set<string>();
  const allIds = [...new Set(ids(text))];
  for (const line of text.replace(/\*\*/g,'').split(/[。！？\n]/)) {
    const refs = ids(line);
    const local = records.filter(e => (refs.length ? refs : allIds.length === 1 ? allIds : []).includes(e.id));
    if (breachOrderClaimIssue(line,local)) issues.add('请按引用的同窗口采样核对哪台设备先越限；证据不足时说明无法判断先后');
    const candidates = local.flatMap(sources);
    function rowsFor(index:number) {
      const clause = line.slice(0,index).split(/[，；;]/).at(-1) ?? '';
      const preceding = line.slice(0,index).match(/\b[A-Z]{2,5}-\d{2}\b/g) ?? [];
      const code = preceding.at(-1);
      const localIds = ids(clause);
      const selected = localIds.length ? local.filter(item => localIds.includes(item.id)).flatMap(sources) : candidates;
      return selected.filter(row => !code || row.deviceCode === code);
    }
    const counts = [
      ...line.matchAll(/(?:有效)?对齐(?:采样)?(?:点数|点)?\s*(?:为|共|[:：])?\s*(\d+)\s*(?:个(?:采样)?点?|点)/gu),
      ...line.matchAll(/(\d+)\s*(?:个)?(?:有效)?对齐(?:采样)?点/gu),
    ];
    const pairs = local.filter(item=>item.tool==='compare_metrics').map(item=>item.data as Payload|null);
    if (counts.some(match=>!pairs.some(pair=>!pair?.redacted && pair?.alignedSamples===Number(match[1])))) {
      issues.add('请引用同一窗口的对齐结果并核对有效对齐点数');
    }
    for (const interval of line.matchAll(/(?:采样(?:时间)?间隔|对齐(?:采样)?(?:点数|点)?\s*(?:为|共)?\s*\d+\s*(?:个(?:采样)?点?|点)[，,、 ]*间隔)\s*(?:为|[:：])?\s*(\d+(?:\.\d+)?)\s*分钟/gu)) {
      const rows = interval[0].startsWith('对齐') ? candidates : rowsFor(interval.index!);
      if (!rows.length || !rows.every(row=>row.sampleMinutes===Number(interval[1]))) {
        issues.add('请按对应历史采样证据核对采样间隔，缺少间隔依据时省略该数值');
      }
    }
    for (const [key, words] of columns) {
      for (const m of line.matchAll(new RegExp('(?:'+words+')'+join+numberText+'\\s*'+units,'gi'))) {
        const value = Number(m[1].replaceAll(',','').replace('−','-'));
        const unit = m[2]?.replace('℃','°C').toLowerCase();
        // Allow rounding only to the precision actually displayed.
        const tolerance = 0.5 * 10 ** -(m[1].split('.')[1]?.length ?? 0);
        if (!rowsFor(m.index!).some(row => typeof row[key] === 'number' && (!unit || !row.unit || unit === row.unit.replace('℃','°C').toLowerCase()) &&
            Math.abs(row[key]! - value) <= tolerance + 1e-9)) issues.add('请核对所引证据的指标、单位和'+words.split('|').at(-1)+'数值');
      }
    }
    for (const m of line.matchAll(/首次(?:越限|超限)(?:时间|时刻)?[\s为是在：:]*(?:(\d{4}-\d{2}-\d{2})[ T])?(\d{1,2}:\d{2})(?!\d)/g)) {
      const wanted = (m[1] ? m[1]+' ' : '') + m[2].padStart(5,'0');
      if (!rowsFor(m.index!).some(row => row.firstBreach?.time && localMinute(row.firstBreach.time).endsWith(wanted)))
        issues.add('请核对所引采样证据中首次越限的 UTC+8 时间');
    }
  }
  const cited = records.filter(e => allIds.includes(e.id));
  const sparse = cited.flatMap(sources).some(s => s.coverage ? s.coverage.gapCount > 0 :
    s.from && s.to && s.sampleCount && Date.parse(s.to)-Date.parse(s.from) > s.sampleCount * cadence * 60000);
  const positive = text.split(/[。！？；，\n]/).filter(part => !/不能|无法|不可|不足以|难以|尚未|未能|未证明|不代表|不构成|不能据此/.test(part));
  const histories = cited.flatMap(sources).filter(row => typeof row.sampleCount === 'number');
  if (histories.length && histories.every(row=>row.coverage?.gapCount===0) &&
      positive.some(part=>!/(?:若|如果|假如|假设|如有|是否|检查|核对|可能|避免|防止)/.test(part) &&
        /(?:采样|数据|时窗|窗口|时段)(?:也|仍|存在|有|出现|发生|存在部分|有部分)缺测/.test(part)))
    issues.add('所引采样窗口均无缺测，请区分未提供的信号与已采集通道中的缺测');
  if (histories.length && histories.every(row => row.sampleCount! < 2) &&
      positive.some(part => /(?:转速|温度|压力|电流|流量|趋势|数值|读数).{0,6}(?:上升|下降|升高|降低|回升|走低)/.test(part)))
    issues.add('每个通道不足两个观测点，无法判断变化方向');
  if (sparse && positive.some(part => /(?:全程|全时段|始终|连续|持续).{0,12}(?:升|降|稳定|正常|越限|平稳)|(?:持续|稳定)(?:上升|下降)|(?:一直|逐日|逐步|每天都).{0,6}(?:升|降)/.test(part)))
    issues.add('采样存在空档，只能描述实际采到的点或标明有连续采样的具体区间');
  if (cited.some(e => e.tool === 'compare_metrics' && ((e.data as Payload).alignedSamples ?? Infinity) < minCorrelationSamples) &&
      positive.some(part => /(?:强|稳定|显著|高度|呈|存在|明显|完全)(?:的)?[正负]?相关|呈现?[正负]相关|两者[正负]相关|[正负]相关关系|导致|证明.{0,8}相关/.test(part)))
    issues.add('对齐样本不足，无法判断相关性或设备影响');
  return [...issues];
}

export function coverageNote(text:string, records:Evidence[], includeComplete:boolean) {
  const cited = ids(text);
  const lines = new Set<string>();
  function append(label:string, coverage:Coverage | undefined, id:string, count?:number) {
    if (!coverage || (!includeComplete && !coverage.gapCount)) return;
    const minutes = (n:number) => +n.toFixed(2);
    lines.add(`- ${label} [${id}]：${localMinute(coverage.requestedFrom)} 至 ${localMinute(coverage.requestedTo)}，覆盖 ${minutes(coverage.coveredMinutes)} 分钟，缺测 ${minutes(coverage.missingMinutes)} 分钟${count === undefined ? '' : '，'+count+' 个对齐点'}。`);
  }
  for (const item of records.filter(e => cited.includes(e.id))) {
    for (const row of sources(item)) append([row.deviceCode,row.metric].filter(Boolean).join(' · '),row.coverage,item.id);
    const data = item.data as Payload;
    if (item.tool === 'compare_metrics' && !data.redacted) {
      append('两通道共同覆盖',data.commonCoverage,item.id,data.alignedSamples);
      if (typeof data.alignedSamples === 'number' && data.alignedSamples < minCorrelationSamples)
        lines.add(`- 两通道仅有 ${data.alignedSamples} 个对齐点，无法判断相关性 [${item.id}]。`);
    }
  }
  return lines.size ? '\n\n**采样覆盖（UTC+8）**\n\n'+[...lines].join('\n') : '';
}
