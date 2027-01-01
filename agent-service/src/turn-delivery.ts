import {isDeepStrictEqual} from 'node:util';
import type {QueryStep} from './record-query.js';
import type { Evidence, Task } from './store.js';
import type { TaskRoute } from './task-routing.js';

export type TurnGoal='alarms'|'workorders'|'notices'|'access_requests'|'proposal'|'history'|'knowledge';
export type TurnTarget={
  query?:QueryStep;
  position?:number;statistic?:'average'|'series';window?:{from:string;to:string};goal:TurnGoal; deviceCode?:string; metric?:string; alertId?:string; workorderId?:string; recordId?:string;
};
export type Delivery=TurnTarget & {state:'verified'|'missing'|'denied';ref?:string};

// Keep one obligation per requested object even when multiple reads use the
// same tool. The old goals/missingGoals arrays remain a summary by category.
export function turnTargets(route:TaskRoute):TurnTarget[] {
  switch (route.kind) {
    case 'endpoint': return [{goal:'history',deviceCode:route.code,metric:route.key}];
    case 'process_review': return route.channels.map(c=>({goal:'history',deviceCode:c.code,metric:c.key}));
    case 'period_review': return route.metrics.map(metric=>({goal:'history',deviceCode:route.code,metric}));
    case 'incident': return [{goal:'alarms',deviceCode:route.plan.code}];
    case 'conditional_read': return route.devices.map(deviceCode=>({goal:'alarms',deviceCode}));
    case 'metric_review': return [
      ...route.devices.map(deviceCode=>({goal:'history' as const,deviceCode,metric:route.metric})),
      ...(route.manual?route.devices.map(deviceCode=>({goal:'knowledge' as const,deviceCode})):[]),
    ];
    case 'business_read': return route.steps.map(({kind,deviceCode,recordId})=>({goal:kind,deviceCode,recordId}));
    case 'feed_read': return route.feeds.map(goal=>({goal}));
    case 'handover_records': case 'notice_and_requests': return [{goal:'notices'},{goal:'access_requests'}];
    case 'order_detail': return [{goal:'workorders',deviceCode:route.deviceCode,workorderId:route.workorderId}];
    case 'workorder_list': return route.devices.map(deviceCode=>({goal:'workorders',deviceCode}));
    case 'workorder': return route.request.mode==='read' ? [{goal:'workorders',deviceCode:route.request.deviceCode}] : [];
    case 'workorder_advice': return [{goal:'history',deviceCode:route.deviceCode},{goal:'workorders',deviceCode:route.deviceCode}];
    case 'manual_excerpt': return [{goal:'knowledge',deviceCode:route.deviceCode}];
    case 'alarm_diagnosis': return [{goal:'alarms',deviceCode:route.deviceCode}];
    case 'alert_status': case 'alert_advice': {
      const {deviceCode,alertId,statusOnly}=route.reference;
      const targets:TurnTarget[]=[{goal:'alarms',deviceCode,alertId}];
      if (!statusOnly) targets.push({goal:'workorders',deviceCode,alertId});
      return targets;
    }
    case 'repeat_trend': return [{goal:'history',deviceCode:route.deviceCode,metric:route.metric}];
    case 'help_and_read': case 'quick_lookup':
      switch(route.lookup) {
        case 'workorders': return [{goal:'workorders',deviceCode:route.kind==='help_and_read'?route.deviceCode:undefined}];
        case 'notices': case 'alarms': return [{goal:route.lookup}];
        case 'my_requests': case 'pending_requests': case 'access_requests': return [{goal:'access_requests'}];
      }
  }
  return [];
}

export function proposalReceipt(task:Task) {
  return task.evidence.find(item=>{
    const data=item.data as {kind?:string;id?:string}|undefined;
    return item.actor==='coordinator' && item.tool==='propose_action' && data?.kind==='proposal' &&
      !!data.id && task.proposals?.includes(data.id);
  });
}

type Data={
  from?:string;to?:string;coverage?:{requestedFrom:string;requestedTo:string};kind?:string;deviceCode?:string;deviceCodes?:string[];metric?:string;chunks?:unknown[];
  alertId?:string;alerts?:{id:string;deviceCode:string}[];alertsTruncated?:boolean;stats?:{totalCount:number};
  availability?:string;recordType?:string;records?:{id:string;deviceCode?:string}[];
};

function matches(target:TurnTarget,item:Evidence):boolean {
  const {goal,deviceCode,metric,alertId,workorderId}=target;
  const data=item.data as Data|undefined;
  if (!data || data.availability==='denied') return false;
  if (target.query) {
    const q=item.data as {query?:QueryStep;window?:TurnTarget['window'];kind?:string};
    return item.tool==='query_record_set' && item.actor===(goal==='alarms'?'data':'coordinator') &&
      q.kind==='record_set' && deviceCode===data.deviceCode && goal===data.recordType &&
      isDeepStrictEqual(q.query,target.query) && isDeepStrictEqual(q.window,target.window);
  }
  if (goal==='knowledge') return item.actor==='maintenance' && item.tool==='search_knowledge' &&
    Array.isArray(data.chunks) && (!deviceCode || !!data.deviceCodes?.includes(deviceCode));
  if (goal==='alarms') {
    if (item.actor!=='data' || item.tool!=='query_alarms' || !Array.isArray(data.alerts) ||
        data.alertsTruncated || (data.stats && data.stats.totalCount!==data.alerts.length)) return false;
    if (target.window && (data.from!==target.window.from || data.to!==target.window.to ||
        data.alerts.some(a=>a.deviceCode!==deviceCode))) return false;
    if (alertId) return data.alerts.length===1 && data.alerts[0]?.id===alertId &&
      (!deviceCode || data.alerts[0].deviceCode===deviceCode);
    return !deviceCode || data.deviceCode===deviceCode;
  }
  if (deviceCode && data.deviceCode!==deviceCode) return false;
  if (goal==='history') return item.actor==='data' && item.tool==='query_metric_history' &&
    (!target.window || (data.coverage?.requestedFrom===target.window.from && data.coverage.requestedTo===target.window.to)) &&
    (!metric || data.metric===metric) && ['history','diagnostic','no_samples'].includes(data.kind ?? '');
  if (item.actor!=='coordinator' || item.tool!=='query_platform_records' || data.recordType!==goal ||
      !Array.isArray(data.records) || data.alertId!==alertId) return false;
  if (deviceCode && data.records.some(row=>row?.deviceCode!==deviceCode)) return false;
  const id=workorderId ?? target.recordId;
  return !id || (data.records.length===1 && data.records[0]?.id===id);
}

// A read with zero rows can resolve a list request. A denial, a stale receipt
// or an unrelated device never proves a successful lookup.
export function checkDelivery(task:Task,targets:TurnTarget[],failed:TurnGoal[]=[],
    outcomes:('complete'|'denied'|'partial'|'clarification')[]=[]) {
  const deliveries=targets.map((target,index):Delivery=>{
    const receipt=target.goal==='proposal' ? proposalReceipt(task) : task.evidence.find(item=>matches(target,item));
    if (receipt && (!outcomes[index] || outcomes[index]==='complete') && !failed.includes(target.goal)) return {...target,state:'verified',ref:receipt.id};
    const denial=task.evidence.find(item=>{
      const data=item.data as Data|undefined;
      return item.actor==='coordinator' && item.tool==='query_platform_records' &&
        data?.availability==='denied' && data.recordType===target.goal && data.deviceCode===target.deviceCode;
    });
    if (denial) return {...target,state:'denied',ref:denial.id};
    return {...target,state:outcomes[index]==='denied'?'denied':'missing'};
  });
  const missing=[...new Set(deliveries.filter(d=>d.state!=='verified').map(d=>d.goal))];
  return {deliveries,missing};
}
