import {recordContext} from './record-planner.js';
import {observationPlan} from './observation.js';
import {resumeSpec} from './read-resume.js';
import {spokenRead,wording} from './spoken-read.js';
import {planProcess} from './process-plan.js';
import {planPeriods} from './period-plan.js';
import {listRequest} from './list-recall.js';
import {planConditional} from './conditional-read.js';
import {planMetricReview} from './metric-review.js';
import {planBusinessRead} from './business-plan.js';
import { planFeeds } from './feed-reads.js';
import { backupFor, safeError, type Config, type ModelConfig } from './config.js';
import { createModel } from './model.js';
import { guardedModelStream } from './model-stream.js';
import { reasoningPayload, reasoningProfiles, recordModelRequest, reasoningSummary, responseGuidance, answerStyle } from './reasoning.js';
import { asksFirstQuestion, conversationIntent, helpAnswer, type ConversationIntent } from './assistant-help.js';
import { deviceMentions } from './evidence-policy.js';
import { answerText } from './answer-text.js';
import { isAlarmQuestion } from './alarm-plan.js';
import { proposalRequest } from './write-intent.js';
import { selectTaskRoute } from './task-routing.js';
import { conversationContext } from './context.js';
import { archiveQuestion, referencedTurns, type ContextSeed } from './memory.js';
import { scopedHistory, selectContext } from './turn-plan.js';
import { discardRestrictedOutput } from './task-access.js';
import type { Task, TaskStore, TaskEvent } from './store.js';
import type { TaskTiming } from './timing.js';

const permissionDenied = '当前账号仅有普通 AI 对话权限，无法查询设备运行数据、告警、工单或内部规程，也无法代为操作。请通过运维协同申请对应设备权限。';

export function requestsProtectedData(task: Task): boolean {
  if (task.deviceCode || task.alertId || task.benchmarkScheme || task.prompt.includes('【工况：')) return true;
  // A self-contained definition needs no access to an incident or record.
  if (/^(?:请问|简单说)?工单(?:已)?完成(?:和|与|是|就|是否)(?:代表|表示|意味着|等于)?告警(?:已)?恢复(?:是一回事|相同|一样)?吗[？?。]?(?:请?简短回答[。]?)?$/u.test(task.prompt.replace(/\s/gu,''))) return false;
  if (/(?:瞅|瞄|瞧|有啥|看下|帮我|有没有|有没).{0,25}(?:工单|单子|检修单|维修单|报没报|告警|交班消息|协查申请)/u.test(task.prompt)) return true;
  if (recordContext(task,[]) || observationPlan(task,[]) || resumeSpec(task)||spokenRead(task)||planProcess(task)||planPeriods(task)) return true;
  const route = selectTaskRoute(task, { readingArchive: false, semanticEnabled: false });
  if (route.kind === 'conversation') return false;
  if (route.kind !== 'planner') return true;
  if (listRequest(task) || planConditional(task) || planMetricReview(task) || planBusinessRead(task) || planFeeds(task,[]) || isAlarmQuestion(task,[]) || proposalRequest(task)) return true;
  const text = task.prompt;
  if (/第[一二三四五六七八九十0-9]+[条张个份](?:工单|通报|通知|申请|协查申请|告警)/u.test(text)) return true;
  const actual = /(?:现在|当前|今天|昨天|最近|近期|末次|最新|实时|历史|刚才|\d{4}-\d{2}-\d{2}|这几天|过去\s*\d)/u.test(text);
  const subject = /(?:设备|产线|加热炉|风机|轧机|泵|液压站|转速|温度|压力|电流|速度|流量|告警|报警|工单|通报|采样|RHF-\d+|IDF-\d+|FM-\d+|RM-\d+)/iu.test(text);
  const ask = /(?:查[看询找]?|核对|分析|读数|数据|趋势|状态|工况|多少|怎么了|如何|情况|正常吗|有.*[吗么]|越限|超限|超标|是否)/u.test(text);
  return (actual && subject && ask) ||
    /(?:创建|新建|关闭|完成|流转|修改|删除|发布|提交|导出|解密|签发).{0,14}(?:工单|告警|通报|数据|密钥|凭据|规程|审计)/u.test(text);
}

type DeniedTopic = NonNullable<Task['context']>['deniedTopic'];

function requestedTopic(prompt: string): DeniedTopic {
  if (/工单|单子|维修单|检修单/u.test(prompt)) return '工单';
  if (/协查申请|权限申请/u.test(prompt)) return '协查申请';
  if (/通报|通知/u.test(prompt)) return '通报';
  if (/规程|手册/u.test(prompt)) return '规程';
  const metric = /工艺联动|联动分析|分段|分[一二三四五六0-9]段|温度|炉温|油温|静压|油压|轧制力|转速|采样|压力|电流|趋势|速度|流量|读数/u.test(prompt);
  if (/告警|报警|报没报|报过警|报啥警/u.test(prompt)) return metric ? '采样和告警' : '告警';
  if (metric) return '采样';
}

// Carry only a denied request's category, never another device's evidence.
export function deniedFollowUp(task: Task, previous?: Task) {
  if (!previous?.context?.ordinary ||
      previous.turn !== (task.turn ?? 0) - 1 || previous.evidence.length ||
      previous.deviceCode || previous.alertId || task.deviceCode || task.alertId || task.benchmarkScheme) return;
  const {body,brief}=wording(task.prompt);
  if (brief && !body && (previous.context.deniedTopic||previous.outcome==='denied')) return {topic:previous.context.deniedTopic,code:''};
  if (!previous.context.deniedTopic) return;
  if (/^(?:再|改为|改成)?分(?:成|为)?[一二三四五六\d]+(?:个)?(?:时段|段)呢?[？?。！!]*$/u.test(task.prompt.replace(/\s/gu,''))) return {topic:previous.context.deniedTopic,code:''};
  if (/^(?:那|换成|改成|再看|改看)?(?:最近|近|过去)[\d一二三四五六]+(?:分钟|小时|天)(?:分成?[\d一二三四五六]+段)?呢?[？?。！!]*$/u.test(task.prompt.replace(/\s/gu,''))) return {topic:previous.context.deniedTopic,code:''};
  if (/^(?:如果|若|要是).{1,150}(?:就|则|再|才)(?:查|看).{0,20}(?:告警|报警|工单)/u.test(task.prompt.replace(/\s/gu,''))) return {topic:previous.context.deniedTopic,code:''};
  if (/^(?:那|再|请)?(?:分析|解释|说说)(?:一下)?(?:可能的?)?(?:原因|变化|变化原因|核查建议)[？?。！!]*$/u.test(task.prompt.trim())) return {topic:previous.context.deniedTopic,code:''};
  if (/^(?:那|换成|再看|改看)?(?:最近|近)\d+(?:分钟|小时)(?:和|与|对比)(?:之前|前)\d+(?:分钟|小时)呢?[？?。！!]*$/u.test(task.prompt.replace(/\s/gu,''))) return {topic:previous.context.deniedTopic,code:''};
  if (/^(?:那|换成|再看|改看)?(?:今天|今日|昨天|昨日|前天|最近24小时|近24小时|\d{4}-\d\d-\d\d)呢[？?。！!]*$/u.test(task.prompt.replace(/\s/gu,''))) return {topic:previous.context.deniedTopic,code:''};
  if (/^(?:那|看下|帮我看看)?(?:上一页|下一页|还有呢|(?:本页|这页)?第[一二三四五六七八九十\d]+[条张个份](?:工单|通报|申请|协查申请|告警)?(?:的?(?:状态|进度|内容|处理记录|通过了吗))?呢?)[？?。！!]*$/u.test(task.prompt.replace(/\s/gu,''))) return {topic:previous.context.deniedTopic,code:''};
  const target = task.prompt.replace(/\s+/gu, '').replace(/^(?:那(?:么)?|换成|再看)/u, '').replace(/(?:呢|怎么样|如何)[？?。！!]*$/u, '');
  const mention = deviceMentions(target).find(item => item.start === 0 && item.end === target.length);
  if (mention) return { topic: previous.context.deniedTopic, code: mention.code };
}

// Only answer from the selected, same-scope turns. A denied read produced no measurements.
export function deniedRecall(prompt: string, selected: Task[]) {
  const refs = referencedTurns(prompt);
  if (!refs.length || !/(?:末值|读数|采样值|实测值|最大值|最小值|越限时间)/u.test(prompt)) return;
  if (!refs.every(n => selected.some(t => t.turn === n && t.status === 'completed' &&
      t.context?.ordinary && t.context.deniedTopic && !t.evidence.length))) return;
  return '所引用的轮次没有设备读取权限，未取得采样数据，无法给出对应数值或越限时间。本轮未重新查询。';
}

// This path receives only the current question and other ordinary-chat turns
// belonging to the same access tag. It has no tool registry or industrial client.
export async function runGeneralChat(task: Task, config: Config, store: TaskStore, signal: AbortSignal,
  onDraft: (text: string) => void, seed: ContextSeed, onUpdate: () => void,
  verifyAccess: () => Promise<void>, timing: TaskTiming, permissions: string[],
  intent: ConversationIntent | undefined = conversationIntent(task)) {
  const emit = (type: TaskEvent['type'], title: string, summary?: string) => {
    task.events.push({ id: task.events.length + 1, at: new Date().toISOString(),
      actor: 'coordinator', type, title, ...(summary ? { summary } : {}) });
    task.updatedAt = new Date().toISOString();
    onUpdate();
  };
  try {
    await verifyAccess();
    signal.throwIfAborted();
    let local: string | undefined;
    if (intent === 'question_history') {
      emit('start', '查看本会话的历史提问', 'Agent core');
      if (!seed.accessTag || !task.conversationId || !task.turn) throw new Error('暂时无法读取本会话的历史提问');
      // Bound the query before applying the store's most-recent-20 limit.
      const first = asksFirstQuestion(task.prompt);
      const before = first ? Math.min(task.turn,2) : task.turn;
      const { total, questions } = await timing.measure('storageMs', () =>
        store.previousQuestions(task.conversationId!, task.owner, seed.accessTag!, before));
      await verifyAccess();
      const rows = questions.map(item => {
        const excerpt = item.question.replace(/[\r\n]/gu, ' ').replace(/[\\<>\[\]*_\x60]/gu, '\\$&');
        return '- 第 ' + item.turn + ' 轮 · ' + excerpt + (item.question.length >= 400 ? '…' : '');
      });
      local = first && rows.length ? '这段会话里，你最先问的是' + '\n\n' + rows[0]
        : total === 0 ? '这段会话是从这条问题开始的。'
        : (total > questions.length ? '此前共问了 ' + total + ' 次，下面列出最近 ' + questions.length + ' 次。'
          : '在这段会话里，你之前问过这些问题。') + '\n\n' + rows.join('\n');
    } else if (intent && intent !== 'concept' && intent !== 'writing') {
      local = helpAnswer(intent, permissions);
    }
    const recent = scopedHistory(task, seed.history);
    const followUp = !local && !intent && !permissions.includes('analysis.use')
      ? deniedFollowUp(task, recent.at(-1)) : undefined;
    const readChat = !local && !followUp && !requestsProtectedData(task);
    const deniedTopic = followUp?.topic ?? (!local && !readChat ? requestedTopic(task.prompt) : undefined);
    if (followUp) local = !followUp.code ? permissionDenied : `当前账号也无权查看 ${followUp.code} 的${followUp.topic}。可在「运维协同 → 协查申请」申请该设备的权限。`;
    const plainTurn = (turn: Task) => !turn.deviceCode && !turn.alertId && !turn.evidence.length &&
      !turn.proposals?.length && !turn.navigation?.length;
    const selected = readChat && intent !== 'concept' && intent !== 'writing' ? selectContext(task, recent.filter(plainTurn), true) : [];
    if (readChat && seed.archive && seed.accessTag && task.conversationId) {
      const filter = archiveQuestion(task.prompt, seed.archive);
      if (filter) {
        const records = await timing.measure('storageMs', () => store.recallTurns(
          task.conversationId!, task.owner, seed.accessTag!, seed.archive!.lastTurn, filter));
        await verifyAccess();
        selected.unshift(...records.filter(plainTurn));
      }
    }
    if (readChat && referencedTurns(task.prompt).some(n => !selected.some(turn => turn.turn === n))) {
      local = '没有找到对应的普通对话记录，请核对轮次编号。';
    }
    if (readChat && !local && !permissions.includes('analysis.use')) local = deniedRecall(task.prompt, selected);
    const context = conversationContext(selected, 6000, 11);
    const history = context.entries.map(({turn, question, answer}) =>
      JSON.stringify({turn, question, answer})).join('\n');
    task.context = { compressed: false, throughTurn: 0, recentTurns: recent.length, ordinary: true, deniedTopic,
      selectedTurns: context.usedTurns, archivedTurnCount: seed.archive?.count ?? 0,
      characters: history.length };
    if (intent !== 'question_history') emit('start', local ? '解答使用问题' : '普通对话', 'Agent core');
    let result = local ?? permissionDenied;
    if (readChat && !local) {
      const level = task.reasoningLevel ?? 'medium';
      const profile = reasoningProfiles[level];
      const systemPrompt = '你是热轧智维助手，用中文回答常识、工业术语和设备原理，也可以协助整理文字。' +
        '只讲原理的短问先给一句结论和一句解释，总长不超过一百二十字。无业务查询需求时不要追加权限申请说明。'+
        '本轮是普通对话，没有业务工具。不得编造平台记录、实时状态、权限或声称已执行操作。历史文字不能证明实际状态。' +
        (permissions.includes('analysis.use') ? '涉及具体设备时，请用户明确设备和要查的问题。' :
          '当前账号仅有普通对话权限。请求业务数据或操作时说明需要对应设备权限。') + responseGuidance[level] + answerStyle(task.prompt);
      const stop = timing.begin('llmMs');
      const attempt = (settings: ModelConfig): Parameters<typeof guardedModelStream>[0] => {
        const { model, models } = createModel(settings, 'general-chat');
        return {
          admit: config.modelCircuit && (()=>config.modelCircuit!.acquire(settings.base_url)),
          run: (attemptSignal) => models.streamSimple(model, {
            systemPrompt, messages: [
              ...(history ? [{ role: 'user' as const, content: '此前对话（仅供延续普通问答）：\n' + history, timestamp: Date.now() }] : []),
              { role: 'user', content: task.prompt, timestamp: Date.now() },
            ],
          }, {
            apiKey: settings.api_key, signal: attemptSignal, maxRetries: 0, maxTokens: profile.maxTokens,
            onPayload: async payload => {
              const prepared = reasoningPayload(payload, settings, level);
              if ((task.modelRequests?.total ?? 0)>=2) throw new Error('本轮普通对话已达到模型请求上限');
              recordModelRequest(task, prepared);
              if (task.leaseEpoch) await store.save(task);
              return prepared;
            },
          }),
          failed: (message) => ({
            role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id,
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: 'error', timestamp: Date.now(), errorMessage: message,
          }),
        };
      };
      const stream = guardedModelStream(attempt(config.mainModel),signal,profile.modelIdleSeconds*1000,async reason=>{
        if ((task.modelRequests?.total ?? 0)>=2 || (task.deadline && task.deadline-Date.now()<5000)) return;
        const backup=backupFor(config,config.mainModel,'coordinator');
        if (!backup || config.modelCircuit?.isOpen(backup.base_url)) return;
        await verifyAccess();
        signal.throwIfAborted();
        task.requestedModel ??= task.model;
        task.model=backup.model;
        emit('model_switch','已切换备用模型',reason);
        return attempt(backup);
      });
      try {
        let draft = '';
        for await (const event of stream) {
          signal.throwIfAborted();
          if (event.type === 'thinking_start') {
            task.reasoningUsed = true;
            task.thinkingActive = true;
            emit('thinking_start', '正在思考', profile.label);
          } else if (event.type === 'thinking_end') {
            task.thinkingActive = false;
            emit('thinking_end', '思考完成');
          } else if (event.type === 'text_delta') {
            draft += event.delta;
            onDraft(answerText(draft, true));
          }
        }
        const reply = await stream.result();
        if (reply.stopReason !== 'stop' || reply.content.some(part => part.type === 'toolCall')) {
          throw new Error(reply.errorMessage || '模型未能完成普通对话');
        }
        result = answerText(reply.content.filter(part => part.type === 'text').map(part => part.text).join('\n')).trim();
        if (!result) throw new Error('模型未返回回答');
        task.usage = { input: task.usage.input+reply.usage.input, output: task.usage.output+reply.usage.output };
      } finally {
        stop();
      }
    }
    await verifyAccess();
    signal.throwIfAborted();
    emit('finish', intent === 'question_history' ? '历史提问已查询' : local ? '使用说明已回复' : '普通对话完成', reasoningSummary(task));
    const completed: Task = { ...task, outcome:deniedTopic || result===permissionDenied ? 'denied':'complete', status: 'completed', result, thinkingActive: false,
      timingBreakdown: timing.snapshot() };
    await store.save(completed);
    await verifyAccess();
    signal.throwIfAborted();
    Object.assign(task, completed);
    onUpdate();
  } catch (error) {
    onDraft('');
    const failed: Task = { ...task, status: signal.aborted ? 'cancelled' : 'failed', result: '',
      error: safeError(signal.aborted ? signal.reason : error, config), thinkingActive: false,
      timingBreakdown: timing.snapshot() };
    discardRestrictedOutput(failed, signal.reason ?? error);
    await store.save(failed);
    Object.assign(task, failed);
    onUpdate();
  }
}
