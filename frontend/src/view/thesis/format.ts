import type { Alert, DeviceStatus } from "../../api/thesis";

const timezone = "Asia/Shanghai";
const fullDate = new Intl.DateTimeFormat("sv-SE", {
  timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
const reading = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });

export const formatDate = (value: string | number) => fullDate.format(new Date(value));
export const formatTick = (value: number) => formatDate(value).slice(5);
export const formatValue = (value?: number) => typeof value === 'number' && Number.isFinite(value) ? reading.format(value) : '—';
export const statusText: Record<DeviceStatus, string> = { normal: "正常", warning: "预警", critical: "严重" };
export const statusType = { normal: "success", warning: "warning", critical: "danger" } as const;

export function alertState(item: Alert) {
  if (item.dispositionStatus === "resolved") return "已关闭";
  if (item.dispositionStatus === "investigating") return "排查中";
  return "待处理";
}
