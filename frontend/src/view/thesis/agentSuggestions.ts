import { Bell, Collection, DataAnalysis, DataLine, Document, TrendCharts } from '@element-plus/icons-vue';
import { activeSession, deviceAllows, permission, type Device } from '../../api/thesis';
import type { ContextReference } from './agentComposer';

export function canReadOrders(device: Device) {
  const read = activeSession.value?.granularAccess ? permission.workorderRead : permission.assets;
  return deviceAllows(device, read) || deviceAllows(device, permission.workorders);
}

export function analysisSuggestions(devices: Device[], focus: string, context?: ContextReference) {
  const scope = context?.pair || (focus ? [focus] : []);
  const list = scope.length ? devices.filter(d => scope.includes(d.code)) : devices;
  if (!list.length || (scope.length && list.length !== scope.length)) return [];
  const any = (action: string) => list.some(d => deviceAllows(d, action));
  const history = any(permission.telemetry);
  const orders = list.some(canReadOrders);
  const manual = any(permission.knowledge);
  const subject = focus || '授权设备';
  const items: { title: string; prompt: string; icon: typeof DataAnalysis; compare?: boolean }[] = [];
  if (context?.alertId) {
    if (!any(permission.alarms)) return [];
    if (history) {
      items.push({ title: '越限原因', prompt: '这次越限前后发生了什么？请区分采样事实和待验证原因。', icon: DataAnalysis });
      items.push({ title: '是否恢复', prompt: '告警后有恢复到阈值内的采样吗？请给出时间和依据，区分告警处理状态与末次读数。', icon: DataLine });
    }
    if (orders) items.push({ title: '关联工单', prompt: '核对这条告警和关联工单的状态，告诉我告警发生时间和末次采样时间。', icon: Collection });
    if (manual) items.push({ title: '排查步骤', prompt: '根据这条告警和可查阅的运维手册，列出优先核查项并引用依据。', icon: Document });
    return items;
  }
  if (context?.kind === 'trend') {
    if (!history) return [];
    items.push({ title: '定位突变', prompt: '这段时间何时变化最明显？请列出变化前后的读数和采样缺口。', icon: DataLine });
    items.push({ title: context.pair ? '越限先后' : '越限时段', prompt: context.pair
      ? '对齐这两台设备的采样，哪台先越限？请给出时间和趋势入口。'
      : '按引用的指标和时间范围，列出越限时段和恢复情况。', icon: TrendCharts });
    return items;
  }
  if (context?.kind === 'order') {
    if (!orders) return [];
    items.push({ title: '核对工单进度', prompt: '查一下这张工单的处理状态和已有处理记录。', icon: Collection });
    if (history) items.push({ title: '结合采样核查', prompt: '结合这张工单和设备历史采样，哪些问题还需要现场核查？请引用依据。', icon: DataLine });
    if (manual) items.push({ title: '查阅检修依据', prompt: '结合这张工单和运维手册，列出需要核对的检修项目。', icon: Document });
    return items;
  }
  items.push({ title: focus ? '设备近况' : '查看产线异常', prompt: focus
    ? history ? `最近 ${subject} 运行稳定吗？对照末次读数和近期采样说明。` : `查看 ${subject} 的末次工况和异常指标。`
    : '查看授权设备的末次工况，列出异常设备、指标和时间。', icon: DataAnalysis });
  if (any(permission.alarms)) items.push({ title: '未关闭告警', prompt: `查看${subject}尚未关闭的告警，按严重程度列出处理状态。`, icon: Bell });
  const comparable = (d: Device) => deviceAllows(d, permission.telemetry) && d.metrics.length > 0;
  if (!context && list.some(comparable) && devices.filter(comparable).length >= 2)
    items.push({ title: '对比设备趋势', prompt: '', compare: true, icon: TrendCharts });
  if (orders) items.push({ title: '查询检修记录', prompt: focus ? `查看 ${subject} 的工单` : '查看授权设备最近的检修工单和处理状态。', icon: Collection });
  if (manual) items.push({ title: '查阅运维手册', prompt: focus ? `查阅 ${subject} 的运维手册，列出日常巡检重点及出处。` : '查阅授权运维手册，交接班时需要记录哪些信息？请引用依据。', icon: Document });
  return items;
}
