import type { Point } from "../../api/thesis";

// 与后端 diagnostics.go 一致，以上一个有效点的采样周期判断连续性。
// 历史批次未标周期时为 5 分钟。断点只给折线图用，不计入统计或导出。
export function sampleLine(points: readonly Point[], key: string) {
  const samples: [number, number][] = [];
  const data: [number, number | "-"][] = [];
  const gaps: { from: number; to: number }[] = [];
  let expectedAt = Infinity;
  for (const point of points) {
    const at = Date.parse(point.time);
    const value = point.values[key];
    if (!Number.isFinite(at) || !Number.isFinite(value)) continue;
    if (at > expectedAt) {
      gaps.push({ from: expectedAt, to: at });
      data.push([expectedAt, "-"]);
    }
    const sample: [number, number] = [at, value];
    samples.push(sample);
    data.push(sample);
    const minutes = point.sampleMinutes;
    expectedAt = at + (minutes && minutes > 0 ? minutes : 5) * 60_000;
  }
  // 断档两侧可能各自只有一个点，单独标出，避免读数存在却没有可见线段。
  const isolated = new Set<number>();
  if (gaps.length || samples.length === 1) {
    data.forEach(([at, value], i) => {
      if (value !== "-" && !Number.isFinite(data[i - 1]?.[1]) && !Number.isFinite(data[i + 1]?.[1])) {
        isolated.add(at);
      }
    });
  }
  const symbols = isolated.size
    ? { showSymbol: true, symbol: "circle", symbolSize: (value: [number, number]) => isolated.has(value[0]) ? 6 : 0 }
    : { showSymbol: false };
  return { samples, data, gaps, symbols };
}

// Find actual samples inside a wall-clock window, even across changes of cadence.
export function replayBounds(times: readonly number[], index: number, hours: number) {
  const last = times.length - 1;
  if (last < 1) return { start: 0, end: 0 };
  const duration = hours * 3_600_000;
  const cursor = Math.max(0, Math.min(index, last));
  const from = Math.max(times[0], Math.min(times[cursor] - duration / 2, times[last] - duration));
  let start = cursor;
  let end = cursor;
  while (start > 0 && times[start - 1] >= from) start--;
  while (end < last && times[end + 1] <= from + duration) end++;
  return { start, end };
}
