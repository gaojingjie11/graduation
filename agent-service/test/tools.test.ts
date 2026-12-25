import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { HttpError, IndustrialClient, metricSummary } from '../src/industrial.js';
import { industrialTools, maintenanceTools } from '../src/tools.js';
import { resolve } from 'node:path';
import { serviceRoot } from '../src/config.js';
import { readChunks, searchMaintenanceKnowledge, searchScopedKnowledge } from '../src/knowledge.js';

test('history statistics use full samples and retain exact first breach', () => {
  const points = Array.from({ length: 2016 }, (_, index) => ({ time: new Date(1700000000000 + index * 300000).toISOString(), values: { value: index } }));
  const summary = metricSummary(points, 'value', 1000, 'above');
  assert.equal(summary.sampleCount, 2016);
  assert.equal(summary.firstBreach?.time, points[1001].time);
  assert.equal(summary.minimum, 0);
  assert.equal(summary.maximum, 2015);
  assert.equal(summary.average, 1007.5);
  assert.ok(summary.series.length <= 62);
  assert.equal(summary.series.at(-1)?.time, points.at(-1)?.time);
});

test('MCP history uses the metric’s lower limit without a prior alarm', async () => {
  const points = [12, 10, 8].map((value, index) => ({ time: `2026-11-08T00:0${index}:00Z`, values: { rpm: value } }));
  const server = createServer((request, response) => {
    const overview = { start: points[0].time, end: points[2].time, alerts: [], devices: [
      { code: 'IDF-01', name: '引风机', permissions:['telemetry.read'], metrics: [{ key: 'rpm', name: '转速', unit: 'rpm', threshold: 10, direction: 'below' }] },
    ] };
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ data: request.url === '/agent/overview' ? overview : points }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  try {
    const api = new IndustrialClient(`http://127.0.0.1:${address.port}`, 'Bearer test-viewer');
    const tool = industrialTools(api).find((item) => item.name === 'query_metric_history')!;
    const result = await tool.execute('test', { deviceCode: 'IDF-01', metric: 'rpm' });
    assert.match(JSON.stringify(result.details), /"thresholdDirection":"below"/);
    assert.deepEqual(JSON.parse(JSON.stringify(result.details)).firstBreach, { time: points[2].time, value: 8 });
    assert.equal(metricSummary(points, 'rpm', 10).breachCount, undefined);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('tools refuse unauthorized equipment before history request and keep bearer on backend', async () => {
  const requests: { path: string; authorization?: string }[] = [];
  const server = createServer((request, response) => {
    requests.push({ path: request.url!, authorization: request.headers.authorization });
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ data: { start: '2026-11-02T08:00:00+08:00', end: '2026-11-09T07:55:00+08:00', devices: [{ code: 'RHF-02', metrics: [{ key: 'temperature', unit: '°C' }] }], alerts: [] } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const api = new IndustrialClient(`http://127.0.0.1:${address.port}`, 'Bearer test-viewer');
  try {
    const tool = industrialTools(api).find((item) => item.name === 'query_metric_history')!;
    await assert.rejects(tool.execute('test', { deviceCode: 'RHF-01', metric: 'temperature' }), /无权/);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].path, '/agent/overview');
    assert.equal(requests[0].authorization, 'Bearer test-viewer');
    await assert.rejects(tool.execute('test', { deviceCode: 'RHF-02', metric: 'temperature', from: 'invalid' }), /时间范围/);
    assert.equal(requests.length, 2);
  } finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
});

test('BM25 returns authorized sections and does not disclose higher clearance content', async () => {
  const access = {'RHF-01':{level:1,groupId:'hsm1-production'},'IDF-01':{level:3,groupId:'hsm1-flue'}};
  const codes=Object.keys(access);
  const result=await searchScopedKnowledge('RHF-01 IDF-01 引风机转速下降 炉温升高 联锁',codes,access);
  assert.ok(result.chunks.some(item=>item.title.includes('加热炉')));
  assert.ok(result.chunks.every(item=>item.id.includes('#')&&!item.source.includes('复盘档案')));
  assert.ok(result.lockedHighClearanceCount>0);
  assert.deepEqual((await searchScopedKnowledge('nonexistentxyz',codes,access)).chunks,[]);
  access['RHF-01'].level=3;
  const high=await searchScopedKnowledge('RHF-01 IDF-01 烟气侧连锁事件',codes,access);
  assert.ok(high.chunks.some(item=>item.source.includes('复盘档案')));
});

test('MCP manual search checks current scoped clearance every time', async () => {
  class AccountClient extends IndustrialClient {
    level = 0;
    override async searchVaultKnowledge() {
      return {chunks:[{id:'general#1',title:'通用巡检与交接记录',source:'点检',content:'核对均热段',level:1,devices:[],telemetry:false,aliases:[]}],lockedHighClearanceCount:0};
    }
    override async knowledgeAccess(_devices:string[]) { return {devices:{'RHF-01':{level:this.level,groupId:'hsm1-production'}}}; }
  }
  const api = new AccountClient('http://127.0.0.1', 'Bearer test-operator');
  const tool=maintenanceTools(api)[0];
  const input={focus:'现场SOP' as const,deviceCodes:['RHF-01']};
  assert.ok(!JSON.stringify((await tool.execute('test',input)).details).includes('核对均热段'));
  api.level=1;
  const result=JSON.stringify((await tool.execute('test',input)).details);
  assert.match(result,/通用巡检与交接记录/);
  api.level=0;
  assert.ok(!JSON.stringify((await tool.execute('test',input)).details).includes('核对均热段'));
});

test('manual search ranks common alerts from the original wording within the authorized device scope', async () => {
  const cases = [
    ['IDF-01','一号引风机掉速了，手册怎么说？','一号烟气引风机转速低于下限'],
    ['IDF-01','一号引风机的指令没变反馈掉了，规程怎么查？','一号引风机指令与反馈不一致'],
    ['IDF-02','二号风机转不快，该查什么？','二号烟气引风机转速偏低'],
    ['RHF-01','一号炉炉温蹿高，手册怎么说？','一号加热炉均热段超温'],
    ['RHF-02','二号炉温度冲上去了，先查啥？','二号加热炉均热段超温'],
    ['FM-01','精轧带钢跑慢了，查一下手册。','精轧带钢速度低于下限'],
    ['RM-01','粗轧电流飙了，手册咋说？','粗轧主电机电流偏高'],
    ['CLP-01','层流冷却供水泵水量下去了，点检规程查啥？','层流冷却供水流量偏低'],
    ['HPP-01','除鳞泵出水没劲，怎么查？','高压除鳞泵出口压力偏低'],
    ['RLT-01','RLT-01 辊道跑慢了，规程上怎么查？','出炉辊道输送速度偏低'],
    ['HYD-01','液压站油压打不上去，手册怎么查？','粗轧液压站系统油压偏低'],
  ];
  for (const [device,question,title] of cases) {
    const result = await searchMaintenanceKnowledge('现场SOP',[device],{[device]:{level:1,groupId:'scope'}},question);
    assert.equal(result.chunks[0]?.title,title,question);
    assert.equal(result.chunks[0]?.id.startsWith('common-alert-checks#'),true);
    assert.doesNotMatch(result.chunks[0].content,/<!-- aliases/);
  }
});

test('ranking uses decrypted candidates only after device and chapter authorization', async () => {
  class HandbookClient extends IndustrialClient {
    allow = true;
    level = 2;
    vaultReads = 0;
    override async knowledgeAccess(codes:string[]) {
      assert.deepEqual(codes,['IDF-01']);
      if (!this.allow) throw new HttpError(403,'没有该设备授权');
      return {devices:{'IDF-01':{level:this.level,levels:[this.level,1],groupId:'scope'}}};
    }
    override async searchVaultKnowledge(_focus:string,codes:string[]) {
      assert.deepEqual(codes,['IDF-01']);
      this.vaultReads++;
      return {lockedHighClearanceCount:this.level===1 ? 1:0,chunks:this.level===2
        ? [{id:'furnace-flue-interlock#3',devices:['IDF-01'],level:2,telemetry:false,aliases:[],title:'引风机变频器状态反馈事件',source:'授权联锁规程',content:'核对变频器状态反馈事件的原始记录。'}] : []};
    }
  }
  const api = new HandbookClient('http://127.0.0.1', 'Bearer fixture');
  const tool=maintenanceTools(api)[0];
  const input={deviceCodes:['IDF-01'],focus:'联锁核查' as const,query:'查引风机变频器状态反馈事件，顺便看二号炉温度冲上去怎么排查'};
  const allowed = JSON.stringify((await tool.execute('test',input)).details);
  assert.match(allowed,/变频器状态反馈事件/);
  assert.doesNotMatch(allowed,/二号加热炉/);
  api.level=1;
  const limited = JSON.stringify((await tool.execute('test',input)).details);
  assert.doesNotMatch(limited,/变频器状态反馈事件|加热炉与烟气系统联锁排查|二号加热炉/);
  assert.match(limited,/"lockedHighClearanceCount":[1-9]/);
  api.allow=false;
  await assert.rejects(tool.execute('test',input),/没有该设备授权/);
  assert.equal(api.vaultReads,2);
});

test('manual requests narrow connected equipment checks and preserve general shift procedures', async () => {
  const chapters = await readChunks(resolve(serviceRoot, 'knowledge'), false);
  const client = new IndustrialClient('http://127.0.0.1', 'Bearer fixture');
  const scopes: (string | undefined)[] = [];
  client.knowledgeAccess = async codes => ({
    devices: Object.fromEntries(codes.map(code => [code, {level:3, groupId:'test', telemetry:true}])),
  });
  client.searchVaultKnowledge = async (_focus, codes, scope) => {
    scopes.push(scope);
    return {lockedHighClearanceCount:0, chunks:chapters.filter(c =>
      c.devices.every(code=>codes.includes(code)) && (!scope || (scope==='general' ? !c.devices.length : c.devices.length>0)) &&
      (scope !== 'individual' || c.devices.length===1))};
  };
  const tool = maintenanceTools(client)[0];
  const search = async (deviceCodes:string[], query:string) => {
    const result = await tool.execute('test', {deviceCodes,query,focus:'联锁核查'});
    return (result.details as {chunks:{id:string}[]}).chunks.map(c=>c.id);
  };
  const pair = ['IDF-01','RHF-01'];
  const joint = await search(pair, '一号引风机降速后，加热炉烟道静压变化怎么排查？');
  assert.ok(joint.includes('furnace-flue-interlock#1'));
  const separate = await search(['IDF-01','RHF-02'], '一号引风机转速低于下限，二号炉点检分别查什么？');
  assert.deepEqual(separate.slice(0,2).sort(), ['common-alert-checks#3','general-inspection#3']);
  const shift = await search(pair, '一号风机和一号炉还没查完怎么交班？');
  assert.ok(shift.includes('operations-faq#6'));
  await search(pair, '一号炉和二号炉温度对比');
  await search(pair, '一号炉和一号风机的曲线断了怎么办？');
  await search(pair,'一号风机掉速没查完怎么交班？');
  await search(['IDF-01'],'一号风机掉速，二号风机例行检查，各自按规程查哪些？');
  assert.deepEqual(scopes, ['equipment','individual','general',undefined,undefined,undefined,'individual']);
});

test('quantitative handbook sections require telemetry permission on every named device', async () => {
  const access = {
    'RHF-01':{level:3,groupId:'hsm1-production',telemetry:true},
    'IDF-01':{level:3,groupId:'hsm1-flue',telemetry:false},
  };
  const devices = Object.keys(access);
  const search = () => searchScopedKnowledge('炉温与转速回放越限判定表',devices,access);
  assert.ok(!(await search()).chunks.some(chunk=>chunk.content.includes('1240 °C')));
  access['IDF-01'].telemetry=true;
  assert.ok((await search()).chunks.some(chunk=>chunk.content.includes('1240 °C')));
});

test('BM25 recalls all six authored manuals and excludes restricted text', async () => {
  const queries: [string,string[],string,number][] = [
    ['点检周期与测点有效性',['RHF-01'],'general-inspection',1],
    ['辊道监测正常带',['RLT-01'],'auxiliary-sop',1],
    ['变频风门 耦合传导判据与交叉验证',['RHF-01','IDF-01'],'furnace-flue-interlock',2],
    ['咬钢节拍与液压联锁复核',['RM-01','HYD-01'],'rolling-fault-tree',2],
    ['高强带钢集管编组控制与校核',['FM-01','CLP-01'],'laminar-cooling-recipes',3],
    ['变频散热降额的核证路径',['RHF-01','IDF-01'],'cascade-postmortems',3],
  ];
  for (const [query,codes,doc,level] of queries) {
    const access=Object.fromEntries(codes.map(code=>[code,{level,groupId:'scope',telemetry:true}]));
    assert.ok((await searchScopedKnowledge(query,codes,access)).chunks.some(chunk=>chunk.id.startsWith(doc+'#')),doc);
    if (level===1) continue;
    access[codes[0]].level=level-1;
    const limited=await searchScopedKnowledge(query,codes,access);
    assert.ok(limited.lockedHighClearanceCount>0);
    assert.ok(limited.chunks.every(chunk=>!chunk.id.startsWith(doc+'#')));
  }
  const sop=await searchMaintenanceKnowledge('现场SOP',['RHF-01'],{'RHF-01':{level:1,groupId:'scope'}});
  assert.ok(sop.chunks.some(chunk=>chunk.title==='通用巡检与交接记录'));
});

test('unsupported correlation and fabricated evidence references fail completion checks', async () => {
  const { completionIssues } = await import('../src/runtime.js');
  const task = { evidence: [{ id: 'E1', tool: 'get_overview', data: {} }] } as any;
  assert.ok(completionIssues(task, '相关系数 r = -0.82 [E1]').some((issue) => issue.includes('相关系数')));
  assert.ok(completionIssues(task, '故障见 [E9]').some((issue) => issue.includes('不存在')));
  task.evidence.push({ id: 'E2', tool: 'compare_metrics', data: { correlation: -0.9876 } });
  assert.deepEqual(completionIssues(task, '计算得到相关系数 -0.988，关联证据见 [E2]。'), []);
});

test('the live BM25 path excludes the encrypted furnace handbook', async () => {
  const codes = ['RHF-01', 'IDF-01'];
  const access = Object.fromEntries(codes.map(code => [code, {level:3,groupId:'test',telemetry:true}]));
  const result = await searchMaintenanceKnowledge('联锁核查', codes, access);
  assert.ok(!result.chunks.some(chunk => chunk.id.startsWith('furnace-flue-interlock#')));
});

test('only known reference groups become clickable evidence', async () => {
  const {formatEvidenceReferences}=await import('../src/answer-text.js');
  assert.equal(formatEvidenceReferences('见（E2、H1E1）（E2、E9）[E2]',[{id:'E2'},{id:'H1E1'}]),
    '见[E2] [H1E1]（E2、E9）[E2]');
});
