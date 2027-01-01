import { deviceMentions, explicitlyUsesPriorEvidence, requestedWindow, rollingDays } from './evidence-policy.js';
import { semanticWindow } from './semantic-routing.js';
import type { Alert } from './industrial.js';
import type { Task } from './store.js';

export interface AlarmPlan {
  deviceCode?: string;
  from?: string;
  to?: string;
  summary: boolean;
  filter?: 'pending' | 'resolved' | 'critical' | 'warning';
  clarify?: string;
}

export function matchesAlarmFilter(row: Pick<Alert,'dispositionStatus'|'severity'>, filter?: AlarmPlan['filter']) {
  if (!filter) return true;
  if (filter==='pending') return row.dispositionStatus!=='resolved';
  if (filter==='resolved') return row.dispositionStatus==='resolved';
  return row.severity===filter;
}

type Receipt = Pick<AlarmPlan,'deviceCode'|'from'|'to'|'filter'> & {
  kind: string;
  alertId?:string;
  alerts?: Pick<Alert,'id'|'deviceCode'|'dispositionStatus'|'severity'>[];
  alertsTruncated?: boolean;
  datasetRange?: {start:string};
};

// Never infer a cursor from free-form replies, a failed read or a different topic.
function lastQuery(task: Task, recent: Task[]): Receipt | undefined {
  const last = recent.at(-1);
  if (!last || last.status !== 'completed' || last.owner !== task.owner || last.conversationId !== task.conversationId ||
      last.benchmarkScheme !== task.benchmarkScheme || (task.turn && last.turn !== task.turn - 1) ||
      last.alertId || last.context?.ordinary || last.outcome === 'denied' || last.outcome === 'clarification') return;
  const reads = last.evidence.filter(e => e.actor === 'data' && e.tool === 'query_alarms');
  if (reads.length !== 1) return;
  const data = reads[0].data as Receipt | undefined;
  // Only a verified order lookup for the same unique incident may bridge a list.
  if (data?.kind==='alarms' && data.alertId && earlier.test(task.prompt) && topic.test(task.prompt) &&
      task.conversationId && last.turn && last.outcome==='complete' && !last.proposals?.length &&
      last.deviceCode===task.deviceCode && data.alerts?.length===1 && !data.alertsTruncated) {
    const incident=data.alerts[0];
    const linked=last.evidence.filter(e=>e.tool!=='get_catalog' && e!==reads[0]);
    const record=linked[0]?.data as {recordType?:string;deviceCode?:string;alertId?:string};
    const origin=recent.at(-2);
    if (linked.length!==1 || linked[0].tool!=='query_platform_records' || linked[0].actor!=='coordinator' ||
        record?.recordType!=='workorders' || record.alertId!==incident.id || data.alertId!==incident.id ||
        record.deviceCode!==incident.deviceCode || origin?.deviceCode!==task.deviceCode ||
        origin?.outcome!=='complete' || origin?.proposals?.length) return;
    const cursor=lastQuery(last,recent.slice(-2,-1));
    const items=cursor?.alerts?.filter(a=>matchesAlarmFilter(a,cursor.filter));
    if (cursor && !cursor.alertsTruncated && items?.length===1 && items[0].id===incident.id &&
        items[0].deviceCode===incident.deviceCode) return cursor;
    return;
  }
  if (data?.kind !== 'alarms' || data.alertId || !data.to || !Number.isFinite(Date.parse(data.to))) return;
  if (data.from && !(Date.parse(data.from) <= Date.parse(data.to))) return;
  if (!data.from && !Number.isFinite(Date.parse(data.datasetRange?.start ?? ''))) return;
  return data;
}

const topic = /(?:告警|报警|警报|警告)(?:信息|记录)?/u;
const earlier = /更早|再往前|再早|早一些|早一点|早些|往前|向前|之前|以前|更久/u;
const allTime = /(?:全部|所有|全量)(?:的?历史)?|历史|至今|不限时间/u;
const aggregate = /总结|汇总|统计|梳理|归纳|概括|整理|分布|总数|几条|多少|几次|数量/u;
const recentTime = /最近|近期|近来|这阵子|这段时间|最新|现在|当前|目前|这会儿/u;
const scopeAll = /授权设备|全线|全车间|全厂|全产线|所有设备|全部设备|各设备|各台设备|整个车间/u;
const pronoun = /这台(?:设备)?|那台(?:设备)?|该设备|当前设备|它/u;
const filters: [NonNullable<AlarmPlan['filter']>, RegExp][] = [
  ['pending', /待处理|未处理|待关注|未关闭|没(?:有)?关闭|没(?:有)?处理|未解决|待解决|未结案|(?:值得|需要)(?:我)?(?:关注|留意)/u],
  ['resolved', /已关闭|已解决|已结案|已经关闭|已经解决/u],
  ['critical', /严重|高危/u],
  ['warning', /预警/u],
];

const moreRecords = /还有(?:其他|别的|其余|更多|哪些|什么|吗|呢)/u;
const calendar = /\d{4}-\d\d-\d\d(?:[ T]\d{1,2}:\d\d(?::\d\d)?)?(?:\s*(?:到|至|~|～|—)\s*(?:\d{4}-\d\d-\d\d(?:[ T]\d{1,2}:\d\d(?::\d\d)?)?|\d{1,2}:\d\d(?::\d\d)?))?|今天|今日|昨日|昨天|昨儿|前天|(?:最近|近|过去|这)[一二两三四五六七八九十\d]+天|(?:最近|近|过去|这)?(?:\d{1,4}|[一二两三四五六七八九十]{1,3})小时(?:内)?/u;

// Recognize complete list/count requests only. Any unconsumed words (e.g. a
// metric, an operation or a second objective) must remain with the planner.
function parse(task: Task, recent: Task[]) {
  const prompt = task.prompt.trim();
  if (task.alertId || task.benchmarkScheme || prompt.length > 150 || explicitlyUsesPriorEvidence(prompt)) return;
  const previous = lastQuery(task,recent);
  const explicit = topic.test(prompt) || /预警/u.test(prompt);
  if (!explicit && !previous) return;
  const mentions = deviceMentions(prompt);
  if (mentions.length > 1) return;
  const device = mentions.at(0);
  const clean = (device ? prompt.slice(0,device.start) + prompt.slice(device.end) : prompt)
    .replace(/[，,。？！?!、]+/gu,'').replace(/\s+/gu,' ')
    .replace(/(最近|近|过去|这) (?=[一二两三四五六七八九十\d])/gu,'$1')
    .replace(/ (?=天|小时)/gu,'');
  const time = calendar.exec(clean)?.[0];
  // Severity is a sort key on the workbench's open-alert list, not a
  // second filter. Include older incidents that still require attention.
  const severityList = /(?:尚未|未)关闭的?(?:告警|报警)按严重程度列出处理状态$/u.test(clean);
  const request = severityList ? clean.replace(/按严重程度列出处理状态$/u,'') : clean;
  const text = request.replace(calendar,'').replace(/\s+/gu,'').replace(/尚未关闭/u,'未关闭');
  const global = scopeAll.test(text);
  const refers = pronoun.test(text);
  if ((global && (device || refers)) || (refers && device)) return;
  const words = text.replace(scopeAll,'').replace(pronoun,'');
  const earlierQuery = earlier.test(words);
  const full = allTime.test(words) || (severityList && !time && !recentTime.test(words));
  const summary = aggregate.test(words);
  const selected = filters.filter(([,re]) => re.test(words));
  if (selected.length > 1) return;
  const [filter,filterWords] = selected.at(0) ?? [];
  const refresh = recentTime.test(words) || (!earlierQuery && /重查|重新查|再查|刷新/u.test(words));
  if (!explicit && !device && !refers && !global && !filter && !earlierQuery && !time && !full && !refresh && !moreRecords.test(text) && !summary) return;
  if (!explicit && summary && !device && !time && !filter && !full && !earlierQuery && !/^(?:那|再)?(?:总结|汇总|统计|概括|归纳|整理|梳理|一共|总共|总计|多少|几条|按设备|按等级|按状态)/u.test(words)) return;
  if (!explicit && device && !/呢|换|只看|只查|仅看|仅查|再看|那/u.test(prompt)) return;
  const remaining = (filterWords ? words.replace(filterWords,'') : words).replace(topic,'').replace(earlier,'').replace(allTime,'').replace(recentTime,'')
    .replace(/总结|汇总|统计|梳理|归纳|概括|整理|分布|总数|数量|几条|几次|多少条?|条数|总计|一共|总共|按设备|按等级|按状态/gu,'')
    .replace(/请问|请|麻烦|帮我|给我|可以|我想|我能看到|可见|授权范围内|系统|平台|换成|换到|换个|切换到|改成|重新|重查|刷新|详细|逐条|明细|显示|列出来|列出|列一下|查询|查看|看一下|查一下|看看|查查|看|查|下|一下|出现|发生|触发|记录|列表|情况|哪些|什么|几个|啥|还有没有|有没有|有没|有无|还有|其他|别的|其余|更多|有|再|那|那么|呢|啊|呀|吗|么|吧|的|了|只|仅|都|在|里面|其中|范围内|一点|一些/gu,'');
  if (remaining) return;
  if (earlierQuery && (refresh || (time && !/^\d{4}-\d\d-\d\d(?:[ T]\d{1,2}:\d\d(?::\d\d)?)?$/u.test(time)))) return;
  return {previous,device:device?.code,global,refers,time,earlierQuery,summary,filter,refresh,full,
    more:moreRecords.test(text),
    follow:!explicit || earlierQuery || refers || /^(?:那|再|换|只|仅)|其中|呢$|呢[?？]$/u.test(prompt)};
}

export function isAlarmQuestion(task: Task, recent: Task[]) {
  return !!parse(task,recent);
}

// A gap can still provide context for a human-readable recap, but lastQuery
// never promotes a stale window to a cursor for a new relative-time query.
export function alarmContext(task: Task, recent: Task[]): Task[] | undefined {
  const intent = parse(task,recent);
  if (!intent) return;
  const last = recent.at(-1);
  if (!last || last.status !== 'completed' || last.owner !== task.owner || last.conversationId !== task.conversationId ||
      last.benchmarkScheme !== task.benchmarkScheme || !last.evidence.some(e => e.tool === 'query_alarms')) return [];
  return intent.follow || intent.more || intent.summary || intent.filter ? [last] : [];
}

export function alarmPlan(task: Task, recent: Task[], end: string): AlarmPlan | undefined {
  const intent = parse(task,recent);
  if (!intent) return;
  const {previous,global,refers,device,time,earlierQuery,full,summary,refresh,follow} = intent;
  const plan: AlarmPlan = {summary};
  const clarify = (message:string) => ({summary,clarify:message});
  const anchor = Date.parse(end);
  if (!Number.isFinite(anchor)) return clarify('无法确定最近采样时间，请稍后重试。');
  if (intent.more && previous && !refresh && !earlierQuery && !time && !full && !intent.filter && !device) {
    return clarify('你想看同一时段的其他告警，还是查询更早的告警？');
  }
  let code = device;
  if (!code && !global && (follow || (summary && !full) || !!intent.filter)) {
    const changed = task.deviceCode && task.deviceCode !== recent.at(-1)?.deviceCode;
    code = previous && changed ? task.deviceCode : previous?.deviceCode;
    if (refers && !code) {
      const rows = previous?.alerts?.filter(row => matchesAlarmFilter(row,previous.filter));
      const devices = new Set(rows?.map(a => a.deviceCode));
      code = task.deviceCode || (!previous?.alertsTruncated && devices.size === 1 ? [...devices][0] : undefined);
      if (!code) return clarify('请指定要查告警的设备名称或编号。');
    }
  }
  if (code) plan.deviceCode = code;
  const filter = intent.filter ?? (follow && !full && !refresh ? previous?.filter : undefined);
  if (filter) plan.filter = filter;

  if (time && [...time.matchAll(/\d{4}-\d\d-\d\d/gu)].some(([date]) => {
    const ms = Date.parse(date+'T00:00:00Z');
    return !Number.isFinite(ms) || new Date(ms).toISOString().slice(0,10) !== date;
  })) return clarify('请核对告警日期。');
  if (earlierQuery) {
    const boundary = time ? Date.parse(time.replace(' ','T').replace(/T(\d):/u,'T0$1:') + (time.length===10?'T00:00:00':'') + '+08:00')
      : Date.parse(previous?.from ?? previous?.datasetRange?.start ?? '');
    if (!Number.isFinite(boundary)) return clarify('请说明要查哪个时间点之前的告警，或先指定查询时段。');
    if (!time && previous?.to && Date.parse(previous.to) < boundary) {
      return clarify('上一轮已经查到授权数据起点之前。请指定其他时段。');
    }
    return {...plan,to:new Date(boundary - 1).toISOString()};
  }
  if (time) {
    const range = /([一二两三四五六七八九十\d]+)(天|小时)/u.exec(time);
    if (range) {
      const count = rollingDays('近'+range[1]+'天');
      const duration = count && count * (range[2]==='天' ? 86400000 : 3600000);
      if (duration && duration > 0) return {...plan,from:new Date(anchor-duration).toISOString(),to:new Date(anchor).toISOString()};
    } else if (time.includes(':') || /^\d{4}-/u.test(time)) {
      const interval = requestedWindow({...task,prompt:time},end);
      if (interval && Number.isFinite(interval.start) && Number.isFinite(interval.end) && interval.start <= interval.end) {
        return {...plan,from:new Date(interval.start).toISOString(),to:new Date(interval.end).toISOString()};
      }
    } else {
      const window = semanticWindow(time,anchor,anchor);
      if (window) return {...plan,...window};
    }
    return clarify('请核对告警的起止时间，或给出明确的日期和时段。');
  }
  if (full) return plan;
  if (!refresh && previous && (follow || summary || !!intent.filter)) {
    return {...plan,...(previous.from ? {from:previous.from} : {}),to:previous.to};
  }
  return {...plan,from:new Date(anchor - 86400000).toISOString(),to:new Date(anchor).toISOString()};
}
