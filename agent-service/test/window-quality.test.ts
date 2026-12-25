import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task, Evidence } from '../src/store.js';
import { canPrefetchRollingComparison, directRollingComparison, requiredEvidenceTool, scopedQueryArgs } from '../src/evidence-policy.js';
import { IndustrialClient, correlateWithLag, metricSummary } from '../src/industrial.js';
import { completionIssues } from '../src/runtime.js';
import { coverageNote, samplingClaimIssues } from '../src/sampling-claims.js';
import { industrialTools } from '../src/tools.js';

const window = {from:'2026-11-27T00:00:00Z',to:'2026-12-07T00:00:00Z'};
const narrow = {from:'2026-12-06T23:50:00Z',to:window.to};
const devices = ['IDF-01','IDF-02'].map(code => ({
  code, name:code, permissions:['telemetry.read'], metrics:[{key:'rpm',name:'转速',unit:'rpm',threshold:780,direction:'below'}],
}));
const points = [window.from,window.to].map((time,i) => ({time,sampleMinutes:10,values:{rpm:765.9+i}}));
const asEvidence = (id:string,tool:string,data:unknown) => ({id,tool,data} as Evidence);
const catalog = asEvidence('E1','get_catalog',{start:narrow.from,end:window.to,devices,sampleMinutes:10});
const history = (bounds:typeof window, rows=points) => asEvidence('E2','query_metric_history',
  {deviceCode:'IDF-01',metric:'rpm',unit:'rpm',...metricSummary(rows,'rpm',780,'below',bounds)});
const task = (prompt:string,...evidence:Evidence[]) => ({prompt,evidence:[catalog,...evidence]} as Task);
const context = {text:'',evidence:[]};

test('rolling ten days are pinned before querying even when only ten minutes are present in the catalog', () => {
  for (const range of ['最近10天','近十天','过去 10 天','10天内']) {
    const t = task('分析 IDF-01 '+range+'的转速变化',history(narrow,points.map((p,i)=>({...p,time:i?narrow.to:narrow.from}))));
    const args = scopedQueryArgs(t,'query_metric_history',{deviceCode:'IDF-01',metric:'rpm',...narrow});
    assert.equal(Date.parse(String(args.from)),Date.parse(window.from));
    assert.equal(Date.parse(String(args.to)),Date.parse(window.to));
    assert.equal(requiredEvidenceTool(t,context),'query_metric_history');
    assert.ok(completionIssues(t,'最高值 766.9 rpm [E2]').length);
  }
});

test('two distant endpoints support observed extrema and a coverage disclosure, not a continuous ten-day trend', () => {
  const t = task('分析 IDF-01 最近10天的转速变化',history(window));
  assert.equal(requiredEvidenceTool(t,context),undefined);
  assert.deepEqual(completionIssues(t,'实际采到两个点，最高值 766.9 rpm [E2]。无法判断连续趋势。'),[]);
  assert.ok(completionIssues(t,'风机连续十天稳定上升 [E2]').some(issue=>issue.includes('空档')));
  assert.match(coverageNote('[E2]',t.evidence,true),/覆盖 10 分钟，缺测 14390 分钟/);
});

test('extrema, averages, thresholds and first breach must match the cited device, unit and local time', () => {
  const sources = [history(window),asEvidence('E3','query_metric_history',{deviceCode:'IDF-02',metric:'rpm',unit:'rpm',maximum:999})];
  for (const text of ['最高值 9999 rpm [E2]','最低值 765.9 A [E2]','均值 800 [E2]','下限 850 rpm [E2]',
    '首次越限 2026-11-27 00:00 [E2]','IDF-01 最高 999 rpm [E2]，IDF-02 最高 999 rpm [E3]']) {
    assert.ok(samplingClaimIssues(text,sources,10).length,text);
  }
  assert.deepEqual(samplingClaimIssues('IDF-01 最低值 765.9 rpm，均值 766.4 rpm，下限 780 rpm，首次越限 2026-11-27 08:00 [E2]。IDF-02 最高 999 rpm [E3]',sources,10),[]);
});

test('rolling comparison can plan the two authorized default metrics in a common window',()=>{
  const t = task('分析 IDF-01 和 IDF-02 近十天的数据变化');
  assert.equal(canPrefetchRollingComparison(t),true);
  const job = directRollingComparison(t);
  assert.deepEqual(job?.deviceCodes,['IDF-01','IDF-02']);
  assert.deepEqual(job?.metrics,['rpm','rpm']);
  assert.equal(Date.parse(job?.from ?? ''),Date.parse(window.from));
  assert.equal(Date.parse(job?.to ?? ''),Date.parse(window.to));
  assert.equal(canPrefetchRollingComparison({...t,prompt:t.prompt+'，然后创建工单'}),false);
});

test('two-device comparison starts both gateway reads before the first has completed',async ()=>{
  const opened:string[] = [];
  let finishLeft: (()=>void) | undefined;
  const api = {
    overview:async()=>({devices}),
    history:async(code:string)=>{
      opened.push(code);
      if (code==='IDF-01') await new Promise<void>(resolve=>{finishLeft=resolve;});
      return points;
    },
  } as IndustrialClient;
  const compare = industrialTools(api).find(tool=>tool.name==='compare_metrics')!;
  const result = compare.execute('parallel',{leftCode:'IDF-01',rightCode:'IDF-02',leftMetric:'rpm',rightMetric:'rpm',...window});
  await new Promise<void>(resolve=>setImmediate(resolve));
  const beforeLeftFinished = [...opened];
  finishLeft?.();
  await result;
  assert.deepEqual(beforeLeftFinished,['IDF-01','IDF-02']);
});

test('two-device rolling comparisons report both windows and actual overlap, including when one device is empty',async () => {
  let peer = points.slice(1);
  const api = {overview:async()=>({devices}), history:async(code:string)=>code==='IDF-01'?points:peer} as IndustrialClient;
  const compare = industrialTools(api).find(tool=>tool.name==='compare_metrics')!;
  for (const count of [1,0]) {
    const t = task('分析 IDF-01 和 IDF-02 近十天的数据变化',history(window));
    assert.equal(requiredEvidenceTool(t,context),'compare_metrics');
    const {details} = await compare.execute('compare',{leftCode:'IDF-01',rightCode:'IDF-02',leftMetric:'rpm',rightMetric:'rpm',...window});
    t.evidence.push(asEvidence('E3','compare_metrics',details));
    const note = coverageNote('[E3]',t.evidence,true);
    assert.match(note,/IDF-01 · rpm/);
    assert.match(note,/IDF-02 · rpm/);
    assert.match(note,new RegExp('共同覆盖.*覆盖 0 分钟.*'+count+' 个对齐点'));
    assert.deepEqual(completionIssues(t,'有效对齐采样不足，无法判断相关性 [E3]'),[]);
    assert.ok(completionIssues(t,'两者强负相关 [E3]').length);
    peer = [];
  }
});

test('synchronous and lag correlations require enough paired observations, including for legacy evidence',() => {
  const samples = Array.from({length:10},(_,i)=>({time:new Date(Date.parse(window.from)+i*600000).toISOString(),sampleMinutes:10,values:{x:i,y:-i}}));
  for (const size of [2,9,10]) {
    const rows = samples.slice(0,size);
    const result = correlateWithLag(rows,'x',rows,'y');
    assert.equal(result.alignedSamples,size);
    assert.equal(result.correlation,size<10?null:-1);
    assert.equal(result.peakCorrelation,size<10?null:-1);
  }
  const t = task('分析设备',asEvidence('E2','compare_metrics',{alignedSamples:2,correlation:-1}));
  assert.ok(completionIssues(t,'相关系数 -1 [E2]').length);
  assert.deepEqual(completionIssues(t,'对齐采样不足，无法计算相关系数 [E2]'),[]);
  const single = task('分析 IDF-01 最近十天的转速变化',history(window,points.slice(0,1)));
  assert.ok(completionIssues(single,'转速上升 [E2]').length);
  assert.deepEqual(completionIssues(single,'只有一个观测点，无法判断转速上升还是下降 [E2]'),[]);
});

test('recent sample plus manual requests anchor to the latest batch unless bounded', () => {
  const args={deviceCode:'IDF-01',metric:'rpm',...window};
  const recent=scopedQueryArgs(task('查最近的转速，再按规程核对反馈'),'query_metric_history',args);
  assert.equal(Date.parse(String(recent.to)),Date.parse(window.to));
  assert.equal(Date.parse(String(recent.from)),Date.parse(window.to)-86400000);
  assert.equal(scopedQueryArgs(task('查最近转速，限两小时，按规程核对反馈'),'query_metric_history',args),args);
});

test('pair planning only collects explicit recent samples and avoids special workflows', async () => {
  const {manualReadPlan}=await import('../src/evidence-policy.js');
  const prompt='查一号风机和二号炉最近的转速和炉温，再按规程分别说下反馈对不上的排查步骤';
  const input={prompt,evidence:[]} as unknown as Task;
  const plan=manualReadPlan(input,false);
  assert.deepEqual(plan?.codes,['IDF-01','RHF-02']);
  assert.deepEqual(plan?.metrics,['temperature','rpm']);
  assert.ok(plan?.mixed);
  for (const tail of ['，最近两小时','，再查工单','，分析相关性','，打开趋势','，只查一号风机','，应急处理']) {
    assert.equal(manualReadPlan({...input,prompt:prompt+tail},false),undefined);
  }
  assert.equal(manualReadPlan(task(prompt),false),undefined);
  assert.equal(manualReadPlan({...input,prompt:'一号风机和二号炉分别按规程查什么？'},true)?.mixed,false);
});

test('recent readings keep independent timestamps and never substitute redacted data', async () => {
  const {recentReadings}=await import('../src/sampling-summary.js');
  const row=(code:string,to:string,value:number,id:string)=>({
    actor:'data',tool:'query_metric_history',title:code+' 转速',id,
    data:{kind:'history',deviceCode:code,from:window.from,to,lastValue:value,unit:'rpm',breachCount:0},
  } as Evidence);
  const a=row('IDF-01',window.to,998,'E3'), b=row('IDF-02',narrow.from,1040,'E4');
  const text=recentReadings([a,b])!.text;
  assert.match(text,/IDF-01.*\[E3\].*12-07 08:00，末值 998 rpm/);
  assert.match(text,/IDF-02.*\[E4\].*12-07 07:50，末值 1040 rpm/);
  assert.equal(recentReadings([a,{...b,data:{kind:'diagnostic',redacted:true}}]),undefined);
  assert.equal(recentReadings([a]),undefined);
  assert.match(recentReadings([a],1)!.text,/末值 998 rpm/);
  assert.equal(recentReadings([a,b],1),undefined);
});

test('paired breach order uses the two verified observations from the same window', async () => {
  const {recentReadings} = await import('../src/sampling-summary.js');
  const row = (deviceCode: string, id: string, time: string) => ({
    id, actor: 'data', tool: 'query_metric_history', title: deviceCode,
    data: { kind: 'history', deviceCode, from: window.from, to: window.to, lastValue: 980,
      firstBreach: {time}, breachCount: 1 },
  } as Evidence);
  const fan = row('IDF-01', 'E3', '2026-12-07T07:40:00+08:00');
  const furnace = row('RHF-01', 'E4', '2026-12-07T07:50:00+08:00');
  const result = recentReadings([furnace, fan])!;
  assert.match(result.text, /IDF-01 先采到越限，随后是 RHF-01.*\[E4\]\[E3\]/);
  assert.deepEqual(result.observations.map(({deviceCode, evidenceId, state}) => [deviceCode, evidenceId, state]),
    [['RHF-01','E4','采到越限'], ['IDF-01','E3','采到越限']]);
  const differentWindow = {...furnace, data: {...furnace.data as object, from: narrow.from}};
  assert.doesNotMatch(recentReadings([fan, differentWindow])!.text, /先采到越限/);
});

test('single equipment readings and manual checks require both sources even with semantic routing', async () => {
  const {manualReadPlan, evidenceRequest} = await import('../src/evidence-policy.js');
  const {selectTaskRoute} = await import('../src/task-routing.js');
  const prompt='查一下 RHF-02 最近的均热段温度，结合该设备的规程，分析运行命令与反馈不一致该如何核查。引用依据。';
  const input={prompt,evidence:[]} as unknown as Task;
  assert.equal(selectTaskRoute(input,{readingArchive:false,semanticEnabled:true}).kind,'planner');
  assert.deepEqual(manualReadPlan(input,false),{codes:['RHF-02'],mixed:true,metrics:['temperature'],requested:[{code:'RHF-02',metric:'temperature'}]});
  assert.deepEqual(evidenceRequest(prompt).metrics,['temperature']);
  const fan=task('看看一号风机最近的转速，按手册说说反馈不一致怎么核查');
  assert.equal(requiredEvidenceTool(fan,{text:'',evidence:[]}), 'query_metric_history');
  assert.ok(completionIssues(fan,'已查规程 [E1]。').some(issue=>issue.includes('IDF-01 rpm')));
  for (const text of ['只查一号风机最近的转速相关规程','不要查最近的转速，按手册说说一号风机怎么核查',
    '查一下 RHF-02 最近两小时的炉温，结合规程核查','二号炉运行命令和反馈不一致，规程怎么说？',prompt+'再查工单']) {
    assert.equal(manualReadPlan({...input,prompt:text},false),undefined);
  }
});

test('manual and telemetry grants must cover the same requested device', async () => {
  const {manualReadPlan,manualReadScope,explicitKnowledgeDevices} = await import('../src/evidence-policy.js');
  const prompt='查一下 RHF-01 最近的均热段温度，结合该设备的规程，分析运行命令与反馈不一致该如何核查。';
  assert.deepEqual(explicitKnowledgeDevices(task(prompt)),['RHF-01']);
  const plan=manualReadPlan({...task('查一号风机和二号风机最近的转速，按规程分别核查'),evidence:[]},false)!;
  const visible=devices.map(d=>({...d,type:'fan',area:'test'}));
  const manualOnly={...visible[0],permissions:['knowledge.read']};
  const separate=manualReadScope(plan,[manualOnly,visible[1]]);
  assert.deepEqual(separate.codes,[]);
  assert.deepEqual(separate.denied,plan.codes);
  const both={...visible[1],permissions:['telemetry.read','knowledge.read']};
  const partial=manualReadScope(plan,[both]);
  assert.deepEqual(partial.denied,['IDF-01']);
  assert.deepEqual(partial.codes,['IDF-02']);
  assert.deepEqual(manualReadScope({...plan,codes:['IDF-01']},[both]).devices,[]);
  const crossed=manualReadPlan({...task('查一号风机最近的转速和二号风机的炉温，按规程分别核查'),evidence:[]},false)!;
  assert.deepEqual(manualReadScope(crossed,[both]).channels,[[]]);
});
