import { previousAlarm } from './alert-review.js';
import { alarmContext } from './alarm-plan.js';
import { conversationIntent } from './assistant-help.js';
import { asksPriorLimits, deviceMentions, evidenceRequest } from './evidence-policy.js';
import { firstQuestion, referencedTurns } from './memory.js';
import { SHORT_TERM_TURNS } from './context.js';
import type { Task } from './store.js';
import { orderDetailQuestion, type TaskRoute } from './task-routing.js';

export function scopedHistory(task: Task, history: Task[]) {
  return history.filter(turn => turn.status === 'completed' && turn.owner === task.owner &&
    turn.conversationId === task.conversationId && turn.benchmarkScheme === task.benchmarkScheme &&
    (!task.turn || !turn.turn || turn.turn < task.turn)).slice(-SHORT_TERM_TURNS);
}

function subjectCodes(turn: Task) {
  const named = deviceMentions(turn.prompt).map(m => m.code);
  if (named.length) return [...new Set(named)];
  const codes = turn.evidence.flatMap(item => {
    const data = item.data as {deviceCode?:string; left?:{deviceCode?:string}; right?:{deviceCode?:string}} | undefined;
    return [data?.deviceCode, data?.left?.deviceCode, data?.right?.deviceCode].filter((s): s is string => !!s);
  });
  return [...new Set(codes.length ? codes : turn.deviceCode ? [turn.deviceCode] : [])];
}

// Resolve a read-only subject from a single adjacent receipt. New topics,
// explicit device names and any ambiguity take precedence over history.
export function priorReadDevice(task: Task, previous?: Task) {
  if (task.deviceCode || task.alertId || task.benchmarkScheme || !previous?.turn ||
      task.turn !== previous.turn + 1 || previous.owner !== task.owner ||
      previous.conversationId !== task.conversationId || previous.benchmarkScheme ||
      previous.status !== 'completed' || (previous.outcome && previous.outcome !== 'complete') ||
      previous.proposals?.length || task.prompt.includes('【工况') || deviceMentions(task.prompt).length ||
      !/它|这台|那台|该设备|这个设备|这台机组/u.test(task.prompt) ||
      /另外|别的|其他|所有|全部|全线|换个话题|忽略前文|上上|上次|前天那台|两台|对比|比较/u.test(task.prompt)) return;
  const alarm = previousAlarm(task,previous);
  if (alarm.kind === 'single') return alarm.alert.deviceCode;
  const codes = new Set<string>();
  for (const item of previous.evidence) {
    if (item.tool === 'get_catalog') continue;
    const data = item.data as { deviceCode?:string; deviceCodes?:string[]; recordType?:string };
    if (item.tool === 'search_knowledge' && data?.deviceCodes?.length === 1) codes.add(data.deviceCodes[0]);
    else if (data?.deviceCode && (['query_metric_history','query_alarms'].includes(item.tool) ||
        (item.tool === 'query_platform_records' && data.recordType === 'workorders'))) codes.add(data.deviceCode);
    else return;
  }
  if (codes.size === 1) return [...codes][0];
}

// Only previous read targets are reusable. Never carry a sampled value,
// a proposed action, or a model's textual claim into a new query.
function repeatTrend(task: Task, previous: Task, target?: string): TaskRoute | undefined {
  const reads = previous.evidence.filter(item => item.tool !== 'get_catalog');
  if (reads.length !== 1 || reads[0].tool !== 'query_metric_history' || reads[0].actor !== 'data') return;
  const data = reads[0].data as {
    deviceCode?: string; metric?: string; kind?: string;
    coverage?: {requestedFrom?:string; requestedTo?:string};
  };
  if (data?.kind !== 'history' || !data.deviceCode || !data.metric) return;
  const code = target || (task.deviceCode !== previous.deviceCode && task.deviceCode) || data.deviceCode;
  if (!target) {
    const when = task.prompt.replace(/[\s。？?！!]/gu,'').replace(/^(?:那|换成|改看)/u,'').replace(/呢$/u,'');
    if (!/^(?:今[天日]|昨天|昨日|前天|(?:最近|过去|近|这)[一二三四五六七八九十\d]+天|\d{4}-\d\d-\d\d)$/u.test(when)) return;
    return {kind:'repeat_trend',deviceCode:code,metric:data.metric};
  }
  const from = data.coverage?.requestedFrom, to = data.coverage?.requestedTo;
  if (!from || !to || !(Date.parse(to) > Date.parse(from))) return;
  return {kind:'repeat_trend',deviceCode:code,metric:data.metric,window:{from,to}};
}

function previousOrder(task: Task, previous: Task): TaskRoute | undefined {
  if (!orderDetailQuestion(task.prompt)) return;
  const reads = previous.evidence.filter(item => item.tool === 'query_platform_records');
  if (reads.length !== 1) return;
  const data = reads[0].data as {recordType?:string; records?:{deviceCode:string; id:string}[]; hasMore?:boolean};
  if (data?.recordType !== 'workorders') return;
  const order = data.records?.[0];
  if (!order || data.records?.length !== 1 || data.hasMore || !/^WO-[A-Z0-9_-]{1,61}$/u.test(order.id) ||
      !order.deviceCode || (task.deviceCode && task.deviceCode !== order.deviceCode)) return {kind:'clarify_order'};
  return {kind:'order_detail',deviceCode:order.deviceCode,workorderId:order.id};
}

// Reuse the subject, never the values. Only a single unambiguous read can be repeated.
export function repeatRead(task: Task, previous?: Task): TaskRoute | undefined {
  if (!previous || task.alertId || task.benchmarkScheme || task.turn !== (previous.turn ?? 0) + 1 ||
      task.prompt.includes('【工况') || previous.status !== 'completed' || previous.owner !== task.owner ||
      previous.conversationId !== task.conversationId || previous.benchmarkScheme ||
      (previous.outcome && previous.outcome !== 'complete')) return;
  const order = previousOrder(task, previous);
  if (order) return order;
  const text = task.prompt.replace(/[\s？?。！!]+/gu,'');
  const refresh = /^(?:那|那么)?(?:现在|当前|最新|这会儿)(?:呢|怎么样|如何)$|^(?:重新|再)(?:查|看)(?:一下|一遍|看)$/u.test(text);
  const target = text.replace(/^(?:那|换成|改看|换到)/u,'').replace(/呢$/u,'');
  const mention = deviceMentions(target).find(item => item.start === 0 && item.end === target.length);
  const switchDevice = mention && (/呢$/u.test(text) || /^(?:换成|改看|换到)/u.test(text));
  const trend = repeatTrend(task, previous, switchDevice ? mention.code : undefined);
  if (trend) return trend;
  const orders = /^(?:那|那它的|它的|这台设备的)?(?:检修)?工单呢$/u.test(text);
  if (!refresh && !switchDevice && !orders) return;
  const prior = subjectCodes(previous);
  const priorOrders = previous.evidence.some(item => item.tool === 'query_platform_records' &&
    (item.data as {recordType?: string})?.recordType === 'workorders');
  const onlyOrders = priorOrders && previous.evidence.every(item => item.tool === 'get_catalog' ||
    (item.data as {recordType?: string})?.recordType === 'workorders');
  if (switchDevice && !onlyOrders) return;
  if (!orders && !onlyOrders && !previous.evidence.some(e => e.tool === 'query_metric_history' || e.tool === 'compare_metrics')) return;
  const changedFocus = task.deviceCode && task.deviceCode !== previous.deviceCode;
  const code = switchDevice ? mention.code : changedFocus ? task.deviceCode : prior.length === 1 ? prior[0] : '';
  if (!code || (!switchDevice && prior.length > 1)) return {kind:'clarify_device'};
  if (orders || onlyOrders) return {kind:'workorder',request:{mode:'read',deviceCode:code}};
  return {kind:'recent_device',target:{code}};
}

// Select before serializing evidence. A fresh query must never inherit old readings.
export function selectContext(task: Task, recent: Task[], ordinary = false): Task[] {
  const prompt = task.prompt;
  if (conversationIntent(task)==='capabilities') return [];
  const explicit = referencedTurns(prompt);
  if (explicit.length) return recent.filter(turn => turn.turn && explicit.includes(turn.turn));
  if (/整段对话|所有轮次|全部对话|整个会话|全会话|总结.*(?:对话|会话)/u.test(prompt)) return recent;
  if (firstQuestion(prompt)) return recent.filter(turn=>turn.turn===1);
  if (/最早|最开始|早期|归档|第一条/u.test(prompt)) return [];
  const count = /(?:最近|上|前)([两二三四五2-5])轮/u.exec(prompt)?.[1];
  if (count) return recent.slice(-(Number(count) || '零一二三四五'.indexOf(count.replace('两','二'))));
  if (/上一轮|前一轮|刚才|上个回答|上个问题|上一条/u.test(prompt)) {
    const last = recent.at(-1);
    if (!last || (task.turn && last.turn !== task.turn - 1)) return [];
    // A summary may cite a result from a prior turn using H…E… .
    // Only carry a source that actually exists in this authorized window.
    const references = new Set(last.result.match(/\bH\d+E\d+\b/gu) ?? []);
    return recent.filter(turn => turn === last || turn.evidence.some(e => references.has('H' + turn.turn + e.id)));
  }
  if (/换个话题|另一个问题|重新开始|忽略前文/u.test(prompt)) return [];
  const alarmTurns = ordinary ? undefined : alarmContext(task,recent);
  if (alarmTurns) return alarmTurns;
  const codes = deviceMentions(prompt).map(m => m.code);
  if (/上一台|前一台/u.test(prompt)) {
    const prior = [...recent].reverse().find(turn => turn.evidence.some(item => {
      const data = item.data as {recordType?:string; deviceCode?:string} | undefined;
      return data?.recordType==='workorders' && data.deviceCode && !codes.includes(data.deviceCode);
    }));
    if (prior) return [prior];
  }
  const follow = /前文|上文|之前|以前|刚刚|接着|继续|同期|同一|那个|那台|对照|基于|沿用|前面|再说|它|这[台个条次]|怎么处理|怎么办|为什么|原因|再简短|展开|更早|再早|早一点|早些|往前|还有(?:别的|其他|其余|什么|哪些|吗|没|呢)?|别的|除了|^那/u.test(prompt);
  if (codes.length) {
    if (!follow && !evidenceRequest(prompt).contextOnly) return [];
    if (!/同期|同一|对照|比较|对比/u.test(prompt)) {
      return recent.filter(turn => subjectCodes(turn).some(code => codes.includes(code))).slice(-2);
    }
  }
  if (!ordinary && !follow && !evidenceRequest(prompt).contextOnly &&
      /工单|告警|通报|协查|权限|审批|审计|用户|账号|登录|角色|密钥|全线|全厂|所有设备|整个车间/u.test(prompt)) return [];
  const refersBack = /再查|再看|重查|第[一二]个|刚说|上述|那条|同样|同段|上次|再来|前次|上回|前者|后者|还有呢|接下来|下一步|上面|对此|刚查|本次对话/u;
  const rephrase = /详细点|简短点|说简单点|换个说法|再解释|说说看|说人话|重新分析|说清楚|简化|总结一下|总结下|汇总下|再短点|简洁点|概括一下|概括下|一句话|给几个例子/u;
  if (!ordinary && !follow && !evidenceRequest(prompt).contextOnly &&
      !refersBack.test(prompt) && !rephrase.test(prompt)) return [];
  const compatible = !task.deviceCode || codes.length ? recent : recent.filter(turn => {
    const previous = subjectCodes(turn);
    return !previous.length || previous.includes(task.deviceCode);
  });
  if (follow && !task.deviceCode && !codes.length && !/同期|同一|对照|比较|对比|之前|前文/u.test(prompt)) {
    const last = compatible.at(-1);
    const subject = last && subjectCodes(last);
    if (subject?.length) return compatible.filter(turn => subjectCodes(turn).some(code => subject.includes(code))).slice(-3);
  }
  return compatible.slice(follow || ordinary ? -3 : -1);
}

// Start independent reads together, but register evidence in plan order.
// Drain siblings even on failure so no late writes can reach a finished task.
export async function orderedReads<T>(steps: ((prior:Promise<void>)=>Promise<T>)[]) {
  let prior=Promise.resolve();
  const jobs=steps.map(step=>{
    const gate=prior;
    const job=Promise.resolve().then(()=>step(gate));
    prior=Promise.allSettled([gate,job]).then(()=>undefined);
    return job;
  });
  return Promise.allSettled(jobs);
}

// A run owns its map. Join identical in-flight reads, never cache failures,
// and revalidate every consumer (including a cache hit) before releasing data.
export function turnReads<T>(verify:()=>Promise<void>) {
  const pending=new Map<string,Promise<T>>();
  return async (key:string, read:()=>Promise<T>)=>{
    await verify();
    let request=pending.get(key);
    if (!request) {
      request=Promise.resolve().then(read);
      pending.set(key,request);
    }
    try {
      const value=await request;
      await verify();
      return value;
    } catch (error) {
      if (pending.get(key)===request) pending.delete(key);
      throw error;
    }
  };
}

// A single-device limits question should not inherit a peer's measurements
// or manual excerpts. Preserve the original receipt IDs and stored turn.
export function focusPriorTurn(prompt:string, turn:Task):Task {
  if (!asksPriorLimits(prompt) || /同时|对照|联动|关联|两台|各自/.test(prompt)) return turn;
  const codes=new Set(deviceMentions(prompt).map(m=>m.code));
  if (codes.size!==1) return turn;
  const [code]=codes;
  const samples=turn.evidence.filter(item=>item.tool==='query_metric_history');
  if (samples.length!==2 || !samples.some(item=>(item.data as {deviceCode?:string})?.deviceCode===code)) return turn;
  const evidence=turn.evidence.flatMap(item=>{
    if (item.tool==='query_metric_history' && (item.data as {deviceCode?:string})?.deviceCode===code) return [item];
    if (item.tool!=='search_knowledge') return [];
    const data=item.data as {applicability?:{deviceCode:string;chapterIds:string[];status:string}[];chunks?:{id:string;title:string}[]};
    const fit=data.applicability?.find(f=>f.deviceCode===code);
    const chunks=data.chunks?.filter(c=>fit?.chapterIds.includes(c.id));
    if (!fit || !chunks?.length) return [];
    return [{...item,summary:fit.status,data:{kind:'knowledge',deviceCodes:[code],chunks,applicability:[fit]}}];
  });
  if (!evidence.some(item=>item.tool==='search_knowledge')) return turn;
  return {...turn,deviceCode:code,result:'',evidence};
}

// A procedure describes what to check. Temperature or speed alone cannot
// establish the state of a controller's command and feedback signals.
export function feedbackLimits(prompt:string, previous:Task, sources:Task['evidence']) {
  if (!asksPriorLimits(prompt) || !previous.turn || !/反馈/.test(previous.prompt) ||
      /原因|工单|建议|比较|联动|同时|对比|为什么|如何|怎么|列出步骤/.test(prompt)) return;
  const codes=[...new Set(deviceMentions(prompt).map(m=>m.code))];
  if (codes.length!==1 || previous.evidence.some(e=>!['get_catalog','query_metric_history','search_knowledge'].includes(e.tool))) return;
  const [code]=codes;
  const refs=sources.filter(e=>e.id.startsWith('H'+previous.turn+'E'));
  const samples=refs.filter(e=>e.tool==='query_metric_history' && (e.data as {deviceCode?:string})?.deviceCode===code);
  if (samples.length!==1) return;
  const [sample]=samples;
  const data=sample.data as {kind:string;metric:string;sampleCount:number;redacted?:boolean};
  if (data.kind!=='history' || data.redacted || !(data.sampleCount>0)) return;
  const channel=data.metric==='temperature' ? '温度' : data.metric==='rpm' ? '转速' : undefined;
  if (!channel) return;
  const manual=refs.find(e=>{
    if (e.tool!=='search_knowledge') return false;
    const source=e.data as {applicability?:{deviceCode:string;status:string;chapterIds:string[]}[];chunks?:{id:string;title:string}[]};
    const match=source.applicability?.find(f=>f.deviceCode===code && f.status==='专项匹配');
    return source.chunks?.some(c=>match?.chapterIds.includes(c.id) && /(?:命令|指令)与反馈不一致/.test(c.title));
  });
  if (!manual) return;
  return '**'+code+' 的命令和反馈是否一致，凭上轮资料还不能确定。** 上轮查到的是'+channel+
    '采样，不能用它代替控制系统的状态回读 ['+sample.id+']。\n\n规程给出了核查方法 ['+manual.id+
    ']。还需核对同一时段的命令记录和实际反馈，确认时间基准一致，才能判断是否存在偏差。现有证据也不足以认定设备故障或确认恢复。';
}
