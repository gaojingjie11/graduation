import type { Device } from './industrial.js';
import type { Evidence } from './store.js';

type Channel = { deviceCode: string; metric: string } & Record<string, unknown>;

const categories = {
  state: ['no_data', 'unmonitored', 'normal', 'breach'],
  trend: ['unavailable', 'stable', 'rising', 'falling'],
  durationBand: ['none', 'brief', 'sustained', 'prolonged'],
  recovery: ['unknown', 'not_needed', 'ongoing', 'recovered'],
} as const;

function category(value: unknown, allowed: readonly string[]) {
  return typeof value === 'string' && allowed.includes(value) ? value : undefined;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const timestamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
function numericFields(value: Record<string,unknown>, fields: string[]) {
  return Object.fromEntries(fields.filter(key=>finite(value[key])).map(key=>[key,value[key]]));
}
function timedValue(value: unknown, key: string) {
  if (!value || typeof value !== 'object') return undefined;
  const point=value as Record<string,unknown>;
  if (timestamp(point.time) && finite(point[key])) return {time:point.time,[key]:point[key]};
}
function observedBreachWindows(data: Channel) {
  return Array.isArray(data.breachWindows) ? data.breachWindows.flatMap((window: unknown) => {
    if (!window || typeof window!=='object') return [];
    const item=window as Record<string,unknown>;
    if (!timestamp(item.start) || !timestamp(item.end) || !finite(item.peakValue)) return [];
    const durationMinutes = (Date.parse(item.end) - Date.parse(item.start)) / 60000;
    return durationMinutes >= 0
      ? [{start:item.start,end:item.end,durationMinutes,peakValue:item.peakValue,recovered:item.recovered===true}] : [];
  }) : undefined;
}
function quantitative(data: Channel, windows: ReturnType<typeof observedBreachWindows>) {
  return {
    ...numericFields(data,['sampleCount','minimum','maximum','average','stdDev','slopePerHour','threshold']),
    thresholdDirection:category(data.thresholdDirection,['above','below']),
    changePoint:timedValue(data.changePoint,'delta'),
    firstBreach:timedValue(data.firstBreach,'value'),
    breachWindows:windows?.slice(0,12),
    ...(Array.isArray(data.breachWindows) && data.breachWindows.length>12 ? {breachWindowCount:data.breachWindows.length} : {}),
  };
}

// Convert either sampling statistics or Go diagnostics to the same categorical handoff.
export function maintenanceEvidence(records: Evidence[], authorized: Device[]) {
  const devices = new Map(authorized.map(device => [device.code, device]));
  function channel(value: unknown, forceRedaction = false) {
    if (!value || typeof value !== 'object') return;
    const data = value as Channel;
    const device=devices.get(data.deviceCode);
    const spec=device?.metrics.find(metric=>metric.key===data.metric);
    if (!spec) return;
    const { deviceCode, metric, sampleCount, minimum, maximum, firstValue, lastValue, threshold, thresholdDirection, breachCount } = data;
    const state = category(data.state, categories.state);
    if (state) {
      return { deviceCode, metric, state, trend: category(data.trend, categories.trend),
        durationBand: category(data.durationBand, categories.durationBand),
        recovery: category(data.recovery, categories.recovery), redacted: true };
    }
    if (forceRedaction || !device?.permissions?.includes('telemetry.read') || data.redacted===true) return;
    const hasThreshold = typeof threshold === 'number' && (thresholdDirection === 'above' || thresholdDirection === 'below');
    const breached = hasThreshold && typeof breachCount === 'number' && breachCount > 0;
    const breachedLast = hasThreshold && typeof lastValue === 'number' &&
      (thresholdDirection === 'above' ? lastValue > threshold : lastValue < threshold);
    let trend = 'unavailable';
    if (typeof sampleCount === 'number' && sampleCount > 1 && typeof firstValue === 'number' &&
        typeof lastValue === 'number' && typeof minimum === 'number' && typeof maximum === 'number') {
      const band = (maximum - minimum) * 0.1;
      trend = lastValue - firstValue > band ? 'rising' : firstValue - lastValue > band ? 'falling' : 'stable';
    }
    const windows = observedBreachWindows(data);
    const minutes = windows?.reduce((sum, window) => sum + window.durationMinutes, 0);
    const latestBreach = windows?.at(-1);
    return { deviceCode, metric, unit:spec.unit, state: !hasThreshold ? 'unmonitored' : breached ? 'breach' : 'normal',
      trend, durationBand: !breached ? 'none' : minutes === undefined ? undefined : minutes < 30 ? 'brief' : minutes < 120 ? 'sustained' : 'prolonged',
      recovery: !hasThreshold ? 'unknown' : !breached ? 'not_needed' : breachedLast ? 'ongoing' : latestBreach?.recovered ? 'recovered' : 'unknown',
      redacted: false, ...quantitative(data, windows) };
  }
  return records.flatMap((item): Record<string, unknown>[] => {
    if (!item.data || typeof item.data !== 'object') return [];
    const data = item.data as Record<string, unknown>;
    if (item.tool === 'query_metric_history') {
      const result = channel(data);
      return result ? [{ evidenceId: item.id, ...result }] : [];
    }
    if (item.tool === 'compare_metrics') {
      const left = channel(data.left,data.redacted===true), right = channel(data.right,data.redacted===true);
      const lead = data.breachLeadMinutes;
      const sequence = category(data.sequence, ['first_leads', 'second_leads', 'simultaneous', 'insufficient']) ??
        (typeof lead !== 'number' ? 'insufficient' : lead > 0 ? 'first_leads' : lead < 0 ? 'second_leads' : 'simultaneous');
      if (!left || !right) return [];
      const redacted=data.redacted===true || left.redacted || right.redacted;
      return [{evidenceId:item.id,left,right,sequence,redacted,
        ...(!redacted ? numericFields(data,['correlation','peakCorrelation','lagMinutes','breachLeadMinutes']) : {})}];
    }
    if (item.tool === 'scan_workshop_anomalies' && Array.isArray(data.results)) {
      const results = data.results.map(value=>channel(value)).filter(Boolean);
      return results.length ? [{ evidenceId: item.id, results }] : [];
    }
    return [];
  });
}
