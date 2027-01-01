import {deviceMentions} from './evidence-policy.js';
import type {Task} from './store.js';
import type {Device} from './industrial.js';
import type {KnowledgeChunk,ManualFit} from './knowledge.js';
import {semanticWindow} from './semantic-routing.js';
import type {FeedOutcome} from './feed-reads.js';

export type MetricReview={
  kind:'metric_review';devices:string[];metric:string;period:string;manual:boolean;follow?:true;
};
const metricKeys:Record<string,string>={转速:'rpm',风机转速:'rpm',炉温:'temperature',温度:'temperature',电流:'current',压力:'pressure'};
const date=String.raw`今天|今日|昨日|昨天|前天|最近24小时|近24小时|\d{4}-\d\d-\d\d`;
const pair=new RegExp('^(?:请|帮我)?(?:对比|比较)(?:一下)?@(和|与|、)@的?('+date+')的?(风机转速|转速|炉温|温度|电流|压力)[,，]?(?:并|再|同时|然后)(?:分别)?(?:给出|列出|看看|说说)?(?:各自|两台设备|各自的)?的?(?:手册|规程|点检手册)的?第一步$','u');
const nextWindow=new RegExp('^(?:那|换成|再看|改看)?('+date+')呢?$','u');

export function planMetricReview(task:Task,source?:Task):MetricReview|undefined {
  if (task.benchmarkScheme || task.resumeOnly || task.alertId || task.prompt.length>150) return;
  const q=task.prompt.replace(/\s/gu,'').replace(/[。？?！!]+$/u,'');
  const next=nextWindow.exec(q);
  if (next && source?.execution?.route==='metric_review' && source.outcome==='complete') {
    const reads=source.execution.deliveries?.filter(t=>t.goal==='history') ?? [];
    const metric=reads[0]?.metric;
    if (reads.length!==2 || !metric || !reads.every(r=>r.metric===metric && r.deviceCode && r.state==='verified' &&
        source.evidence.some(e=>e.id===r.ref && e.actor==='data' && e.tool==='query_metric_history' &&
          (e.data as Sample)?.deviceCode===r.deviceCode && (e.data as Sample)?.metric===metric))) return;
    const devices=reads.map(r=>r.deviceCode!);
    if (devices[0]!==devices[1]) return {kind:'metric_review',devices,metric,period:next[1],manual:false,follow:true};
    return;
  }
  const names=deviceMentions(q);
  if (names.length!==2 || names[0].code===names[1].code || q.includes('@')) return;
  const [a,b]=names;
  const match=pair.exec(q.slice(0,a.start)+'@'+q.slice(a.end,b.start)+'@'+q.slice(b.end));
  if (match) return {kind:'metric_review',devices:[a.code,b.code],metric:metricKeys[match[3]],period:match[2],manual:true};
}

type Window={from:string;to:string};
type Sample={deviceCode:string;metric:string;kind:string;evidenceId:string;unit:string;to:string;lastValue:number;
  minimum:number;maximum:number;coverage?:{requestedFrom:string;requestedTo:string}};
type Guide={evidenceId:string;chunks:KnowledgeChunk[];applicability?:ManualFit[]};
type Section={text:string;outcome:FeedOutcome};
type Tools={
  sample(device:Device,metric:string,window:Window):Promise<unknown>;
  guide(code:string):Promise<unknown>;
  verify():Promise<void>;signal:AbortSignal;
};
const timestamp=(iso:string)=>new Date(Date.parse(iso)+8*3600000).toISOString().slice(0,16).replace('T',' ');
const clean=(s:string)=>s.replace(/[\r\n<>\[\]*_\x60]/gu,' ').trim();

export function manualSection(code:string,manual?:Guide,metric?:string):Section {
  const fit=manual?.applicability?.find(f=>f.deviceCode===code);
  const chapters=manual?.chunks.filter(c=>fit?.deviceChapterIds?.includes(c.id) && fit.chapterIds.includes(c.id)) ?? [];
  const term=metric && ({rpm:'转速',temperature:'温度',current:'电流',pressure:'压力'} as Record<string,string>)[metric];
  const chapter=metric ? term && chapters.find(c=>c.title.includes(term)) :
    chapters.find(c=>/点检/u.test(c.title)) ?? chapters[0];
  const ref=manual?.evidenceId?' ['+manual.evidenceId+']':'';
  if (!fit || !chapter || fit.status==='未找到适用章节' || !ref) {
    return {text:code+' 未取得适用的手册章节'+ref+'。',outcome:'partial'};
  }
  const sentence=clean(chapter.content).match(/^[^。！？]{1,140}[。！？]/u)?.[0];
  if (!sentence) return {text:code+' 未能核实手册第一步'+ref+'。',outcome:'partial'};
  const note=fit.status==='仅供参考'?'（仅供参考）':'';
  return {text:code+' · '+clean(chapter.title)+note+ref+' '+sentence,outcome:'complete'};
}

// Verify each device separately. Never rank asynchronous last readings or
// use a reference chapter as evidence of an observed equipment fault.
export async function readMetricReview(plan:MetricReview,catalog:{devices:Device[];end:string},tools:Tools) {
  const end=Date.parse(catalog.end);
  const window=/24小时/u.test(plan.period) && Number.isFinite(end)
    ? {from:new Date(end-86400000).toISOString(),to:catalog.end}
    : semanticWindow(plan.period,end,Date.now());
  if (!window) return {text:'请核对采样日期。',outcome:'clarification' as const,sections:[]};
  const sections:Section[]=[],samples:Sample[]=[];
  const {metric}=plan;
  for (const code of plan.devices) {
    tools.signal.throwIfAborted();
    const device=catalog.devices.find(d=>d.code===code);
    const spec=device?.metrics.find(m=>m.key===metric);
    if (!device?.permissions?.includes('telemetry.read')) {
      sections.push({text:code+' 无采样读取权限。',outcome:'denied'});
    } else if (!spec) {
      sections.push({text:code+' 未提供该指标。',outcome:'partial'});
    } else {
      const data=await tools.sample(device,metric,window) as Sample|undefined;
      if (!data?.evidenceId || data.deviceCode!==code || data.metric!==metric ||
          data.coverage?.requestedFrom!==window.from || data.coverage?.requestedTo!==window.to) {
        sections.push({text:code+' 未能核实该时段的采样。',outcome:'partial'});
      } else if (data.kind==='no_samples') {
        sections.push({text:code+' 该时段无有效采样 ['+data.evidenceId+']。',outcome:'partial'});
      } else if (data.kind!=='history' || ![data.minimum,data.maximum,data.lastValue].every(Number.isFinite) ||
          data.unit!==spec.unit || !(Date.parse(data.to)>=Date.parse(window.from) && Date.parse(data.to)<=Date.parse(window.to))) {
        sections.push({text:code+' 无可核实的数值读数。',outcome:'partial'});
      } else {
        samples.push(data);
        sections.push({text:code+' · '+spec.name+' '+data.minimum+'–'+data.maximum+' '+data.unit+
          '，末次 '+timestamp(data.to)+' 为 '+data.lastValue+' '+data.unit+' ['+data.evidenceId+']。',outcome:'complete'});
      }
    }
    await tools.verify();
  }
  if (plan.manual) for (const code of plan.devices) {
    tools.signal.throwIfAborted();
    const device=catalog.devices.find(d=>d.code===code);
    const allowed=device?.permissions?.some(p=>['knowledge.read','knowledge.l2','knowledge.l3'].includes(p));
    sections.push(allowed ? manualSection(code,await tools.guide(code) as Guide|undefined)
      : {text:code+' 无规程查阅权限。',outcome:'denied'});
    await tools.verify();
  }
  tools.signal.throwIfAborted();
  const [a,b]=samples;
  const aligned=b && a.unit===b.unit && Date.parse(a.to)===Date.parse(b.to);
  const conclusion=!b?'缺少可比读数。':!aligned?'两台设备的末次时间或单位不同，无法直接比较。':
    a.lastValue===b.lastValue?'两台设备末次读数相同。':
    (a.lastValue>b.lastValue?a:b).deviceCode+' 的末次读数较高。';
  const text=plan.period+'（UTC+8）'+conclusion+'\n\n'+sections.map(s=>s.text).join('\n\n');
  const outcome:FeedOutcome=sections.every(s=>s.outcome==='denied')?'denied':
    aligned && sections.every(s=>s.outcome==='complete')?'complete':'partial';
  return {text,outcome,sections,window};
}
