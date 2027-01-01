import {queryContext} from './record-query.js';
import {executionBoundary} from './route-policy.js';
import {recordContext} from './record-planner.js';
import {readContext} from './read-planner.js';
import {observationPlan} from './observation.js';
import {restatement} from './read-summary.js';
import {resumeRead,resumeSpec} from './read-resume.js';
import {spokenRead,wording} from './spoken-read.js';
import {planProcess} from './process-plan.js';
import {planPeriods} from './period-plan.js';
import {listRequest,resolveList} from './list-recall.js';
import {conditionalChoice,planConditional} from './conditional-read.js';
import {planMetricReview} from './metric-review.js';
import { listSource as previousList,businessFollowUp } from './business-context.js';
import { planBusinessRead } from './business-plan.js';
import { turnTargets } from './turn-delivery.js';
import { recentAlarmDiagnosis } from './alarm-diagnosis.js';
import { alarmListFollowUp } from './alarm-list.js';
import { planFeeds } from './feed-reads.js';
import { alarmContext, isAlarmQuestion } from './alarm-plan.js';
import { alertAdviceReference, alertReference, isAlertReviewQuestion, isLinkedWorkorderLookup, type AlertReference } from './alert-review.js';
import { asksFirstQuestion } from './assistant-help.js';
import { comparisonFollowUp } from './comparison-review.js';
import { deviceMentions,manualWithoutSampling,explicitlyUsesPriorEvidence, evidenceRequest, explicitComparisonDevices, impliedRelatedScope } from './evidence-policy.js';
import { archiveQuestion, firstQuestion, referencedTurns, type ContextSeed } from './memory.js';
import type { Task } from './store.js';
import { isReadOnlyQuestion, selectTaskRoute, type TaskRoute } from './task-routing.js';
import { priorReadDevice, repeatRead, scopedHistory, selectContext } from './turn-plan.js';
import { closureContinuation, creationContinuation, directClosure, needsWorkorderDetails, planAlarmFollowUp, simpleCreation } from './workorder-flow.js';
import { proposalRequest } from './write-intent.js';

// Decide the scope and dependencies before scheduling any tools. Only trusted
// receipts identify an earlier incident. A semantic label can never grant access.
function boundedRead(task:Task):TaskRoute|undefined {
  if (task.alertId || task.benchmarkScheme || task.prompt.includes('【工况')) return;
  const question=task.prompt.replace(/\s/gu,'');
  const target=deviceMentions(question);
  const shape=target.length===1 ? question.slice(0,target[0].start)+'@'+question.slice(target[0].end) : '';
  if (/^(?:请问|帮我看看|你觉得)?@(?:现在|目前|这台设备)?(?:是否|要不要|需不需要|需要|应该|该不该|有必要)(?:建单|建(?:个|一张)?工单|开(?:个|一张)?工单)[吗么呢？?。]*$/u.test(shape)) {
    return {kind:'workorder_advice',deviceCode:target[0].code};
  }
  if (manualWithoutSampling(task.prompt) && target.length===1 && /先查|先看|第一步|怎么排查|如何排查/u.test(question) &&
      !/工单|通报|协查|申请|对比|分别|同时|查告警|查报警|趋势|原因分析/u.test(question)) {
    return {kind:'manual_excerpt',deviceCode:target[0].code};
  }
  const diagnosis=recentAlarmDiagnosis(task.prompt);
  if (diagnosis) return {kind:'alarm_diagnosis',...diagnosis};
}

export function planTurn(task:Task, seed:ContextSeed, semanticEnabled:boolean) {
  const recent = scopedHistory(task, seed.history);
  const relatedScope = impliedRelatedScope(task);
  const comparisonDevices = explicitComparisonDevices(task.prompt);
  const readOnly = isReadOnlyQuestion(task.prompt);
  const attachment = task.benchmarkScheme ? undefined : alertReference(task.prompt);
  const alertRef: AlertReference | undefined = !task.benchmarkScheme && task.alertId
    ? {question:task.prompt.split('\n\n【工况：',2)[0],deviceCode:attachment?.deviceCode ?? task.deviceCode,alertId:task.alertId}
    : attachment && (isAlertReviewQuestion(attachment.question) || isLinkedWorkorderLookup(attachment.question, attachment.deviceCode))
      ? attachment : undefined;
  const archive=seed.archive;
  const scope=task.conversationId && seed.accessTag ? {id:task.conversationId,tag:seed.accessTag} : undefined;
  const reference=listRequest(task,recent.at(-1));
  const resume=!reference && resumeSpec(task);
  const recovered=resume && resumeRead(task,resume,scope?seed.sourceReads??recent:[]);
  const restored=recovered || reference && resolveList(task,reference,scope?seed.sourceLists ?? recent.slice().reverse():[]);
  const exactHistory = !alertRef && !task.benchmarkScheme && !task.prompt.includes('【工况') && asksFirstQuestion(task.prompt);
  const requestedArchive=!restored && !exactHistory && !alertRef && !task.benchmarkScheme && archive && scope ? archiveQuestion(task.prompt,archive) : undefined;
  const turnNumbers = restored || exactHistory || alertRef || task.benchmarkScheme ? [] : referencedTurns(task.prompt);
  if (!turnNumbers.length && !alertRef && !task.benchmarkScheme && firstQuestion(task.prompt)) {
    turnNumbers.push(1);
  }
  const summarizesRecent = recent.length > 0 && evidenceRequest(task.prompt).contextOnly &&
    /上一轮|前一轮|上个回答|刚才|前[两二三四五2-5]轮/u.test(task.prompt);
  const priorEvidenceOnly = !restored && !alertRef && !task.benchmarkScheme && explicitlyUsesPriorEvidence(task.prompt);
  const archiveOnly = !restored && priorEvidenceOnly || ((!!requestedArchive || turnNumbers.length > 0 || summarizesRecent) &&
    !/当前|最新|现在|今天|今日|实时|新查|重新|再查|补查|创建|提交|发布|发起|执行|打开|跳转/.test(task.prompt));
  const previous = recent.at(-1);
  const continuation=restored || archiveOnly || readOnly ? undefined : closureContinuation(task,previous) ?? creationContinuation(task,previous);
  const source=previousList(task,recent);
  const listFollowUp=restored || archiveOnly || task.resumeOnly ? undefined :
    conditionalChoice(task,source) ?? businessFollowUp(task,source,semanticEnabled && !!source?.execution?.businessSteps) ?? (readOnly ? undefined : alarmListFollowUp(task,source));
  const followUp = listFollowUp ?? (restored || archiveOnly || readOnly ? undefined : planAlarmFollowUp(task,previous));
  const alarmDraft = followUp?.kind === 'create_workorder' ? followUp : undefined;
  const request = restored?undefined:proposalRequest(task);
  const requestedAction = request?.action === 'create_workorder' && !request.device ? undefined : request;
  const closure=archiveOnly || readOnly ? undefined : directClosure(task,requestedAction);
  const metric = requestedAction?.action==='create_workorder' && !task.alertId && !task.benchmarkScheme &&
    !archiveOnly && !readOnly && !task.resumeOnly && !task.prompt.includes('【工况')
    ? simpleCreation(task.prompt,requestedAction.device)?.metric : undefined;
  const beforeDraft = metric && requestedAction?.action==='create_workorder'
    ? {metric,deviceCode:requestedAction.device,key:({
        炉温:'temperature',均热段温度:'temperature',温度:'temperature',转速:'rpm',风机转速:'rpm',压力:'pressure',电流:'current',
      } as Record<string,string>)[metric]} : undefined;
  const hasBody=Boolean((requestedAction?.action==='create_workorder' && requestedAction.summary) ||
    (requestedAction?.action==='publish_notice' && requestedAction.content));
  const repeat = repeatRead(task,previous);
  // A plain list with a verified subject can be revised by meaning. Keep
  // deterministic navigation, detail lookups and measurement repeats.
  const planOrders=semanticEnabled && repeat?.kind==='workorder' && repeat.request.mode==='read' &&
    (previous?.execution?.route==='workorder' || previous?.execution?.route==='workorder_list') &&
    queryContext(task,recent)?.previous?.length;
  const repeated=planOrders?undefined:repeat;
  function chooseRoute():TaskRoute {
    if (restored) return restored.kind==='read'?restored.route:{kind:'clarify_reference',message:restored.message};
    if (!request && !alertRef && !turnNumbers.length && !requestedArchive) {
      const observation=observationPlan(task,recent);
      if (observation) return observation;
    }
    const shorter=restatement(task,previous);
    if (shorter) return shorter;
    if (exactHistory) return {kind:'conversation',intent:'question_history'};
    if (followUp?.kind==='process_review'||followUp?.kind==='period_review'||followUp?.kind==='conditional_read' || followUp?.kind==='business_read' || followUp?.kind==='feed_read' || followUp?.kind==='alert_status') return followUp;
    if (followUp?.kind==='clarify') return {kind:'clarify_reference',message:followUp.message};
    if (continuation || closure || alarmDraft || hasBody || beforeDraft) return {kind:'planner'};
    if (!archiveOnly && !requestedArchive && !turnNumbers.length && !alertRef) {
      if (request && needsWorkorderDetails(task)) return {kind:'ask_workorder_details'};
      const spoken=spokenRead(task,source,previous);
      if (spoken) return spoken;
      const process=planProcess(task,source,previous);
      if (process) return process;
      const periods=planPeriods(task,source,previous);
      if (periods) return periods;
      const conditional=planConditional(task,source);
      if (conditional) return conditional;
      const review=planMetricReview(task,source);
      if (review) return review;
      const pair=planFeeds(task,recent);
      if (pair && !pair.ordersFollowAlarm) return pair;
      const business=planBusinessRead(task);
      if (business) return business;
      if (pair) return pair;
      if (isAlarmQuestion(task,recent)) return {kind:'feed_read',feeds:['alarms'],alarmQuestion:task.prompt};
      if (repeated) return repeated;
      const bounded=boundedRead(task);
      if (bounded) return bounded;
    }
    return selectTaskRoute(task,{
      alert:alertRef, followUpAlert:alertAdviceReference(task,previous),
      followUpComparison:comparisonFollowUp(task,previous),
      readingArchive:Boolean(requestedArchive || turnNumbers.length), semanticEnabled:!archiveOnly && semanticEnabled,
    });
  }
  const route=chooseRoute();
  const inferredDevice = route.kind === 'semantic' || (route.kind === 'recent_device' && route.target.focus)
    ? priorReadDevice(task,previous) : undefined;
  const adjacent = previous?.turn && task.turn===previous.turn+1 &&
    (followUp || continuation || route===repeated || inferredDevice || route.kind==='comparison_follow_up' || route.kind==='alert_advice');
  const listSource=(listFollowUp && adjacent || (route.kind==='process_review'||route.kind==='period_review'||route.kind==='metric_review'||route.kind==='conditional_read') && route.follow) ? source : undefined;
  const selected = route.kind==='observation'?recent.filter(t=>t.turn && route.turns.includes(t.turn)):route.kind==='restate_read' && previous?[previous]:listSource ? [listSource] : route.kind==='feed_read' && route.alarmQuestion ? alarmContext({...task,prompt:route.alarmQuestion},recent) ?? []
    : (followUp || inferredDevice) && adjacent ? [previous]
    : ['planner','semantic'].includes(route.kind) ? selectContext(task, recent) : [];
  const targets=turnTargets(route);
  if (beforeDraft) targets.push({goal:'history',deviceCode:beforeDraft.deviceCode,metric:beforeDraft.key});
  if (alarmDraft) {
    const incident={deviceCode:alarmDraft.alert.deviceCode,alertId:alarmDraft.alert.id};
    targets.push({goal:'alarms',...incident},{goal:'workorders',...incident});
  }
  if (alarmDraft || continuation || requestedAction) targets.push({goal:'proposal'});
  const goals=[...new Set(targets.map(target=>target.goal))];
  const restoredTurn=reference && restored?.kind==='read'?restored.turn:undefined;
  const restoredRead=recovered && recovered.kind==='read'?recovered.turn:undefined;
  const boundary=executionBoundary(route);
  const canPlan=semanticEnabled && boundary.interpret && !restored && !request && !requestedAction &&
    !continuation && !closure && !alarmDraft && !alertRef && !requestedArchive && !turnNumbers.length;
  const query=canPlan && !archiveOnly ? queryContext(task,recent) : undefined;
  const priorList=previous?.execution?.route==='business_read';
  const listPlan=canPlan && !archiveOnly && (!query?.priorQuestion || priorList) && !query?.pendingQuestion
    ? recordContext(task,recent) : undefined;
  // For a fully verified device list use the same transfer decision as
  // filtered queries. A new task must still see the open read planner.
  const composition=listPlan?.repeat && query?.previous?.every(s=>s.code) ? undefined:listPlan;
  const open=canPlan && !composition ? readContext(task,recent) : undefined;
  return {route,composition,open,query,recent,previous,selected,restoredTurn,restoredRead,brief:wording(task.prompt).brief,sourceTurn:restoredRead ?? restoredTurn ?? listSource?.turn ?? (adjacent ? previous.turn : undefined),inferredDevice,
    scope,archive,requestedArchive,archiveOnly,priorEvidenceOnly,turnNumbers,alertRef,relatedScope,comparisonDevices,
    readOnly:!!restored || !!composition || !!query?.priorQuestion || !!query?.pendingQuestion || readOnly || boundary.readOnly,request,requestedAction,continuation,closure,alarmDraft,beforeDraft,targets,goals};
}
