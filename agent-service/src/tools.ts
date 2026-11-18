import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type, type Static, type TSchema } from 'typebox';
import { IndustrialClient, HttpError, metricSummary, type Overview } from './industrial.js';
import { searchKnowledge } from './knowledge.js';

export function defineTool<P extends TSchema>(name: string, label: string, description: string, parameters: P,
  execute: (args: Static<P>, signal?: AbortSignal) => Promise<unknown>): AgentTool<P> {
  return {
    name, label, description, parameters,
    execute: async (_id, args, signal) => {
      const details = await execute(args, signal);
      return { content: [{ type: 'text', text: JSON.stringify(details) }], details };
    },
  };
}

export function industrialTools(api: IndustrialClient) {
  const codeSchema = Type.String({ minLength: 1, maxLength: 40, description: '从 get_overview 返回的授权设备编码中选择' });
  const timeSchema = Type.Optional(Type.String({ description: 'RFC3339 时间，省略时使用完整回放区间' }));
  async function deviceContext(code: string, from?: string, to?: string) {
    const overview = await api.overview();
    const device = overview.devices.find((item) => item.code === code);
    if (!device) throw new HttpError(403, '当前账号无权读取该设备');
    const start = from ?? overview.start, end = to ?? overview.end;
    if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || Date.parse(start) > Date.parse(end)) {
      throw new Error('时间范围无效，请使用 RFC3339 时间');
    }
    const points = await api.history(code, start, end);
    return { overview, device, points, start, end };
  }
  function direction(overview: Overview, code: string, metric: string) {
    return overview.alerts.find((alert) => alert.deviceCode === code && alert.metric === metric)?.direction ?? 'above';
  }
  return [
    defineTool('get_overview', '读取产线总览', '先获取授权设备、指标、历史回放时间范围。解释“最近”时以回放结束时间为准。', Type.Object({}), async () => {
      const data = await api.overview();
      return { kind: 'overview', title: '授权产线与采样范围', source: '工业平台运行总览', url: '/homePage',
        summary: `${data.workshop}，${data.deviceCount} 台授权设备，${data.sampleCount} 个采样点`, ...data };
    }),
    defineTool('query_alarms', '查询设备告警', '获取授权范围内的历史告警，包括准确触发时间、读数、阈值与方向。',
      Type.Object({ deviceCode: Type.Optional(codeSchema) }), async ({ deviceCode }) => {
        const overview = await api.overview();
        if (deviceCode && !overview.devices.some((device) => device.code === deviceCode)) throw new HttpError(403, '当前账号无权读取该设备');
        const alerts = overview.alerts.filter((alert) => !deviceCode || alert.deviceCode === deviceCode);
        return { kind: 'alarms', title: deviceCode ? `${deviceCode} 告警记录` : '授权设备告警记录', source: '工业平台告警中心', url: '/alerts',
          summary: `共 ${alerts.length} 条历史告警`, alerts };
      }),
    defineTool('query_metric_history', '分析指标采样', '查询一个设备指标的时间序列，返回完整采样统计、首次越限与最多约 60 个绘图采样。选择指标前读取总览。',
      Type.Object({ deviceCode: codeSchema, metric: Type.String({ minLength: 1, maxLength: 40 }), from: timeSchema, to: timeSchema }),
      async ({ deviceCode, metric, from, to }) => {
        const { overview, device, points } = await deviceContext(deviceCode, from, to);
        const spec = device.metrics.find((item) => item.key === metric);
        if (!spec) throw new Error('设备没有该指标，请按总览返回的指标编码查询');
        const stats = metricSummary(points, metric, spec.threshold, direction(overview, deviceCode, metric));
        return { kind: 'history', title: `${device.name} · ${spec.name}`, source: '工业平台历史采样', url: '/dataCenter?code=' + encodeURIComponent(deviceCode),
          summary: `${stats.sampleCount} 个采样，范围 ${stats.minimum}–${stats.maximum} ${spec.unit}，首次越限 ${stats.firstBreach?.time ?? '无'}`,
          deviceCode, metric, unit: spec.unit, ...stats };
      }),
    defineTool('compare_metrics', '对齐比较指标', '对齐两个设备指标的时间序列并计算皮尔逊相关系数及各自首次越限时刻。相关系数用于关联分析。',
      Type.Object({ leftCode: codeSchema, leftMetric: Type.String(), rightCode: codeSchema, rightMetric: Type.String(), from: timeSchema, to: timeSchema }),
      async ({ leftCode, leftMetric, rightCode, rightMetric, from, to }) => {
        const [left, right] = await Promise.all([deviceContext(leftCode, from, to), deviceContext(rightCode, from, to)]);
        const ls = left.device.metrics.find((item) => item.key === leftMetric);
        const rs = right.device.metrics.find((item) => item.key === rightMetric);
        if (!ls || !rs) throw new Error('指标编码无效，请读取总览中的指标列表');
        const rightValues = new Map(right.points.map((point) => [point.time, point.values[rightMetric]]));
        const pairs = left.points.flatMap((point) => {
          const x = point.values[leftMetric], y = rightValues.get(point.time);
          return Number.isFinite(x) && y !== undefined && Number.isFinite(y) ? [[x, y]] : [];
        });
        if (pairs.length < 2) throw new Error('重叠时间范围内的有效采样不足');
        const n = pairs.length;
        const mx = pairs.reduce((sum, row) => sum + row[0], 0) / n;
        const my = pairs.reduce((sum, row) => sum + row[1], 0) / n;
        let xx = 0, yy = 0, xy = 0;
        for (const [x, y] of pairs) { xx += (x - mx) ** 2; yy += (y - my) ** 2; xy += (x - mx) * (y - my); }
        const correlation = xx && yy ? Number((xy / Math.sqrt(xx * yy)).toFixed(4)) : null;
        return { kind: 'comparison', title: `${leftCode} ${ls.name} / ${rightCode} ${rs.name}`, source: '工业平台对齐采样统计',
          summary: `${n} 个对齐采样，相关系数 ${correlation ?? '无定义（恒定序列）'}`, alignedSamples: n, correlation,
          left: { deviceCode: leftCode, metric: leftMetric, unit: ls.unit, ...metricSummary(left.points, leftMetric, ls.threshold, direction(left.overview, leftCode, leftMetric)) },
          right: { deviceCode: rightCode, metric: rightMetric, unit: rs.unit, ...metricSummary(right.points, rightMetric, rs.threshold, direction(right.overview, rightCode, rightMetric)) } };
      }),
    defineTool('search_knowledge', '检索运维知识', '检索本项目热轧排查指引。返回带文档与章节来源的知识片段，作为建议依据。',
      Type.Object({ query: Type.String({ minLength: 2, maxLength: 500 }) }), async ({ query }) => {
        const chunks = await searchKnowledge(query);
        return { kind: 'knowledge', title: '运维知识检索', source: '热轧产线回放分析指引',
          summary: `${chunks.length ? '命中 ' + chunks.length + ' 个相关章节' : '项目知识库中没有匹配章节'}`, chunks };
      }),
  ];
}
