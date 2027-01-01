import type {Branch,ConditionalRead} from './conditional-read.js';
import type { TurnGoal, Delivery } from './turn-delivery.js';
import {requestedWindow} from './evidence-policy.js';
import type {Device} from './industrial.js';
import {reasoningProfiles} from './reasoning.js';
import type {Actor, Task, TaskEvent} from './store.js';
import type {TaskRoute} from './task-routing.js';
import type { ProposalAction, ProposalPolicy } from './write-intent.js';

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
  goals?:TurnGoal[];
  missingGoals?:TurnGoal[];
  deliveries?:Delivery[];
  queryStopped?:true;
  querySteps?:import('./record-query.js').QueryStep[];
  businessSteps?:import('./business-plan.js').BusinessStep[];
  composition?:{source:'unavailable'|'latest'|'records'|'switch'|'linked'|'clarify';turn?:number;attempts:number};
  spoken?:'verified'|'uncertain';
  processPlan?:Omit<import('./process-plan.js').ProcessPlan,'kind'|'follow'|'selectedId'>;
  processReview?:import('./process-reader.js').ProcessTrace;
  period?:Omit<import('./period-plan.js').PeriodPlan,'kind'|'follow'|'selectedId'>;
  periodReview?:import('./period-reader.js').ReviewTrace;
  condition?:Pick<ConditionalRead,'filter'|'orders'|'manual'>;
  branches?:Branch[];
  readPlan?:import('./read-planner.js').ReadTrace;
  answerReview?:import('./answer-review.js').AnswerReview;
  writeGate?:'allow'|'deny'|'fallback'|'preset';
  action?:Operation;
  deadline:number;
  limit:Budget;
  used:Budget;
  models:{actor:Actor;purpose:Purpose;status:Outcome|'running';durationMs?:number;tool?:string}[];
  delegations:{id:string;epoch?:number;actor:Actor;mode:'fixed'|'adaptive';status:DelegateResult['status']|'running'|'cancelled'|'failed'|'interrupted';refs:string[];durationMs?:number}[];
  reads:{key:string;id:string;reused:boolean}[];
}

// Keep the entire result, including polarity, units, signs and component numbers.
// Only tolerate formatting and equivalent completed-aspect phrasing.
function normalizedClosureNote(note: string) {
  return note.trim().replace(/[。！!]+$/u, '')
    .replace(/^[“「『"]([^”」』"]+)[”」』"]$/u,'$1')
    .replace(/(?<![A-Za-z0-9])\s+|\s+(?![A-Za-z0-9])/gu,'')
    .replace(/^已经/u,'已')
    .replace(/^(?:已)?(更换|清理|检查|维修|复位|修复|调整|校准|紧固)了/u,'已$1');
}

export function matchesProposal(task:Task, policy:ProposalPolicy | undefined, action?:string, payload?:Record<string,unknown>) {
  if (!policy || action!==policy.action || !payload || (policy.device && payload.deviceCode!==policy.device)) return false;
  if (policy.action==='approve_access_request') {
    return payload.requestId===policy.requestId && payload.decision===policy.decision;
  }
  if (policy.action==='update_workorder') {
    if (payload.workorderId!==policy.workorderId || payload.status!==policy.status) return false;
    if (policy.status==='in_progress') return payload.note===undefined;
    return !!policy.note && typeof payload.note==='string' &&
      normalizedClosureNote(policy.note)===normalizedClosureNote(payload.note);
  }
  if (policy.action==='publish_notice' && policy.content) {
    return payload.content===policy.content && !payload.groupId && payload.deviceCode===policy.device;
  }
  if (policy.action==='create_workorder') {
    if (policy.priority && payload.priority!==policy.priority) return false;
    if (policy.summary && policy.summary!==payload.summary) return false;
    if (policy.alertId && task.alertId && policy.alertId!==task.alertId) return false;
    return payload.alertId === (policy.alertId ?? task.alertId ?? undefined);
  }
  return true;
}

export class TaskScheduler {
  readonly trace:ExecutionTrace;
  readonly deadline:number;
  private readonly epoch?:number;
  private readonly readOnly:boolean;
  private granted?:ProposalPolicy;
  get proposal(){return this.granted}
  constructor(task:Task, route:TaskRoute['kind'], deadline:number, private readonly signal:AbortSignal, resume?:Task,
      plan?:{readOnly:boolean;action?:ProposalAction}) {
    this.epoch=task.leaseEpoch;
    const previous=resume?.execution;
    this.deadline=Math.min(previous?.deadline ?? deadline,deadline);
    // Mark potential writes for checkpoint recovery, but give no tool a
    // capability until the current turn explicitly passes the write gate.
    this.readOnly=Boolean(resume || task.resumeOnly || task.benchmarkScheme || plan?.readOnly);
    const profile=reasoningProfiles[task.reasoningLevel ?? 'medium'];
    const used=previous?.used ?? {models:0,tools:0,delegations:0,repairs:0};
    const limit:Budget={models:profile.requests,tools:profile.toolCalls,delegations:8,repairs:1};
    if (previous) for (const key of Object.keys(limit) as (keyof Budget)[]) limit[key]=Math.min(limit[key],previous.limit[key]);
    this.trace=task.execution={
      version:1,route,deadline:this.deadline,action:this.readOnly ? undefined : plan?.action,limit,
      used:{...used,models:Math.max(used.models,task.modelRequests?.total??0)},
      models:(previous?.models??[]).map(m=>({...m,status:m.status==='running'?'interrupted':m.status})),
      // Receipt IDs are local to one run. Retain costs and outcomes across attempts.
      delegations:(previous?.delegations??[]).map(d=>({...d,refs:[],status:d.status==='running'?'interrupted':d.status})),
      reads:[],
    };
  }
  setProposal(policy:ProposalPolicy | undefined, gate:'allow'|'deny'|'fallback'|'preset') {
    this.granted=this.readOnly || gate==='deny' ? undefined : policy;
    this.trace.action=this.granted?.action;
    this.trace.writeGate=this.readOnly ? 'deny' : gate;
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
