import type {TaskRoute} from './task-routing.js';

// Every new route needs an explicit execution boundary. An interpretation
// can select a read workflow but cannot acquire a mutation capability.
export const routePolicy={
  planner:'interpret',semantic:'interpret',
  conversation:'conversation',
  read_stop:'stop',clarify_reference:'stop',clarify_device:'stop',clarify_order:'stop',ask_workorder_details:'stop',
  observation:'evidence',restate_read:'evidence',comparison_follow_up:'evidence',
  record_query:'records',business_read:'records',feed_read:'records',workorder_list:'records',order_detail:'records',
  notice_and_requests:'records',handover_records:'records',quick_lookup:'records',help_and_read:'records',
  endpoint:'measurement',process_review:'measurement',period_review:'measurement',metric_review:'measurement',
  incident:'dependency',conditional_read:'dependency',workorder_advice:'dependency',manual_excerpt:'dependency',
  alarm_diagnosis:'dependency',alert_review:'dependency',alert_status:'dependency',alert_advice:'dependency',
  permission_check:'scope',recent_device:'scope',maintenance_review:'scope',repeat_trend:'scope',
  comparison_trend:'navigation',replay_review:'navigation',scene_access:'navigation',
  workorder:'action',prefetch:'prefetch',
} as const satisfies Record<TaskRoute['kind'],string>;

export function executionBoundary(route:TaskRoute) {
  const kind=routePolicy[route.kind];
  // Prefetch and the general planner can precede an explicitly authorized
  // action. A proposed write still requires the separate action policy.
  return {interpret:kind==='interpret',
    readOnly:kind==='action'?route.kind==='workorder' && route.request.mode==='read':
      kind!=='interpret' && kind!=='prefetch'};
}
