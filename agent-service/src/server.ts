import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { benchmarkApi, loadConfig, resolveModelOption, safeError, type BenchmarkScheme } from './config.js';
import { HttpError, IndustrialClient, canUseKnowledge } from './industrial.js';
import { TaskTiming } from './timing.js';
import { runTask } from './runtime.js';
import { conversationIntent } from './assistant-help.js';
import { runGeneralChat } from './general-chat.js';
import { TaskStore, type Task } from './store.js';
import { matchesTaskScope, resolveTurnDeviceCode, TaskAccessError, watchTaskAccess } from './task-access.js';
import { isReasoningLevel, reasoningProfiles, supportsThinking, thinkingMode, type ReasoningLevel } from './reasoning.js';

import { TaskStream } from './task-stream.js';
import { ModelCircuit } from './model-circuit.js';
import type { Config } from './config.js';

type Running = { task: Task; committed:Task; controller: AbortController; draft: string; done: Promise<void>; stream: TaskStream; validUntil: number };
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const json = (response: ServerResponse, status: number, data: unknown, message = '成功') => {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify({ code: status, message, data }));
};
async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks:Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    chunks.push(chunk);
    length += chunk.length;
    if (length > 16000) throw new HttpError(413, '任务输入过长');
  }
  try { const value = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (value && typeof value === 'object' && !Array.isArray(value)) return value; }
  catch { /* Invalid JSON is reported consistently below. */ }
  throw new HttpError(400, '请求须为 JSON 对象');
}
const terminal = (task: Task) => !['running', 'cancelling'].includes(task.status);
const snapshot = (entry: Running) => {
  const saved=terminal(entry.task)?entry.task:entry.committed;
  return {...saved,draft:terminal(saved)?'':saved.context?.ordinary ? entry.draft : saved.verifiedSection ?? ''};
};
function publish(entry: Running) {
  if (entry.controller.signal.reason instanceof TaskAccessError || Date.now() >= entry.validUntil) return;
  entry.stream.publish(snapshot(entry));
}
function brief(task: Task, draft = '') {
  return { ...task, events: [], evidence: [], actors:[...new Set(task.events.map(event=>event.actor))],
    eventCount: task.events.length, evidenceCount: task.evidence.length, draft };
}
async function verifyDevice(api: IndustrialClient, code: string, generalChat: boolean) {
  if (generalChat && code) throw new HttpError(403, '普通对话不具备设备诊断权限');
  if (code.length > 40) throw new HttpError(400, '设备编码过长');
  if (code && !(await api.browserDevices()).some((device) => device.code === code && device.permissions?.includes('analysis.use'))) throw new HttpError(403, '当前账号无权分析该设备');
}
export async function createAgentService(baseConfig: Config) {
  const config={...baseConfig, modelCircuit:baseConfig.modelCircuit ?? new ModelCircuit()};
  const active = new Map<string, Running>();
  const databaseInterrupted = new Error('数据库连接中断，请重新发起任务。');
  const store = new TaskStore(config, async () => {
    const tasks = [...active.values()];
    for (const entry of tasks) entry.controller.abort(databaseInterrupted);
    await Promise.allSettled(tasks.map((entry) => entry.done));
  }, saved => {
    const entry=active.get(saved.id);
    if (!entry || entry.task.leaseEpoch!==saved.leaseEpoch || entry.controller.signal.aborted) return;
    entry.committed=structuredClone(saved);
    publish(entry);
  });
  await store.initialize();
  const sweep = setInterval(() => {
    if (store.available) void store.expire().catch(() => console.error('Agent lease sweep failed'));
  }, 5000);
  function local(task:Task) {
    const entry = active.get(task.id);
    if (entry && task.status==='running' && !terminal(entry.task) && task.leaseEpoch===entry.task.leaseEpoch &&
        Date.now()<entry.validUntil && !entry.controller.signal.aborted) return entry;
  }
  async function startTask(prompt: string, conversationId: string, owner: string, token: string, api: IndustrialClient, tags: string[], permissions: string[], reasoningLevel: ReasoningLevel = 'medium', benchmarkScheme?: BenchmarkScheme, requestedDeviceCode?: string, requestedModel?: string, alertId?: string,
    requestId?: string, prior?: Task) {
    const generalChat = !permissions.includes('analysis.use');
    if (prompt.length < 2 || prompt.length > 4000) throw new HttpError(400, '问题长度须为 2–4000 个字符');
    const chosenModel = resolveModelOption(config, requestedModel);
    if (!chosenModel) throw new HttpError(400, '不支持的模型选择');
    const id = prior?.id ?? randomUUID();
    const request = requestId ? {id:requestId,digest:createHash('sha256')
      .update(JSON.stringify([prompt,requestedDeviceCode,reasoningLevel,requestedModel,alertId])).digest('hex')} : undefined;
    const conversation = await store.conversation(conversationId, owner, [tags[0]]);
    if (!conversation && await store.conversation(conversationId, owner, tags)) {
      throw new HttpError(409, '此会话来自旧版授权模型，请新建会话后继续分析');
    }
    if (!conversation) throw new HttpError(404, '未找到该账号的会话');
    if (generalChat && (requestedDeviceCode || conversation.deviceCode || alertId || benchmarkScheme)) {
      throw new HttpError(403, '普通对话不具备设备诊断权限');
    }
    const intent = conversationIntent({prompt,deviceCode:requestedDeviceCode ?? conversation.deviceCode,alertId,benchmarkScheme});
    const shortTask = Boolean(intent && intent!=='concept' && intent!=='writing');
    const inherited = requestedDeviceCode===undefined && conversation.deviceCode;
    const turnDeviceCode = shortTask && (inherited || requestedDeviceCode===conversation.deviceCode) ? conversation.deviceCode
      : requestedDeviceCode || inherited ? resolveTurnDeviceCode(requestedDeviceCode, conversation.deviceCode, await api.browserDevices()) : '';
    const now = new Date().toISOString();
    const thinking = supportsThinking(chosenModel.mainModel);
    const profile = reasoningProfiles[thinking ? reasoningLevel : 'medium'];
    const taskConfig = {
      ...config,
      mainModel: chosenModel.mainModel,
      workerModel: chosenModel.workerModel,
      intentModel: chosenModel.workerModel,
      ...(benchmarkScheme ? { industrialApiBaseUrl: benchmarkApi[benchmarkScheme] } : {}),
    };
    const deadline = prior?.deadline ?? (Date.now() + profile.timeoutSeconds * 1000);
    const task: Task = { id, owner, conversationId, prompt, deviceCode: turnDeviceCode, status: 'running',
      reasoningLevel: thinking ? reasoningLevel : undefined,
      benchmarkScheme, alertId, deadline, resumeOnly:prior ? true : undefined,
      model: chosenModel.id, modelRequests: prior?.modelRequests ? {...prior.modelRequests} : {total:0,thinking:0}, result: '', error: '', events: [], evidence: [], usage: prior ? {...prior.usage} : { input: 0, output: 0 }, createdAt: prior?.createdAt ?? now, updatedAt: now };
    const timing = new TaskTiming();
    const acquired = Date.now();
    const history = await timing.measure('storageMs', () => store.createTurn(task, tags[0], !intent, request, prior, shortTask));
    if (history.existing) return history.existing;
    if (!store.available) throw new HttpError(503, '任务数据库暂时不可用，正在尝试恢复连接');
    const controller = new AbortController();
    const entry: Running = { task, committed:structuredClone(task), controller, draft: '', done: Promise.resolve(), stream: new TaskStream(), validUntil: acquired+15000 };
    active.set(task.id, entry);
    const taskAPI = new IndustrialClient(taskConfig.industrialApiBaseUrl, token, controller.signal);
    const access = watchTaskAccess(() => taskAPI.session(), tags[0], controller);
    const closeRevokedStreams = () => {
      const reason = controller.signal.reason;
      if (!(reason instanceof TaskAccessError)) return;
      entry.draft = '';
      entry.stream.revoke(reason.message);
    };
    controller.signal.addEventListener('abort', closeRevokedStreams, { once: true });
    const timeout = setTimeout(() => controller.abort(new Error('任务已到执行时限')), Math.max(0,deadline-Date.now()));
    let renewing = false;
    const heartbeat = setInterval(async () => {
      if (renewing || controller.signal.aborted || terminal(task)) return;
      renewing = true;
      const start = Date.now();
      try {
        if (await store.renew(task)) entry.validUntil=start+15000;
        else {
          const current=await store.find(id,owner,tags);
          if (current?.status==='completed' || current?.status==='failed') return;
          controller.abort(new Error(current?.status==='cancelling'?'用户取消了任务':'任务执行权已变更'));
        }
      } catch { controller.abort(databaseInterrupted); }
      finally { renewing=false; }
    }, 3000);
    const updateDraft = (text: string) => {
        if (controller.signal.aborted) return;
        entry.draft = text;
        publish(entry);
      };
    entry.done = (generalChat
      ? runGeneralChat(task, taskConfig, store, controller.signal, updateDraft, history, () => publish(entry), access.verify, timing, permissions)
      : runTask(task, token, taskConfig, store, controller.signal, updateDraft, history, () => publish(entry), access.verify, deadline, timing, permissions, prior))
      .catch(async () => {
        // A cancellation or takeover can beat a final save. Never send the losing result.
        entry.validUntil=0;
        if (!store.available || controller.signal.reason instanceof TaskAccessError) return;
        const current=await store.find(id,owner,tags);
        if (!current || current.leaseEpoch!==task.leaseEpoch) return;
        if (current.status==='cancelling') {
          current.status='cancelled';
          current.result='';
          current.error='用户取消了任务';
          await store.save(current);
        }
        await verifyDeliveryForTask();
        if (terminal(current)) entry.stream.publish({...current,draft:''});
      })
      .catch(() => console.error('Agent task reconciliation failed',task.id))
      .finally(() => {
        clearTimeout(timeout);
        clearInterval(heartbeat);
        access.stop();
        controller.signal.removeEventListener('abort', closeRevokedStreams);
        entry.stream.close();
        if (active.get(task.id)===entry) active.delete(task.id);
      });
    async function verifyDeliveryForTask() {
      const current=await api.session();
      if (current.username!==owner || !matchesTaskScope(current,tags[0])) throw new TaskAccessError();
    }
    return entry.committed;
  }
  const server = createServer(async (request, response) => {
    try {
      const path = new URL(request.url ?? '/', 'http://localhost').pathname;
      if (path === '/healthz' && request.method === 'GET') {
        if (!store.available) throw new HttpError(503, '任务数据库暂时不可用，正在尝试恢复连接');
        json(response, 200, { status: 'up' }); return;
      }
      if (!path.startsWith('/api/agent/')) throw new HttpError(404, '接口不存在');
      const authorization = request.headers.authorization ?? '';
      if (!authorization.startsWith('Bearer ')) throw new HttpError(401, '请先登录');
      const api = new IndustrialClient(config.industrialApiBaseUrl, authorization);
      const session = await api.session();
      if (!store.available) throw new HttpError(503, '任务数据库暂时不可用，正在尝试恢复连接');
      if (!session.username) throw new HttpError(503, '工业后端需要更新后重启，才能识别任务所属账号');
      const generalChat = !session.permissions?.includes('analysis.use') && session.permissions?.includes('analysis.chat');
      if ((!session.permissions?.includes('analysis.use') && !generalChat) || !session.agentScope) {
        throw new HttpError(403, '当前账号没有智能分析权限');
      }
      const owner = session.username;
      const tags = [session.agentScope, ...(session.legacyTaskScope ? [session.legacyTaskScope] : []), ...(session.legacyAgentScope ? [''] : [])];
      const verifyDelivery = async () => {
        const current = await api.session();
        if (current.username !== owner || !matchesTaskScope(current, session.agentScope)) {
          throw new HttpError(403, '账号或授权已变更，请重新打开会话');
        }
      };
      if (path === '/api/agent/status' && request.method === 'GET') {
        json(response, 200, { runtime: 'Agent core', model: config.mainModel.model, workerModel: config.workerModel.model,
          modelConnection: config.modelCircuit.isOpen(config.mainModel.base_url) ? 'temporarily_unavailable' : 'configured', mcp: generalChat ? 'disabled' : 'stdio', database: 'PostgreSQL', knowledge: canUseKnowledge(session) ? '热轧运维指引' : '未授权', username: owner,
          maxToolCalls: generalChat ? 0 : 24, taskTimeoutSeconds: 180, supportsThinking: supportsThinking(config.mainModel),
          availableModels: config.availableModels.map((item) => ({
            id: item.id,
            label: item.label,
            subtitle: item.subtitle,
            supportsThinking: supportsThinking(item.mainModel),
            thinkingMode: thinkingMode(item.mainModel),
            isDefault: item.isDefault,
          })),
          reasoningProfiles: Object.entries(reasoningProfiles).map(([value, item]) => ({ value, ...item, toolCalls: generalChat ? 0 : item.toolCalls })) }); return;
      }
      if (path === '/api/agent/conversations/deleted' && request.method === 'GET') { json(response, 200, await store.conversations(owner, tags, true)); return; }
      if (path === '/api/agent/conversations') {
        if (request.method === 'GET') { json(response, 200, await store.conversations(owner, tags)); return; }
        if (request.method === 'POST') {
          const input = await body(request);
          const deviceCode = typeof input.deviceCode === 'string' ? input.deviceCode : '';
          await verifyDevice(api, deviceCode, generalChat);
          json(response, 201, await store.createConversation(randomUUID(), owner, deviceCode, session.agentScope)); return;
        }
        throw new HttpError(405, '请求方法不支持');
      }
      const conversationMatch = path.match(new RegExp(`^/api/agent/conversations/(${uuid})(/(?:messages|restore|memory|permanent))?$`));
      if (conversationMatch) {
        const subroute = conversationMatch[2];
        const lookupMode = subroute === '/restore' ? true : subroute === '/permanent' ? 'any' : false;
        const conversation = await store.conversation(conversationMatch[1], owner, tags, lookupMode);
        if (!conversation) throw new HttpError(404, '未找到该账号的会话');
        if (request.method === 'PATCH' && !subroute) {
          const input = await body(request);
          const title = typeof input.title === 'string' ? input.title : '';
          json(response, 200, await store.renameConversation(conversation.id, owner, tags, title)); return;
        }
        if (request.method === 'DELETE' && subroute === '/permanent') {
          const entries = [...active.values()].filter((entry) => entry.task.conversationId === conversation.id && entry.task.owner === owner);
          for (const entry of entries) {
            if (terminal(entry.task)) continue;
            entry.task.status = 'cancelling';
            entry.controller.abort(new Error('会话已永久删除，分析已停止'));
          }
          await Promise.allSettled(entries.map((entry) => entry.done));
          await store.purgeConversation(conversation.id, owner, tags);
          json(response, 200, { id: conversation.id, permanentlyDeleted: true }); return;
        }
        if (request.method === 'DELETE' && !subroute) {
          await store.deleteConversation(conversation.id, owner);
          const entries = [...active.values()].filter((entry) => entry.task.conversationId === conversation.id && entry.task.owner === owner);
          for (const entry of entries) {
            if (terminal(entry.task)) continue;
            entry.task.status = 'cancelling';
            entry.controller.abort(new Error('会话已归档，分析已停止'));
          }
          await Promise.allSettled(entries.map((entry) => entry.done));
          json(response, 200, { id: conversation.id, deleted: true }); return;
        }
        if (request.method === 'POST' && subroute === '/restore') { json(response, 200, await store.restoreConversation(conversation.id, owner, tags)); return; }
        if (request.method === 'GET' && subroute === '/memory') {
          const memory = await store.memory(conversation.id, owner, tags);
          await verifyDelivery();
          json(response, 200, memory); return;
        }
        if (request.method === 'GET' && !subroute) {
          const records = await store.turns(conversation.id, owner);
          await verifyDelivery();
          const turns = records.map((task,index) => {
            const entry = local(task);
            if (entry) return brief(entry.committed,snapshot(entry).draft);
            return {...task,turn:task.turn??index+1};
          });
          json(response, 200, { conversation: { ...conversation, turnCount: turns.length }, turns }); return;
        }
        if (request.method === 'POST' && subroute === '/messages') {
          const input = await body(request);
          const level = input.reasoningLevel ?? 'medium';
          if (!isReasoningLevel(level)) throw new HttpError(400, '思考强度须为 low、medium 或 high');
          const deviceCode = typeof input.deviceCode === 'string' ? input.deviceCode : undefined;
          const requestedModel = typeof input.model === 'string' ? input.model.trim() || undefined : undefined;
          const alertId = input.alertId;
          if (alertId !== undefined && (typeof alertId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(alertId))) {
            throw new HttpError(400, '告警编号格式无效');
          }
          const requestId=input.clientRequestId;
          if (requestId!==undefined && (typeof requestId!=='string' || !new RegExp('^'+uuid+'$','i').test(requestId))) {
            throw new HttpError(400,'请求号须为 UUID');
          }
          json(response, 202, await startTask(typeof input.prompt === 'string' ? input.prompt.trim() : '', conversation.id, owner, authorization, api, tags, session.permissions, level, undefined, deviceCode, requestedModel, alertId, requestId)); return;
        }
        throw new HttpError(405, '请求方法不支持');
      }
      if (path === '/api/agent/tasks' && request.method === 'GET') { json(response, 200, await store.list(owner, tags)); return; }
      if (path === '/api/agent/tasks' && request.method === 'POST') {
        const input = await body(request);
        const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
        if (prompt.length < 2 || prompt.length > 4000) throw new HttpError(400, '问题长度须为 2–4000 个字符');
        const deviceCode = typeof input.deviceCode === 'string' ? input.deviceCode : '';
        const scheme = input.benchmarkScheme;
        let evaluation: BenchmarkScheme | undefined;
        if (scheme !== undefined) {
          if (generalChat) throw new HttpError(403, '普通对话无权运行密码基准');
          if (!session.permissions.includes('access.manage')) throw new HttpError(403, '只有管理员能运行密码基准');
          if (scheme !== 'lattice_rcr_cpabe' && scheme !== 'pairing_bsw07') throw new HttpError(400, '不支持的密码基准方案');
          evaluation = scheme;
        }
        const level = input.reasoningLevel ?? 'medium';
        if (!isReasoningLevel(level)) throw new HttpError(400, '思考强度须为 low、medium 或 high');
        const requestedModel = typeof input.model === 'string' ? input.model.trim() || undefined : undefined;
        await verifyDevice(api, deviceCode, generalChat);
        const conversation = await store.createConversation(randomUUID(), owner, deviceCode, session.agentScope);
        json(response, 202, await startTask(prompt, conversation.id, owner, authorization, api, tags, session.permissions, level, evaluation, deviceCode, requestedModel)); return;
      }
      const match = path.match(new RegExp(`^/api/agent/tasks/(${uuid})(/(?:cancel|stream|resume))?$`));
      if (!match) throw new HttpError(404, '接口不存在');
      const task = await store.find(match[1], owner, tags);
      if (!task) throw new HttpError(404, '未找到该账号的任务');
      await verifyDelivery();
      const entry = local(task);
      if (request.method === 'GET' && match[2] === '/stream') {
        const stream=entry?.stream ?? new TaskStream();
        stream.subscribe(request,response,entry ? snapshot(entry) : task,verifyDelivery,
          entry || terminal(task) ? undefined : () => store.find(task.id,owner,tags));
        return;
      }
      if (request.method === 'GET' && !match[2]) { json(response, 200, entry ? snapshot(entry) : task); return; }
      if (request.method === 'POST' && match[2] === '/resume') {
        if (task.status!=='interrupted' || !task.resumable || !task.deadline || task.deadline<=Date.now() ||
            !task.conversationId || task.benchmarkScheme || task.proposals?.length || task.execution?.action) {
          throw new HttpError(409,'仅可继续时限内中断的只读任务');
        }
        json(response,202,await startTask(task.prompt,task.conversationId,owner,authorization,api,tags,session.permissions,
          task.reasoningLevel,undefined,task.deviceCode,task.requestedModel ?? task.model,task.alertId,undefined,task));
        return;
      }
      if (request.method === 'POST' && match[2] === '/cancel') {
        if (await store.cancel(task.id,owner,tags[0],task.leaseEpoch) && entry) {
          entry.task.status = 'cancelling';
          entry.controller.abort(new Error('用户取消了任务'));
        }
        json(response,200,await store.find(task.id,owner,tags)); return;
      }
      throw new HttpError(405, '请求方法不支持');
    } catch (error) {
      if (response.headersSent) { response.end(); return; }
      const status = error instanceof HttpError ? error.status : 500;
      if (status===429) response.setHeader('Retry-After','3');
      json(response, status, null, status === 500 ? 'Agent 服务处理失败，请稍后重试' : safeError(error, config));
    }
  });
  server.requestTimeout = 20000;
  server.headersTimeout = 10000;
  async function stop() {
    server.close();
    clearInterval(sweep);
    await store.release();
    for (const entry of active.values()) entry.controller.abort(new Error('Agent 服务正在停止'));
    await Promise.allSettled([...active.values()].map((entry) => entry.done));
    await store.close();
  }
  return {server,stop};
}

if (import.meta.main) {
  const config=await loadConfig();
  const {server,stop}=await createAgentService(config);
  server.listen(config.port, '127.0.0.1', () => console.log(`Agent core listening at http://127.0.0.1:${config.port}`));
  process.once('SIGINT', () => { void stop(); });
  process.once('SIGTERM', () => { void stop(); });
}
