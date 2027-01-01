import { createHash } from 'node:crypto';
import { deviceMentions, explicitlyUsesPriorEvidence, requestedWindow } from './evidence-policy.js';
import { type AlarmPlan, matchesAlarmFilter as selected } from './alarm-plan.js';
import type { Alert } from './industrial.js';
import type { Evidence, Task } from './store.js';

type Filter = NonNullable<AlarmPlan['filter']>;
interface Receipt {
  evidenceId?:string; alerts?:Alert[]; alertsTruncated?:boolean; deviceCode?:string; from?:string; to?:string;
  datasetRange?: {start?:string;end?:string};
  stats?: {totalCount?:number};
}

const names:Record<Filter,string> = {pending:'待处理',resolved:'已关闭',critical:'严重',warning:'预警'};
const categories:Record<Filter,string> = {pending:'待处理告警',resolved:'已关闭告警',critical:'严重告警',warning:'预警'};
const ms = (value?:string) => value ? Date.parse(value) : NaN;
const plain = (value:string) => String(value ?? '').replace(/[\r\n<>[\]*_`|]/gu,' ').trim().slice(0,100);
const stamp = (time:number) => new Date(time + 8*3_600_000).toISOString()
  .slice(0,time % 1000 ? 23 : time % 60000 ? 19 : 16).replace('T',' ');

function completeRows(data:Receipt): data is Receipt & {alerts:Alert[]} {
  return Array.isArray(data.alerts) && !data.alertsTruncated &&
    (data.stats?.totalCount === undefined || data.stats.totalCount === data.alerts.length);
}

export type AlarmPage = {offset:number;limit:3|20;revision:string};

// Use the same ordered, filtered rows for the visible list and its follow-ups.
// Hash only displayed incident fields, so JSONB object key order is irrelevant.
export function alarmList(alerts:Alert[],filter?:AlarmPlan['filter']) {
  const priority = (a:Alert) => Number(a.severity==='critical');
  const rows=alerts.filter(row=>selected(row,filter)).sort((a,b)=>
    (filter==='pending' ? priority(b)-priority(a) : 0) || ms(b.occurredAt)-ms(a.occurredAt));
  const fields=rows.map(r=>[r.id,r.deviceCode,r.deviceName,r.occurredAt,r.title,r.severity,r.dispositionStatus]);
  const revision=createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  return {rows,revision};
}

// Render from the full authorized receipt, never the list shortened for the model.
export function alarmAnswer(data:Record<string,unknown>, plan:AlarmPlan, detailed=false,
    navigation?:{target?:AlarmPage;onPage:(page:AlarmPage)=>void}):string {
  const receipt = data as Receipt;
  const {deviceCode,filter} = plan;
  const from = ms(receipt.from), to = ms(receipt.to);
  const start = ms(receipt.datasetRange?.start), end = ms(receipt.datasetRange?.end);
  const before = to < start;
  if (!completeRows(receipt) || !/^(?:H\d+)?E[1-9]\d*$/.test(receipt.evidenceId ?? '') ||
      !Number.isFinite(to) || (!before && (!Number.isFinite(from) || from > to)) ||
      (plan.from && ms(plan.from)!==from) || (plan.to && ms(plan.to)!==to) || deviceCode!==receipt.deviceCode ||
      receipt.alerts.some(row=>!row || !row.deviceCode || (deviceCode && row.deviceCode!==deviceCode) ||
        !(ms(row.occurredAt)>=from && ms(row.occurredAt)<=to))) {
    return '告警记录与查询条件不一致或不完整，暂时无法确认数量。';
  }
  const ref = '['+receipt.evidenceId+']';
  const exclusive = (to+1)%60000===0;
  const span = exclusive ? stamp(to+1)+' 之前' : stamp(to);
  const scope = (deviceCode ? plain(deviceCode)+' · ' : '') +
    (Number.isFinite(from) ? stamp(from)+' 至 ' : exclusive ? '' : '截至 ') + span + '（UTC+8）';
  if (before) return scope+'，已超出授权数据范围。最早可查时间为 '+stamp(start)+'，无法核实更早的告警 '+ref+'。';
  if (from>end) return scope+'，授权数据仅更新至 '+stamp(end)+'，无法核实该时段的告警 '+ref+'。';
  const coverage = from<start || to>end
    ? '\n\n授权数据范围为 '+stamp(start)+' 至 '+stamp(end)+'，范围外的告警无法核实。' : '';
  const count = receipt.alerts.length;
  if (!count) return scope+'，授权范围内没有告警（0 条） '+ref+'。'+coverage;
  const {rows,revision}=alarmList(receipt.alerts,filter);
  const target=navigation?.target;
  const changed=target && target.revision!==revision;
  const limit=target?.limit ?? (detailed ? 20 : 3);
  const offset=target && !changed ? target.offset : 0;
  if (filter && !rows.length) {
    const result = filter==='pending' ? count+' 条告警均已关闭'
      : '共 '+count+' 条告警，其中'+categories[filter]+' 0 条';
    return scope+'，'+result+' '+ref+'。'+coverage;
  }

  const n = rows.length;
  const pending = rows.filter(row=>selected(row,'pending')).length;
  const status = pending===0 ? n+' 条告警均已关闭'
    : pending+' 条告警待关注'+(pending<n ? '，已关闭 '+(n-pending)+' 条' : '');
  const total = filter ? '共 '+count+' 条告警，'+(filter==='pending' ? status : '其中'+categories[filter]+' '+n+' 条')
    : pending>0 && pending<n ? '共 '+count+' 条告警，'+status : status;
  const lines = [scope+'，**'+total+'** '+ref+'。'];
  if (!offset && (plan.summary || n>5)) {
    const devices = new Map<string,number>();
    for (const row of rows) devices.set(row.deviceCode,(devices.get(row.deviceCode) ?? 0)+1);
    const byDevice = [...devices].sort((a,b)=>b[1]-a[1]).map(([code,num])=>plain(code)+' '+num+' 条');
    const critical = rows.filter(row=>selected(row,'critical')).length;
    const warning = rows.filter(row=>selected(row,'warning')).length;
    const levels = [critical && '严重 '+critical+' 条',warning && '预警 '+warning+' 条',
      n>critical+warning && '级别未标明 '+(n-critical-warning)+' 条'].filter(Boolean);
    lines.push((filter ? '符合筛选条件的记录中，' : '')+levels.join('、')+'。'+
      (filter==='critical' || filter==='warning' ? status+'。' : '')+
      (devices.size>1 || !deviceCode ? '按设备统计，'+byDevice.join('、')+'。' : ''));
  }

  if (changed) lines.unshift('告警列表有变化，已从第一页重新显示。');
  const numbered=!!navigation && n>1;
  if (navigation) navigation.onPage({offset,limit,revision});
  if (n>limit) {
    const order=filter==='pending' ? '优先列出严重告警，' : '按时间从新到旧，';
    const hint=numbered && offset+limit<n ? '回复“下一页”继续。' : '';
    const last=Math.min(offset+limit,n);
    const positions=last===offset+1 ? String(last) : (offset+1)+' 至 '+last;
    lines.push((offset ? '第 '+positions+' 条。' : order+'以下展示前 '+limit+' 条。')+hint);
  }
  lines.push(rows.slice(offset,offset+limit).map((row,i)=>{
    const level = row.severity==='critical' || row.severity==='warning' ? names[row.severity] : undefined;
    const state = row.dispositionStatus==='resolved' ? '已关闭' : row.dispositionStatus==='investigating' ? '待处理（排查中）' : '待处理';
    const title = [plain(row.deviceName),plain(row.deviceCode),plain(row.title)].filter(Boolean).join(' · ');
    return '- '+(numbered ? '第 '+(offset+i+1)+' 条 · ' : '')+[stamp(ms(row.occurredAt)),title,level,state].filter(Boolean).join(' · ');
  }).join('\n'));
  return lines.join('\n\n')+coverage;
}

const alarm = /告警|报警|警报|警告/u;
export function needsAlarmEvidence(prompt:string):boolean {
  const q = prompt.split('【工况',1)[0].replace(/(?:备注|标题|内容|正文)[：:为是]?[“「『"][^”」』"]+[”」』"]/gu,'').replace(/\s/gu,'');
  if (!alarm.test(q) || explicitlyUsesPriorEvidence(q) ||
      /(?:不要|无需|不用|不必|别|不)(?:再|去)?(?:查|看|读取|统计|列出).{0,5}(?:告警|报警|警报|警告)/u.test(q)) return false;
  if (/怎么查|如何查|什么是|是什么意思|有没有权限|有权|什么权限|告警权限|告警规则|告警阈值|如果|假设|举例|润色|翻译|模板|打开告警中心/u.test(q) &&
      !/(?:顺便|然后|再|同时)(?:帮我)?(?:查|统计|看看)/u.test(q)) return false;
  if (/刚才|上[一]?轮|前一轮|前文|上文|上个回答/u.test(q) && !/重新|再查|更新|更早|最新|当前/u.test(q)) return false;
  return /查询|查一下|查查|查看|(?:^|帮我|请|先|再|顺便|并)查|统计|总结|汇总|分布|几条|多少|有哪些|有没有|有无|有什么|有啥|是否|最近|近期|更早|再早|历史|之前|全部|所有|今天|昨天|列出|看看|核对|分析|待处理|已关闭|\d+天|\d+小时|\d{4}-\d{2}-\d{2}/u.test(q);
}

const emptyClaim = /(?:未发现|未查到|未发生|没有|暂无|无)(?:任何|发生|出现|授权|相关|新的?)?(?:待处理|严重|已关闭|预警|未关闭)?(?:告警|报警|警报|警告)/u;
function claimFilters(part:string):Filter[] {
  const result:Filter[]=[];
  if (/未关闭|待处理|待关注|未处理|未解决/u.test(part)) result.push('pending');
  else if (/已关闭|已解决|已处理/u.test(part)) result.push('resolved');
  if (/严重/u.test(part)) result.push('critical');
  else if (/预警/u.test(part)) result.push('warning');
  return result;
}

export function parseCount(value:string) {
  if (/^\d+$/u.test(value)) return Number(value);
  const digits = '零一二三四五六七八九';
  const [tens,ones] = value.replace('两','二').split('十');
  if (ones===undefined) return digits.indexOf(tens);
  return (tens ? digits.indexOf(tens) : 1)*10 + (ones ? digits.indexOf(ones) : 0);
}

function countClaims(line:string, isAlarmQuestion:boolean) {
  const counts:{value:number;code?:string;filters:Filter[]}[] = [];
  for (const raw of line.replace(/[*`]/gu,'').split(/[，,、；;（）()]/u)) {
    // Keep the device suffix distinct from a following count, e.g. "FM-01 2 条".
    const code = deviceMentions(raw).at(-1)?.code;
    const clause = raw.replace(/\b[A-Z]{2,5}-\d{2}\b/giu,'').replace(/\s/gu,'');
    if (!alarm.test(clause) && (!isAlarmQuestion || /工单|通报|申请|规程|记录单|建议|步骤|采样/u.test(clause))) continue;
    if (/如果|假设|不能说明|不代表|无法确认|无法判断|未必/u.test(clause)) continue;
    const filters = claimFilters(clause);
    if (emptyClaim.test(clause) || /(?:告警|报警)(?:总数|数量|数)?(?:为|是)?零/u.test(clause)) counts.push({value:0,filters,code});
    const total = /(?:告警|报警)(?:总数|数量|数)(?:共计|为|是|共|：|:)?(\d+)(?!\d|条|起|次)/u.exec(clause);
    if (total) counts.push({value:Number(total[1]),filters,code});
    // A bare "1 条" can be a work order, a sample or one recommendation.
    for (const match of clause.matchAll(/(\d+|[零一二两三四五六七八九]?十[一二三四五六七八九]?|[零一二两三四五六七八九])(?:条|起|次)(?!工单|通报|申请|建议|措施|采样|越限|测量|读数)/gu)) {
      if (!alarm.test(clause) && !filters.length && !code && !/总计|合计|共有|共|一共/u.test(clause)) continue;
      counts.push({value:parseCount(match[1]),code,filters});
    }
  }
  return counts;
}

// Answers composed by the model must be supported by the cited query itself.
// A device catalog establishes access but says nothing about an event count.
export function alarmClaimIssues(task:Task,text:string,cited:Evidence[],history:Evidence[]=[]):string[] {
  const question = (task.prompt ?? '').split('【工况',1)[0];
  const required = needsAlarmEvidence(question) && !explicitlyUsesPriorEvidence(question);
  if (!required && !alarm.test(text) && !cited.some(item=>item.tool==='query_alarms')) return [];
  const claims = text.split(/[。！？\n]/u).map(line=>({line,counts:countClaims(line,required || /告警|报警|警报|警告/u.test(question))})).filter(item=>item.counts.length);
  if (!required && !claims.length) return [];
  const receipts = cited.flatMap(item=>{
    const data = item.data as Receipt | null;
    return item.tool==='query_alarms' && data && completeRows(data) ? [{id:item.id,data}] : [];
  });
  if (!receipts.length) {
    const unavailable = /无权|未授权|没有权限|不在授权|权限不足|暂时无法|未能取得|无法获取|查询失败|读取失败|无法核实/u.test(text);
    if (!claims.length && unavailable) return [];
    return ['请委派查询并引用本轮告警记录，设备目录无法证明是否发生告警'];
  }

  const latest = (task.evidence.find(item=>item.tool==='get_catalog' || item.tool==='get_overview')?.data as {end?:string}|undefined)?.end;
  const hours = /(?:最近|过去|近)\s*(\d+)\s*小时/u.exec(question);
  const expected = hours && latest ? {start:ms(latest)-Number(hours[1])*3600000,end:ms(latest)}
    : requestedWindow({...task,prompt:question});
  const prior = [...history].reverse().find(item=>item.tool==='query_alarms')?.data as Receipt | undefined;
  const earlier = /更早|再早|往前|早一点|早些/u.test(question);
  const scoped = receipts.filter(({data})=>{
    if (earlier && prior?.from && !(ms(data.to)<ms(prior.from))) return false;
    if (expected && Number.isFinite(expected.start) && Number.isFinite(expected.end) &&
        (ms(data.from)!==expected.start || ms(data.to)!==expected.end)) return false;
    return true;
  });
  if (!scoped.length) return ['告警查询时间与问题不符，请按所问窗口重新查询，更早的记录须早于上轮起点'];
  const devices = [...new Set(deviceMentions(question).map(m=>m.code))];
  if (devices.length===1 && !scoped.some(({data})=>!data.deviceCode || data.deviceCode===devices[0])) {
    return ['请引用所问设备的告警记录'];
  }
  for (const {line,counts} of claims) {
    const refs = new Set(line.match(/\b(?:H\d+)?E\d+\b/gu) ?? []);
    const local = refs.size ? scoped.filter(({id})=>refs.has(id)) : scoped;
    const described = /(?:最近|过去|近|回看)\s*(\d+)\s*(小时|天)/u.exec(line);
    if (described && !local.some(({data})=>ms(data.to)-ms(data.from)===Number(described[1])*(described[2]==='天'?24:1)*3600000)) {
      return ['回答描述的告警时长与引用的查询窗口不一致'];
    }
    for (const {value,code,filters} of counts) {
      const target = code ?? (devices.length===1 ? devices[0] : undefined);
      if (!local.some(({data})=>{
        if (target && data.deviceCode && data.deviceCode!==target) return false;
        return data.alerts.filter(row=>(!target || row.deviceCode===target) && filters.every(filter=>selected(row,filter))).length===value;
      })) return ['告警数量与引用的记录不一致，请核对设备、处理状态和级别，并按查询结果给出条数'];
    }
  }
  return [];
}
