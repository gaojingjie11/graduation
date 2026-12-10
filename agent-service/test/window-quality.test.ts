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
