import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { serviceRoot } from '../src/config.js';
import { readChunks, searchMaintenanceKnowledge, searchScopedKnowledge } from '../src/knowledge.js';

const codes = ['RHF-01','RHF-02','IDF-01','IDF-02','HPP-01','RLT-01','RM-01','FM-01','CLP-01','HYD-01'];
const basic = {level:1,levels:[1],groupId:'test'};

test('all ten devices have an individual alert reference', async () => {
  const chapters = await readChunks(resolve(serviceRoot,'knowledge'),false);
  for (const code of codes) assert.ok(chapters.some(c=>c.id.startsWith('common-alert-checks#') &&
    c.devices.length===1 && c.devices[0]===code && c.level===1 && !c.telemetry),code);
});

test('shift questions rank first within exact grants and stay hidden from other grants',async()=>{
  const questions = [
    ['工单都关了，告警怎么还在','工单完成后告警仍在'],
    ['没告警能建单吗','独立建单与关联告警'],
    ['数据不更新了怎么办','采样停止更新与时间缺口'],
    ['告警后没数据怎么算恢复了吗','历史告警与恢复依据'],
    ['没设阈值能说正常吗','未配置阈值的指标'],
    ['没查完怎么交班','交班时还有未完成的核查'],
    ['曲线中间缺一段，这段能算正常吗','采样停止更新与时间缺口'],
    ['没有设置越限值是不是表示一直正常','未配置阈值的指标'],
    ['交接班还有没处理完的事怎么记录','交班时还有未完成的核查'],
    ['帮忙查查精轧的工单都已经完成，告警怎么没关','工单完成后告警仍在'],
  ];
  for(const [q,title] of questions) {
    const run=(levels:number[])=>searchMaintenanceKnowledge('现场SOP',['FM-01'],{'FM-01':{...basic,levels}},q);
    for (const levels of [[1],[1,2,3]]) assert.equal((await run(levels)).chunks[0]?.title,title,q);
    assert.ok(!(await run([2,3])).chunks.some(c=>c.id.startsWith('operations-faq#')));
  }
  assert.deepEqual((await searchMaintenanceKnowledge('现场SOP',['FM-01'],{},'交班怎么写')).chunks,[]);
  const ambiguous=await searchMaintenanceKnowledge('现场SOP',['FM-01'],{'FM-01':basic},'告警还在，怎么看到底恢复没有');
  assert.ok(ambiguous.chunks.slice(0,2).some(c=>c.title==='历史告警与恢复依据'));
  const unrelated=await searchMaintenanceKnowledge('现场SOP',['FM-01'],{'FM-01':basic},'电梯门锁故障如何排查');
  assert.deepEqual(unrelated.chunks,[]);
});

test('editing, disabling and malformed access metadata cannot silently reuse an old reference',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'manual-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const update=(body:string,status='active')=>writeFile(join(dir,'09-local.md'),[
    '---','docId: local','title: 记录','clearance: L1','devices: [FM-01]','groups: [test]','status: '+status,'---',
    '## 交班记录','<!-- devices: FM-01 -->',body,
  ].join('\n'));
  const read=()=>searchScopedKnowledge('交班记录',['FM-01'],{'FM-01':basic},dir);
  await update('第一版');
  const first=(await read()).chunks[0];
  assert.match(first.revision!,/^[a-f0-9]{64}$/);
  await update('第二版');
  assert.notEqual((await read()).chunks[0].revision,first.revision);
  await update('第二版','disabled');
  assert.equal((await read()).chunks.length,0);
  await update('<!-- telemetry: require -->\n第二版');
  await assert.rejects(read,/标记/);
});

test('published results never fall back to source files and respect exact grants', async () => {
  const run=(levels:number[],telemetry:boolean)=>searchMaintenanceKnowledge('现场SOP',['FM-01'],
    {'FM-01':{...basic,levels,telemetry}},'交班怎么写',[
      {id:'a#1',level:2,devices:['FM-01'],telemetry:true,aliases:[],title:'交班怎么写',source:'测试',content:'交班记录'},
      {id:'b#1',level:1,devices:['IDF-01'],telemetry:false,aliases:[],title:'交班怎么写',source:'测试',content:'交班记录'},
    ]);
  assert.deepEqual((await searchMaintenanceKnowledge('现场SOP',['FM-01'],{'FM-01':basic},'交班怎么写',[])).chunks,[]);
  assert.deepEqual((await run([1,3],true)).chunks,[]);
  assert.deepEqual((await run([1,2],false)).chunks,[]);
  assert.deepEqual((await run([1,2],true)).chunks.map(c=>c.id),['a#1']);
});

test('separate oral checks keep symptoms local and share only a common predicate',async()=>{
  const published = await readChunks(resolve(serviceRoot,'knowledge'),false);
  const checks: [string[],string,string[]][] = [
    [['IDF-01','RHF-02'],'一号引风机和二号炉分别核查什么？',['general-inspection#4','general-inspection#3']],
    [['IDF-01','RHF-02'],'一号引风机和二号炉的命令与反馈不一致，分别核查哪些信号？',['common-alert-checks#4','common-alert-checks#12']],
    [['IDF-01','RHF-02'],'1号风机转不快，2号炉照常点检，分别看啥？',['common-alert-checks#3','general-inspection#3']],
    [['IDF-01','IDF-02'],'一号风机掉速，二号风机例行检查，各自查哪些？',['common-alert-checks#3','general-inspection#5']],
    [['IDF-01','IDF-02'],'一号风机和二号风机都掉速，分别咋查？',['common-alert-checks#3','common-alert-checks#5']],
    [['RHF-01','RHF-02'],'二号炉日常点检，一号炉炉温太高，分开说说',['common-alert-checks#1','general-inspection#3']],
    [['RLT-01','CLP-01'],'输送辊道跑慢了，供水泵水量下去了，分别咋查？',['common-alert-checks#6','common-alert-checks#10']],
  ];
  for (const [devices,question,expected] of checks) {
    const access=Object.fromEntries(devices.map(code=>[code,basic]));
    const search=()=>searchMaintenanceKnowledge('联锁核查',devices,access,question,published);
    assert.deepEqual((await search()).chunks.slice(0,2).map(c=>c.id).sort(),expected.sort(),question);
    delete access[devices[1]];
    assert.deepEqual((await search()).chunks,[]);
  }
});

test('manual fit evaluates authorized device chapters and rejects unsupported settings',async()=>{
  const published=await readChunks(resolve(serviceRoot,'knowledge'),false);
  const access={'RHF-02':basic,'IDF-01':basic};
  const search=(q:string,source=published)=>searchMaintenanceKnowledge('联锁核查',Object.keys(access),access,q,source);
  const question='一号风机和二号炉的命令与反馈不一致，分别按规程查哪些信号？';
  const matched=await search(question);
  assert.deepEqual(matched.chunks.map(c=>c.id).sort(),['common-alert-checks#12','common-alert-checks#4']);
  assert.ok(matched.applicability?.every(item=>item.status==='专项匹配'));
  const hidden=published.map(c=>c.id==='common-alert-checks#12'?{...c,level:2}:c);
  const partial=await search(question,hidden);
  assert.deepEqual(partial.chunks.map(c=>c.id),['common-alert-checks#4']);
  assert.equal(partial.applicability?.find(f=>f.deviceCode==='RHF-02')?.status,'未找到适用章节');
  assert.doesNotMatch(JSON.stringify(partial),/common-alert-checks#12|均热段超温/);
  const mixed=await search('二号炉温度冲上去，一号风机反馈对不上，各自按规程怎么查？');
  assert.deepEqual(mixed.chunks.slice(0,2).map(c=>c.id).sort(),['common-alert-checks#2','common-alert-checks#4']);
  assert.ok(!mixed.chunks.some(c=>c.id==='common-alert-checks#12'));
  const adjustment=await searchMaintenanceKnowledge('现场SOP',['RHF-02'],access,'按规程查下二号炉燃气阀门开度指令对不上，要改成多少？',published);
  assert.deepEqual(adjustment.chunks,[]);
  assert.match(adjustment.applicability?.[0].limitation??'',/现场调整值/);
});
