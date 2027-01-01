import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planTurn} from '../src/operations-plan.js';
import {checkDelivery,turnTargets,type TurnTarget} from '../src/turn-delivery.js';
import type {Task,Evidence} from '../src/store.js';

const receipt=(actor:Evidence['actor'],tool:string,data:unknown,id='E1')=>({actor,tool,data,id} as Evidence);
const task=(prompt:string,evidence:Evidence[]=[])=>({owner:'a',deviceCode:'',prompt,evidence} as Task);
const plan=(prompt:string)=>planTurn(task(prompt),{history:[]},true);
const records=(scope:Record<string,unknown>,id='E1')=>receipt('coordinator','query_platform_records',
  {recordType:'workorders',records:[],...scope},id);

test('bounded reads have explicit read-only routes before any sampling or write preflight',()=>{
  for (const [prompt,kind,goals] of [
    ['你觉得一号引风机要不要建单？','workorder_advice',['history','workorders']],
    ['按手册说明 IDF-01 转速低先查什么，不要查采样。','manual_excerpt',['knowledge']],
    ['为什么 IDF-01 最近会出现转速告警？结合实际数据和手册说明。','alarm_diagnosis',['alarms']],
  ] as const) {
    const turn=plan(prompt);
    assert.equal(turn.route.kind,kind);
    assert.equal(turn.readOnly,true);
    assert.deepEqual(turn.goals,goals);
    assert.ok(turn.targets.every(t=>t.deviceCode==='IDF-01'));
    assert.equal(turn.requestedAction,undefined);
  }
  assert.notEqual(plan('为什么 IDF-01 最近会出现转速告警？结合实际数据和手册说明，另外查工单。').route.kind,'alarm_diagnosis');
});

test('a denied second device cannot be hidden by an empty first list or a repeated read',()=>{
  const {targets}=plan('分别查看 RHF-01 和 IDF-01 的工单。只读。');
  const query=task('',[records({deviceCode:'RHF-01'}),records({deviceCode:'RHF-01'},'E2'),
    records({deviceCode:'IDF-01',availability:'denied'},'E3')]);
  const result=checkDelivery(query,targets);
  assert.deepEqual(result.missing,['workorders']);
  assert.deepEqual(result.deliveries,[
    {goal:'workorders',deviceCode:'RHF-01',ref:'E1',state:'verified'},
    {goal:'workorders',deviceCode:'IDF-01',ref:'E3',state:'denied'},
  ]);
  query.evidence.push(records({deviceCode:'IDF-01'},'E4'));
  assert.deepEqual(checkDelivery(query,targets).missing,[]);
});

test('wrong alert, agent, order, device or metric do not satisfy a requested goal',()=>{
  const deviceCode='IDF-01';
  const targets=turnTargets({kind:'alert_status',reference:{question:'有工单吗',alertId:'A1',deviceCode}});
  const query=task('',[receipt('data','query_alarms',{alerts:[{id:'A2',deviceCode}]}),records({deviceCode},'E2')]);
  assert.deepEqual(checkDelivery(query,targets).missing,['alarms','workorders']);
  query.evidence.push(records({deviceCode,alertId:'A1'},'E3'));
  assert.deepEqual(checkDelivery(query,targets).missing,['alarms']);
  const items:TurnTarget[]=[{goal:'workorders',deviceCode,workorderId:'WO-1'},
    {goal:'history',deviceCode,metric:'rpm'},{goal:'knowledge',deviceCode}];
  query.evidence.push(records({deviceCode,records:[{deviceCode,id:'WO-2'}]}),
    receipt('data','query_metric_history',{deviceCode,kind:'history',metric:'temperature'}),
    receipt('coordinator','search_knowledge',{deviceCodes:[deviceCode],chunks:[]}));
  assert.deepEqual(checkDelivery(query,items).missing,['workorders','history','knowledge']);
});

test('proposal IDs require a matching coordinator receipt, including after another lookup fails',()=>{
  const entry=task('',[receipt('coordinator','propose_action',{kind:'proposal',id:'P-1'})]);
  const targets:TurnTarget[]=[{goal:'proposal'},{goal:'notices'}];
  entry.proposals=['P-2'];
  assert.deepEqual(checkDelivery(entry,targets,['notices']).missing,['proposal','notices']);
  entry.proposals=['P-1'];
  assert.deepEqual(checkDelivery(entry,targets).missing,['notices']);
  entry.evidence[0].actor='data';
  assert.deepEqual(checkDelivery(entry,targets).missing,['proposal','notices']);
});
