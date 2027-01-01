import type { ManualFit } from './knowledge.js';
import type { Task, Evidence } from './store.js';
import type { ConversationContext } from './context.js';
import type { Overview } from './industrial.js';
import type { DataTask } from './agent-contract.js';
import type { NavigationCard } from './coordinator-tools.js';

const metrics: [string, RegExp][] = [
  ['pressure', /烟道静压|烟道压力|出口压力|压力|静压|(?:系统)?油压|\bpressure\b/gi],
  ['temperature', /炉温|均热段温度|温度|(?:液压)?油温|\btemperature\b/gi],
  ['rpm', /转速|\brpm\b/gi], ['current', /电流|\bcurrent\b/gi],
  ['frequency', /频率|\bfrequency\b/gi], ['flow', /流量|\bflow\b/gi],
  ['speed', /带钢速度|输送速度|线速度|速度|\bspeed\b/gi], ['force', /轧制力|\bforce\b/gi],
];

const dayCount = /(?:最近|过去|近)\s*(\d{1,4}|[一二两三四五六七八九十]{1,3})\s*天|(\d{1,4}|[一二两三四五六七八九十]{1,3})\s*天(?:内|以来)/;
export function rollingDays(prompt = '') {
  const match = dayCount.exec(prompt.split('【工况：')[0]);
  if (!match) return;
  const value = (match[1] ?? match[2]).replace('两','二');
  if (/^\d+$/.test(value)) return Number(value);
  const digits = '零一二三四五六七八九';
  if (!value.includes('十')) return digits.indexOf(value);
  const [tens, ones] = value.split('十');
  return (tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0);
}

export function asksPriorLimits(prompt:string) {
  return /刚才|上一轮|上个回答|前一轮/.test(prompt) &&
      /不能下结论|无法下结论|不能确定|尚未证实|证据不足|还缺哪些证据|哪些是推测|哪些是假设/.test(prompt) &&
      !/查|当前|最新|现在|实时|补充|刷新|创建|提交|打开|派工|申请|工单|再看|调取|对比/.test(prompt);
}

// "不要重新查采样" limits one source. It does not prohibit a requested manual lookup.
export function manualWithoutSampling(prompt:string) {
  return /(?:不(?:要|用|必)?|无需|别|禁止)(?:再|重新|重复|补)?(?:查(?:询)?|读(?:取)?|调取)(?:新的?|实时|历史)?(?:采样|读数|曲线)/u.test(prompt) &&
    /(?:按|结合|参考|依据|查阅|查找|检索|查询).{0,14}(?:规程|手册|SOP)/iu.test(prompt) &&
    !/(?:只|仅)(?:根据|依据|使用|用|引用)(?:刚才|上[一]?轮|前[一]?轮|已有|原有|前文)/u.test(prompt);
}

export function explicitlyUsesPriorEvidence(prompt: string) {
  if (manualWithoutSampling(prompt)) return false;
  const clauses = prompt.split(/[，,。；;？！?!\n]+/u).map(text=>text.trim()).filter(Boolean);
  if (asksPriorLimits(prompt)) return true;
  const oldOnly = /^(?:请)?(?:只|仅)(?:根据|依据|使用|用|引用|看)(?:刚才|上次|上[一]?轮|前[一]?轮|前[两二三四五2-5]轮|已有|原有|前文|历史对话)|^(?:不|不要|无需|不用|别)(?:再查|查新|重新(?:查询|查|取数)|新增(?:查询|数据))/u;
  return clauses.some(text=>oldOnly.test(text)) &&
    !clauses.some(text=>!oldOnly.test(text) && /^(?:再|并|顺便|然后|还要|先)?(?:重新查|再查|补查|查看最新|核对当前|查新)/u.test(text));
}
export function recentManualRead(prompt:string) {
  return /最近\s*的?\s*(?:均热段温度|炉温|温度|油温|风机转速|转速|(?:主)?电机电流|电流|烟道静压|出口压力|压力|油压|供水流量|流量|带钢速度|输送速度|轧制力|读数|采样)/.test(prompt) &&
    !/不要|不用|无需|不查|禁止|先别|只查|仅查|只看|仅看|别查/.test(prompt) &&
    /规程|手册|SOP/i.test(prompt) && !/小时|分钟|天|周|月|昨日|告警|当时|上次|刚才|之前|回放|班次|历史|工况|\d[:：]|\d{4}-\d{2}|时段|近\d|季度|上班|班前|上一班/.test(prompt);
}

export function manualReadPlan(task:Task, manualOnly:boolean) {
  const prompt=task.prompt;
  const codes=[...new Set(deviceMentions(prompt).map(m=>m.code))];
  const mixed=recentManualRead(prompt) && (codes.length===1 || /分别|各自|联锁/.test(prompt));
  if (codes.length < 1 || codes.length > 2 || (!mixed && !(manualOnly && codes.length===2))) return;
  if (task.evidence.length || task.benchmarkScheme ||
      needsAlignedComparison(task) || /打开|前往|工单|通报|申请|交接|交班|验收|应急|不要|无需|禁止|先别|只查|仅查|刚才|历史|小时|分钟|天|周|月|班次|上次|工况|[0-9][:：]|回放|对比|告警记录|调整值|设为|相关性|比较|趋势|曲线|先后|联动|点检周期|导航|创建|修改|最新|当下|实时|上一轮/.test(prompt)) return;
  const metrics = mentionedMetrics(prompt);
  return {codes,mixed,metrics,requested:mixed ? requestedChannels(task,metrics) : []};
}

// Scope both reads to the intersection of requested devices and current grants.
export function manualReadScope(plan:NonNullable<ReturnType<typeof manualReadPlan>>, catalog:Overview['devices']) {
  const devices = catalog.filter(d=>plan.codes.includes(d.code) &&
    d.permissions?.some(p=>['knowledge.read','knowledge.l2','knowledge.l3'].includes(p)) &&
    (!plan.mixed || d.permissions.includes('telemetry.read')));
  const codes = devices.map(d=>d.code);
  const denied = plan.codes.filter(code=>!codes.includes(code));
  const channels = devices.map(d=>d.metrics.filter(m=>plan.requested.some(c=>c.code===d.code && c.metric===m.key)));
  return {devices,codes,denied,channels};
}

function mentionedMetrics(prompt: string) {
  return metrics.filter(([, re]) => [...prompt.matchAll(re)].length).map(([key]) => key);
}

const readAndCreate = /(?:查|看|核对).{0,28}(?:炉温|温度|转速|压力|电流).{0,20}(?:建单|建.{0,6}工单)/u;

export function evidenceRequest(prompt = '') {
  const refersPrior = /刚才|上一轮|前一轮|前[一两二三四五\d]+轮|前文|上文|上个回答/u.test(prompt);
  const freshRecordSummary = !refersPrior &&
    /(?:最近|近期|近来|更早|再早|历史|全部|所有|今天|昨天|昨日|近\s*\d+\s*天).{0,8}(?:告警|报警|警告|警报|工单|通报|协查|异常)/u.test(prompt);
  const lookup = freshRecordSummary || /最新|现在|当前|实时|重新核对|重新查询|查询|继续查|再查|补查|调取|拉取|查一下|查下|检索|计算|对比|比较/.test(prompt);
  const contextOnly = explicitlyUsesPriorEvidence(prompt) || (!lookup && /总结|摘要|整理|归纳|复述|解释|刚才.*(?:什么|哪个|哪台|说)|上一轮.*(?:结论|结果)/.test(prompt));
  const correlation = !contextOnly && /相关系数|相关性|计算.*相关|关联分析/.test(prompt);
  const history = !contextOnly && !manualWithoutSampling(prompt) && (readAndCreate.test(prompt) || correlation || (recentManualRead(prompt) && new Set(deviceMentions(prompt).map(m=>m.code)).size===1) || dayCount.test(prompt) || /历史|同期|采样|曲线|趋势|变化|窗口|分布|昨天|昨日|首次越限|越限先后/.test(prompt));
  return { contextOnly, correlation, metrics: history ? mentionedMetrics(prompt) : [],
    trend: !contextOnly && (correlation || /变化|趋势|曲线/.test(prompt)) };
}

interface Mention { code: string; start: number; end: number }
export function deviceMentions(prompt: string): Mention[] {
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

export function explicitComparisonDevices(prompt: string) {
  const question = prompt.split('【工况：',1)[0];
  if (!/对比|比较|对照|相关性|相关系数|谁先越限|时滞/u.test(question) ||
      /其他设备|其余设备|全线|全产线|全车间/u.test(question)) return;
  const codes = [...new Set(deviceMentions(question).map(item=>item.code))];
  if (codes.length === 2) return codes;
}

// Process connections used by the line schematic. Authorization is intersected at query time.
const processLinks = [
  ['RHF-01', 'IDF-01'], ['RHF-02', 'IDF-02'], ['RHF-01', 'RLT-01'], ['RHF-02', 'RLT-01'],
  ['RLT-01', 'RM-01'], ['RM-01', 'HPP-01'], ['RM-01', 'HYD-01'], ['RM-01', 'FM-01'], ['FM-01', 'CLP-01'],
];

export function processPeers(code: string) {
  return processLinks.flatMap(([left, right]) => left === code ? [right] : right === code ? [left] : []);
}

export function impliedRelatedScope(task: Task) {
  const [question, attachment] = (task.prompt ?? '').split('【工况：');
  if (!/关联设备|相关设备|同炉|同一排烟|上下游|相邻设备|联动设备/.test(question) || /全厂|全线|全车间|所有设备/.test(question)) return;
  const named = new Set(deviceMentions(question).map(item => item.code));
  if (named.size > 1) return; // Explicit comparisons may intentionally cross production branches.
  const code = [...named][0] ?? deviceMentions(attachment ?? '')[0]?.code ?? task.deviceCode;
  const peers = processPeers(code);
  return peers.length ? new Set([code, ...peers]) : undefined;
}

export function unrelatedClaims(task: Task, text: string) {
  const scope = impliedRelatedScope(task);
  if (!scope) return [];
  // A statement that rejects a relationship can legitimately mention the other device.
  const claims = text.split(/[。！？；\n]/).filter(line => !/无权|未授权|无关|无法核实|不属于|未证实/.test(line));
  return [...new Set(claims.flatMap(line => deviceMentions(line).map(item => item.code)).filter(code => !scope.has(code)))];
}

interface Channel { metric: string; code?: string }
function requestedChannels(task: Task, specified?: string[]): Channel[] {
  const prompt = task.prompt ?? '';
  const request = evidenceRequest(prompt);
  const devices = deviceMentions(prompt);
  const catalog = overviewFor(task)?.devices ?? [];
  const channels: Channel[] = [];
  for (const [metric, re] of metrics) {
    if (!(specified ?? request.metrics).includes(metric)) continue;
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
  if (!channels.length && rollingDays(prompt) && (request.trend || request.correlation)) {
    const codes = devices.length ? [...new Set(devices.map(device => device.code))] : [task.deviceCode];
    for (const code of codes) {
      const device = catalog.find(item => item.code === code);
      const spec = device?.metrics.find(item => item.direction) ?? device?.metrics[0];
      if (spec) channels.push({code,metric:spec.key});
    }
  }
  return channels;
}

function overviewFor(task: Task) {
  return task.evidence.find(e => (e.tool === 'get_overview' || e.tool === 'get_catalog'))?.data as Partial<Overview> | undefined;
}

const explicitInterval = /(\d{4}-\d\d-\d\d)[ T](\d{1,2}:\d\d(?::\d\d(?:\.\d+)?)?)(Z|[+-]\d\d:\d\d)?\s*(?:至|到|~|～|—|-)\s*(?:(\d{4}-\d\d-\d\d)[ T])?(\d{1,2}:\d\d(?::\d\d(?:\.\d+)?)?)(Z|[+-]\d\d:\d\d)?/gi;

export function requestedWindow(task: Task, catalogEnd = overviewFor(task)?.end ?? ''): { start: number; end: number } | undefined {
  const prompt = task.prompt ?? '';
  const interval = [...prompt.matchAll(explicitInterval)][0];
  if (interval) {
    const [, day, start, startZone = '+08:00', endDay = day, end, endZone = startZone] = interval;
    const parseTime = (date: string, time: string, zone: string) =>
      Date.parse(`${date}T${time.replace(/^\d:/, '0$&')}${zone}`);
    return { start: parseTime(day, start, startZone), end: parseTime(endDay, end, endZone) };
  }
  const days = rollingDays(prompt);
  if (days && days > 0) {
    const end = Date.parse(catalogEnd);
    if (Number.isFinite(end)) return {start:end - days * 86_400_000,end};
  }
  const stamps: string[] = prompt.match(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?/gi) ?? [];
  const parse = (stamp: string) => Date.parse(stamp.replace(' ', 'T') + (/Z$|[+-]\d\d:\d\d$/i.test(stamp) ? '' : '+08:00'));
  if (stamps.length >= 2) return { start: parse(stamps[0]), end: parse(stamps[1]) };
  const dates = prompt.match(/\d{4}-\d\d-\d\d/g) ?? [];
  if (!stamps.length && dates.length === 2) return { start: parse(dates[0] + 'T00:00'), end: parse(dates[1] + 'T00:00') + 86400000 - 1 };
  let day = dates.length ? dates[0] : undefined;
  if (/昨天|昨日/.test(prompt)) {
    const end = Date.parse(catalogEnd);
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

const navigationTopics = [
  ['replay','时空回放',/时空回放|回放/u],
  ['trends','趋势对照',/双设备趋势|双机趋势|趋势对照|数据趋势|趋势/u],
  ['device','设备档案',/设备档案|设备台账|设备详情/u],
  ['scene','三维定位',/三维产线|三维定位/u],
] as const;
export const navigationPagePermission = {replay:'page.replay',trends:'page.trends',device:'page.devices',scene:'page.overview'} as const;

interface NavigationRequest {
  target: typeof navigationTopics[number][0];
  label: string;
  topic: RegExp;
  codes: string[];
  channels?: Channel[];
  window?: {start:number;end:number};
}

export function navigationRequests(task: Task): NavigationRequest[] {
  const question = (task.prompt ?? '').split('【工况：',1)[0];
  const clauses = question.split(/[，。；！？\r\n,;!?]/u);
  const named = [...new Set(deviceMentions(question).map(item=>item.code))];
  const channels = requestedChannels({...task,prompt:question});
  const explicit = [...question.matchAll(explicitInterval)].length===1 &&
    !/\d{4}-\d\d-\d\d|\d{1,2}:\d\d/.test(question.replace(explicitInterval,''));
  const window = explicit ? requestedWindow({...task,prompt:question}) : undefined;
  return navigationTopics.flatMap(([target,label,topic])=>clauses.flatMap(clause=>{
    if (!topic.test(clause) || /不要|不用|无需|不必|先别/u.test(clause) ||
        !/(?:入口|链接)|打开|跳转|带我去|定位到/u.test(clause)) return [];
    const local = [...new Set(deviceMentions(clause).map(item=>item.code))];
    const sameWindow = /同一(?:时间)?(?:窗口|时段)|同窗|该(?:时间)?(?:窗|时段)|这个(?:时间)?(?:窗|时段)/u.test(clause);
    const dual = /双设备|两台设备|双机/u.test(clause) || (sameWindow && target==='trends' && !local.length);
    const codes = dual && named.length===2 ? named : local.length ? local : named.length===1 ? named : [];
    const history = target==='replay' || target==='trends';
    const boundChannels = history ? codes.flatMap(code=>{
      const matched = channels.filter(channel=>channel.code===code);
      return matched.length===1 ? matched : [];
    }) : [];
    return [{target,label,topic,codes,channels:boundChannels,window:history && window && window.start<window.end ? window : undefined}];
  }));
}

function navigationMatches(card: NavigationCard, request: NavigationRequest) {
  const pathMatches = request.target==='device' ? card.path.startsWith('/device/')
    : card.path===({trends:'/dataCenter',replay:'/replay',scene:'/homePage'} as const)[request.target];
  const primary = card.query.device ?? card.query.code;
  const [peer,peerMetric] = (card.query.compare ?? '').split(':',2);
  const codes = [primary,peer];
  return pathMatches && request.codes.every(code=>codes.includes(code)) &&
    (!request.channels || request.channels.every(channel=>channel.code===primary && channel.metric===card.query.metric ||
      channel.code===peer && channel.metric===peerMetric)) &&
    (!request.window || (Date.parse(card.query.from)===request.window.start && Date.parse(card.query.to)===request.window.end));
}

export function navigationDeliveryIssues(task: Task, answer: string) {
  const cards = task.navigation ?? [];
  const sentences = answer.split(/[，。！？；\r\n]/u);
  const claims = sentences.filter(line=>/(?:入口|链接|导航)|已(?:经)?(?:为你)?(?:成功)?(?:打开|跳转|定位)/u.test(line) &&
    /已(?:经)?(?:为你)?(?:成功)?(?:生成|提供|准备|打开|跳转|定位)|(?:入口|链接)已(?:经)?(?:生成|准备)/u.test(line)
    && !/上轮|上一轮|刚才|此前/u.test(line));
  const issues = new Set<string>();
  for (const [target,label,topic] of navigationTopics) {
    if (claims.some(line=>topic.test(line)) && !cards.some(card=>navigationMatches(card,{target,label,topic,codes:[]}))) {
      issues.add(`系统尚未生成${label}入口，请勿声称已完成`);
    }
  }
  for (const request of navigationRequests(task)) {
    if (cards.some(card=>navigationMatches(card,request))) continue;
    const limitation = sentences.some(line=>request.topic.test(line) &&
      /无权|没有权限|未授权|无法|未能|未生成|不能生成|不支持|暂不可|需要.{0,20}权限/u.test(line));
    if (claims.some(line=>request.topic.test(line)) || !limitation) {
      issues.add(`请生成与指定设备和时段一致的${request.label}入口，若当前无法生成，请说明原因`);
    }
  }
  return [...issues];
}

export function scopedNavigationArgs(task: Task, input: Record<string,unknown>) {
  const navigation = navigationRequests(task);
  const requested = navigation.filter(request=>request.target===input.target);
  if (navigation.length && !requested.length) throw new Error('请选择用户要求的页面来生成入口');
  if (requested.length!==1) return input;
  const {codes,channels,window} = requested[0];
  if (!codes.every(code=>code===input.deviceCode || code===input.peerCode)) {
    throw new Error('导航必须使用用户指定的设备');
  }
  const metric = channels?.find(item=>item.code===input.deviceCode)?.metric;
  const peerMetric = channels?.find(item=>item.code===input.peerCode)?.metric;
  return {...input,...(metric ? {metric} : {}),...(peerMetric ? {peerMetric} : {}),
    ...(window ? {from:replayTime(window.start),to:replayTime(window.end)} : {})};
}

export function explicitReplayReview(task: Task) {
  const question = task.prompt;
  if (!/时空回放(?:入口|链接)/u.test(question) || !/结合(?:授权)?规程/u.test(question) ||
      /告警|协查|工单|通报|根因|相关性|对比|比较|同时查|另查/u.test(question) ||
      [...question.matchAll(explicitInterval)].length !== 1 ||
      /\d{4}-\d\d-\d\d|\d{1,2}:\d\d/.test(question.replace(explicitInterval,''))) return;
  const codes = [...new Set(deviceMentions(question).map(item=>item.code))];
  const window = requestedWindow(task);
  const channels = requestedChannels(task);
  if (codes.length !== 1 || !window || !Number.isFinite(window.start) || !Number.isFinite(window.end) ||
      window.start >= window.end || channels.length !== 2 || channels.some(channel=>channel.code!==codes[0])) return;
  return {deviceCode:codes[0],metrics:channels.map(channel=>channel.metric),
    from:replayTime(window.start),to:replayTime(window.end)};
}

interface Series { coverage?: {requestedFrom:string; requestedTo:string}; deviceCode?: string; metric?: string; sampleCount?: number; from?: string; to?: string }
interface Comparison { left?: Series; right?: Series; alignedSamples?: number; redacted?: boolean }
function supports(task: Task, item: Evidence, channel: Channel): boolean {
  const minimum = evidenceRequest(task.prompt).trend ? 2 : 1;
  const data = item.data as Series & Comparison;
  const window = requestedWindow(task);
  if ((item.data as {kind?:string}).kind === 'no_samples') {
    const query = item.data as {deviceCode?:string; metric?:string; left?:Series; right?:Series; from?:string; to?:string};
    const candidates = item.tool === 'compare_metrics' ? [query.left, query.right] : [query];
    return candidates.some(c => c?.metric === channel.metric && (!channel.code || c.deviceCode === channel.code)) &&
      (!window || (Date.parse(query.from ?? '') === window.start && Date.parse(query.to ?? '') === window.end));
  }
  const cadence = (overviewFor(task)?.sampleMinutes ?? 5) * 60000;
  const series = item.tool === 'query_metric_history' ? [data] :
    item.tool === 'compare_metrics' && ((data.alignedSamples ?? 0) >= minimum || data.left?.coverage || data.redacted) ? [data.left, data.right] : [];
  return series.some(s => {
    if (s?.coverage && window) {
      return s.metric === channel.metric && (!channel.code || s.deviceCode === channel.code) &&
        (s.sampleCount ?? 0) > 0 && Date.parse(s.coverage.requestedFrom) === window.start &&
        Date.parse(s.coverage.requestedTo) === window.end;
    }
    if (!s || s.metric !== channel.metric || (channel.code && s.deviceCode !== channel.code) || (!data.redacted && (s.sampleCount ?? 0) < minimum)) return false;
    if (!window) return true;
    const overview = overviewFor(task);
    // The catalog start can move to the first live sample while replay history remains readable.
    const catalogStart = Date.parse(overview?.start ?? '');
    const start = !rollingDays(task.prompt) && window.end >= catalogStart && Date.parse(s.from ?? '') >= catalogStart
      ? Math.max(window.start, catalogStart) : window.start;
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
    outside: !!window && !!overview?.end && window.start > Date.parse(overview.end),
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

export function recentDeviceTarget(prompt: string) {
  const question = prompt.trim().replace(/[？?。！!]+$/u,'').replace(/呢$/u,'').trim();
  const access = /^(?:(?:你|我)(?:现在)?(?:能|可以)(?:看到|查看|看|分析)|你怎么知道我说的是哪个)([一二12])号(?:设备)?[吗么]?$/u.exec(question.replace(/\s/gu,''));
  if (access) return {number:/[1一]/.test(access[1]) ? 1 : 2,directoryOnly:true};
  const target = question.replace(/^(?:请\s*)?(?:(?:你|帮我)\s*)?(?:查一下|看看|看一下|查查|看一看)\s*/u,'')
    .replace(/(?:最近|近期)?(?:的)?(?:有什么事(?:吗)?|有没有异常|怎么样|如何|情况|状态)$/u,'')
    .replace(/(?:最近|近期)(?:的)?$/u,'').trim();
  if (target === question) return;
  const exact = deviceMentions(target).find(item=>item.start===0 && item.end===target.length);
  if (exact) return {code:exact.code};
  if (/^(?:这台(?:设备)?|这个设备|当前设备)$/.test(target)) return {focus:true};
  const short = /^([12一二])\s*号(?:设备)?$/u.exec(target);
  if (short) return {number:/[1一]/.test(short[1]) ? 1 : 2};
}

export function canPrefetchRollingComparison(task: Task) {
  const prompt = task.prompt ?? '';
  return Boolean(rollingDays(prompt)) && new Set(deviceMentions(prompt).map(item=>item.code)).size===2 &&
    evidenceRequest(prompt).trend &&
    !/【工况|账号|权限|协查|工单|通报|审批|提案|导航|规程|手册|联锁|刚才|上一轮|分别查|另(?:查|一)|不要|无需|不用|然后|同时查/.test(prompt);
}

export function directRollingComparison(task: Task): DataTask | undefined {
  const channels = requestedChannels(task);
  const window = requestedWindow(task);
  if (!window || !Number.isFinite(window.start) || !Number.isFinite(window.end) ||
      channels.length!==2 || !channels[0].code || !channels[1].code || channels[0].code===channels[1].code) return;
  return {taskKind:'lead_lag',deviceCodes:[channels[0].code,channels[1].code],
    metrics:channels.map(channel=>channel.metric),from:replayTime(window.start),to:replayTime(window.end)};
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
  const rolling = rollingDays(task.prompt);
  if (!rolling && tool !== 'query_metric_history' && tool !== 'compare_metrics') return args;
  const window = requestedWindow(task);
  // Ground an unspecified recent sample check in the last acquisition,
  // keeping explicit dates, durations and incident windows intact.
  if (!window && recentManualRead(task.prompt)) {
    const end = Date.parse(overviewFor(task)?.end ?? '');
    if (Number.isFinite(end)) return {...args,from:replayTime(end-86400000),to:replayTime(end)};
  }
  if (!window || !Number.isFinite(window.start) || !Number.isFinite(window.end)) return args;
  const channels = requestedChannels(task);
  const matches = (code: unknown, metric: unknown) => channels.some(c => c.metric === metric && (!c.code || c.code === code));
  if (rolling) return {...args,from:replayTime(window.start),to:replayTime(window.end)};
  const relevant = tool === 'query_metric_history' ? matches(args.deviceCode, args.metric)
    : matches(args.leftCode, args.leftMetric) && matches(args.rightCode, args.rightMetric);
  return relevant ? { ...args, from: replayTime(window.start), to: replayTime(window.end) } : args;
}

export function needsAlignedComparison(task: Task) {
  if (evidenceRequest(task.prompt).correlation) return true;
  if (!rollingDays(task.prompt)) return false;
  const channels = requestedChannels(task);
  return channels.length === 2 && new Set(channels.map(c => c.code)).size === 2;
}

export function pendingEvidenceHint(task: Task) {
  const missing = missingChannels(task, task.evidence);
  const scope = unavailableScope(task);
  const needsPair = needsAlignedComparison(task) && !scope.outside && !scope.channels.length && !matchingComparison(task, task.evidence).length;
  if (!missing.length && !needsPair) return;
  const window = requestedWindow(task);
  const range = window && Number.isFinite(window.start) && Number.isFinite(window.end)
    ? '，请求窗口 ' + replayTime(window.start) + ' 至 ' + replayTime(window.end) : '';
  return needsPair ? '请用 lead_lag 对齐比较 ' + requestedChannels(task).map(c => [c.code,c.metric].join(' ')).join('、') + range : '还需查询 ' + missing.join('、') + range;
}

export function matchingComparison(task: Task, records: Evidence[]) {
  const channels = requestedChannels(task);
  const asked = new Set(deviceMentions(task.prompt ?? '').map(item => item.code));
  return records.filter(e => {
    if (e.tool !== 'compare_metrics') return false;
    const pair = e.data as Comparison;
    const seen = [pair.left?.deviceCode, pair.right?.deviceCode];
    return (asked.size !== 2 || [...asked].every(code => seen.includes(code))) && channels.every(c => supports(task, e, c));
  });
}

function requestsMaintenance(prompt = '') {
  if (recentManualRead(prompt)) return true;
  return prompt.split(/[，。；！？\r\n]/u).some(clause=>
    !/不要|无需|不用|禁止|先别/u.test(clause) &&
    /(?:委派|请|调用|交给|让)(?:专业)?运维\s*(?:Agent|智能体)|调用\s*consult_maintenance|(?:按|结合|参考|依据|查阅|查找|检索|查询).{0,18}(?:规程|手册|SOP)/iu.test(clause));
}

export function requiresValidatedDelivery(task: Task) {
  return navigationRequests(task).length > 0 || requestsMaintenance(task.prompt) ||
    platformRecordRequests(task.prompt).some(request=>request.deviceCode) ||
    /谁先越限|哪台(?:设备)?先越限|越限先后|同时越限/u.test(task.prompt);
}

export function explicitKnowledgeDevices(task: Task) {
  const question = task.prompt.split('【工况：',1)[0];
  if (recentManualRead(question)) return [...new Set(deviceMentions(question).map(m=>m.code))];
  if (/分别|各自|分开|单独/.test(question) && requestsMaintenance(question) &&
      !/不要|无需|不用|禁止|先别|只查|仅查/.test(question)) {
    return [...new Set(deviceMentions(question).map(m=>m.code))];
  }
  const clauses = question.split(/[，。；！？\r\n]/u).filter(clause=>requestsMaintenance(clause));
  return [...new Set(clauses.flatMap(deviceMentions).map(item=>item.code))];
}

function knowledgeDevices(task: Task) {
  const question = task.prompt.split('【工况：',1)[0];
  const named = explicitKnowledgeDevices(task);
  const codes = named.length ? named : deviceMentions(question).map(item=>item.code);
  return codes.length ? [...new Set(codes)] : task.deviceCode ? [task.deviceCode] : [];
}

function applicableKnowledge(task: Task, records: Evidence[]) {
  const explicit = explicitKnowledgeDevices(task);
  const requested = knowledgeDevices(task);
  return records.filter(item=>{
    if (item.tool!=='search_knowledge') return false;
    const scope = (item.data as {deviceCodes?:string[]}|null)?.deviceCodes;
    if (explicit.length) return scope?.length===explicit.length && explicit.every(code=>scope.includes(code));
    return !requested.length || requested.some(code=>scope?.includes(code));
  });
}

function knowledgeAvailability(task: Task) {
  const catalog = overviewFor(task)?.devices;
  if (!catalog) return;
  const requested = knowledgeDevices(task);
  const eligible = catalog.filter(device=>!requested.length || requested.includes(device.code));
  return eligible.some(device=>device.permissions?.some(value=>['knowledge.read','knowledge.l2','knowledge.l3'].includes(value)));
}

function attemptedKnowledge(task: Task) {
  return task.events?.some(event=>event.type==='tool_error' &&
    (event.tool==='consult_maintenance' || event.tool==='search_knowledge'));
}

interface ManualEvidence {
  chunks?: {id?:string;title?:string;source?:string}[];
  applicability?: ManualFit[];
}

// A shared receipt can cover several devices. Check the returned chapters,
// not just the device codes passed to the search tool.
function manualAnswerIssue(task: Task, supporting: Evidence[], answer: string) {
  const manuals=supporting.map(item=>item.data as ManualEvidence);
  const chapters=manuals.flatMap(m=>m.chunks ?? []);
  const names=new Set(chapters.flatMap(c=>[c.title,c.source]).filter(Boolean));
  for (const [,title,ref] of answer.matchAll(/《([^《》\n]{1,120})》(?:[ *]*\[(E\d+)\])?/gu)) {
    if (ref && !supporting.some(item=>item.id===ref &&
        (item.data as ManualEvidence).chunks?.some(c=>c.title===title || c.source===title)))
      return '请核对规程标题与紧随其后的引用编号，引用含有该章节或来源的规程证据';
    if (names.size && !names.has(title) && !task.prompt.includes('《'+title+'》'))
      return '所引规程标题与章节或来源不符，请使用证据中的原名，或省略书名';
  }
  const targets=explicitKnowledgeDevices(task);
  const listed=deviceMentions(answer);
  const separate=targets.length>1 && /分别|各自|分开|单独/.test(task.prompt);
  for (const code of targets) {
    if (separate && !listed.some(m=>m.code===code)) return '请补充 '+code+' 的核查内容或说明该设备的资料缺口';
    const fits=manuals.flatMap(m=>m.applicability ?? []).filter(f=>f.deviceCode===code);
    if (!fits.length) continue;
    const parts=listed.flatMap((m,i)=>m.code===code ? [answer.slice(m.end,listed[i+1]?.start)] : []);
    const statement=parts.length ? parts.join('\n') : answer;
    const covered=fits.filter(f=>f.chapterIds.some(id=>chapters.some(c=>c.id===id)));
    if (covered.some(f=>f.status==='专项匹配')) continue;
    const limited=/未(?:找到|列出|提供|覆盖|查到|取得|明确)|无(?:权|法|可用|对应|专项)|没有|缺少|不包含|不能确定|不在/.test(statement);
    if (!covered.length && !limited) return '请说明 '+code+' 的规程证据缺口，不能套用其他设备的核查步骤';
    if (covered.length && /(?:已|有|直接|命中|属于|为).{0,6}专项(?:章节|规程|条款|匹配)/.test(statement) && !limited)
      return code+' 的章节仅供参考，请说明适用条件，不要称为专项匹配';
  }
}

export function diagnosisIssue(cited: Evidence[], answer: string) {
  if (!cited.some(e=>['query_alarms','query_metric_history','compare_metrics','scan_workshop_anomalies','search_knowledge'].includes(e.tool))) return;
  for (const part of answer.replace(/\*\*/g,'').split(/[。！？；，\n]/u)) {
    if (/(?:目前|此刻|当前|现在)(?:两台设备|设备|都|均|仍然|仍){0,3}(?:尚未恢复|未恢复|还没恢复|持续越限|仍在越限)/.test(part) &&
        !/是否|尚未恢复证据|无法|可能|未确认|不能|采样|截至|窗口|观测|记录/.test(part))
      return '历史采样只支持说明截至末次观测是否恢复，不能据此断言目前仍未恢复';
    if (/若|如果|假设|可能|尚未|无法|不能|不代表|不足以|待核|待确认|是否|未能|不等于|没有证据|不表示|并未|未确认|不能说明/.test(part)) continue;
    if (/(?:当前|现在|此刻|现场)(?:设备)?(?:仍然|仍在|仍|还在|处于|已经|已|正在){0,2}(?:发生故障|故障中|故障(?!码|原因|记录|类型|信号|诊断|信息)|持续越限|越限中|已恢复正常|恢复正常)/.test(part))
      return '请区分历史观测与现场状态，仅说明采样时刻的状态，当前情况需另行核实';
    if (/(?:根因|故障原因)(?:已经|已)?(?:确认|确定|证实|查明)(?:为|是|[：:])|(?:已确认|可以确定|证实了)(?:是|由).{1,20}(?:导致|引起|损坏|故障)/.test(part))
      return '采样、告警或规程不能独立确认根因，请说明假设及还需核实的证据';
  }
}

export function knowledgeDeliveryIssue(task: Task, cited: Evidence[], answer: string) {
  if (!requestsMaintenance(task.prompt)) return;
  const hasChapters = (item: Evidence) => Boolean((item.data as {chunks?:unknown[]}|null)?.chunks?.length);
  const found = applicableKnowledge(task,task.evidence);
  const supporting = applicableKnowledge(task,cited);
  const limitation = /(?:规程|手册|SOP).{0,16}(?:未查到|未取得|暂不可读|无可引用|无权|没有匹配|无法查阅)|(?:无权|没有权限|未查到|暂时无法|未取得|没有找到|未找到).{0,26}(?:规程|手册|SOP)/iu.test(answer);
  if (found.some(hasChapters) && supporting.some(hasChapters)) return manualAnswerIssue(task,supporting,answer);
  if (!found.some(hasChapters) && limitation && (found.length || attemptedKnowledge(task) || knowledgeAvailability(task)===false)) return;
  return '请查阅并引用适用设备的授权规程；若无权限或无可引用章节，请说明规程证据缺口';
}

export function requestedRecordKinds(prompt = '') {
  // A read verb in the sampling clause does not request a list of existing orders.
  if (readAndCreate.test(prompt) &&
      !/(?:查看|列出|查询|核对|查一下).{0,12}(?:已有|现有|关联|历史|最近)工单/u.test(prompt)) return [];
  if (/(?:新建|创建|生成|发布|提交|更新|填写|关闭|撤销|批准|拒绝)(?:一个|一份|一条|这条|本次)?\s*(?:检修工单|工单|班次通报|交接班通报|协查申请|权限申请)/.test(prompt)) return [];
  if (!/最近|有(?:哪些|什么|没有)|有哪些|查看|查(?:询|一下|下)|列出|待审批|待处理|进度|状态|内容|详情/.test(prompt)) return [];
  const kinds = [];
  if (/协查申请|权限申请/.test(prompt)) kinds.push('access_requests');
  if (/通报|班次通知|(?:最近|近期|近来).{0,12}(?:有|什么|哪些|和|以及|查|看|的)?通知[吗么呢？?。！!]*$/u.test(prompt)) kinds.push('notices');
  if (/工单/.test(prompt)) kinds.push('workorders');
  return kinds;
}

type PlatformRecordRequest = {kind:string; deviceCode?:string};

export function platformRecordRequests(prompt=''): PlatformRecordRequest[] {
  const question = prompt.split('【工况：',1)[0];
  if (explicitlyUsesPriorEvidence(question)) return [];
  if (/上一轮|前一轮|前文|上文|刚才/u.test(question) && evidenceRequest(question).contextOnly &&
      !/最新|当前|现在|重新|核实|核对|查一查/u.test(question)) return [];
  const kinds = requestedRecordKinds(question);
  const orders = question.split(/[，,。；;！？\r\n]/u).filter(clause=>/工单/.test(clause)).join('，');
  const codes = [...new Set(deviceMentions(orders).map(item=>item.code))];
  return kinds.flatMap(kind=>kind==='workorders' && codes.length
    ? codes.map(deviceCode=>({kind,deviceCode})) : [{kind}]);
}

export function matchingPlatformRecord(records: Evidence[], request:PlatformRecordRequest) {
  return records.find(item=>{
    if (item.tool !== 'query_platform_records') return false;
    const data = item.data as {recordType?:string; deviceCode?:string; alertId?:string} | null;
    return data?.recordType===request.kind && (!request.deviceCode || (data.deviceCode===request.deviceCode && !data.alertId));
  });
}

export function requiredEvidenceTool(task: Task, history: ConversationContext): string | undefined {
  const records = platformRecordRequests(task.prompt);
  if (records.some(request=>!matchingPlatformRecord(task.evidence,request))) return 'query_platform_records';
  if (records.length && !requestNeedsDeviceEvidence(task.prompt)) return;
  const request = evidenceRequest(task.prompt);
  if (request.contextOnly && history.evidence.length) return;
  if (!task.evidence.some(e => (e.tool === 'get_overview' || e.tool === 'get_catalog'))) return 'get_overview';
  const unavailable = unavailableScope(task);
  if (needsAlignedComparison(task) && !unavailable.outside && !unavailable.channels.length && !matchingComparison(task, task.evidence).length) return 'compare_metrics';
  if (missingChannels(task, task.evidence).length) return 'query_metric_history';
  if (requestsMaintenance(task.prompt) && (!unavailable.outside || !evidenceRequest(task.prompt).metrics.length) &&
      knowledgeAvailability(task) && !applicableKnowledge(task,task.evidence).length && !attemptedKnowledge(task)) return 'consult_maintenance';
  if (!task.events?.some(event=>event.tool==='propose_navigation' && event.type==='tool_error')) {
    const devices = overviewFor(task)?.devices ?? [];
    const missingNavigation = navigationRequests(task).some(request=>request.codes.length>0 &&
      !task.navigation?.some(card=>navigationMatches(card,request)) && request.codes.every(code=>{
        const permissions = devices.find(device=>device.code===code)?.permissions;
        const history = request.target==='replay' || request.target==='trends';
        return permissions?.includes(navigationPagePermission[request.target]) && (!history || permissions.includes('telemetry.read'));
      }));
    if (missingNavigation) return 'propose_navigation';
  }
}

function requestNeedsDeviceEvidence(prompt: string) {
  const request = evidenceRequest(prompt);
  return request.correlation || request.metrics.length > 0 || requestsMaintenance(prompt);
}
