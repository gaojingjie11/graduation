const toolLabels: Record<string, string> = {
  consult_maintenance: '现场规程核查',
  consult_data: '数据查询',
  investigate_data: '数据排查',
  get_catalog: '授权设备目录',
  get_overview: '设备总览',
  query_platform_records: '业务记录查询',
  query_period_history: '分时段采样查询',
  query_device_history: '历史采样查询',
  query_metric_history: '历史采样查询',
  query_alarms: '告警查询',
  scan_workshop_anomalies: '产线巡检',
  compare_metrics: '指标对比',
  lead_lag: '时序对比',
  search_knowledge: '规程查询',
  recall_memory: '历史对话查询',
  propose_action: '生成操作草稿',
  propose_navigation: '打开站内页面',
};
const toolName = Object.keys(toolLabels).join('|');
const internalTool = new RegExp('(?:调用[ \\t]*|委派[ \\t]*)?`?\\b(' + toolName + ')\\b`?', 'g');

export function agentDisplayText(text: string) {
  return text.replace(/\bpi[\s-]+agent[\s-]+core\b/gi, 'Agent core');
}

export function answerText(text: string, streaming = false) {
  // Keep the last identifier buffered until its end is known.
  if (streaming) text = text.replace(/[A-Za-z_][A-Za-z_0-9]*$/u, '');
  return agentDisplayText(text)
    .replace(/(?:调用|委派)\s*`?\bconsult_maintenance\b`?\s*(?:来)?(?:查阅|查询|查找|查)/g, '查阅现场规程，核对')
    .replace(internalTool, (_match, name: string) => toolLabels[name])
    .replace(/（(?:达到工具调用上限|工具调用达到上限|达到模型请求次数上限)）/g, '')
    .replace(/(?:达到工具调用上限|工具调用达到上限|达到模型请求次数上限)/g, '本次查询未能完成');
}

// Expand the rate unit only for matching measured slopes, never unrelated quantities.
export function formatMeasuredRate(text:string,evidence:readonly {data?:unknown}[]) {
  if (!text.includes('斜率')) return text;
  return text.replace(/(斜率(?:约为|约|为|是)?\s*([−+-]?\d+(?:\.\d+)?)\s*)(m\/s|rpm|°C|Pa|MPa|A|kN|m³\/h)(?:·h(?:⁻¹)?|\/h)(?=[，；。、：\s\[）)]|$)/gu,
    (raw,prefix:string,value:string,unit:string)=>{
      const matches=evidence.some(e=>{
        const row=e.data as {kind:string;unit:string;redacted?:boolean;slopePerHour?:number};
        return row?.kind==='history' && !row.redacted && row.unit===unit && row.slopePerHour===Number(value.replace('−','-'));
      });
      return matches?prefix+'('+unit+')/h':raw;
    });
}

// Only turn standalone, verified reference groups into clickable citations.
export function formatEvidenceReferences(text:string, evidence:readonly {id:string;data?:unknown}[]) {
  const known = new Map(evidence.map(item=>[item.id,item.data]));
  return text.replace(/\[((?:H\d+)?E\d+)[ \t]+([\w-]+#\d+)\]/g, (original,id:string,chapterId:string)=>{
    const source = known.get(id) as {kind?:string;chunks?:{id?:string}[]} | undefined;
    return source?.kind === 'knowledge' && source.chunks?.some(chapter=>chapter.id === chapterId) ? '['+id+']' : original;
  }).replace(/[（(]((?:H\d+)?E\d+(?:[、，,]\s*(?:H\d+)?E\d+)*)[）)]/g, (original, group:string)=>{
    const ids=group.split(/[、，,]\s*/);
    return ids.every(id=>known.has(id)) ? ids.map(id=>'['+id+']').join(' ') : original;
  });
}
