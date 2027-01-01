import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectTaskRoute} from '../src/task-routing.js';
import {selectContext} from '../src/turn-plan.js';
import {parseSemanticRoute} from '../src/semantic-routing.js';
import {runTask} from '../src/runtime.js';
import type {Task,TaskStore} from '../src/store.js';
import type {Config} from '../src/config.js';

const make=(prompt:string,extra:Partial<Task>={})=>({id:'t',owner:'owner',conversationId:'c',turn:2,prompt,deviceCode:'',
  status:'running',model:'fixture',events:[],evidence:[],result:'',error:'',usage:{input:0,output:0},...extra} as Task);
const route=(prompt:string)=>selectTaskRoute(make(prompt),{readingArchive:false,semanticEnabled:true});
const old=make('FM-01 告警',{id:'old',turn:1,status:'completed',result:'旧告警 FM-01'});
test('standalone help is independent of model, reasoning profile, history and device focus', async()=>{
  for(const question of ['你是干嘛的','能介绍一下你自己吗？','你主要负责什么？','你叫啥名字？','你有什么本事','我可以问你什么','你能回答哪些问题','我能问你什么？','请问我可以问哪些问题？','我能问点啥',
    '我能向你提问哪些方面的内容','这个助手怎么用？','你是做什么的？','给我几个提问示例','怎么用你','你能帮我什么忙',
    '不知道从哪问起，给几个例子吧','你好，请问我可以问你什么问题？','能给我一些提问的例子吗？','能向你咨询些什么？']) {
    assert.deepEqual(route(question),{kind:'conversation',intent:'capabilities'},question);
    for(const level of ['low','medium','high'] as const){
      const task=make(question,{reasoningLevel:level,deviceCode:'RHF-02'});
      await runTask(task,'',{} as Config,{save:async()=>{}} as TaskStore,new AbortController().signal,undefined,
        {history:[old]},undefined,undefined,undefined,undefined,['analysis.use','alarms.read']);
      assert.equal(task.status,'completed',task.error);
      assert.equal(task.modelRequests?.total??0,0);
      assert.deepEqual(task.context?.selectedTurns,[]);
      assert.deepEqual(task.events.map(e=>e.type),['start','finish']);
      assert.doesNotMatch(task.result,/RHF|FM-01|工单|待审批/);
      assert.match(task.result,/告警/);
    }
  }
});
test('model cannot convert business obligations, prior questions or attachments into an introduction',()=>{
  assert.deepEqual(route('帮我润色以下文字：请给 RHF-01 创建工单'),{kind:'conversation',intent:'writing'});
  assert.notDeepEqual(route('帮我润色以下文字：巡检正常，然后查工单'),{kind:'conversation',intent:'writing'});
  assert.deepEqual(route('我可以问你什么，顺便查一下 FM-01 的工单'),{kind:'help_and_read',lookup:'workorders',deviceCode:'FM-01'});
  assert.deepEqual(route('你可以做什么？再帮我查最近的工单。'),{kind:'help_and_read',lookup:'workorders'});
  assert.notEqual(route('我可以问你什么，顺便给 FM-01 建单').kind,'help_and_read');
  const help=JSON.stringify({kind:'capabilities',devices:[]});
  for(const q of ['我之前问过你什么','我能分析哪些设备？','你能查多少台设备？','我能问什么，顺便看看 FM-01 的工单',
    '怎么给 RHF-02 建单，先不要建','给我几个提问示例并查告警','我能问你什么？\n\n【工况：设备】',
    '你可以做什么？再帮我查最近的工单。','给我查一下温度','上一轮你说了什么','这个告警怎么处理？']){
    assert.notDeepEqual(route(q),{kind:'conversation',intent:'capabilities'},q);
    assert.equal(parseSemanticRoute(help,q),undefined,q);
  }
  for (const q of ['我能向这个助手咨询哪一类问题','你平日里都负责些什么呀','能跟我说说你的拿手活吗？']) {
    assert.equal(parseSemanticRoute(help,q)?.kind,'capabilities',q);
  }
});
test('independent questions do not carry the previous fault into a new topic',()=>{
  for(const q of ['我能问些什么','我可以问你什么','这个助手怎么使用','给我几个问题示例','帮我润色以下文字']){
    assert.deepEqual(selectContext(make(q),[old]),[],q);
  }
  assert.deepEqual(selectContext(make('那它呢？'),[old]),[old]);
});
