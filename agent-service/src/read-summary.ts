import {observed} from './condition-facts.js';
import type {Reading} from './period-reader.js';
import type {Task} from './store.js';
import type {ExecutionTrace} from './scheduler.js';
import {wording} from './spoken-read.js';

const names:Record<string,string>={temperature:'温度',pressure:'压力',flow:'流量',current:'电流',force:'轧制力',speed:'速度',rpm:'转速'};

// Condense only fully verified series. Preserve all conditional outcomes,
// permissions and coverage warnings. Drop speculation before observations.
export function conciseRead(text:string,task:Task,trace:ExecutionTrace) {
  const items=trace.deliveries;
  if (!items?.length || trace.answerReview?.checked!==items.length || trace.answerReview.flags.length) return text;
  const groups=text.split('\n\n');
  if (trace.route==='business_read') {
    // Preserve IDs, state, denied sections and any warning about changed records.
    return text.replace(/^([A-Z]+-\d+) · \d{4}-\d\d-\d\d \d\d:\d\d 至 \d{4}-\d\d-\d\d \d\d:\d\d（UTC\+8），\*\*([^*\n]+)\*\*/gmu,'$1 近24小时 $2')
      .replace(/^- \d{4}-\d\d-\d\d (\d\d:\d\d) · [^·\n]+ · ([A-Z]+-\d+) · /gmu,'- $1 · $2 · ')
      .replace(/^可见协查申请（列出 1 条） (\[E\d+\])\n\n- /gmu,'协查申请 $1 ')
      .replace(/\n\n/g,'\n');
  }
  const denied=items.filter(d=>d.goal==='history' && d.state==='denied');
  const history=items.filter(d=>d.goal==='history' && d.state!=='denied');
  if (history.length && history.every(d=>d.state==='verified') &&
      (trace.route==='process_review' || trace.route==='period_review')) {
    const lines=new Map<string,string[]>();
    const endpoints=new Set<string>();
    for (const first of history) {
      const code=first.deviceCode,key=first.metric;
      if (!code || !key || !names[key]) return text;
      const rows=history.filter(d=>d.deviceCode===code && d.metric===key);
      if (first!==rows[0]) continue;
      const last=rows.at(-1)!;
      const data=rows.map(d=>task.evidence.find(e=>e.id===d.ref)?.data as Reading|undefined);
      const unit=data[0]?.unit,cadence=data[0]?.sampleMinutes;
      if (rows.length<2 || !unit || !cadence || data.some(d=>!d || !Number.isFinite(d.average) || d.unit!==unit || d.sampleMinutes!==cadence)) return text;
      const a=data[0]!.average,b=data.at(-1)!.average;
      const differences=data.slice(1).map((d,i)=>d!.average-data[i]!.average);
      const change=differences.every(n=>n>0)?'↑':differences.every(n=>n<0)?'↓':differences.every(n=>n===0)?'持平':'波动';
      let line=names[key]+change+' '+a+'['+first.ref+']→'+b+unit+'['+last.ref+']';
      const end=data.at(-1)!;
      const state=observed(end);
      if (state?.n) {
        const cmp=end.thresholdDirection==='above'?'>':'<';
        line+='，'+state.at+' 末点 '+end.lastValue+(state.over?cmp+end.threshold+unit+' 越限':' 未越限，段内越限 '+state.n+' 点')+'['+last.ref+']';
        endpoints.add('['+last.ref+']');
      }
      lines.set(code,[...(lines.get(code)??[]),line]);
    }
    const count=trace.processReview?.windows.length??2;
    const tail=groups.slice(2).flatMap(g=>{
      if (g.startsWith('待验证的假设与核查建议') || g.startsWith('核查建议')) return [];
      if (g.startsWith('相邻时段均值变化\n')) return ['不能据此定因。'];
      if (g.startsWith('所查时段内首次观测到越限的时间，')) return [g.replace('所查时段内首次观测到越限的时间，','首次越限，')];
      // Only remove the dedicated endpoint lines already displayed inline.
      return g.split('\n').filter(line=>!(/末点 .*点越限）/u.test(line) && [...endpoints].some(id=>line.endsWith(id+'。'))));
    });
    if (trace.route==='period_review' && /采样间隔不一致/u.test(text)) return text;
    const blocked=[...new Set(denied.map(d=>d.deviceCode+' 无采样读取权限。'))];
    const summary=[count+' 段均值（首段→末段）',...Array.from(lines,([code,row])=>code+' '+row.join('，')),...blocked,...tail].join('\n');
    return summary.length<text.length?summary:text;
  }
  return text.replace(/\n\n回复“下一页”继续。/gu,'').replace(/\n\n/gu,'\n');
}

export function restatement(task:Task,previous?:Task) {
  const {brief,body}=wording(task.prompt);
  if (!brief || body || !task.conversationId || !previous?.turn || previous.turn+1!==task.turn ||
      previous.conversationId!==task.conversationId || previous.owner!==task.owner || task.deviceCode!==previous.deviceCode ||
      task.alertId || task.resumeOnly || task.benchmarkScheme || previous.alertId || previous.benchmarkScheme ||
      previous.status!=='completed'||previous.context?.ordinary || previous.proposals?.length || !previous.execution ||
      !['complete','partial'].includes(previous.outcome??'') || !previous.execution.answerReview ||
      previous.execution.answerReview.flags.length || !['process_review','period_review','conditional_read','business_read'].includes(previous.execution.route)) return;
  const receipts=previous.execution.deliveries;
  if (!receipts?.length || receipts.length!==previous.execution.answerReview.checked ||
      receipts.some(d=>d.state==='verified' && !previous.evidence.some(e=>e.id===d.ref))) return;
  const answer=conciseRead(previous.result,previous,previous.execution);
  return {kind:'restate_read' as const,turn:previous.turn,
    text:'第 '+previous.turn+' 轮结果（未重新查询）\n'+answer.replace(/\[(E\d+)\]/gu,'[H'+previous.turn+'$1]')};
}

