import type {BusinessPlan,BusinessStep,RecordType} from './business-plan.js';
import type {RecordReceipt} from './business-context.js';
import {accessRequestsSummary,orderDetailSummary,recentRecordsSummary,workorderStatus} from './quick-lookup.js';
import {TaskAccessError} from './task-access.js';
import {HttpError} from './industrial.js';
import type {FeedOutcome} from './feed-reads.js';

const names={alarms:'告警',workorders:'工单',notices:'通报',access_requests:'协查申请'};
const plain=(v:unknown,n:number)=>typeof v==='string'?v.replace(/[\r\n<>[\]*_\x60]/gu,' ').trim().slice(0,n):'';
export function recordPageText(text:string,data:Pick<RecordReceipt,'view'|'changed'|'recordType'>) {
  const {view,recordType}=data;
  if (!view || (!view.offset && view.ids.length===1 && !view.more)) return text;
  let position=view.offset;
  const count=recordType==='workorders'?'张':'条';
  const heading=view.offset ? text.replace(/(?:仅展示)?最近 (\d+) 条可见/u,'本页 $1 条可见') : text;
  const numbered=heading.replace(/^- /gmu,()=>'- 第 '+(++position)+' '+count+' · ');
  return (data.changed?'列表已更新，从第一页重新显示。\n\n':'')+numbered+
    (view.more && view.limit>1 ? '\n\n回复“下一页”继续。':'');
}

type Section={text:string;outcome:FeedOutcome};
function render(step:BusinessStep,data:RecordReceipt,limit:number,compact:boolean,detailed:boolean):Section {
  const {kind,recordId,deviceCode,requests}=step;
  const ref=' ['+data.evidenceId+']';
  if (kind==='alarms'||data.recordType!==kind || deviceCode!==data.deviceCode || !data.evidenceId) {
    throw new Error('业务记录的查询范围不匹配');
  }
  if (data.availability==='denied') return {outcome:'denied',text:'当前账号无权查看'+(deviceCode?' '+deviceCode+' 的':'')+names[kind]+ref+'。'};
  const rows=data.records;
  if (!Array.isArray(rows) || rows.some(r=>!r || (deviceCode && r.deviceCode!==deviceCode))) throw new Error('记录不完整');
  if (recordId && (rows.length!==1||rows[0].id!==recordId)) {
    return {outcome:'clarification',text:'当前可见范围内未找到唯一匹配的'+names[kind]+'，请刷新列表后重新选择'+ref+'。'};
  }
  if (compact && rows.length && !recordId && !step.page) {
    const row=rows[0];
    const id=plain(row.id,64);
    const position=data.view?'第 1 '+(kind==='workorders'?'张':'条')+' · ':'';
    if (kind==='workorders' && id) {
      const text=(deviceCode??plain(row.deviceCode,16))+' 最近工单 · '+position+id+' · '+
        (workorderStatus[String(row.status)]??'状态待核对')+' · '+plain(row.title,30)+ref;
      return {text,outcome:'complete'};
    }
    if (kind==='notices') return {text:'最近通报 · '+position+plain(row.title,40)+ref,outcome:'complete'};
  }
  let text:string;
  if (kind==='access_requests') {
    text=requests==='mine' && !rows.length ? '近期可见记录中未找到你提交的协查申请'+ref+'。'
      : accessRequestsSummary(rows,data.evidenceId,requests==='pending'||requests==='review',limit);
  } else if (recordId && kind==='workorders') {
    const row=rows[0];
    if (!detailed && typeof row.completionNote==='string' && row.completionNote.length>120) {
      text=orderDetailSummary({...row,completionNote:row.completionNote.slice(0,100)+'…（可查看完整处理记录）'},data.evidenceId);
    } else text=orderDetailSummary(row,data.evidenceId);
  } else if (recordId) {
    const row=rows[0];
    const content=plain(row.content,1200);
    text='**'+(plain(row.title,100)||'班次通报')+'**'+ref+'\n\n'+(content||'该通报没有可见正文。');
  } else {
    text=recentRecordsSummary(kind,rows,data.evidenceId,deviceCode,limit);
  }
  return {outcome:'complete',text:recordId?text:recordPageText(text,data)};
}

interface Reads {
  alarms(deviceCode?:string):Promise<Section>;
  records(kind:RecordType,deviceCode?:string):Promise<RecordReceipt>;
  canReview:boolean;detailed?:boolean;brief?:boolean;
  signal:AbortSignal;
  verify():Promise<void>;
  progress(text:string):Promise<void>;
}

// Each independent step owns its target. A failed device lookup can never
// substitute a global list, and one denial cannot suppress the other results.
export async function readBusiness(plan:BusinessPlan,tools:Reads) {
  const sections:Section[]=[];
  for (const step of plan.steps) {
    tools.signal.throwIfAborted();
    const {kind,deviceCode}=step;
    let section:Section;
    try {
      if (kind==='alarms') section=await tools.alarms(deviceCode);
      else if (step.requests==='review' && !tools.canReview) {
        section={outcome:'denied',text:'当前账号没有协查审批权限。'};
      } else {
        const data=await tools.records(kind,deviceCode);
        section=render(step,data,step.page?.limit ?? (plan.steps.length>1?1:3),(plan.steps.length>=3 || !!tools.brief) && !tools.detailed,!!tools.detailed);
      }
    } catch(error) {
      tools.signal.throwIfAborted();
      if (error instanceof TaskAccessError) throw error;
      const denied=error instanceof HttpError && error.status===403;
      section={outcome:denied?'denied':'partial',
        text:(denied?'当前账号无权查看':'暂时无法读取')+(deviceCode?' '+deviceCode+' 的':'')+names[kind]+'。'};
    }
    await tools.verify();
    tools.signal.throwIfAborted();
    sections.push(section);
    if (sections.length<plan.steps.length) await tools.progress(sections.map(s=>s.text).join('\n\n'));
  }
  const first=sections[0].outcome;
  const outcome=sections.every(s=>s.outcome===first)?first:'partial';
  return {text:sections.map(s=>s.text).join('\n\n'),outcome,sections};
}
