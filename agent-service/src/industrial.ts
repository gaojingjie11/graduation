export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export interface Session { username: string; name: string; permissions: string[]; agentScope: string; legacyAgentScope: boolean }
export const canUseKnowledge = (session: Session) => session.permissions?.includes('knowledge.read') === true;
export type ThresholdDirection = 'above' | 'below';
export interface Device {
  code: string; name: string; area: string; type: string; status: string;
  metrics: { key: string; name: string; unit: string; threshold?: number; direction?: ThresholdDirection }[];
  latest: Record<string, number>;
}
export interface Point { time: string; values: Record<string, number> }
export interface Alert {
  id: string; deviceCode: string; deviceName: string; title: string; occurredAt: string;
  metric: string; value: number; threshold: number; direction: ThresholdDirection; unit: string; action: string;
}
export interface Overview {
  workshop: string; start: string; end: string; sampleMinutes: number;
  deviceCount: number; sampleCount: number; devices: Device[]; alerts: Alert[];
}
export class IndustrialClient {
  constructor(private baseUrl: string, private token: string, private signal?: AbortSignal) {}
  async get<T>(path: string, params?: Record<string, string>): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value);
    const signal = this.signal ? AbortSignal.any([this.signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000);
    let response: Response;
    try {
      response = await fetch(url, { headers: { Authorization: this.token }, signal });
    } catch (error) {
      if (this.signal?.aborted) throw error;
      throw new HttpError(503, '无法连接本机工业数据服务');
    }
    const body = await response.json() as { data: T; message: string };
    if (!response.ok) throw new HttpError(response.status, body.message || '工业接口请求失败');
    return body.data;
  }
  session() { return this.get<Session>('/session'); }
  overview() { return this.get<Overview>('/agent/overview'); }
  history(code: string, from: string, to: string) {
    return this.get<Point[]>('/agent/devices/' + encodeURIComponent(code) + '/history', { from, to });
  }
}

export function metricSummary(points: Point[], metric: string, limit?: number, direction?: ThresholdDirection) {
  const rows = points.filter((point) => Number.isFinite(point.values[metric]));
  if (!rows.length) throw new Error('所选指标在该时间范围没有采样');
  const values = rows.map((point) => point.values[metric]);
  const breaches = limit === undefined ? [] : !direction ? undefined : rows.filter((point) =>
    direction === 'above' ? point.values[metric] > limit : point.values[metric] < limit);
  const first = rows[0], last = rows.at(-1)!;
  const stride = Math.max(1, Math.ceil(rows.length / 60));
  return {
    sampleCount: rows.length, from: first.time, to: last.time,
    minimum: Math.min(...values), maximum: Math.max(...values),
    average: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3)),
    firstValue: first.values[metric], lastValue: last.values[metric],
    threshold: limit, thresholdDirection: limit === undefined ? undefined : direction,
    breachCount: breaches?.length, firstBreach: breaches?.[0] ? { time: breaches[0].time, value: breaches[0].values[metric] } : null,
    seriesSampling: { method: 'stride', every: stride, originalCount: rows.length },
    series: rows.filter((_, index) => index % stride === 0 || index === rows.length - 1)
      .map((point) => ({ time: point.time, value: point.values[metric] })),
  };
}
