import type { Alert, Device, DeviceStatus, Metric, Point } from "../../api/thesis";

export function thresholdLabel(direction: Metric["direction"]): string {
  if (direction === "above") return "上限";
  if (direction === "below") return "下限";
  return "阈值";
}

export function isMetricBreached(metric: Pick<Metric, "threshold" | "direction">, value: number | undefined): boolean {
  if (metric.threshold === undefined || value === undefined || !Number.isFinite(value)) return false;
  return metric.direction === "above" ? value > metric.threshold : metric.direction === "below" && value < metric.threshold;
}

// Keep the map pin, side rail and trend link on the same reading.
export function featuredMetric(device: Device): Metric | undefined {
  return device.metrics.find(item => isMetricBreached(item, device.latest[item.key]))
    ?? device.metrics.find(item => Number.isFinite(device.latest[item.key]))
    ?? device.metrics[0];
}

/**
 * Signed margin ratio relative to threshold:
 * > 0 means within safe margin (0..1 scale), < 0 means breached.
 */
export function thresholdSafetyScore(metric: Metric, value: number | undefined): number | undefined {
  if (metric.threshold === undefined || !metric.direction || value === undefined || !Number.isFinite(value)) return undefined;
  const span = Math.max(Math.abs(metric.threshold) * 0.25, 1);
  if (metric.direction === "above") {
    return Number(((metric.threshold - value) / span).toFixed(3));
  }
  return Number(((value - metric.threshold) / span).toFixed(3));
}

// 同时刻优先使用服务端的设备快照或对应测点告警，历史帧不能继承其他时刻的状态。
export function sampleStatus(device: Device, at: number, values: Point["values"], alerts: Alert[]): DeviceStatus {
  if (Number.isFinite(at) && at === Date.parse(device.updatedAt)) return device.status;
  let severity: DeviceStatus | undefined;
  for (const alert of alerts) {
    if (alert.deviceCode !== device.code || Date.parse(alert.occurredAt) !== at || !Number.isFinite(values[alert.metric])) continue;
    if (alert.severity === "critical") return "critical";
    severity = alert.severity;
  }
  return severity ?? evaluatePointStatus(device.metrics, values);
}

export function evaluatePointStatus(metrics: Metric[], values: Record<string, number> | undefined): DeviceStatus {
  if (!values) return "normal";
  for (const metric of metrics) {
    if (isMetricBreached(metric, values[metric.key])) {
      return metric.key === "temperature" || (metric.key === "current" && (metric.threshold ?? 0) >= 500)
        ? "critical"
        : "warning";
    }
  }
  return "normal";
}

export function pearsonCorrelation(xs: number[], ys: number[]): number | null {
  const count = Math.min(xs.length, ys.length);
  if (count < 3) return null;
  let sumX = 0;
  let sumY = 0;
  let valid = 0;
  for (let i = 0; i < count; i++) {
    const x = xs[i];
    const y = ys[i];
    if (Number.isFinite(x) && Number.isFinite(y)) {
      sumX += x;
      sumY += y;
      valid++;
    }
  }
  if (valid < 3) return null;
  const meanX = sumX / valid;
  const meanY = sumY / valid;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let i = 0; i < count; i++) {
    const x = xs[i];
    const y = ys[i];
    if (Number.isFinite(x) && Number.isFinite(y)) {
      const dx = x - meanX;
      const dy = y - meanY;
      xx += dx * dx;
      yy += dy * dy;
      xy += dx * dy;
    }
  }
  if (xx <= 0 || yy <= 0) return null;
  return Number((xy / Math.sqrt(xx * yy)).toFixed(4));
}

export function alignCorrelation(
  leftPoints: Point[],
  leftMetric: string,
  rightPoints: Point[],
  rightMetric: string,
): { correlation: number | null; alignedSamples: number } {
  const rightMap = new Map(rightPoints.map((point) => [point.time, point.values[rightMetric]]));
  const xs: number[] = [];
  const ys: number[] = [];
  for (const point of leftPoints) {
    const x = point.values[leftMetric];
    const y = rightMap.get(point.time);
    if (Number.isFinite(x) && y !== undefined && Number.isFinite(y)) {
      xs.push(x);
      ys.push(y);
    }
  }
  return {
    correlation: pearsonCorrelation(xs, ys),
    alignedSamples: xs.length,
  };
}
