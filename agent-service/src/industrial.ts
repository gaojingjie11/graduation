import { createHash } from 'node:crypto';
import { vaultTrace, type VaultTrace } from './vault-trace.js';
import type { KnowledgeResult, SearchChunk } from './knowledge.js';
import { IndustrialToolError } from './tool-errors.js';
import type { DelegatedAccess } from './delegation.js';
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export interface Session { username: string; name: string; permissions: string[]; agentScope: string; legacyAgentScope: boolean; legacyTaskScope?: string }
export const canUseKnowledge = (session: Session) => session.permissions?.includes('knowledge.read') === true;
export type ThresholdDirection = 'above' | 'below';
export interface Device {
  code: string; name: string; area: string; type: string; status?: string;
  group?: { id: string; name: string }; permissions?: string[];
  metrics: { key: string; name: string; unit: string; threshold?: number; direction?: ThresholdDirection }[];
  latest?: Record<string, number>;
}
export interface Point { time: string; values: Record<string, number>; sampleMinutes?: number }
export interface Alert {
  id: string; deviceCode: string; deviceName: string; title: string; occurredAt: string;
  metric: string; value?: number; threshold?: number; direction: ThresholdDirection; unit?: string; action?: string;
  dispositionStatus?: string; workorderId?: string; severity?: string;
}
export interface Overview {
  workshop: string; start: string; end: string; datasetStart?: string; replayEnd?: string; sampleMinutes: number;
  deviceCount: number; sampleCount: number; devices: Device[]; alerts: Alert[];
}
export interface AccessLevel { level: number; levels?: number[]; groupId: string; telemetry?: boolean }
export interface Proposal {
  id: string; actionType: string; deviceCode?: string; title: string; summary: string;
  payload: Record<string, unknown>; status: string; result?: Record<string,unknown>;
}
export class IndustrialClient {
  constructor(private baseUrl: string, private token: string, private signal?: AbortSignal, private assertion?: string,
    private credentials?: () => Promise<DelegatedAccess>, private onVaultTrace?: (trace: VaultTrace) => void) {}
  get<T>(path: string, params?: Record<string, string>) { return this.request<T>('GET', path, params); }
  private async request<T>(method: string, path: string, params?: Record<string, string>, data?: unknown, assertion = this.assertion): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value);
    const signal = this.signal ? AbortSignal.any([this.signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000);
    const delegated = await this.credentials?.();
    const authorization = delegated?.authorization ?? this.token;
    assertion = delegated?.assertion ?? assertion;
    let response: Response;
    try {
      response = await fetch(url, { method, headers: {
        Authorization: authorization, ...(assertion ? { 'X-Agent-Delegation': assertion } : {}),
        ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
      }, body: data === undefined ? undefined : JSON.stringify(data), signal });
    } catch (error) {
      if (this.signal?.aborted) throw error;
      throw new HttpError(503, '无法连接本机工业数据服务');
    }
    const timing = response.headers.get('X-Thesis-Vault-Timing');
    if (timing && this.onVaultTrace) {
      let trace: VaultTrace | undefined;
      try { trace = vaultTrace(JSON.parse(timing)); } catch { /* Invalid instrumentation cannot change business results. */ }
      if (trace) this.onVaultTrace(trace);
    }
    const body = await response.json() as { data: T; message: string };
    if (!response.ok) throw new HttpError(response.status, body.message || '工业接口请求失败');
    return body.data;
  }
  session() { return this.get<Session>('/session'); }
  browserDevices() { return this.get<Device[]>('/devices'); }
  exchange(assertion: string) { return this.request<{token: string}>('POST','/agent/delegate',undefined,undefined,assertion); }
  catalog() { return this.get<Omit<Overview,'alerts' | 'sampleCount'> & {requestableGroupRoles?: {groupId:string; groupName:string; roleId:string; roleName:string}[]}>('/agent/catalog'); }
  overview() { return this.get<Overview>('/agent/overview'); }
  diagnose(code: string, params: Record<string, string>) {
    return this.get<Record<string, unknown>>('/agent/diagnose/' + encodeURIComponent(code), params);
  }
  knowledgeAccess(codes: string[]) { return this.get<{devices: Record<string,AccessLevel>}>('/agent/knowledge-access', {devices: codes.join(',')}); }
  searchVaultKnowledge(focus: string, codes: string[], scope?: 'equipment' | 'individual' | 'general') {
    return this.get<Omit<KnowledgeResult,'chunks'> & {chunks:SearchChunk[]}>('/agent/knowledge/search',
      {focus, devices: codes.join(','), ...(scope ? {scope} : {})});
  }
  records(kind: string, deviceCode?: string) {
    return this.get<Record<string, unknown>[]>('/agent/records/' + encodeURIComponent(kind), deviceCode ? { deviceCode } : undefined);
  }
  alertWorkorders(alertId: string, deviceCode: string) {
    return this.get<Record<string, unknown>[]>('/agent/alerts/' + encodeURIComponent(alertId) + '/workorders', {deviceCode});
  }
  propose(actionType: string, payload: Record<string, unknown>) {
    // The gateway scopes this key to the authenticated owner and task. A revised
    // title or priority must conflict with the first draft, not create another card.
    const target = ['deviceCode','groupId','alertId','workorderId','roleId','requestId'].map(key => payload[key] ?? '');
    const operationId = createHash('sha256').update(JSON.stringify([actionType,...target])).digest('hex');
    return this.request<Proposal>('POST','/agent/proposals',undefined,{actionType,payload,operationId});
  }
  history(code: string, from: string, to: string) {
    return this.get<Point[]>('/agent/devices/' + encodeURIComponent(code) + '/history', { from, to });
  }
}

type TimeWindow = {from:string; to:string};

// A sample accounts for at most its own sampling period. Clip intervals to the query and count overlaps once.
export function samplingCoverage(rows: Point[], window: TimeWindow) {
  const start = Date.parse(window.from), end = Date.parse(window.to);
  let cursor = start, coveredMs = 0, gaps = 0;
  for (const row of rows) {
    const at = Date.parse(row.time);
    if (at < start || at > end) continue;
    if (at > cursor) gaps++;
    const until = Math.min(end, at + (row.sampleMinutes ?? 5) * 60000);
    coveredMs += Math.max(0, until - Math.max(cursor, at));
    cursor = Math.max(cursor, until);
  }
  if (cursor < end) gaps++;
  return {requestedFrom:window.from, requestedTo:window.to, coveredMinutes:coveredMs / 60000,
    missingMinutes:Math.max(0,end-start-coveredMs) / 60000, gapCount:gaps};
}

// Keep points that explain the statistics, then fill the remaining chart budget in time order.
function chartSeries(rows: Point[], values: number[], segments: number[], essential: number[], boundaries: number[]) {
  const budget = 60;
  const selected = new Set(essential);
  if (rows.length <= budget) rows.forEach((_, index) => selected.add(index));
  else {
    for (const index of boundaries) {
      if (selected.size === budget) break;
      selected.add(index);
    }
    for (let i = 1; i < budget - 1 && selected.size < budget; i++) {
      selected.add(Math.round(i * (rows.length - 1) / (budget - 1)));
    }
  }
  const indices = [...selected].sort((a, b) => a - b);
  return indices.map((index, i) => ({
    time: rows[index].time,
    value: values[index],
    ...(i > 0 && segments[index] !== segments[indices[i - 1]] ? { gapBefore: true } : {}),
  }));
}

export const minCorrelationSamples = 10;

export function metricSummary(points: Point[], metric: string, limit?: number, direction?: ThresholdDirection, windowBounds?: TimeWindow) {
  const start = windowBounds ? Date.parse(windowBounds.from) : -Infinity;
  const end = windowBounds ? Date.parse(windowBounds.to) : Infinity;
  const rows = points.filter((point) => {
    const at = Date.parse(point.time);
    return at >= start && at <= end && Number.isFinite(point.values[metric]);
  });
  if (!rows.length) throw new IndustrialToolError('NO_SAMPLES');
  const values = rows.map((point) => point.values[metric]);
  const first = rows[0], last = rows.at(-1)!;
  const mean = values.reduce((sum,value)=>sum+value,0)/values.length;
  const observedMinutes = (Date.parse(last.time) - Date.parse(first.time)) / 60000;
  const stdDev = Math.sqrt(values.reduce((sum,value)=>sum+(value-mean)**2,0)/values.length);
  let changePoint: {time:string;delta:number} | null = null;
  let changeIndex = 0, minIndex = 0, maxIndex = 0, firstBreachIndex = -1, firstRecoveryIndex = -1;
  const segments = [0], gapBoundaries: number[] = [], breachBoundaries: number[] = [];
  const breachWindows: {start:string;end:string;durationMinutes:number;peakValue:number;recovered:boolean}[] = [];
  let window: typeof breachWindows[number] | undefined;
  let breachCount = 0;
  for (const [index, row] of rows.entries()) {
    const value = values[index];
    if (value < values[minIndex]) minIndex = index;
    if (value > values[maxIndex]) maxIndex = index;

    const previous = rows[index - 1];
    const deltaMinutes = previous ? (Date.parse(row.time) - Date.parse(previous.time)) / 60000 : 0;
    const contiguous = previous && deltaMinutes > 0 && deltaMinutes <= (previous.sampleMinutes ?? 5);
    if (previous) {
      segments.push(segments[index - 1] + (contiguous ? 0 : 1));
      if (!contiguous) gapBoundaries.push(index - 1, index);
    }
    if (contiguous) {
      const delta = value - values[index - 1];
      if (!changePoint || Math.abs(delta) > Math.abs(changePoint.delta)) {
        changePoint = { time: row.time, delta };
        changeIndex = index;
      }
    }

    const breached = limit !== undefined && (direction === 'above' ? value > limit : direction === 'below' && value < limit);
    if (window && (!contiguous || !breached)) {
      window.recovered = Boolean(contiguous && !breached);
      if (window.recovered) {
        if (firstRecoveryIndex === -1) firstRecoveryIndex = index;
        breachBoundaries.push(index - 1, index);
      }
      window = undefined;
    }
    if (!breached) continue;
    breachCount++;
    if (firstBreachIndex === -1) firstBreachIndex = index;
    if (!window) {
      window = { start: row.time, end: row.time, durationMinutes: 0, peakValue: value, recovered: false };
      breachWindows.push(window);
      if (contiguous) breachBoundaries.push(index - 1, index);
    } else {
      window.end = row.time;
      window.durationMinutes += deltaMinutes;
      window.peakValue = direction === 'below' ? Math.min(window.peakValue, value) : Math.max(window.peakValue, value);
    }
  }

  const essential = [0, rows.length - 1, minIndex, maxIndex, changeIndex, Math.max(0,changeIndex - 1), firstBreachIndex, firstRecoveryIndex];
  const series = chartSeries(rows, values, segments, essential.filter(index => index >= 0), [...gapBoundaries, ...breachBoundaries]);
  const cadence = first.sampleMinutes ?? 5;
  return {
    sampleCount: rows.length, from: first.time, to: last.time,
    sampleMinutes: rows.every(row=>(row.sampleMinutes ?? 5)===cadence) ? cadence : undefined,
    coverage:samplingCoverage(rows, windowBounds ?? {from:first.time,to:last.time}),
    minimum: values[minIndex], maximum: values[maxIndex],
    average: Number(mean.toFixed(3)), stdDev: Number(stdDev.toFixed(4)),
    slopePerHour: observedMinutes > 0 ? Number(((last.values[metric]-first.values[metric])*60/observedMinutes).toFixed(4)) : null,
    changePoint, breachWindows,
    firstValue: first.values[metric], lastValue: last.values[metric],
    threshold: limit, thresholdDirection: limit === undefined ? undefined : direction,
    breachCount: limit !== undefined && direction ? breachCount : undefined,
    firstBreach: firstBreachIndex < 0 ? null : {time: rows[firstBreachIndex].time, value: values[firstBreachIndex]},
    seriesSampling: { method: 'preserve_extrema', originalCount: rows.length },
    series,
  };
}

export function correlateWithLag(left: Point[], lm: string, right: Point[], rm: string, minutes?: number) {
  const cadence = minutes ?? (left.length > 0 && right.length > 0 &&
    left.every(row => row.sampleMinutes === 10) && right.every(row => row.sampleMinutes === 10) ? 10 : 5);
  const values = new Map(right.map(row=>[Date.parse(row.time),row.values[rm]]));
  function coefficient(lag: number) {
    let n=0, mx=0, my=0, xx=0, yy=0, xy=0;
    for (const row of left) {
      const x = row.values[lm], y = values.get(Date.parse(row.time)+lag*60000);
      if (!Number.isFinite(x) || y === undefined || !Number.isFinite(y)) continue;
      n++;
      const dx=x-mx, dy=y-my;
      mx+=dx/n; my+=dy/n;
      xx+=dx*(x-mx); yy+=dy*(y-my); xy+=dx*(y-my);
    }
    return { n, r:n>=minCorrelationSamples && xx>0 && yy>0 ? Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))) : null };
  }
  const sync=coefficient(0);
  let peak=sync.r, lagMinutes=0;
  for (let step=1;sync.n>=minCorrelationSamples && step*cadence<=120;step++) {
    for (const lag of [step*cadence,-step*cadence]) {
      const item=coefficient(lag);
      if (item.n<Math.max(minCorrelationSamples,Math.ceil(sync.n/2)) || item.r===null) continue;
      if (peak===null || Math.abs(item.r)>Math.abs(peak)+1e-10) { peak=item.r; lagMinutes=lag; }
    }
  }
  return {alignedSamples:sync.n, correlation:sync.r===null ? null : Number(sync.r.toFixed(4)),
    peakCorrelation:peak===null ? null: Number(peak.toFixed(4)), lagMinutes:peak===null ? null : lagMinutes};
}
