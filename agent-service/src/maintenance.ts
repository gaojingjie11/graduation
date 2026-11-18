import type { Device } from './industrial.js';
import type { Evidence } from './store.js';

type Channel = { deviceCode: string; metric: string } & Record<string, unknown>;

// The worker may read validated statistics for this turn. Whole overviews, conversation
// memory, raw samples and free-form coordinator text never become handoff payloads.
export function maintenanceEvidence(records: Evidence[], authorized: Device[]) {
  const devices = new Map(authorized.map(d => [d.code, d]));
  function channel(value: unknown) {
    if (!value || typeof value !== 'object') return;
    const series = value as Channel;
    const device = devices.get(series.deviceCode);
    const metric = device?.metrics.find(m => m.key === series.metric);
    if (!device || !metric) return;
    const statistics: Record<string, number> = {};
    for (const field of ['sampleCount','minimum','maximum','average','firstValue','lastValue','breachCount','threshold']) {
      const value = series[field];
      if (typeof value === 'number' && Number.isFinite(value)) statistics[field] = value;
    }
    const timestamp = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : undefined;
    const breach = series.firstBreach as { time?: unknown; value?: unknown } | null;
    return { deviceCode: device.code, name: device.name, metric: metric.key, unit: metric.unit, from: timestamp(series.from),
      to: timestamp(series.to), ...statistics, firstBreach: breach && timestamp(breach.time) && typeof breach.value === 'number'
        ? { time: timestamp(breach.time), value: breach.value } : null };
  }
  return records.flatMap((e): Record<string, unknown>[] => {
    if (e.tool === 'query_metric_history') {
      const data = channel(e.data);
      return data ? [{ evidenceId: e.id, kind: 'history', ...data }] : [];
    }
    if (e.tool !== 'compare_metrics') return [];
    const data = e.data as { left: unknown; right: unknown; correlation: unknown; alignedSamples: unknown };
    const left = channel(data.left), right = channel(data.right);
    if (!left || !right) return [];
    return [{ evidenceId: e.id, kind: 'comparison', left, right,
      correlation: typeof data.correlation === 'number' ? data.correlation : null,
      alignedSamples: typeof data.alignedSamples === 'number' ? data.alignedSamples : undefined }];
  });
}
