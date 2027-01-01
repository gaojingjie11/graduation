import {renderQuery} from './query-reader.js';
import type {Task,Evidence} from './store.js';
import type {Delivery} from './turn-delivery.js';
import type {FeedOutcome} from './feed-reads.js';

type Section={text:string;outcome:FeedOutcome};
type Issue='omitted'|'citation'|'scope'|'record'|'sample'|'manual'|'denial';
export type AnswerReview={checked:number;flags:{index:number;issue:Issue}[]};
const labels={workorders:'工单',alarms:'告警',access_requests:'协查申请',notices:'通报',history:'采样',knowledge:'手册',proposal:'提案'};
const orders=(s:string):string[]=>s.match(/\bWO-[A-Z0-9_-]{1,61}\b/gu) ?? [];
const citations=(s:string)=>Array.from(s.matchAll(/\[((?:H\d+)?E\d+)\]/gu),m=>m[1]);

type Facts={
  deviceCode?:string;metric?:string;
  records?:{id:string}[];lastValue?:number;average?:number;unit?:string;chunks?:{id:string;title:string}[];
  applicability?:{deviceCode:string;deviceChapterIds?:string[]}[];
};
function issueFor(part:Section|undefined,d:Delivery,answer:string,records:Evidence[]):Issue|undefined {
  if (!part?.text.trim() || !answer.includes(part.text)) return 'omitted';
  const text=part.text;
  if (d.state==='denied') return /权限|无权|未授权/u.test(text)?undefined:'denial';
  if (d.state!=='verified') return part.outcome==='complete'?'citation':undefined;
  const rec=records.find(e=>e.id===d.ref);
  if (!rec || !citations(text).includes(rec.id) || citations(text).some(id=>id!==rec.id)) return 'citation';
  if (d.query) {
    try {return renderQuery(d.query,rec.data as Record<string,unknown>)===text?undefined:'record';}
    catch {return 'record';}
  }
  const facts=rec.data as Facts;
  if (d.statistic==='series') {
    if (facts.deviceCode!==d.deviceCode || facts.metric!==d.metric || !facts.unit ||
        !answer.split('\n').some(line=>line.startsWith(d.deviceCode+' ') && line.split('（'+facts.unit+'） ')[1]?.split('。')[0].split(' → ')[d.position??-1]===text)) return 'scope';
    if (!Number.isFinite(facts.average) || text!==facts.average+' ['+d.ref+']') return 'sample';
    return;
  }
  if (d.deviceCode && !text.includes(d.deviceCode)) return 'scope';
  if (d.goal==='workorders') {
    const ids=orders(text);
    if (ids.some(id=>!facts.records?.some(row=>row.id===id)) ||
        (d.recordId && !ids.includes(d.recordId)) ||
        (facts.records?.length && !ids.includes(facts.records[0].id))) return 'record';
  }
  if (d.goal==='access_requests' && d.recordId && !text.includes(d.recordId)) return 'record';
  if (d.statistic==='average' && (typeof facts.average!=='number' || !text.includes('均值 '+facts.average+' '+facts.unit))) return 'sample';
  if (!d.statistic && d.goal==='history' && typeof facts.lastValue==='number' &&
      !text.includes('为 '+facts.lastValue+' '+facts.unit)) return 'sample';
  if (d.goal==='knowledge') {
    const fit=facts.applicability?.find(f=>f.deviceCode===d.deviceCode);
    if (!facts.chunks?.some(c=>fit?.deviceChapterIds?.includes(c.id) && c.title && text.includes(c.title))) return 'manual';
  }
}

// The structured paths have one section per delivery. Never let a citation in
// a different device's paragraph compensate for an omitted or invalid answer.
export function reviewSections(task:Task,deliveries:Delivery[],parts:Section[],answer:string) {
  const flags:AnswerReview['flags']=[];
  const safe=deliveries.map((d,index)=>{
    const part=parts[index];
    const issue=issueFor(part,d,answer,task.evidence);
    if (!issue) return part.text;
    flags.push({index,issue});
    return (d.deviceCode?d.deviceCode+' ':'')+labels[d.goal]+'的回答未通过核对，请重新查询。';
  });
  // A comparative conclusion depends on both values. Discard it on failure.
  const text=flags.length && deliveries.some(d=>d.statistic==='series')?'部分时段的采样引用未通过核验，暂不提供联动分析，请重新查询。':flags.length?safe.join('\n\n'):answer;
  return {text,review:{checked:deliveries.length,flags}};
}

// Apply to generated answers before the existing bounded repair attempt.
// Long-form reports, quoted history and detailed requests have separate budgets.
export function generatedIssues(task:Task,answer:string,records:Evidence[]) {
  const issues:string[]=[];
  const question=(task.prompt??'').split('【工况',1)[0];
  const brief=/一句话|两句话|再短点|简短|只说结论|只要结论|简单说/u.test(question);
  const detailed=/详细|展开|逐条|完整|明细|全部列出|报告|长文|逐项|每一条|写一|润色|翻译|改写/u.test(question);
  const limit=brief?160:records.length>2 || /原因|排查|分析|复盘|比较|对比|诊断|建议|步骤/u.test(question)?620:350;
  if (!detailed && answer.length>limit) issues.push('请压缩到'+limit+'字符以内，保留各项结论、限制和证据编号');
  const paragraphs=answer.split(/\n+/u).map(t=>t.replace(/\s+/gu,'')).filter(t=>t.length>28);
  if (new Set(paragraphs).size!==paragraphs.length) issues.push('相同段落只保留一次');
  const referenced=new Set(citations(answer));
  const receipts=records.filter(e=>referenced.has(e.id));
  const samples=receipts.filter(e=>e.tool==='query_metric_history').map(e=>e.data as {kind?:string;to?:string;sampleMinutes?:number});
  if (samples.length && answer.split(/[。！？\n]/u).some(line=>
      /(?:当前|现在|目前|实时|此刻).{0,8}(?:仍|依然|还在|处于|已经|已恢复|正常|超限|越限)|^仍在(?:超限|越限)/u.test(line) &&
      !/无法|不能|不代表|未知|不确定|未核实|不足|尚不|是否/u.test(line)) &&
      samples.some(r=>r?.kind==='history' && (!Number.isFinite(Date.parse(r.to??'')) ||
        Date.now()-Date.parse(r.to!)>2*(r.sampleMinutes||5)*60000))) {
    issues.push('采样已过期，当前状态未知。请只说明末点时间、读数和是否越限');
  }
  if (samples.length===1) {
    const sample=samples[0] as {series?:{value:number;gapBefore?:boolean}[];sampleCount?:number};
    const series=sample?.series;
    for (const sentence of answer.split(/[。！？\n]/u)) {
      const claim=/(?:持续|连续|单调|一直|逐点)(下降|下行|走低|上升|升高|走高)/u.exec(sentence);
      if (!claim || /未|无法|不|不能|并非|不足|没有/u.test(sentence.slice(0,claim.index))) continue;
      const sign=/上升|升高|走高/u.test(claim[1])?1:-1;
      if (!Array.isArray(series) || series.length<2 || series.length!==sample.sampleCount ||
          !series.every((p,i)=>!p.gapBefore && (!i || sign*(p.value-series[i-1].value)>0))) {
        issues.push('首末差值不能证明连续升降。请描述首末读数和整体变化，省略未经核实的连续趋势');
        break;
      }
    }
  }
  const ids=receipts.flatMap(e=>{
    const data=e.data as {records?:{id:string}[];alerts?:{workorderId?:string}[];payload?:{workorderId?:string}}|undefined;
    return [...(Array.isArray(data?.records)?data.records:[]).map(r=>r.id),
      ...(Array.isArray(data?.alerts)?data.alerts:[]).map(a=>a.workorderId),data?.payload?.workorderId];
  });
  if (orders(answer).some(id=>!ids.includes(id) && !orders(question).includes(id))) {
    issues.push('工单编号没有对应的已引用记录，请核对编号或删除推测');
  }
  if (receipts.some(e=>e.tool==='compare_metrics'||e.tool==='query_metric_history') &&
      answer.split(/[。！？\n]/u).some(line=>/(?:证明|证实|确定|确认).{0,15}(?:导致|引起|根因|原因是)|(?:根因|唯一原因)(?:确定)?(?:是|为)/u.test(line) &&
        !/无法|不能|不足|未能|尚未|并非|可能|假设|待核|不代表/u.test(line))) {
    issues.push('采样与相关性不足以证明根因，请区分实测现象、可能原因和核查建议');
  }
  return issues;
}
