import { fanManuals } from './handbook-fixture.js';
import assert from 'node:assert/strict';
import { createServer, type ServerResponse } from 'node:http';
import { test } from 'node:test';
import { resolveModelOption, type Config } from '../src/config.js';
import { runTask } from '../src/runtime.js';
import type { Task, TaskStore } from '../src/store.js';
import { TaskAccessError } from '../src/task-access.js';

const timestamp = (minute: string) => `2026-11-08T12:${minute}:00+08:00`;
const question = '查询 RHF-01 在 2026-11-08 12:00 至 12:10 的炉温趋势';
const devices = [{
  code: 'RHF-01', name: '1号炉', permissions: ['assets.read', 'analysis.use', 'telemetry.read'],
  metrics: [{ key: 'temperature', name: '炉温', unit: '°C', threshold: 1240, direction: 'above' }],
}];
const points = [1200, 1250, 1277.9].map((temperature, index) => ({
  time: timestamp(['00', '05', '10'][index]), values: { temperature },
}));

function stream(response: ServerResponse, model: string, delta: Record<string, unknown>, finish: string) {
  const data = (body: unknown, finish_reason: string | null) => JSON.stringify({
    id: 'chatcmpl-test', object: 'chat.completion.chunk', created: 1, model,
    choices: [{ index: 0, delta: body, finish_reason }],
  });
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  response.end(`data: ${data({ role: 'assistant', ...delta }, null)}\n\ndata: ${data({}, finish)}\n\ndata: [DONE]\n\n`);
}

test('viewer alert review uses the alert window and the authorized exhaust branch, with one synthesis request', async (t) => {
  const oldKey = process.env.THESIS_DELEGATION_KEY;
  process.env.THESIS_DELEGATION_KEY = Buffer.alloc(32, 8).toString('base64url');
  t.after(() => {
    if (oldKey === undefined) delete process.env.THESIS_DELEGATION_KEY;
    else process.env.THESIS_DELEGATION_KEY = oldKey;
  });
  const rights = ['analysis.use', 'alarms.read', 'telemetry.read', 'knowledge.read', 'workorder.read', 'page.replay', 'page.overview', 'page.trends'];
  const fan = { code:'IDF-01', name:'1 号炉烟气引风机', permissions:rights, metrics:[
    {key:'rpm', name:'风机转速', unit:'rpm', direction:'below', threshold:1000},
    {key:'current', name:'电机电流', unit:'A'},
  ] };
  const furnace = { code:'RHF-01', name:'1 号步进梁加热炉', permissions:rights, metrics:[
    {key:'pressure', name:'烟道静压', unit:'Pa'},
  ] };
  const alert = {
    id:'ALM-001', deviceCode:fan.code, deviceName:fan.name, title:'烟气引风机转速低于下限',
    metric:'rpm', occurredAt:'2026-11-08T14:30:00+08:00', threshold:1000, value:765.9, unit:'rpm',
    dispositionStatus:'investigating', workorderId:'WO-001',
  };
  const reviewPrompt = '分析该越限告警的变化过程、关联设备影响及排查步骤。\n\n' +
    '【工况：IDF-01 · 11-08 14:30｜告警「烟气引风机转速低于下限」，1 号炉烟气引风机 IDF-01，触发时刻 2026-11-08 14:30，读数 765.9 rpm，阈值 1,000 rpm】';
  const followUpPrompt = reviewPrompt.replace('\n\n', '\n这个我应该怎么解决，发生了什么\n\n')
    .replace('rpm】', 'rpm｜告警编号 ALM-001】');
  const reads: string[] = [];
  const knowledgeScopes: string[] = [];
  let recentMode = false;
  let recentOverviewReads = 0;
  let dataDelegations = 0;
  let releaseOverview: (()=>void) | undefined;
  let requests = 0;
  let modes:boolean[] = [];
  let replies: { content: string; finish?: string }[] = [];
  let allowed = [fan, {...furnace, code:'RHF-02', name:'2 号步进梁加热炉'}];
  let waitForReaders: (()=>void) | undefined;
  let proveParallel = false;
  let alerts: (typeof alert & { severity?: string; dispositionStatus?: string })[] = [alert];
  let allowWorkorders = true;
  let linkedStatus = 'in_progress';
  let newerOrderCount = 60;
  let associationViaDisposition = false;
  const recordReads: string[] = [];
  const pairFrom = '2026-11-08T14:20:00.000+08:00';
  const pairTo = '2026-11-08T15:20:00.000+08:00';
  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, 'http://localhost');
    const overview = {
      devices:allowed, alerts, deviceCount:allowed.length,
      start:'2026-12-07T08:20:00Z', end:'2026-12-07T12:40:00Z', sampleMinutes:10,
    };
    const json = (data: unknown) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ data }));
    };
    if (url.pathname === '/api/agent/delegate') {
      const signed = String(request.headers['x-agent-delegation']).split('.')[0];
      const { agentRole } = JSON.parse(Buffer.from(signed, 'base64url').toString());
      if (agentRole==='data') dataDelegations++;
      return json({ token:agentRole });
    }
    if (url.pathname === '/api/agent/catalog') {
      const {alerts: _alerts, ...catalog} = overview;
      return json(catalog);
    }
    if (url.pathname === '/api/agent/overview') {
      if (recentMode && ++recentOverviewReads===1) {
        await new Promise<void>(resolve=>{
          const timer = setTimeout(resolve,750);
          releaseOverview = ()=>{ clearTimeout(timer); resolve(); };
        });
        assert.equal(recentOverviewReads,2,'the two authorized reads must start concurrently');
      } else releaseOverview?.();
      return json(overview);
    }
    const alertOrderLookup = /^\/api\/agent\/alerts\/([^/]+)\/workorders$/.exec(url.pathname);
    if (url.pathname === '/api/agent/records/workorders' || alertOrderLookup) {
      assert.equal(request.headers.authorization,'Bearer coordinator');
      assert.equal(request.method, 'GET');
      const code = url.searchParams.get('deviceCode');
      const alertId = alertOrderLookup?.[1];
      recordReads.push(alertId ? `linked:${code}:${alertId}` : code ? 'workorders:' + code : 'workorders');
      if (!allowWorkorders || (code && !allowed.some(device => device.code === code && device.permissions.includes('workorder.read')))) {
        response.statusCode = 403;
        return json([]);
      }
      const newer = Array.from({length:newerOrderCount}, (_, i) => ({
        deviceCode:'IDF-01', title:'同设备的其他工单', id:`NEW-${i}`, alertId:'ALM-008', status:'open',
        updatedAt:'2026-12-08T12:00:00Z',
      }));
      const records = [
        ...newer,
        {deviceCode:'IDF-01',updatedAt:'2026-12-07T12:00:00Z',title:'风机已安排巡检',id:'WO-001',alertId:'ALM-001',status:linkedStatus},
        {deviceCode:'CLP-01',updatedAt:'2026-12-07T12:00:00Z',title:'别的设备工单'},
      ];
      return json(records.filter(record => (!code || record.deviceCode === code) &&
        (!alertId || ('alertId' in record && record.alertId === alertId)) &&
        allowed.some(device => device.code === record.deviceCode && device.permissions.includes('workorder.read')))
        .slice(0,60).map(record=>associationViaDisposition && alertId ? {...record,alertId:null} : record));
    }
    if (url.pathname === '/api/agent/records/notices') {
      assert.equal(request.headers.authorization, 'Bearer coordinator');
      assert.equal(request.method, 'GET');
      recordReads.push('notices');
      return json([{title:'现场交接提醒', content:'交接前核对风机状态。', createdAt:'2026-12-07T12:00:00Z', groupName:'烟气治理'}]);
    }
    if (url.pathname === '/api/agent/records/access_requests') {
      assert.equal(request.headers.authorization,'Bearer coordinator');
      assert.equal(request.method,'GET');
      recordReads.push('access_requests');
      return json([]);
    }
    if (url.pathname === '/api/agent/diagnose/RHF-01') {
      assert.equal(request.headers.authorization,'Bearer data');
      assert.equal(url.searchParams.get('peerCode'),'IDF-01');
      assert.equal(Date.parse(url.searchParams.get('from') ?? ''),Date.parse(pairFrom));
      assert.equal(Date.parse(url.searchParams.get('to') ?? ''),Date.parse(pairTo));
      return json({redacted:true,sequence:'second_leads',
        left:{deviceCode:'RHF-01',metric:'temperature',state:'breach'},
        right:{deviceCode:'IDF-01',metric:'rpm',state:'breach'}});
    }
    if (url.pathname.endsWith('/knowledge-access')) return json({ devices:{ 'IDF-01':{level:2,groupId:'flue'} } });
    if (url.pathname.endsWith('/knowledge/search')) {
      assert.equal(request.headers.authorization, 'Bearer maintenance');
      knowledgeScopes.push(url.searchParams.get('devices')!);
      return json({ chunks:fanManuals,
        lockedHighClearanceCount:0, lockedTelemetryCount:0 });
    }
    const history = /\/api\/agent\/devices\/([^/]+)\/history$/.exec(url.pathname);
    if (history) {
      assert.equal(request.headers.authorization, 'Bearer data');
      if (Date.parse(url.searchParams.get('from') ?? '')===Date.parse(pairFrom)) {
        assert.equal(Date.parse(url.searchParams.get('to') ?? ''),Date.parse(pairTo));
        reads.push(history[1]);
        return json(Array.from({length:13},(_,i)=>({
          time:new Date(Date.parse(pairFrom)+i*300_000).toISOString(),
          values:history[1]==='IDF-01' ? {rpm:i<2 ? 1400 : 765.9} : {temperature:i<8 ? 1180 : 1253.9},
        })));
      }
      assert.equal(Date.parse(url.searchParams.get('from') ?? ''),Date.parse(recentMode ? '2026-12-06T12:40:00.000Z' : '2026-11-08T02:30:00.000Z'));
      assert.equal(Date.parse(url.searchParams.get('to') ?? ''),Date.parse(recentMode ? '2026-12-07T12:40:00.000Z' : '2026-11-08T10:30:00.000Z'));
      reads.push(history[1]);
      if (proveParallel && history[1]==='FM-01') {
        await new Promise<void>(resolve=>{
          const timer=setTimeout(resolve,1000);
          waitForReaders=()=>{clearTimeout(timer); resolve();};
        });
        assert.ok(reads.includes('RM-01') && reads.includes('CLP-01'),'peer reads must start before the primary history returns');
      } else if (proveParallel && reads.includes('RM-01') && reads.includes('CLP-01')) {
        waitForReaders?.();
      }
      if (proveParallel && history[1]==='CLP-01') {
        response.statusCode=503;
        return json([]);
      }
      if (recentMode) return json([{time:'2026-12-07T12:30:00Z', values:{rpm:1250,current:10}}]);
      return json([1450, 765.9, 754].map((rpm, index) => ({
        time:`2026-11-08T14:${(proveParallel ? ['20','25','30'] : ['25','30','35'])[index]}:00+08:00`,
        values:history[1] === 'IDF-01' ? {rpm, current:12-index}
          : history[1] === 'FM-01' ? {speed:[11,10,6][index],current:12-index}
          : history[1] === 'RM-01' ? {current:10-index} : {pressure:-20-index},
      })));
    }
    if (url.pathname === '/v1/chat/completions') {
      let body = '';
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body);
      requests++;
      modes.push(payload.enable_thinking);
      assert.ok(!payload.tools?.length);
      if (payload.enable_thinking === false) {
        assert.equal(payload.reasoning_effort, undefined);
        assert.doesNotMatch(JSON.stringify(payload.messages), /正在组织/);
      }
      if (JSON.stringify(payload.messages).includes('提炼交接事项')) {
        assert.match(JSON.stringify(payload.messages), /现场交接提醒/);
        assert.equal(payload.enable_thinking,false);
      } else if (!proveParallel) assert.match(JSON.stringify(payload.messages), /一号烟气引风机转速低于下限/);
      assert.doesNotMatch(JSON.stringify(payload.messages), /RHF-02|\\\"series\\\"/);
      const reply = replies.shift();
      assert.ok(reply);
      if (reply.finish==='hang') return;
      return stream(response, payload.model, {content:reply.content}, reply.finish ?? 'stop');
    }
    assert.fail('Unexpected route ' + url.pathname);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const model = { model:'deepseek-v4.1-flash-1214', api_key:'unused-local-key', base_url:origin + '/v1' };
  const config: Config = { port:8093, postgres:{}, industrialApiBaseUrl:origin + '/api',
    mainModel:model, workerModel:model, availableModels:[] };
  const store = {save:async (_task: Task) => {}} as TaskStore;
  const drafts: string[] = [];
  async function run(prompt = reviewPrompt, focus = 'IDF-01', history: Task[] = [], alertId?: string, deadline?: number) {
    reads.length = 0;
    knowledgeScopes.length = 0;
    recordReads.length = 0;
    drafts.length = 0;
    requests = 0;
    modes = [];
    const task: Task = { id:'viewer-review', owner:'viewer', model:model.model, reasoningLevel:'medium',
      turn:(history.at(-1)?.turn ?? 0)+1,
      deviceCode:focus, alertId, prompt, status:'running', createdAt:'', updatedAt:'', result:'', error:'',
      evidence:[], events:[], usage:{input:0,output:0} };
    await runTask(task, 'Bearer human', config, store, new AbortController().signal, text=>drafts.push(text), {history},
      undefined, undefined, deadline);
    return task;
  }
  const scopedReply = JSON.stringify([{hypothesis:'引风机驱动反馈有偏差。',check:'建议核查查阅驱动反馈记录。',sources:['E3','E5']}]);
  replies = [{content:scopedReply}];
  const viewer = await run();
  assert.equal(viewer.status, 'completed', viewer.error);
  assert.deepEqual(reads, ['IDF-01']);
  assert.deepEqual(knowledgeScopes, ['IDF-01']);
  assert.equal(requests, 1);
  assert.deepEqual(viewer.evidence.map(item => item.tool),
    ['get_catalog','query_alarms','query_metric_history','query_metric_history','search_knowledge']);

  replies = [{content:scopedReply}];
  const followUp = await run(followUpPrompt);
  assert.equal(followUp.status, 'completed', followUp.error);
  assert.equal(requests, 1);
  assert.deepEqual(followUp.evidence.map(item => item.tool), viewer.evidence.map(item => item.tool));
  assert.deepEqual(reads, ['IDF-01']);
  assert.deepEqual(knowledgeScopes, ['IDF-01']);
  assert.deepEqual(recordReads, []);
  assert.deepEqual(followUp.proposals ?? [], []);

  const statusPrompt = reviewPrompt.replace(/^[^\n]+/,
    '仅核对这条告警和关联工单。分别说明告警处理状态、关联工单编号及状态，以及历史告警和末次采样的时间。只做查询，并引用依据。');
  const status = await run(statusPrompt);
  assert.equal(status.status, 'completed', status.error);
  assert.match(status.result, /待处理.*2026-11-08 14:30/);
  assert.match(status.result, /平台末次采样批次为 2026-12-07 20:40/);
  assert.match(status.result, /WO-001.*处理中/);
  assert.doesNotMatch(status.result, /NEW-|同设备的其他工单/);
  assert.deepEqual(status.evidence.map(item=>item.tool), ['get_catalog','query_alarms','query_platform_records']);
  assert.deepEqual(status.execution?.deliveries?.map(({goal,alertId,state})=>[goal,alertId,state]),[
    ['alarms','ALM-001','verified'],['workorders','ALM-001','verified'],
  ]);
  assert.deepEqual(recordReads, ['linked:IDF-01:ALM-001']);
  assert.deepEqual(reads, []);
  assert.deepEqual(knowledgeScopes, []);
  assert.equal(requests, 0);

  associationViaDisposition = true;
  replies = [{content:scopedReply}];
  const mixed = await run(
    '分析这条告警的变化过程、与工单的关系，以及按运维规程应先核查什么。','IDF-01',[],alert.id);
  assert.match(mixed.result,/WO-001.*处理中/);
  assert.match(mixed.result,/变化过程/);
  assert.match(mixed.result,/排查步骤/);
  assert.deepEqual(recordReads,['linked:IDF-01:ALM-001']);
  assert.ok(mixed.evidence.some(item=>item.actor==='maintenance'));
  associationViaDisposition = false;

  allowWorkorders = false;
  const deniedLink = await run(statusPrompt);
  assert.match(deniedLink.result, /无权查看这台设备的工单/);
  assert.doesNotMatch(JSON.stringify(deniedLink.evidence), /WO-001/);
  assert.deepEqual(recordReads, ['linked:IDF-01:ALM-001']);
  allowWorkorders = true;
  newerOrderCount = 0;

  const alertStatusScope = allowed;
  linkedStatus = 'open';
  const advice = await run('你觉得我该怎么做？','IDF-01',[status]);
  assert.equal(advice.status,'completed',advice.error);
  assert.match(advice.result,/IDF-01 · 2026-11-08 14:30.*当班记录.*\[E2\]/);
  assert.match(advice.result,/WO-001\*\*（待处理）.*\[E3\].*交给负责处理工单的同事/);
  assert.doesNotMatch(advice.result,/NEW-|在工单里记录|采样覆盖|外推/);
  assert.deepEqual(advice.proposals ?? [],[]);
  assert.deepEqual(recordReads,['linked:IDF-01:ALM-001']);
  assert.deepEqual(reads,[]);
  assert.deepEqual(knowledgeScopes,[]);
  assert.equal(requests,0);
  linkedStatus = 'in_progress';

  allowed = [{...fan,permissions:rights.filter(code=>code!=='workorder.read')}];
  const restrictedAdvice = await run('那下一步怎么处理？','IDF-01',[status]);
  assert.match(restrictedAdvice.result,/无权查看这台设备的工单/);
  assert.doesNotMatch(JSON.stringify(restrictedAdvice.evidence),/WO-001/);
  assert.deepEqual(recordReads,[]);
  assert.equal(requests,0);
  const blockedOrders = await run(statusPrompt.replace('rpm】', 'rpm｜告警编号 ALM-001】'));
  assert.equal(blockedOrders.status, 'completed', blockedOrders.error);
  assert.match(blockedOrders.result, /待处理[\s\S]*无权查看.*工单/);
  assert.doesNotMatch(JSON.stringify(blockedOrders.evidence), /WO-001/);
  assert.deepEqual(recordReads, []);
  assert.equal(requests, 0);
  allowed = alertStatusScope.slice(1);
  const revokedAdvice = await run('那我该怎么办？','IDF-01',[status]);
  assert.match(revokedAdvice.result,/无权查看这条告警/);
  assert.deepEqual(revokedAdvice.evidence.map(item=>item.tool),['get_catalog']);
  assert.deepEqual(recordReads,[]);
  assert.equal(requests,0);
  const deniedAlert = await run(statusPrompt);
  assert.equal(deniedAlert.status, 'completed', deniedAlert.error);
  assert.match(deniedAlert.result, /无权查看这条告警/);
  assert.deepEqual(deniedAlert.evidence.map(item=>item.tool), ['get_catalog']);
  assert.deepEqual(recordReads, []);
  assert.equal(requests, 0);
  allowed = alertStatusScope;

  replies = [{content:scopedReply}];
  const explicit = await run('这是发生了什么？', 'IDF-01', [], alert.id);
  assert.equal(explicit.status,'completed',explicit.error);
  assert.match(explicit.result,/待验证的原因.*引风机驱动反馈有偏差。查阅驱动反馈记录 \[E3\]\[E5\]。/s);
  assert.doesNotMatch(explicit.result,/。。|建议核查|采样覆盖（UTC/);
  assert.match(explicit.result,/低于 \*\*1000 rpm\*\* 下限/);
  assert.equal(requests,1);
  assert.deepEqual(modes,[true]);
  assert.equal(explicit.modelRequests?.effort, 'high');
  assert.equal(drafts.length,2);
  assert.ok(drafts[1].startsWith(drafts[0]));
  assert.ok(explicit.result.startsWith(drafts[1]));
  assert.doesNotMatch(drafts.join(''),/引风机驱动反馈有偏差/);

  const cutOff = {content:'IDF-01 告警 [E2]，正在组织',finish:'length'};
  replies = [cutOff];
  const truncated = await run();
  assert.equal(truncated.status, 'completed',truncated.error);
  assert.match(truncated.result, /变化过程/);
  assert.match(truncated.result, /超出本次授权范围/);
  assert.match(truncated.result, /排查步骤/);
  assert.doesNotMatch(truncated.result + drafts.join(''), /正在组织/);
  assert.equal(requests,1);

  replies = [{content:JSON.stringify([{hypothesis:'最高转速 9999 rpm',check:'核对反馈',sources:['E99']}])}];
  const rejected = await run();
  assert.equal(rejected.status,'completed',rejected.error);
  assert.match(rejected.result,/变化过程/);
  assert.doesNotMatch(rejected.result+drafts.join(''),/9999|E99/);
  assert.deepEqual(reads,['IDF-01']);

  replies = [{content:'',finish:'hang'}];
  // Allow the two real MCP children to boot under concurrent CI load. The
  // hanging response must still be attempted once and hit the task deadline.
  const timedOut = await run('这是发生了什么？','IDF-01',[],alert.id,Date.now()+9000);
  assert.equal(timedOut.status,'completed',timedOut.error);
  assert.equal(timedOut.outcome,'partial');
  assert.equal(requests,1);
  assert.match(timedOut.result,/变化过程/);
  assert.ok(timedOut.result.startsWith(drafts.at(-1)!));
  assert.ok(timedOut.events.some(event=>event.summary==='补充解释已到时限'));

  const absent = await run('这是什么情况？', 'IDF-01', [], 'ALM-999');
  assert.match(absent.result,/没有唯一匹配/);
  assert.deepEqual(reads,[]);
  assert.equal(requests,0);

  const pairPrompt = '对比 2026-11-08 14:20 至 15:20 的 RHF-01 均热段温度和 IDF-01 风机转速，说明谁先越限、有效对齐点数，并给出同一时间窗口的双设备趋势链接。只查询。';
  const comparison = await run(pairPrompt);
  assert.equal(comparison.status,'completed',comparison.error);
  assert.match(comparison.result,/无法分析 \*\*RHF-01\*\*.*无法完成指定设备的对比/);
  assert.deepEqual(comparison.evidence.map(item=>item.tool),['get_catalog']);
  assert.deepEqual(comparison.navigation ?? [],[]);
  assert.deepEqual(reads,[]);
  assert.equal(requests,0);

  const restrictedScope = allowed;
  const pairFurnace = {...furnace,metrics:[...furnace.metrics,
    {key:'temperature',name:'均热段温度',unit:'°C',direction:'above',threshold:1240}]};
  const pairScope = [...allowed,pairFurnace];
  allowed = pairScope;
  const compared = await run(pairPrompt);
  assert.equal(compared.status,'completed',compared.error);
  assert.match(compared.result,/IDF-01\*\* 在 \*\*14:30\*\* 先采到越限，RHF-01 在 15:00，相差 \*\*30 分钟/);
  assert.match(compared.result,/有效对齐 \*\*13 点\*\*，共同覆盖 60 分钟，缺测 0 分钟/);
  assert.deepEqual([...reads].sort(),['IDF-01','RHF-01']);
  assert.deepEqual(compared.evidence.map(item=>item.tool),['get_catalog','compare_metrics','propose_navigation']);
  assert.deepEqual(compared.navigation?.map(card=>[card.path,card.query]),[
    ['/dataCenter',{code:'RHF-01',metric:'temperature',compare:'IDF-01:rpm',from:pairFrom,to:pairTo}],
  ]);
  assert.equal(requests,0);

  const recallPrompt = '刚才你查的是哪两台设备、哪段时间？只用上一轮已经核验的证据，用两句话复述越限先后，不重新查询，也不要只答告警列表。';
  const recalled = await run(recallPrompt,'IDF-01',[compared]);
  assert.equal(recalled.status,'completed',recalled.error);
  assert.match(recalled.result,/上一轮比较的是 .*RHF-01.*IDF-01.*14:20–15:20.*\[H1E2\]/);
  assert.match(recalled.result,/IDF-01\*\* 在 \*\*14:30\*\* 先采到越限.*\[H1E2\]/);
  assert.deepEqual(recalled.evidence.map(item=>item.tool),['get_catalog']);
  assert.deepEqual(reads,[]);
  assert.equal(requests,0);

  allowed = pairScope.map(item=>item.code==='RHF-01' ? {...item,permissions:rights.filter(value=>value!=='telemetry.read')} : item);
  const revokedPair = await run('刚才哪台先越限？','IDF-01',[compared]);
  assert.match(revokedPair.result,/当前授权范围内无法复用/);
  assert.doesNotMatch(revokedPair.result,/H1E2|14:30/);
  assert.deepEqual(reads,[]);
  assert.equal(requests,0);
  const qualitativePair = await run(pairPrompt);
  assert.match(qualitativePair.result,/定性诊断显示 \*\*IDF-01\*\* 先越限/);
  assert.match(qualitativePair.result,/无法读取对齐采样点数/);
  assert.doesNotMatch(qualitativePair.result,/14:30|15:00|13 点/);
  assert.deepEqual(qualitativePair.navigation ?? [],[]);
  assert.deepEqual(reads,[]);
  assert.equal(requests,0);
  allowed = restrictedScope;

  const pending = await run('有哪些待审批的协查申请？','');
  assert.equal(pending.status,'completed',pending.error);
  assert.match(pending.result,/没有待审批项/);
  assert.deepEqual(recordReads,['access_requests']);
  assert.equal(requests,0);
  assert.deepEqual(reads,[]);
  const access = await run('我能管哪些设备','');
  assert.equal(access.status,'completed',access.error);
  assert.match(access.result,/创建与处理工单/);
  assert.deepEqual(access.evidence.map(e=>e.tool),['get_catalog']);
  assert.equal(requests,0);

  const handoverPrompt = '核对最近的班次通报和我能看到的协查申请。分别列出记录要点和需要交接的事项，把交接要点写成三条供我查看。只读，不发布、不提交、也不生成审批提案。';
  replies = [{content:'1. 交接前核对风机状态 [E1]。\n2. 当前可见协查申请为零 [E2]。'}];
  const handover = await run(handoverPrompt);
  assert.equal(handover.status,'completed',handover.error);
  assert.match(handover.result,/现场交接提醒/);
  assert.match(handover.result,/当前可见的协查申请为 0 条 \[E2\]/);
  assert.match(handover.result,/交接要点[\s\S]*1\. 交接前核对风机状态/);
  assert.deepEqual([...recordReads].sort(),['access_requests','notices']);
  assert.deepEqual(handover.evidence.map(item=>item.tool),['query_platform_records','query_platform_records']);
  assert.deepEqual(handover.proposals ?? [],[]);
  assert.deepEqual(reads,[]);
  assert.equal(requests,1);

  replies = [{content:'1. 未核验的建议 [E99]。'}];
  const grounded = await run(handoverPrompt);
  assert.equal(grounded.status,'completed',grounded.error);
  assert.match(grounded.result,/现场交接提醒/);
  assert.doesNotMatch(grounded.result+drafts.join(''),/未核验的建议|E99/);
  assert.equal(requests,1);

  const replay = await run('查看 IDF-01 在 2026-11-08 10:30 至 18:30 的风机转速和电机电流，再结合授权规程说先查什么，给这个时间窗口的时空回放入口。只查询和导航。');
  assert.equal(replay.status,'completed',replay.error);
  assert.deepEqual(reads,['IDF-01']);
  assert.deepEqual(knowledgeScopes,['IDF-01']);
  assert.match(replay.result,/首次采到越限.*765.9 rpm/);
  assert.match(replay.result,/一号烟气引风机转速.*\[E4\]/);
  assert.match(replay.result,/已生成该时间窗口的时空回放入口/);
  assert.deepEqual(replay.navigation?.map(card=>[card.path,card.query]),[
    ['/replay',{device:'IDF-01',metric:'rpm',compare:'IDF-01:current',from:'2026-11-08T10:30:00.000+08:00',
      at:'2026-11-08T10:30:00.000+08:00',to:'2026-11-08T18:30:00.000+08:00'}],
  ]);
  assert.equal(requests,0);

  const scenePrompt = '先列出这个账号能分析哪些设备，并分别说明能不能读取历史采样。然后给我 1 号炉烟气引风机在三维产线里的定位入口。只查询和导航。';
  const scene = await run(scenePrompt);
  assert.equal(scene.status,'completed',scene.error);
  assert.match(scene.result,/IDF-01） · 有历史采样读取权限/);
  assert.doesNotMatch(scene.result,/覆盖|2026-/);
  assert.deepEqual(scene.navigation?.map(card=>[card.path,card.query]),[['/homePage',{code:'IDF-01'}]]);
  assert.deepEqual(reads,[]);
  assert.equal(requests,0);
  const deniedScene = await run(scenePrompt.replace('1 号炉烟气引风机','1 号步进梁加热炉'));
  assert.match(deniedScene.result,/无权打开 RHF-01 的三维产线定位/);
  assert.deepEqual(deniedScene.navigation ?? [],[]);
  assert.equal(requests,0);

  proveParallel = true;
  const fm = {code:'FM-01',name:'精轧机组',permissions:rights,metrics:[
    {key:'speed',name:'带钢速度',unit:'m/s',threshold:7,direction:'below'},
    {key:'current',name:'主电机电流',unit:'A'},
  ]};
  const rm = {code:'RM-01',name:'粗轧机组',permissions:rights,metrics:[{key:'current',name:'主电机电流',unit:'A'}]};
  const clp = {code:'CLP-01',name:'层流冷却供水泵',permissions:rights,metrics:[{key:'flow',name:'供水流量',unit:'m³/h'}]};
  allowed = [fm,rm,clp,fan];
  alerts = [{...alert,id:'ALM-FM',deviceCode:fm.code,deviceName:fm.name,title:'带钢速度低于下限',metric:'speed',unit:'m/s'}];
  replies = [{content:'[]'}];
  const rolling = await run('分析该越限告警的变化过程、关联设备影响及排查步骤。这是发生了什么？','FM-01',[], 'ALM-FM');
  assert.equal(rolling.status,'completed',rolling.error);
  assert.deepEqual([...reads].sort(),['CLP-01','FM-01','RM-01']);
  assert.match(rolling.result,/RM-01.*对齐 3 点/);
  assert.match(rolling.result,/14:30\*\* 首次采到越限，读数为 \*\*6 m\/s\*\*，低于 \*\*7 m\/s\*\* 下限，较上一采样下降 4 m\/s/);
  assert.match(rolling.result,/告警后缺少采样，恢复情况待核实/);
  assert.match(rolling.result,/2\. 对照本机的带钢速度和主电机电流曲线.*\[E3\]\[E4\]/);
  assert.equal(rolling.result.match(/缺测/g)?.length,1);
  assert.doesNotMatch(rolling.result,/已核验的采样证据|采样覆盖（UTC|FM-01 带钢速度 \/|最低值|均值/);
  assert.ok(rolling.evidence.some(item => item.tool === 'query_metric_history' && item.title.includes('主电机电流')));
  assert.ok(rolling.evidence.some(item => item.tool === 'compare_metrics' && 'commonCoverage' in (item.data as object)));
  assert.match(rolling.result,/层流冷却供水泵.*查询未完成/);
  assert.doesNotMatch(rolling.result,/IDF-01/);
  assert.equal(requests,1);

  proveParallel = false;
  allowed = alertStatusScope;
  alerts = [alert];

  recentMode = true;
  dataDelegations = 0;
  const recent = await run('1号最近有什么事吗？');
  assert.equal(recent.status,'completed',recent.error);
  assert.match(recent.result,/风机已安排巡检/);
  assert.doesNotMatch(recent.result,/别的设备工单/);
  assert.match(recent.result,/授权告警 0 条/);
  assert.deepEqual(reads,['IDF-01']);
  assert.equal(dataDelegations,1);
  assert.equal(requests,0);
  assert.equal(recent.evidence.filter(item=>item.tool==='query_metric_history').length,2);
  recentOverviewReads = 0;
  releaseOverview = undefined;
  const attachedDevice = await run('你看看这个设备\n\n' +
    '【工况：IDF-01 · 末次工况｜设备 1 号炉烟气引风机（IDF-01），末次工况时间 2026-12-07 20:40，状态：正常】','RHF-02');
  assert.equal(attachedDevice.status,'completed',attachedDevice.error);
  assert.match(attachedDevice.result,/IDF-01.*近况/);
  assert.deepEqual(reads,['IDF-01']);
  assert.equal(requests,0);
  recentMode = false;

  allowed = [...allowed, furnace];
  for (const prompt of ['你看看一号设备如何', '看看一号设备呢？', '1号设备最近怎么样？']) {
    const ambiguous = await run(prompt, '');
    assert.equal(ambiguous.status, 'completed', ambiguous.error);
    assert.equal(ambiguous.outcome,'clarification');
    assert.match(ambiguous.result, /请明确.*IDF-01.*RHF-01/);
    assert.deepEqual(ambiguous.evidence.map(item => item.tool), ['get_catalog']);
    assert.deepEqual(reads, []);
    assert.equal(requests, 0);
  }

  const reviewAlarms = '最近有什么警告吗？值得我关注的';
  alerts = [
    alert,
    {...alert, title:'引风机近期预警', severity:'warning', occurredAt:'2026-12-07T12:40:00Z', dispositionStatus:'investigating'},
    {...alert, title:'引风机近期严重告警', severity:'critical', occurredAt:'2026-12-07T12:30:00Z', dispositionStatus:'unacknowledged'},
    {...alert, title:'引风机已完成处理', severity:'critical', occurredAt:'2026-12-07T12:35:00Z', dispositionStatus:'resolved'},
    {...alert, deviceCode:'CLP-01', title:'未授权设备告警', severity:'critical', occurredAt:'2026-12-07T12:40:00Z'},
  ];
  const digest = await run(reviewAlarms, '');
  assert.equal(digest.status, 'completed', digest.error);
  assert.match(digest.result, /2026-12-07 20:40.*2 条告警待关注.*\[E2\]/);
  assert.match(digest.result, /近期严重告警.*严重.*待处理[\s\S]+近期预警.*预警.*待处理/);
  assert.doesNotMatch(digest.result, /低于下限|已完成处理|未授权设备告警|critical|investigating/);
  assert.doesNotMatch(JSON.stringify(digest.evidence), /未授权设备告警/);
  assert.deepEqual(digest.evidence.map(item => item.tool), ['get_catalog', 'query_alarms']);
  assert.deepEqual(reads, []);
  assert.deepEqual(knowledgeScopes, []);
  assert.equal(requests, 0);

  alerts = [alerts[3]];
  assert.match((await run(reviewAlarms, '')).result, /1 条告警均已关闭/);
  alerts = [alert];
  assert.match((await run(reviewAlarms, '')).result, /授权范围内没有告警/);
  const priorScope = allowed;
  allowed = allowed.map(device => ({...device, permissions:['analysis.use']}));
  const restricted = await run(reviewAlarms, '');
  assert.match(restricted.result, /没有可查看的设备告警/);
  assert.deepEqual(restricted.evidence.map(item => item.tool), ['get_catalog']);
  allowed = [fan];

  const quickRecords = await run('最近有什么工单？', '');
  assert.match(quickRecords.result, /风机已安排巡检.*WO-001.*IDF-01.*处理中/);
  assert.doesNotMatch(JSON.stringify(quickRecords.evidence), /别的设备工单/);
  assert.deepEqual(quickRecords.evidence.map(item => item.tool), ['query_platform_records']);
  assert.deepEqual(recordReads, ['workorders']);
  assert.equal(requests, 0);
  assert.deepEqual(reads, []);
  assert.deepEqual(quickRecords.proposals ?? [], []);

  allowWorkorders = false;
  const deniedRecords = await run('最近有什么工单？', '');
  assert.match(deniedRecords.result, /没有查看工单的权限/);
  assert.equal(deniedRecords.outcome,'denied');
  assert.deepEqual(deniedRecords.evidence, []);
  assert.equal(requests, 0);
  allowWorkorders = true;

  const notices = await run('近期有哪些班次通报？', '');
  assert.match(notices.result, /现场交接提醒[\s\S]+交接前核对风机状态/);
  assert.deepEqual(recordReads, ['notices']);
  assert.equal(requests, 0);

  const devices = await run('我能分析哪些设备？', '');
  assert.match(devices.result, /1 台设备[\s\S]+IDF-01/);
  assert.doesNotMatch(devices.result, /RHF-/);
  assert.deepEqual(devices.evidence.map(item => item.tool), ['get_catalog']);
  assert.deepEqual(recordReads, []);
  assert.equal(requests, 0);
  allowed = priorScope;

  const furnaceOrders = await run('查看 RHF-02 的工单', 'IDF-01', [viewer]);
  assert.equal(furnaceOrders.status, 'completed', furnaceOrders.error);
  assert.match(furnaceOrders.result, /RHF-02 暂无检修工单/);
  assert.doesNotMatch(furnaceOrders.result, /IDF-01|风机|采样/);
  assert.deepEqual(furnaceOrders.evidence.map(item => item.tool), ['query_platform_records']);
  assert.deepEqual(recordReads, ['workorders:RHF-02']);
  assert.deepEqual(reads, []);
  assert.equal(requests, 0);

  const fanOrders = await run('查看 IDF-01 的工单', '');
  assert.match(fanOrders.result, /WO-001/);
  assert.deepEqual(recordReads, ['workorders:IDF-01']);
  assert.equal(requests, 0);

  const otherOrders = await run('查看 CLP-01 的工单', '');
  assert.equal(otherOrders.result, '你没有查看 CLP-01 工单的权限 [E1]。');
  assert.equal(otherOrders.evidence.length, 1);
  assert.deepEqual(otherOrders.evidence[0].data, {
    availability:'denied', kind:'platform_records', recordType:'workorders', deviceCode:'CLP-01', evidenceId:'E1',
    title:'工单查询受限', source:'业务网关', summary:'当前账号没有查看 CLP-01 工单的权限',
  });
  assert.equal(requests, 0);

  for (const question of [
    '帮我创建一个关于RHF-02 的工单',
    '帮我创建一个 RHF-02 2 号步进梁加热炉 工单， 派人去检查',
    '麻烦给 2号加热炉（RHF-02）建一条检修单，并安排人现场点检。',
  ]) {
    const cannotCreate = await run(question, 'IDF-01', [viewer]);
    assert.equal(cannotCreate.status, 'completed', cannotCreate.error);
    assert.match(cannotCreate.result, /你没有在 RHF-02 创建工单的权限/);
    assert.doesNotMatch(cannotCreate.result, /IDF-01|工单草稿|采样/);
    assert.deepEqual(cannotCreate.evidence.map(item => item.tool), ['get_catalog']);
    assert.deepEqual(cannotCreate.proposals ?? [], []);
    assert.deepEqual(recordReads, []);
    assert.deepEqual(reads, []);
    assert.equal(requests, 0);
  }

  replies = [{content:'IDF-01 告警 [E2]，与 RHF-01 对齐观察 [E3]。现场核查驱动状态 [E5]。'}];
  const linked = await run();
  assert.equal(linked.status, 'completed', linked.error);
  assert.deepEqual(reads, ['IDF-01','RHF-01']);
  assert.equal(requests, 1);

  const exact = await run(followUpPrompt.replace('｜告警编号 ALM-001', '｜告警编号 OTHER-ID'));
  assert.match(exact.result,/没有唯一匹配/);
  assert.equal(requests,0);

  const unmatched = await run(reviewPrompt.replace('触发时刻 2026-11-08 14:30', '触发时刻 2026-11-08 14:35'));
  assert.match(unmatched.result, /没有唯一匹配/);
  assert.deepEqual(reads, []);
  assert.equal(requests, 0);
});

test('verified sampling is reused across tool rounds, survives throttling and supports model switching within a conversation', async (t) => {
  const oldKey = process.env.THESIS_DELEGATION_KEY;
  process.env.THESIS_DELEGATION_KEY = Buffer.alloc(32, 7).toString('base64url');
  t.after(() => {
    if (oldKey === undefined) delete process.env.THESIS_DELEGATION_KEY;
    else process.env.THESIS_DELEGATION_KEY = oldKey;
  });
  const requests: { model: string; messages: unknown[]; tools?: unknown[]; tool_choice?: unknown }[] = [];
  const calls = { catalog: 0, history: 0 };
  const overview = { devices, start: timestamp('00'), end: timestamp('10'), sampleMinutes: 5, alerts: [] };
  let onRateLimit = () => {};
  const drafts: string[] = [];
  const server = createServer(async (request, response) => {
    const path = request.url?.split('?')[0];
    const json = (data: unknown) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ data }));
    };
    switch (path) {
      case '/api/agent/delegate': {
        const signed = String(request.headers['x-agent-delegation']).split('.')[0];
        const { agentRole } = JSON.parse(Buffer.from(signed, 'base64url').toString());
        return json({ token: agentRole });
      }
      case '/api/agent/catalog':
        assert.equal(request.headers.authorization, 'Bearer coordinator');
        calls.catalog++;
        return json(overview);
      case '/api/agent/overview':
        assert.equal(request.headers.authorization, 'Bearer data');
        return json(overview);
      case '/api/agent/devices/RHF-01/history':
        assert.equal(request.headers.authorization, 'Bearer data');
        calls.history++;
        return json(points);
      case '/v1/chat/completions': {
        let body = '';
        for await (const chunk of request) body += chunk;
        const payload = JSON.parse(body) as (typeof requests)[number];
        requests.push(payload);
        if (payload.model === 'fixture-length' && payload.tools?.length) {
          return stream(response,payload.model,{content:'未完成的采样解释'},'length');
        }
        if (payload.model === 'fixture-bad-nav') {
          return stream(response,payload.model,{content:'已生成回放入口 [E2]。炉温最高 1277.9 °C [E2]。'},'stop');
        }
        if (payload.model === 'fixture-rate-limit' || payload.model === 'fixture-second-limit') {
          onRateLimit();
          response.writeHead(429, { 'Content-Type': 'application/json' });
          return response.end(JSON.stringify({ error: { message: 'fixture rate limit' } }));
        }
        if ((['fixture-loop','fixture-bad-args'].includes(payload.model) && payload.tools?.length) || payload.model === 'fixture-repeat' && !payload.messages.some(message => (message as { role: string }).role === 'tool')) {
          const argumentsText = JSON.stringify({
            taskKind: 'single_trend', deviceCodes: ['RHF-01'], metrics: ['temperature'],
          });
          return stream(response, payload.model, {
            ...(payload.model==='fixture-repeat' ? {content:'请先选择设备。'} : {}),
            tool_calls: [{ index: 0, id: 'call_repeat', type: 'function', function: { name: 'consult_data', arguments: payload.model === 'fixture-bad-args' ? '{}' : argumentsText } }],
          }, 'tool_calls');
        }
        const result = payload.model === 'fixture-provider/flash:free' ? '上一轮最高 1277.9 °C [H1E2]' : '炉温最高 1277.9 °C [E2]';
        return stream(response, payload.model, {
          content: payload.model === 'fixture-length'
            ? result + '。本次未读取电流（工具调用达到上限）。可以委派 `consult_maintenance` 查精轧速度联锁。'
            : result,
        }, 'stop');
      }
      default:
        response.writeHead(404);
        response.end();
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const model = { model: 'fixture-main', api_key: 'unused-local-key', base_url: origin + '/v1' };
  const config: Config = {
    port: 8093, industrialApiBaseUrl: origin + '/api', postgres: {}, mainModel: model, workerModel: model,
    availableModels: [model.model, 'fixture-provider/flash:free', 'fixture-repeat', 'fixture-loop', 'fixture-bad-args', 'fixture-length', 'fixture-rate-limit', 'fixture-second-limit', 'fixture-bad-nav'].map(id => ({
      id, label:id, subtitle:'', mainModel:{...model, model:id}, workerModel:{...model, model:id}, isDefault:id === model.model,
    })),
  };
  const store = { save: async (_task: Task) => {} } as TaskStore;
  async function run(modelId: string, history: Task[] = [], prompt = question, signal = new AbortController().signal,
    catalog = config.availableModels) {
    const chosen = resolveModelOption(config, modelId);
    assert.ok(chosen);
    const task: Task = {
      id: String(requests.length + 1), conversationId: 'same-conversation', owner: 'member', turn: history.length + 1,
      prompt, deviceCode: '', status: 'running', model: chosen.id, createdAt: '', updatedAt: '', result: '', error: '',
      evidence: [], events: [], usage: { input: 0, output: 0 },
    };
    drafts.length=0;
    await runTask(task, 'Bearer human', { ...config, availableModels: catalog, mainModel: chosen.mainModel, workerModel: chosen.workerModel },
      store, signal, text=>drafts.push(text), { history, accessTag: 'same-scope' });
    return task;
  }

  const first = await run('fixture-main');
  assert.equal(first.status, 'completed', first.error);
  assert.equal(requests.length, 1);
  assert.match(JSON.stringify(requests[0].messages), /<untrusted_evidence>.*1277\.9/);
  assert.doesNotMatch(JSON.stringify(requests[0].messages), /\\"series\\"/);
  assert.deepEqual(calls, { catalog: 1, history: 1 });

  const second = await run('fixture-provider/flash:free', [first], '总结上一轮的结论');
  assert.equal(second.status, 'completed', second.error);
  assert.equal(second.conversationId, first.conversationId);
  assert.equal(second.turn, 2);
  assert.equal(requests.at(-1)?.model, 'fixture-provider/flash:free');
  assert.match(JSON.stringify(requests.at(-1)?.messages), /H1E2/);
  assert.match(second.result, /\[H1E2\]/);
  assert.deepEqual(calls, { catalog: 1, history: 1 });

  const repeated = await run('fixture-repeat');
  assert.equal(repeated.status, 'completed', repeated.error);
  assert.doesNotMatch(drafts.join('\n'),/请先选择设备/);
  assert.equal(repeated.evidence.filter(item => item.actor === 'data').length, 1);
  assert.equal(repeated.events.filter(event => event.type === 'delegate_start' && event.actor === 'data').length, 1);
  assert.deepEqual(calls, { catalog: 2, history: 2 });

  const beforeShort = {...calls,requests:requests.length};
  const shortened = await run('fixture-length');
  assert.equal(shortened.status,'completed',shortened.error);
  assert.match(shortened.result,/1277.9/);
  assert.match(shortened.result,/查阅现场规程，核对精轧速度联锁/);
  assert.doesNotMatch(shortened.result + drafts.join('\n'),/consult_maintenance|工具调用达到上限/);
  assert.equal(requests.length-beforeShort.requests,2);
  assert.ok(!requests.at(-1)?.tools?.length);
  assert.deepEqual(calls,{catalog:beforeShort.catalog+1,history:beforeShort.history+1});

  const beforeLoop = requests.length;
  const loop = await run('fixture-loop');
  assert.equal(loop.status, 'completed', loop.error);
  assert.equal(requests.length - beforeLoop, 3);
  assert.ok(!requests.at(-1)?.tools?.length);
  assert.equal(loop.evidence.filter(item => item.actor==='data').length, 1);

  const beforeBadArgs = requests.length;
  const invalidCalls = await run('fixture-bad-args');
  assert.equal(invalidCalls.status,'completed',invalidCalls.error);
  assert.equal(requests.length - beforeBadArgs,3);
  assert.ok(!requests.at(-1)?.tools?.length);

  const beforeSwitch = { ...calls, requests: requests.length };
  const switched = await run('fixture-rate-limit');
  assert.equal(switched.status, 'completed', switched.error);
  assert.equal(switched.model, 'fixture-main');
  assert.equal(switched.requestedModel, 'fixture-rate-limit');
  assert.equal(switched.events.filter(event => event.type === 'model_switch').length, 1);
  assert.deepEqual(requests.slice(beforeSwitch.requests).map(request => request.model), ['fixture-rate-limit', 'fixture-main']);
  assert.match(switched.result, /\[E2\]/);
  assert.deepEqual(calls, { catalog: beforeSwitch.catalog + 1, history: beforeSwitch.history + 1 });

  const limitModels = config.availableModels.filter(option => option.id.endsWith('-limit'));
  const limited = await run('fixture-rate-limit', [], question, new AbortController().signal, limitModels);
  assert.equal(limited.status, 'failed');
  assert.equal(limited.model, 'fixture-second-limit');
  assert.equal(limited.events.filter(event => event.type === 'model_switch').length, 1);
  assert.match(limited.result, /\[E2\].*最高值 1277\.9 °C.*首次越限 2026-11-08 12:05/);
  assert.match(limited.error, /暂时限流.*保留/);

  const controller = new AbortController();
  onRateLimit = () => controller.abort(new TaskAccessError());
  const revoked = await run('fixture-rate-limit', [], question, controller.signal);
  assert.equal(revoked.status, 'cancelled');
  assert.equal(revoked.result, '');

  const readsBeforeMissingCard = calls.history;
  const missingCard = await run('fixture-bad-nav',[],question+'。给这个时段的回放入口。');
  assert.equal(missingCard.status,'failed');
  assert.equal(calls.history,readsBeforeMissingCard+1);
  assert.match(missingCard.result,/最高值 1277\.9 °C/);
  assert.doesNotMatch(missingCard.result+drafts.join(''),/已生成回放入口/);
  assert.match(missingCard.error,/已保留本轮可核验的结果/);
  assert.deepEqual(missingCard.navigation ?? [],[]);
});
