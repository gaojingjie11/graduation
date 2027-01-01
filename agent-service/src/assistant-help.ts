import type { Task } from './store.js';

export type ConversationIntent = 'hello' | 'thanks' | 'capabilities' | 'apply' | 'approval' |
  'accounts' | 'audit' | 'keys' | 'concept' | 'writing' | 'question_history';

export function asksFirstQuestion(prompt: string) {
  const question = prompt.replace(/\s/gu,'').replace(/[？?。！!]+$/u,'');
  return /^(?:请问|你还记得)?我(?:第一次|最开始|最早|第一轮)(?:问(?:了|的|过)?你?的?(?:问题)?|提的?问题)是?(?:什么|啥)[吗呢]?$/u.test(question);
}

const identityPhrase = /你是谁|你是什么(?:东西|助手|系统|平台|工具|模型|AI|人工智能)?|你是啥|你是干嘛的|你叫(?:什么|啥)(?:名字)?|你(?:主要)?负责(?:什么|啥)|你有什么本事|(?:能不能|能|可以|能否)?(?:简单)?(?:介绍(?:一下|下)?你自己|做个自我介绍)/iu;
const identity = new RegExp('^(?:' + identityPhrase.source + ')[呢吗啊呀]?$','iu');
const identityPrefix = new RegExp('^(?:' + identityPhrase.source + ')[，,？?。]+','iu');
const capabilityQuestion = /^(?:你有什么用|(?:你|这个助手|这个平台|你们)?(?:都|主要)?(?:能|可以|会)(?:帮(?:助)?我)?(?:做|干|提供|处理|回答)?(?:些|点)?(?:什么|啥|哪些)(?:事[情]?|工作|问题|帮助|服务|功能)?|(?:你|平台|系统|这个平台|这个系统)(?:都)?有(?:什么|哪些|啥)功能|有什么功能|(?:你的)?功能介绍)[呢吗啊呀]?$/iu;

// Only self-contained help requests qualify. Never strip trailing business clauses.
const asking = /^(?:那(?:么)?[，,]?)?(?:我|我们)?(?:都|还|一般|大概)?(?:可以|能|能够|能不能|可不可以|适合|应该|该)(?:(?:向|跟|找|给|对)你)?(?:提问|咨询|问)(?:你)?(?:些|点)?(?:什么|哪些|啥|哪类|哪方面)(?:方面|类型|种类)?的?(?:问题|事情|内容|东西)?[呢呀啊吗]?[？?]?$/u;
const usage = /^(?:(?:我|新手)?(?:该|要|可以|应该)?(?:怎么|如何)(?:使用|用)(?:你|这个助手|这个平台|这个系统)|(?:你|这个助手|这个平台|这个系统)(?:怎么|如何)(?:用|使用)|你是(?:做|干)(?:什么|啥)的|你(?:都)?能帮我什么忙|(?:简单)?(?:介绍|说说)(?:一下)?你的(?:功能|能力|用途))[呢吗呀啊]?$/u;
const examples = /^(?:不知道从哪问起[，,]?给几个例子吧|(?:能否|能不能|可以|能|请)?(?:给我|给|提供|推荐|举)(?:举|列|出)?(?:几个|几条|一些|点)(?:(?:提问|问题|问法)的?(?:例子|示例|样例|模板)|示例问题|可以问的(?:问题|例子))[吧吗呢]?)$/u;

// Only complete, standalone questions qualify. A greeting before a business
// request, an attachment, or a reference to a previous turn must not swallow it.
export function conversationIntent(task: Pick<Task,'prompt'|'deviceCode'|'alertId'|'benchmarkScheme'>): ConversationIntent | undefined {
  if (task.alertId || task.benchmarkScheme || task.prompt.includes('【工况')) return;
  // Text supplied for a transformation is input, never a business instruction.
  if (!task.deviceCode && /^(?:请|麻烦)?(?:你)?(?:帮我)?(?:翻译|改写|润色|校对|精简)(?:一下)?(?:以下|这段|下面的)?(?:文字|文本|句子|内容)?[：:]\s*\S/u.test(task.prompt.trim()) &&
      !/然后|顺便|同时|再帮|并(?:查|发|创建|提交)/u.test(task.prompt)) return 'writing';
  if (task.prompt.length > 120) return;
  if (asksFirstQuestion(task.prompt)) return 'question_history';
  const text = task.prompt.trim().replace(/[\s。？！!?.，,~～]+$/u, '').replace(/\s+/gu, '');
  if (/^(?:你好[啊呀]?|您好|在吗|嗨|哈喽|早上好|晚上好|hi|hello)$/iu.test(text)) return 'hello';
  if (/^(?:谢谢你?|谢啦|多谢|辛苦了|明白了|好的|收到|thanks)$/iu.test(text)) return 'thanks';
  const question = text.replace(/^(?:你好|您好|嗨)[，,！!]?/u, '').replace(/^(?:请问|请|麻烦)[，,]?/u, '');
  if (/^(?:(?:在)?(?:这[段个]会话|这段对话|本次会话)(?:里|中)?)?我(?:之前|前面|刚才|都|对|还|曾经){0,3}(?:(?:向|跟|对)你)?(?:问过|问了|问)(?:你)?(?:些|过|了)?(?:什么|啥|哪些)(?:问题|东西)?(?:呢|吗)?(?:[，,。？?]你还记得吗)?$|^(?:请|帮我)?(?:列一下|列出|回顾|看看|复述)(?:我)?(?:之前|前面|在这[段个]会话里)?(?:问过|问了)的?(?:问题|什么)$/u.test(question)) return 'question_history';
  const intro = question.replace(identityPrefix, '');
  if (identity.test(question) || capabilityQuestion.test(intro) ||
      asking.test(intro) || usage.test(intro) || examples.test(intro)) return 'capabilities';
  const guide = question.replace(/^(?:那(?:么)?[，,]?)?(?:我)?(?:应该|该|要|可以)?/u,'').replace(/[呢呀啊]$/u,'');
  if (/^(?:如何|怎么|在哪[里儿]?)(?:申请|开通)(?:设备|协查|查看设备|跨组协查)(?:数据)?权限$|^(?:如何|怎么|在哪[里儿]?)(?:发起|提交)?协查申请$|^设备权限(?:应该|该)?(?:如何|怎么|在哪[里儿]?)申请$/u.test(guide)) return 'apply';
  if (/^(?:谁(?:可以|能|有权|负责)|我(?:可以|能|有权)|(?:怎么|如何|在哪[里儿]?))(?:审批|批准|审核)(?:协查|权限)(?:申请)?[吗呢]?$|^协查申请(?:由谁|谁来|在哪[里儿]?)(?:审批|审核)$/u.test(question)) return 'approval';
  // Strip only a standalone no-lookup clause. Keep the remaining business
  // guards so a second request or a device identifier cannot become a concept.
  const concept = question
    .replace(/^(?:请)?(?:不需要|不用|不要|不必|别|不)(?:查询?|调用|读取)(?:任何)?(?:平台|系统|设备)?数据[，,。；;]/u, '')
    .replace(/[，,。；;](?:请)?(?:不需要|不用|不要|不必|别|不)(?:查询?|调用|读取)(?:任何)?(?:平台|系统|设备)?数据$/u, '')
    .replace(/^(?:请|帮我)?(?:通俗|简单|简要)?(?:地)?(?:解释|介绍|讲|说)(?:一下|下|讲|说)?/u, '');
  const compound = /[，,。？！!?；;]|刚才|上一轮|上次|顺便|同时|然后|以及|再帮|并且|这台|该设备|这条/u;
  if (!task.deviceCode && !compound.test(concept) && isConcept(concept)) return 'concept';
  if (compound.test(question)) return;
  if (/^(?:管理员)?(?:如何|怎么|在哪[里儿]?)(?:给(?:用户|账号|新用户))?(?:管理账号|配置角色|分配角色|分配设备权限|配置设备权限|授权|修改用户权限)$/u.test(question)) return 'accounts';
  if (/^(?:(?:帮我|请|我想|我能|如何|怎么|在哪[里儿]?)?(?:查看|查一下|查查|查|看一下|看看|看|导出)?(?:今天|昨天|最近|本周|今日)?的?(?:访问|解密|权限)?审计(?:日志|记录|明细)?(?:在哪[里儿]?|怎么查|吗)?)$/u.test(question)) return 'audit';
  if (/^(?:如何|怎么|在哪[里儿]?)(?:查|查看|看)(?:密钥签发记录|密钥签发|加密策略|加密凭证)$/u.test(question)) return 'keys';
}

function isConcept(question: string) {
  if (/原因|导致|怎么回事|故障|异常|读数|数值|状态|结果|结论|建议|上轮|之前|下一步|数据|编号|权限|账号|密码|哪些|最近|实际|最新|末次|多少|昨晚|上周|该[炉泵]|号炉|号机|号风机|目前|实时|当前|现在|昨天|今天|历史|我|平台|系统里|现场|工况|记录|规程|手册|查[询看]|帮我|刚刚|本厂|这[个次]|它|他|[0-9]/u.test(question)) return false;
  return /^(?:什么是[\p{L}]{2,22}|[\p{L}]{2,22}(?:是什么|是做什么的|的原理是什么|有什么作用|有什么区别|有何区别|是什么意思|的工作原理|是怎么工作的))$/u.test(question);
}

export function helpAnswer(intent: Exclude<ConversationIntent, 'concept' | 'writing' | 'question_history'>, permissions: string[]) {
  const analysis = permissions.includes('analysis.use');
  const manage = permissions.includes('access.manage');
  switch (intent) {
    case 'hello': return '你好，我是热轧智维助手。你想了解什么？';
    case 'thanks': return '好的，随时可以继续问我。';
    case 'capabilities': {
      if (!analysis) return '我是热轧智维助手，可以解释热轧工艺、设备原理，也能帮你整理文字。查询设备数据前，请先在「运维协同 → 协查申请」申请权限。';
      const examples = ['解释设备原理'];
      if (permissions.includes('telemetry.read')) examples.push('对比采样趋势');
      if (permissions.includes('alarms.read')) examples.push('查告警');
      if (permissions.some(value=>value.startsWith('knowledge.'))) examples.push('查规程');
      if (permissions.includes('workorder.manage')) examples.push('查工单和起草待确认工单');
      else if (permissions.includes('workorder.read')) examples.push('查检修工单');
      if (permissions.includes('notice.read')) examples.push('整理班次通报');
      if (manage) examples.push('查待审批的协查申请');
      return '我是热轧智维助手，可以按你的权限' + examples.join('、') + '。你可以问我「我能分析哪些设备？」';
    }
    case 'apply': return permissions.includes('access.request') || permissions.includes('access.request.self') || manage
      ? '进入「运维协同 → 协查申请 → 发起协查申请」，选择设备或设备组、所需角色，填写原因并提交。管理员批准后生效。'
      : '当前账号没有发起协查申请的权限，请联系系统管理员。';
    case 'approval': return manage
      ? '你有审批权限。打开「运维协同 → 协查申请」，筛选「待审批」，核对申请的设备、角色和原因。'
      : '协查申请由有系统管理权限的账号审批。当前账号没有审批权限。';
    case 'accounts': return manage
      ? '打开「安全与治理 → 系统管理 → 账号授权」，选择账号，为设备或设备组分配角色。可在「角色权限」查看每个角色允许的操作。'
      : '当前账号没有系统管理权限，请联系系统管理员分配角色。';
    case 'audit': return permissions.includes('audit.read')
      ? '对话暂不支持直接查询审计记录。请在「安全与治理 → 审计与性能 → 访问审计」按账号、时间和访问主体筛选。'
      : '当前账号没有访问审计的查看权限。';
    case 'keys': return permissions.includes('security.read')
      ? '打开「安全与治理 → 加密与凭证」查看加密策略和密钥签发记录。'
      : '当前账号没有查看加密与凭证的权限。';
  }
}
