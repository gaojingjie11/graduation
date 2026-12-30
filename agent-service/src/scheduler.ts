import {requestedWindow} from './evidence-policy.js';
import type {Device} from './industrial.js';
import {reasoningProfiles} from './reasoning.js';
import type {Actor, Task, TaskEvent} from './store.js';
import type {TaskRoute} from './task-routing.js';
import {proposalPolicy, rawUserQuestion, type ProposalAction, type ProposalPolicy} from './write-intent.js';

export {proposalPolicy, type ProposalAction, type ProposalPolicy} from './write-intent.js';

type Operation = ProposalAction;
type Purpose = 'classification'|'required_tool'|'investigation'|'answer'|'repair'|'fallback'|'shorten';
type Outcome = 'completed'|'invalid'|'failed'|'fallback'|'unavailable'|'cancelled'|'truncated'|'timeout'|'interrupted';
type DelegateResult = {title:string;refs:string[];status:'completed'|'partial'|'empty'};
type Budget = {models:number;tools:number;delegations:number;repairs:number};
type Observer = (event:Omit<TaskEvent,'id'|'at'>)=>void;

export interface ExecutionTrace {
  version:1;
  route:TaskRoute['kind'];
  semantic?:string;
  writeGate?:'allow'|'deny'|'fallback'|'preset';
  action?:Operation;
  deadline:number;
  limit:Budget;
  used:Budget;
  models:{actor:Actor;purpose:Purpose;status:Outcome|'running';durationMs?:number;tool?:string}[];
  delegations:{id:string;epoch?:number;actor:Actor;mode:'fixed'|'adaptive';status:DelegateResult['status']|'running'|'cancelled'|'failed'|'interrupted';refs:string[];durationMs?:number}[];
  reads:{key:string;id:string;reused:boolean}[];
}

const genericNoteTerms = new Set([
  '已经', '完成', '处理', '结果', '关闭', '工单', '备注', '现场', '进行', '通过',
  '问题', '情况', '记录', '说明', '故障', '检修', '维修', '正常', '确认', '恢复',
  '设备', '异常', '检查', '核查', '核对', '处理完', '完毕', '目前',
]);

function noteCoreTokens(text: string): string[] {
  const normalized = text.toLowerCase().replace(/[\s，,。；;：:、！？!?“”"'「」『』（）()【】\[\]-]+/gu, '');
  const tokens: string[] = [];
  for (const piece of normalized.match(/[a-z0-9]+|[\u4e00-\u9fff]{2,}/g) ?? []) {
    if (/^[\u4e00-\u9fff]+$/.test(piece)) {
      for (let i = 0; i < piece.length - 1; i++) {
        const bg = piece.slice(i, i + 2);
        if (!genericNoteTerms.has(bg)) tokens.push(bg);
      }
    } else if (piece.length >= 2) {
      tokens.push(piece);
    }
  }
  return [...new Set(tokens)];
}

// Allow light phrasing polish on a closure note while still rejecting fabricated
// repair actions, altered numbers or notes invented when the user gave no outcome.
function isGroundedClosureNote(question: string, note: string): boolean {
  const cleanNote = note.trim();
  if (cleanNote.length < 2) return false;
  const compactQuestion = question.toLowerCase().replace(/[\s，,。；;：:、！？!?“”"'「」『』（）()【】\[\]-]+/gu, '');
  const compactNote = cleanNote.toLowerCase().replace(/[\s，,。；;：:、！？!?“”"'「」『』（）()【】\[\]-]+/gu, '');
  if (compactNote && compactQuestion.includes(compactNote)) return true;
  const questionNoOrderId = question.replace(/WO-[A-Z0-9_-]+/ig, ' ');
  const noteDigits = cleanNote.replace(/WO-[A-Z0-9_-]+/ig, ' ').match(/\d+(?:\.\d+)?/g) ?? [];
  if (noteDigits.some(num => !questionNoOrderId.includes(num))) return false;
  const tokens = noteCoreTokens(cleanNote);
  if (!tokens.length) return false;
  const hits = tokens.filter(token => compactQuestion.includes(token)).length;
  return hits >= 1 && hits * 2 >= tokens.length;
}

// Hard entity bindings stay strictly locked in code; free-text closure notes
// allow light formatting polish while staying grounded in the user's words.
export function matchesProposal(task:Task, policy:ProposalPolicy | undefined, action?:string, payload?:Record<string,unknown>) {
  if (!policy || action!==policy.action || !payload || (policy.device && payload.deviceCode!==policy.device)) return false;
  const question=rawUserQuestion(task);
  if (action==='approve_access_request') {
    const id=question.match(/\d+/)?.[0];
    const approve=/同意|批准/.test(question);
    const reject=/驳回|拒绝/.test(question);
    return approve!==reject && payload.requestId===id && payload.decision===(approve?'approved':'rejected');
  }
  if (action==='update_workorder') {
    const ids=question.match(/WO-[A-Z0-9_-]+/ig);
    if (ids?.length!==1 || payload.workorderId!==ids[0]) return false;
    if (/关闭|完成|结单/.test(question)) {
      return payload.status==='closed' && typeof payload.note==='string' && isGroundedClosureNote(question, payload.note);
    }
    return payload.status==='in_progress';
  }
  if (action==='create_workorder' && payload.alertId!==undefined) {
    return payload.alertId===task.alertId || (typeof payload.alertId==='string' && question.split(/[^A-Za-z0-9_-]/).includes(payload.alertId));
  }
  return true;
}

export class TaskScheduler {
  readonly trace:ExecutionTrace;
  readonly deadline:number;
  private readonly epoch?:number;
  proposal:ProposalPolicy | undefined;
  constructor(task:Task, route:TaskRoute['kind'], deadline:number, private readonly signal:AbortSignal, resume?:Task) {
    this.epoch=task.leaseEpoch;
    const previous=resume?.execution;
    this.deadline=Math.min(previous?.deadline ?? deadline,deadline);
    this.proposal=resume ? undefined : proposalPolicy(task);
    const profile=reasoningProfiles[task.reasoningLevel ?? 'medium'];
    const used=previous?.used ?? {models:0,tools:0,delegations:0,repairs:0};
    const limit:Budget={models:profile.requests,tools:profile.toolCalls,delegations:8,repairs:1};
    if (previous) for (const key of Object.keys(limit) as (keyof Budget)[]) limit[key]=Math.min(limit[key],previous.limit[key]);
    this.trace=task.execution={
      version:1,route,deadline:this.deadline,action:this.proposal?.action,limit,
      used:{...used,models:Math.max(used.models,task.modelRequests?.total??0)},
      models:(previous?.models??[]).map(m=>({...m,status:m.status==='running'?'interrupted':m.status})),
      // Receipt IDs are local to one run. Retain costs and outcomes across attempts.
      delegations:(previous?.delegations??[]).map(d=>({...d,refs:[],status:d.status==='running'?'interrupted':d.status})),
      reads:[],
    };
  }
  setProposal(policy:ProposalPolicy | undefined, gate:'allow'|'deny'|'fallback'|'preset') {
    this.proposal=policy;
    this.trace.action=policy?.action;
    this.trace.writeGate=gate;
  }
  get remainingRequests(){return this.trace.limit.models-this.trace.used.models}
  get toolsAvailable(){return this.trace.used.tools<this.trace.limit.tools}
  get canDelegate(){return this.trace.used.delegations<this.trace.limit.delegations}
  checkTime(){
    this.signal.throwIfAborted();
    if(Date.now()>=this.deadline) throw new Error('任务已到执行时限');
  }
  tool(){
    this.checkTime();
    if(!this.toolsAvailable) throw new Error('达到工具调用上限');
    this.trace.used.tools++;
  }
  claimRepair(){
    if(this.trace.used.repairs>=this.trace.limit.repairs || this.remainingRequests<=0) return false;
    this.trace.used.repairs++;
    return true;
  }
  model(actor:Actor,purpose:Purpose){
    this.checkTime();
    // A worker can never consume the coordinator's final synthesis slot.
    if(this.remainingRequests <= (actor==='coordinator'?0:1)) throw new Error('达到模型请求次数上限');
    this.trace.used.models++;
    const start=Date.now();
    const row:ExecutionTrace['models'][number]={actor,purpose,status:'running'};
    this.trace.models.push(row);
    return {
      forced(tool:string){
        row.tool=tool;
        if(row.purpose==='answer') row.purpose='required_tool';
      },
      finish(status:Outcome){
        if(row.status!=='running') return;
        row.status=status;
        row.durationMs=Date.now()-start;
      },
    };
  }

  async delegate<T>(actor:Exclude<Actor,'coordinator'>,mode:'fixed'|'adaptive',title:string,emit:Observer,
    work:(stepId:string)=>Promise<T>,result:(value:T)=>DelegateResult,summary?:string){
    this.checkTime();
    if(!this.canDelegate) throw new Error('本轮达到专业委派上限');
    const id='D'+(++this.trace.used.delegations);
    const row:ExecutionTrace['delegations'][number]={id,epoch:this.epoch,actor,mode,status:'running',refs:[]};
    this.trace.delegations.push(row);
    const start=Date.now();
    emit({actor,type:'delegate_start',stepId:id,title,summary});
    let end:DelegateResult|undefined;
    try {
      const value=await work(id);
      this.checkTime();
      end=result(value);
      row.status=end.status;
      row.refs=end.refs;
      return value;
    } finally {
      if(!end) row.status=this.signal.aborted?'cancelled':'failed';
      row.durationMs=Date.now()-start;
      emit({actor,type:'delegate_end',stepId:id,title:end?.title ?? (this.signal.aborted?'委派已停止':'委派未完成'),
        summary:end?.refs.join('、') || (end?'没有可用证据':undefined),durationMs:row.durationMs});
    }
  }
}

// Persist immutable snapshots in request order. A failed periodic save should
// not prevent the next durable save from running.
export function serializedCheckpoints(write:(snapshot:Task)=>Promise<void>){
  let tail=Promise.resolve();
  return {
    write(task:Task) {
      const snapshot=structuredClone(task);
      const next=tail.then(()=>write(snapshot));
      tail=next.catch(()=>{});
      return next;
    },
    drain:()=>tail,
  };
}

function historyKey(task:Task, name:string, args:Record<string,unknown>) {
  if (name!=='query_metric_history' || typeof args.from!=='string' || typeof args.to!=='string' ||
      typeof args.deviceCode!=='string' || typeof args.metric!=='string' ||
      Object.keys(args).some(key=>!['deviceCode','metric','from','to'].includes(key)) ||
      !/\d{4}-\d\d-\d\d/.test(task.prompt) || /现在|实时|最新|末次|最近|今天|昨天|昨日|重新查/.test(task.prompt)) return;
  const window=requestedWindow(task,'');
  if(!window || window.start!==Date.parse(args.from) || window.end!==Date.parse(args.to) ||
    window.end<=window.start || window.end>Date.now()) return;
  return JSON.stringify([args.deviceCode,args.metric,window.start,window.end]);
}

export function rememberHistory(task:Task,name:string,args:Record<string,unknown>,value:Record<string,unknown>,reused=false){
  const key=historyKey(task,name,args);
  if(key && value.kind==='history' && !value.redacted && typeof value.evidenceId==='string') {
    task.execution?.reads.push({key,id:value.evidenceId,reused});
  }
}

export function reusableHistory(task:Task,prior:Task,name:string,args:Record<string,unknown>,devices:Device[]){
  if(!task.resumeOnly || prior.owner!==task.owner || prior.conversationId!==task.conversationId ||
    prior.id!==task.id || prior.prompt!==task.prompt || prior.deviceCode!==task.deviceCode ||
    prior.benchmarkScheme!==task.benchmarkScheme || !prior.execution || prior.execution.deadline<=Date.now()) return;
  const key=historyKey(task,name,args);
  if(!key) return;
  const device=devices.find(item=>item.code===args.deviceCode);
  if(!device?.permissions?.includes('telemetry.read') || !device.permissions.includes('analysis.use')) return;
  const spec=device.metrics.find(m=>m.key===args.metric);
  if(!spec) return;
  const id=prior.execution.reads.find(read=>read.key===key)?.id;
  const evidence=prior.evidence.find(item=>item.id===id && item.tool===name && item.actor==='data');
  const data=evidence?.data as Record<string,unknown>|undefined;
  const coverage=data?.coverage as {requestedFrom:string;requestedTo:string}|undefined;
  if(!data || data.kind!=='history' || data.redacted || data.deviceCode!==args.deviceCode || data.metric!==spec.key ||
      data.unit!==spec.unit || !coverage || Date.parse(coverage.requestedFrom)!==Date.parse(String(args.from)) ||
      Date.parse(coverage.requestedTo)!==Date.parse(String(args.to)) || !Number(data.sampleCount)) return;
  const {evidenceId,...payload}=data;
  return structuredClone(payload);
}
