import { requestsStagedInvestigation } from './data-investigation.js';
import type { DataTask } from './agent-contract.js';
import { isLinkedWorkorderLookup, type alertReference } from './alert-review.js';
import { comparisonTrendRequest, type comparisonFollowUp } from './comparison-review.js';
import { canPrefetchRollingComparison, deviceMentions, directSamplingTask, explicitReplayReview, recentDeviceTarget, requestedRecordKinds } from './evidence-policy.js';
import { deviceWorkorderRequest, quickLookup, type QuickLookup } from './quick-lookup.js';
import { semanticCandidate, semanticTimeFilter } from './semantic-routing.js';
import type { Task } from './store.js';

export type TaskRoute =
  | {kind:'alert_review'; reference:NonNullable<ReturnType<typeof alertReference>>}
  | {kind:'alert_status'; reference:NonNullable<ReturnType<typeof alertReference>>}
  | {kind:'alert_advice'; reference:NonNullable<ReturnType<typeof alertReference>>}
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
  const [question, attachment] = task.prompt.split('\n\n【工况：',2);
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
  const direct = directSamplingTask(task);
  if (direct) return {kind:'prefetch',query:direct,rolling:false};
  if (!task.benchmarkScheme && context.semanticEnabled && semanticCandidate(task.prompt)) {
    return {kind:'semantic'};
  }
  return {kind:'planner'};
}
