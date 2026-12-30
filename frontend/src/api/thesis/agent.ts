import { AgentStreamError, readAgentStream, type AgentStreamEvent } from './agentStream';
export { AgentStreamError, type AgentStreamEvent } from './agentStream';
import type { NavigationCard } from './actions';
import { isAxiosError } from 'axios';
import { createRequest } from '../../utils/httpClient';
import { attachAuthRefresh, ensureFreshToken, readToken, refreshAccessToken, sessionEpoch } from './auth';
import { productText } from '../../utils/productText';
export type ReasoningLevel = 'low' | 'medium' | 'high';
export type ThinkingMode = 'effort' | 'none';
export interface AgentModelOption {
  id: string;
  label: string;
  subtitle: string;
  supportsThinking: boolean;
  thinkingMode: ThinkingMode;
  isDefault: boolean;
}

export type TaskStatus = 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
export interface AgentEvent {
  id: number; at: string; actor: 'coordinator' | 'data' | 'maintenance'; type: string;
  title: string; summary?: string; tool?: string; durationMs?: number;
}
export interface AgentEvidence { id: string; actor: string; tool: string; title: string; source: string; summary: string; url?: string; data: unknown }
export interface TaskTimingBreakdown {
  totalMs: number;
  otherMs: number;
  storageMs: number;
  keyIssueMs?: number;
  abeDecMs: number;
  aesDecMs: number;
  mcpTransportMs: number;
  llmMs: number;
}
export interface AgentTask {
  id: string; owner: string; prompt: string; deviceCode: string; status: TaskStatus;
  conversationId?: string; turn?: number; eventCount?: number; evidenceCount?: number;
  resumable?: boolean;
  sequence?: number;
  deadline?: number;
  alertId?: string; alertReview?: boolean;
  reasoningLevel?: ReasoningLevel; modelRequests?: {total: number; thinking: number; effort?: string}; reasoningUsed?: boolean; thinkingActive?: boolean;
  context?: { selectedTurns?: number[]; ordinary?: boolean; compressed: boolean; throughTurn: number; recentTurns: number; archivedTurnCount?: number; characters: number; updatedAt?: string; error?: string };
  timingBreakdown?: TaskTimingBreakdown;
  model: string; requestedModel?: string; result: string; error: string; draft?: string;
  proposals?: string[]; navigation?: NavigationCard[];
  events: AgentEvent[]; evidence: AgentEvidence[]; actors?: AgentEvent['actor'][]; usage: { input: number; output: number };
  createdAt: string; updatedAt: string;
}
export interface AgentConversation {
  id: string; title: string; deviceCode: string; createdAt: string; updatedAt: string;
  turnCount: number; lastPrompt: string; lastStatus?: TaskStatus; deletedAt?: string; readOnly: boolean;
}
export interface MemoryTurn { turn:number; question:string; deviceCodes:string[]; evidenceIds:string[] }
export interface ConversationMemory {
  shortTerm:{windowSize:number; turns:MemoryTurn[]; deviceCodes:string[]};
  longTerm:{archivedTurnCount:number; turns:MemoryTurn[]; summary?:string; throughTurn?:number; evidenceIds:string[]; updatedAt?:string};
}
export interface ConversationDetail { conversation: AgentConversation; turns: AgentTask[] }
export interface AgentStatus {
  runtime: string; model: string; workerModel: string; modelConnection: string;
  mcp: string; database: string; knowledge: string; maxToolCalls: number; taskTimeoutSeconds: number;
  supportsThinking: boolean; username: string;
  availableModels?: AgentModelOption[];
  reasoningProfiles: { value: ReasoningLevel; label: string; description: string }[];
}
function displayTask(task: AgentTask): AgentTask {
  return {
    ...task,
    result: productText(task.result || ''),
    draft: productText(task.draft || ''),
    error: productText(task.error || ''),
    events: (task.events || []).map((item) => ({
      ...item,
      title: productText(item.title),
      summary: productText(item.summary || ''),
    })),
    evidence: (task.evidence || []).map((item) => ({
      ...item,
      title: productText(item.title),
      source: productText(item.source),
      summary: productText(item.summary),
    })),
  };
}
const request = createRequest('/api/agent', () => {
  const token = readToken();
  return token ? `Bearer ${token}` : '';
}, 15000);
attachAuthRefresh(request);
interface Response<T> { code: number; message: string; data: T }
export const getAgentStatus = async () => (await request.get<Response<AgentStatus>>('/status')).data.data;
export const getAgentTasks = async () => (await request.get<Response<AgentTask[]>>('/tasks')).data.data;
export const getAgentTask = async (id: string, signal?: AbortSignal) => displayTask((await request.get<Response<AgentTask>>(`/tasks/${id}`, { signal })).data.data);
export const createAgentTask = async (prompt: string, deviceCode: string) =>
  (await request.post<Response<AgentTask>>('/tasks', { prompt, deviceCode })).data.data;
export const cancelAgentTask = async (id: string) => (await request.post<Response<AgentTask>>(`/tasks/${id}/cancel`)).data.data;
export const getConversations = async () => (await request.get<Response<AgentConversation[]>>('/conversations')).data.data;
export const createConversation = async (deviceCode: string) => (await request.post<Response<AgentConversation>>('/conversations', { deviceCode })).data.data;
export const getConversation = async (id: string, signal?: AbortSignal) =>
  { const data=(await request.get<Response<ConversationDetail>>(`/conversations/${id}`, { signal })).data.data; return { ...data,turns:data.turns.map(displayTask) }; };
export const sendConversationMessage = async (
  id: string,
  prompt: string,
  reasoningLevel: ReasoningLevel,
  deviceCode?: string,
  model?: string,
  alertId?: string,
  clientRequestId?: string,
) =>
  displayTask((await request.post<Response<AgentTask>>(`/conversations/${id}/messages`, {
    prompt,
    reasoningLevel,
    clientRequestId,
    ...(deviceCode !== undefined ? { deviceCode } : {}),
    ...(model ? { model } : {}),
    ...(alertId ? { alertId } : {}),
  })).data.data);
export const renameConversation = async (id: string, title: string) =>
  (await request.patch<Response<AgentConversation>>(`/conversations/${id}`, { title })).data.data;
export const deleteConversation = async (id: string) => (await request.delete<Response<{id:string}>>(`/conversations/${id}`)).data.data;
export const permanentlyDeleteConversation = async (id: string) =>
  (await request.delete<Response<{ id: string; permanentlyDeleted: boolean }>>(`/conversations/${id}/permanent`)).data.data;
export const getDeletedConversations = async () => (await request.get<Response<AgentConversation[]>>('/conversations/deleted')).data.data;
export const restoreConversation = async (id: string) => (await request.post<Response<AgentConversation>>(`/conversations/${id}/restore`)).data.data;
export const getConversationMemory = async (id: string, signal?: AbortSignal) => {
  const data=(await request.get<Response<ConversationMemory>>(`/conversations/${id}/memory`,{signal})).data.data;
  return { ...data,longTerm:{...data.longTerm,summary:productText(data.longTerm.summary || '')} };
};

export const resumeAgentTask = async (id:string) =>
  displayTask((await request.post<Response<AgentTask>>(`/tasks/${id}/resume`)).data.data);

export async function streamAgentTask(id:string, signal:AbortSignal, onEvent:(event:AgentStreamEvent)=>void, cursor={lastId:0}) {
  const startEpoch=sessionEpoch();
  await ensureFreshToken();
  if (signal.aborted || sessionEpoch() !== startEpoch) return;
  const controller=new AbortController();
  const stop=()=>controller.abort();
  let timer=window.setTimeout(stop,20000);
  signal.addEventListener('abort',stop,{once:true});
  try {
    const openStream = () => {
      const headers:Record<string,string>={};
      const current = readToken();
      if (current) headers.Authorization = `Bearer ${current}`;
      if(cursor.lastId) headers['Last-Event-ID']=String(cursor.lastId);
      return fetch(`/api/agent/tasks/${id}/stream?v=2`,{headers,signal:controller.signal});
    };
    let response=await openStream();
    if(response.status===401 && !signal.aborted && sessionEpoch()===startEpoch) {
      const refreshed=await refreshAccessToken({notifyOnExpire:true});
      if(refreshed==='ok' && !signal.aborted && sessionEpoch()===startEpoch) {
        response=await openStream();
      }
    }
    if(!response.ok) {
      const data=await response.json().catch(()=>({}));
      throw new AgentStreamError(data.message||'无法连接消息流，请稍后重试',response.status);
    }
    if(!response.body) throw new AgentStreamError('浏览器无法读取消息流',0);
    await readAgentStream(id,response.body,e=>{
      if(signal.aborted || sessionEpoch()!==startEpoch) return;
      onEvent(e.type==='snapshot'?{type:'snapshot',task:displayTask(e.task)}:{type:'draft',text:productText(e.text)});
    },cursor,()=>{window.clearTimeout(timer);timer=window.setTimeout(stop,20000)});
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort',stop);
  }
}
export function agentError(error: unknown) {
  return productText(isAxiosError(error) ? error.response?.data?.message || '无法连接智能分析服务，请稍后重试。' : error instanceof Error ? error.message : '请求失败，请重试。');
}
