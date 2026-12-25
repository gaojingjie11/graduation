import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { benchmarkApi, loadConfig, resolveModelOption, safeError, type BenchmarkScheme } from './config.js';
import { HttpError, IndustrialClient, canUseKnowledge } from './industrial.js';
import { TaskTiming } from './timing.js';
import { runTask } from './runtime.js';
import { conversationIntent } from './assistant-help.js';
import { runGeneralChat } from './general-chat.js';
import { TaskStore, type Task } from './store.js';
import { matchesTaskScope, resolveTurnDeviceCode, taskAccessCheckMs, TaskAccessError, watchTaskAccess } from './task-access.js';
import { isReasoningLevel, reasoningProfiles, supportsThinking, thinkingMode, type ReasoningLevel } from './reasoning.js';

const config = await loadConfig();
type Running = { task: Task; controller: AbortController; draft: string; done: Promise<void>; clients: Set<ServerResponse> };
const active = new Map<string, Running>();
const starting = new Map<string, string>();
const databaseInterrupted = new Error('数据库连接中断，请重新发起任务。');
const store = new TaskStore(config, async () => {
  const tasks = [...active.values()];
  for (const entry of tasks) entry.controller.abort(databaseInterrupted);
  await Promise.allSettled(tasks.map((entry) => entry.done));
});
await store.initialize();
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const json = (response: ServerResponse, status: number, data: unknown, message = '成功') => {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify({ code: status, message, data }));
};
async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  for await (const chunk of request) {
    text += chunk.toString();
    if (Buffer.byteLength(text) > 16000) throw new HttpError(413, '任务输入过长');
  }
  try { const value = JSON.parse(text); if (value && typeof value === 'object' && !Array.isArray(value)) return value; }
  catch { /* Invalid JSON is reported consistently below. */ }
  throw new HttpError(400, '请求须为 JSON 对象');
}
const terminal = (task: Task) => !['running', 'cancelling'].includes(task.status);
const snapshot = (entry: Running) => ({ ...entry.task, draft: terminal(entry.task) ? '' : entry.draft });
function send(response: ServerResponse, event: string, data: unknown) {
  if (!response.destroyed && !response.writableEnded) response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
function publish(entry: Running, event = 'snapshot', data: unknown = snapshot(entry)) {
  if (entry.controller.signal.reason instanceof TaskAccessError) return;
  for (const response of entry.clients) send(response, event, data);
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
async function startTask(prompt: string, conversationId: string, owner: string, token: string, api: IndustrialClient, tags: string[], permissions: string[], reasoningLevel: ReasoningLevel = 'medium', benchmarkScheme?: BenchmarkScheme, requestedDeviceCode?: string, requestedModel?: string, alertId?: string) {
  const generalChat = !permissions.includes('analysis.use');
  if (prompt.length < 2 || prompt.length > 4000) throw new HttpError(400, '问题长度须为 2–4000 个字符');
  const chosenModel = resolveModelOption(config, requestedModel);
  if (!chosenModel) throw new HttpError(400, '不支持的模型选择');
  const owners = [...active.values()].map((entry) => entry.task.owner).concat([...starting.values()]);
  if (owners.length >= 3 || owners.filter((value) => value === owner).length >= 2) throw new HttpError(429, '正在执行的任务较多，请等待当前任务完成');
  const id = randomUUID();
  starting.set(id, owner);
  try {
    const conversation = await store.conversation(conversationId, owner, [tags[0]]);
    if (!conversation && await store.conversation(conversationId, owner, tags)) {
      throw new HttpError(409, '此会话来自旧版授权模型，请新建会话后继续分析');
    }
    if (!conversation) throw new HttpError(404, '未找到该账号的会话');
    if (generalChat && (requestedDeviceCode || conversation.deviceCode || alertId || benchmarkScheme)) {
      throw new HttpError(403, '普通对话不具备设备诊断权限');
    }
    const needLookup = Boolean(requestedDeviceCode || (requestedDeviceCode === undefined && conversation.deviceCode));
    const turnDeviceCode = needLookup
      ? resolveTurnDeviceCode(requestedDeviceCode, conversation.deviceCode, await api.browserDevices())
      : '';
    if ([...active.values()].some(({task}) => task.owner === owner && task.conversationId === conversationId && !terminal(task))) {
      throw new HttpError(409, '当前会话正在回复，请等待完成或停止生成');
    }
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
    const task: Task = { id, owner, conversationId, prompt, deviceCode: turnDeviceCode, status: 'running',
      reasoningLevel: thinking ? reasoningLevel : undefined,
      benchmarkScheme, alertId, model: chosenModel.id, modelRequests: {total:0,thinking:0}, result: '', error: '', events: [], evidence: [], usage: { input: 0, output: 0 }, createdAt: now, updatedAt: now };
    const timing = new TaskTiming();
    const history = await timing.measure('storageMs', () => store.createTurn(task, tags[0], !conversationIntent(task)));
    if (!store.available) throw new HttpError(503, '任务数据库暂时不可用，正在尝试恢复连接');
    const controller = new AbortController();
    const entry: Running = { task, controller, draft: '', done: Promise.resolve(), clients: new Set() };
    active.set(task.id, entry);
    const taskAPI = new IndustrialClient(taskConfig.industrialApiBaseUrl, token, controller.signal);
    const access = watchTaskAccess(() => taskAPI.session(), tags[0], controller);
    const closeRevokedStreams = () => {
      const reason = controller.signal.reason;
      if (!(reason instanceof TaskAccessError)) return;
      entry.draft = '';
      for (const client of entry.clients) {
        send(client,'access_stopped',{ message:reason.message });
        client.end();
      }
      entry.clients.clear();
    };
    controller.signal.addEventListener('abort', closeRevokedStreams, { once: true });
    const deadline = Date.now() + profile.timeoutSeconds * 1000;
    const timeout = setTimeout(() => controller.abort(new Error(`任务超过 ${profile.timeoutSeconds} 秒执行时限`)), profile.timeoutSeconds * 1000);
    const updateDraft = (text: string) => {
        if (controller.signal.aborted) return;
        entry.draft = text;
        publish(entry, 'draft', { text });
      };
    entry.done = (generalChat
      ? runGeneralChat(task, taskConfig, store, controller.signal, updateDraft, history, () => publish(entry), access.verify, timing, permissions)
      : runTask(task, token, taskConfig, store, controller.signal, updateDraft, history, () => publish(entry), access.verify, deadline, timing, permissions))
      .catch(async () => {
        if (controller.signal.reason === databaseInterrupted) {
          task.status = 'interrupted'; task.error = databaseInterrupted.message; task.thinkingActive = false;
          return;
        }
        task.status = 'failed'; task.error = '任务保存失败，请检查 Agent 服务与数据库连接';
        await store.save(task).catch(() => {});
        console.error('Agent task persistence or shutdown failed', task.id);
      })
      .finally(() => {
        clearTimeout(timeout);
        access.stop();
        controller.signal.removeEventListener('abort', closeRevokedStreams);
        publish(entry);
        for (const client of entry.clients) client.end();
        entry.clients.clear(); active.delete(task.id);
      });
    return task;
  } finally { starting.delete(id); }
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
        modelConnection: 'configured', mcp: generalChat ? 'disabled' : 'stdio', database: 'PostgreSQL', knowledge: canUseKnowledge(session) ? '热轧运维指引' : '未授权', username: owner,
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
          const entry = active.get(task.id);
          if (entry) return terminal(entry.task) ? entry.task : brief(entry.task, entry.draft);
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
        json(response, 202, await startTask(typeof input.prompt === 'string' ? input.prompt.trim() : '', conversation.id, owner, authorization, api, tags, session.permissions, level, undefined, deviceCode, requestedModel, alertId)); return;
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
    const match = path.match(new RegExp(`^/api/agent/tasks/(${uuid})(/(?:cancel|stream))?$`));
    if (!match) throw new HttpError(404, '接口不存在');
    const task = await store.find(match[1], owner, tags);
    if (!task) throw new HttpError(404, '未找到该账号的任务');
    await verifyDelivery();
    const entry = active.get(task.id);
    if (entry?.controller.signal.reason instanceof TaskAccessError) throw new HttpError(403, '任务因授权变化已停止');
    if (request.method === 'GET' && match[2] === '/stream') {
      request.setTimeout(0);
      response.setTimeout(0);
      request.socket.setTimeout(0);
      response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
      response.flushHeaders();
      send(response, 'snapshot', entry ? snapshot(entry) : task);
      if (!entry || terminal(entry.task)) { response.end(); return; }
      entry.clients.add(response);
      let heartbeat: ReturnType<typeof setTimeout>;
      const verifyStream = async () => {
        try {
          await verifyDelivery();
          if (!response.destroyed && !response.writableEnded) {
            response.write(': heartbeat\n\n');
            heartbeat = setTimeout(() => { void verifyStream(); }, taskAccessCheckMs);
          }
        } catch (error) {
          if (error instanceof HttpError && [401,403].includes(error.status)) {
            send(response,'access_stopped',{ message:'账号或授权已变更，任务已停止' });
          }
          response.end();
        }
      };
      heartbeat = setTimeout(() => { void verifyStream(); }, taskAccessCheckMs);
      response.on('close', () => { clearTimeout(heartbeat); entry.clients.delete(response); });
      return;
    }
    if (request.method === 'GET' && !match[2]) { json(response, 200, entry ? snapshot(entry) : task); return; }
    if (request.method === 'POST' && match[2] === '/cancel') {
      if (entry && !terminal(entry.task)) {
        entry.task.status = 'cancelling'; publish(entry); entry.controller.abort(new Error('用户取消了任务'));
      }
      json(response, 200, entry?.task ?? task); return;
    }
    throw new HttpError(405, '请求方法不支持');
  } catch (error) {
    if (response.headersSent) { response.end(); return; }
    const status = error instanceof HttpError ? error.status : 500;
    json(response, status, null, status === 500 ? 'Agent 服务处理失败，请稍后重试' : safeError(error, config));
  }
});
server.requestTimeout = 20000;
server.headersTimeout = 10000;
server.listen(config.port, '127.0.0.1', () => console.log(`Agent core listening at http://127.0.0.1:${config.port}`));
async function stop() {
  server.close();
  for (const entry of active.values()) entry.controller.abort(new Error('Agent 服务正在停止'));
  await Promise.allSettled([...active.values()].map((entry) => entry.done));
  await store.close();
}
process.once('SIGINT', () => { void stop(); });
process.once('SIGTERM', () => { void stop(); });
