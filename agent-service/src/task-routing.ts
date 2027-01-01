import type {PeriodPlan} from './period-plan.js';
import type {ConditionalRead} from './conditional-read.js';
import type { MetricReview } from './metric-review.js';
import type { BusinessPlan } from './business-plan.js';
import type { FeedPlan } from './feed-reads.js';
import { requestsStagedInvestigation } from './data-investigation.js';
import type { DataTask } from './agent-contract.js';
import { isLinkedWorkorderLookup, type alertReference } from './alert-review.js';
import { comparisonTrendRequest, type comparisonFollowUp } from './comparison-review.js';
import { explicitlyUsesPriorEvidence, canPrefetchRollingComparison, deviceMentions, directSamplingTask, explicitReplayReview, recentDeviceTarget, recentManualRead, requestedRecordKinds } from './evidence-policy.js';
import { deviceWorkorderRequest, quickLookup, type QuickLookup } from './quick-lookup.js';
import { semanticCandidate, semanticTimeFilter } from './semantic-routing.js';
import type { Task } from './store.js';
import { conversationIntent, type ConversationIntent } from './assistant-help.js';

export type TaskRoute =
  | import('./record-query.js').QueryPlan
  | {kind:'read_stop';reason:'denied'|'unavailable'}
  | {kind:'incident';plan:import('./read-planner.js').IncidentPlan}
  | import('./observation.js').ObservationPlan
  | {kind:'restate_read';turn:number;text:string}
  | import('./process-plan.js').ProcessPlan
  | PeriodPlan
  | ConditionalRead
  | MetricReview
  | BusinessPlan
  | FeedPlan
  | {kind:'workorder_advice';deviceCode:string}
  | {kind:'manual_excerpt';deviceCode:string}
  | {kind:'alarm_diagnosis';deviceCode:string;metric?:string}
  | {kind:'ask_workorder_details'}
  | {kind:'clarify_reference'; message:string}
  | {kind:'clarify_device'}
  | {kind:'clarify_order'}
  | {kind:'help_and_read'; lookup:QuickLookup; deviceCode?:string}
  | {kind:'conversation'; intent:ConversationIntent}
  | {kind:'alert_review'; reference:NonNullable<ReturnType<typeof alertReference>>}
  | {kind:'alert_status'; reference:NonNullable<ReturnType<typeof alertReference>>}
  | {kind:'alert_advice'; reference:NonNullable<ReturnType<typeof alertReference>>}
  | {kind:'permission_check'; devices:string[]; audit:boolean}
  | {kind:'workorder_list'; devices:string[]}
  | {kind:'order_detail'; deviceCode?:string; workorderId:string}
  | {kind:'repeat_trend'; deviceCode:string; metric:string; window?:{from:string; to:string}}
  | {kind:'notice_and_requests'; pendingOnly:boolean}
  | {kind:'workorder'; request:NonNullable<ReturnType<typeof deviceWorkorderRequest>>}
  | {kind:'quick_lookup'; lookup:QuickLookup}
  | {kind:'handover_records'}
  | {kind:'maintenance_review';deviceCode:string}
  | {kind:'replay_review'; request:NonNullable<ReturnType<typeof explicitReplayReview>>}
  | {kind:'scene_access'; deviceCode:string}
  | {kind:'comparison_trend'; request:NonNullable<ReturnType<typeof comparisonTrendRequest>>}
  | {kind:'comparison_follow_up'; comparison:NonNullable<ReturnType<typeof comparisonFollowUp>>}
  | {kind:'recent_device'; target:NonNullable<ReturnType<typeof recentDeviceTarget>>}
  | {kind:'prefetch'; query?:DataTask; rolling:boolean}
  | {kind:'semantic'}
  | {kind:'planner'};

interface RoutingContext {
  alert?: NonNullable<ReturnType<typeof alertReference>>;
  followUpAlert?: NonNullable<ReturnType<typeof alertReference>>;
  followUpComparison?: NonNullable<ReturnType<typeof comparisonFollowUp>>;
  readingArchive: boolean;
  semanticEnabled: boolean;
}

export function isReadOnlyQuestion(prompt: string) {
  return /(?:^|[。！？；\n，,])\s*(?:只读|只(?:做)?查询|仅(?:做)?查询|只查阅)(?:和导航)?(?=[。！？；\n，,]|\s*$)/u.test(prompt);
}

function isHandoverRecordsQuestion(question: string) {
  const kinds = requestedRecordKinds(question);
  return isReadOnlyQuestion(question) && kinds.length === 2 && kinds.includes('notices') && kinds.includes('access_requests') &&
    deviceMentions(question).length === 0 && !semanticTimeFilter.test(question) &&
    /(?:写|汇总|总结|整理).{0,12}交接|交接.{0,12}(?:要点|事项)/u.test(question) &&
    !/告警|异常|数据|历史|采样|趋势|规程|回放|分组|(?:待审批|已批准|被拒绝|待处理)|刚才|上一轮|前一轮/u.test(question);
}

function sceneAccessDevice(question: string) {
  if (!/(?:能|可|可以)分析哪些设备/u.test(question) ||
      !/历史采样/u.test(question) || !/三维产线.{0,12}定位(?:入口|链接)/u.test(question) ||
      /告警|协查|工单|通报|最近|什么时候|覆盖|缺测|规程|回放|趋势/u.test(question) ||
      semanticTimeFilter.test(question)) return;
  const codes = [...new Set(deviceMentions(question).map(item=>item.code))];
  if (codes.length===1) return codes[0];
}

// Only a recent, single-device read can use the bounded work order + manual review.
function maintenanceDevice(question:string) {
  if (!/工单/u.test(question) || !/(规程|手册|SOP)/iu.test(question) ||
      !requestedRecordKinds(question).includes('workorders') || semanticTimeFilter.test(question) ||
      /创建|发起|申请|提交|派工|派人|生成|新建|关闭|完成工单|处理工单|更新|修改|撤销|转交|不要|无需|不必|不用|别查|禁止|排除|忽略|仅查|只查|通报|告警|采样|趋势|回放|协查|历史|全部|筛选|待处理|处理中|已完成|已关闭|权限|导航|打开|跳转|上一轮|刚才|WO-/iu.test(question)) return;
  const codes = [...new Set(deviceMentions(question).map(item=>item.code))];
  if (codes.length===1) return codes[0];
}

function businessReadRoute(question: string): TaskRoute | undefined {
  const devices = [...new Set(deviceMentions(question).map(item=>item.code))];
  const normalized = question.replace(/\s+/gu,'');
  const deviceList = /^(?:请|帮我|麻烦)?(?:分别|逐台)?(?:核对|查一下|查|查看)(?:我对)?(?:[A-Z]{2,5}-\d{2}(?:、|和|与|及)?){1,5}的(?:工单和历史采样|历史采样和工单)权限(?:[，,](?:最后|再|并)?(?:告诉我|说明)(?:能不能|是否可以|能否)(?:用对话|在对话中)直接查(?:解密|访问)?审计)?[。？?]?(?:只(?:查|核对)权限(?:[，,](?:不要|不)查(?:具体)?记录)?[。]?)?$/iu;
  if (devices.length && deviceList.test(normalized)) {
    return {kind:'permission_check',devices,audit:/审计/u.test(question)};
  }
  const workorders = /^(?:请|帮我|麻烦)?(?:分别|逐台)(?:查一下|查|查看|查询|核对)(?:[A-Z]{2,5}-\d{2}(?:、|和|与|及)?){2,5}(?:这几台)?的(?:检修)?工单(?:[，,](?:分别|各自)?列出工单号(?:和|与|及)状态)?[。？?]?(?:查不到也要区分无权限和没有记录[。]?)?(?:(?:只读|不要建单)[。]?)*$/iu;
  if (devices.length >= 2 && workorders.test(normalized)) return {kind:'workorder_list',devices};
  if (/^(?:换个话题[。。，,])?(?:请|帮我)?(?:分别)?(?:列出|查看|核对|查一下)最近的?班次通报(?:和|及|与)(?:我能看到的|可见的)?(?:待审批)?(?:协查|权限)申请[。。，,；;]?(?:请?分别列出来[。。，,；;]?)?(?:有权限再说明下一步[。。，,；;]?)?(?:只读[。]?)?$/u.test(normalized)) {
    return {kind:'notice_and_requests',pendingOnly:/待审批/u.test(question)};
  }
}
export function orderDetailQuestion(question: string) {
  const text = question.replace(/\s/gu,'').replace(/[？?。！!]+$/u,'');
  return /^(?:那|请|帮我)?(?:查看|查一下|看看|核对|查查)?(?:这张工单|该工单|这条工单|它)(?:的|现在|目前)?(?:处理状态和已有处理记录|处理记录|处理结果|进度|状态|处理得怎么样了|处理完了吗|到哪一步了|处理到哪一步了|怎么样了)(?:呢|如何|是什么)?$/u.test(text);
}

export function selectTaskRoute(task: Task, context: RoutingContext): TaskRoute {
  if (context.readingArchive) return {kind:'planner'};
  if (context.alert) {
    const workorder = deviceWorkorderRequest(context.alert.question);
    if (workorder) return {kind:'workorder',request:workorder};
    const kind = isLinkedWorkorderLookup(context.alert.question, context.alert.deviceCode) ? 'alert_status' : 'alert_review';
    return {kind, reference:context.alert};
  }
  if (context.followUpAlert) return {kind:'alert_advice',reference:context.followUpAlert};
  if (context.followUpComparison) return {kind:'comparison_follow_up',comparison:context.followUpComparison};
  if (explicitlyUsesPriorEvidence(task.prompt)) return {kind:'planner'};
  const intent = conversationIntent(task);
  if (intent) return {kind:'conversation',intent};
  const [question, attachment] = task.prompt.split('\n\n【工况：',2);
  // The workorder page supplies a reference, never a source of status or notes.
  // Resolve only matching pairs. A compound investigation still needs the planner.
  const order = /^([A-Z]{2,5}-\d{2}) · (WO-[A-Z0-9_-]{1,61})｜设备 \1，检修工单编号 \2】$/u.exec(attachment ?? '');
  if (order && !task.benchmarkScheme && (!task.deviceCode || task.deviceCode === order[1]) &&
      orderDetailQuestion(question)) {
    return {kind:'order_detail',deviceCode:order[1],workorderId:order[2]};
  }
  if (attachment) {
    if (task.benchmarkScheme) return {kind:'planner'};
    const workorder = deviceWorkorderRequest(question);
    if (workorder) return {kind:'workorder',request:workorder};
    const reference = /^([A-Z][A-Z0-9]*-\d{2}) · 末次工况｜设备 [^｜\n]+?（\1），[^｜\n]*】\s*$/u.exec(attachment);
    const recent = reference && recentDeviceTarget(question);
    if (reference && recent && (recent.focus || recent.code === reference[1])) {
      return {kind:'recent_device',target:{code:reference[1]}};
    }
    return {kind:'planner'};
  }

  if (!task.benchmarkScheme) {
    // Split only two self-contained goals. The second must be a supported read.
    const pair=question.split(/[？?。，,；;]+/u).map(part=>part.trim()).filter(Boolean);
    if (pair.length===2 && conversationIntent({...task,prompt:pair[0]})==='capabilities') {
      const read=pair[1].replace(/^(?:顺便|另外|再|同时)?(?:帮我)?/u,'');
      const order=deviceWorkorderRequest(read);
      if (order?.mode==='read') return {kind:'help_and_read',lookup:'workorders',deviceCode:order.deviceCode};
      const lookup=quickLookup(read.replace(/^查(?=最近)/u,''));
      if (lookup) return {kind:'help_and_read',lookup};
    }
    const id = /^(?:请|帮我)?(?:查一下|查查|核对|查看|看看)?(?:(?:检修)?工单)?(WO-[A-Z0-9_-]{1,61})(?:的)?(?:进度|状态|处理记录|处理结果|处理状态|处理到哪一步了)?[呢？?。]*$/iu
      .exec(question.replace(/\s/gu,''));
    if (id) return {kind:'order_detail',workorderId:id[1].toUpperCase()};
    const business = businessReadRoute(question);
    if (business) return business;
    const workorder = deviceWorkorderRequest(task.prompt);
    if (workorder) return {kind:'workorder',request:workorder};
    const maintenance = maintenanceDevice(question);
    if (maintenance) return {kind:'maintenance_review',deviceCode:maintenance};
    const lookup = quickLookup(task.prompt);
    if (lookup) return {kind:'quick_lookup',lookup};
    if (isHandoverRecordsQuestion(question)) return {kind:'handover_records'};
    const comparison = comparisonTrendRequest(task);
    if (comparison) return {kind:'comparison_trend',request:comparison};
    if (isReadOnlyQuestion(question)) {
      const review = explicitReplayReview(task);
      if (review) return {kind:'replay_review',request:review};
      const deviceCode = sceneAccessDevice(question);
      if (deviceCode) return {kind:'scene_access',deviceCode};
    }
    const recent = recentDeviceTarget(task.prompt);
    if (recent) return {kind:'recent_device',target:recent};
    if (requestsStagedInvestigation(task)) return {kind:'planner'};
    if (canPrefetchRollingComparison(task)) return {kind:'prefetch',rolling:true};
  }
  // A single-intent classifier cannot preserve both sampling and handbook obligations.
  if (recentManualRead(question) || (/规程|手册|SOP/i.test(question) && deviceMentions(question).length>1)) return {kind:'planner'};
  const direct = directSamplingTask(task);
  if (direct) return {kind:'prefetch',query:direct,rolling:false};
  if (!task.benchmarkScheme && context.semanticEnabled && semanticCandidate(task.prompt)) {
    return {kind:'semantic'};
  }
  return {kind:'planner'};
}
