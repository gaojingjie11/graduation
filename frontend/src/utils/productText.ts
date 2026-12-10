/** Product-facing label normalization only; preserves technical terms and raw telemetry records. */
export function productText(value: string): string {
  return value
    .replace(/项目演示知识(?:\s*v\d+)?/g, "运维知识库")
    .replace(/项目演示(?:排查)?指引/g, "运维排查指引")
    .replace(/本地关键词检索/g, "关键词检索")
    .replace(/本地样例数据/g, "设备监测数据")
    .replace(/历史回放/g, "历史监测")
    .replace(/回放结束(?:时间|时刻)?/g, "数据截止时间")
    .replace(/回放(?:区间|窗口|期间|时段)/g, "监测时段")
    .replace(/(?:模拟|演示)采样/g, "监测采样")
    .replace(/演示布局/g, "工艺布局");
}

export function productData(value: unknown): unknown {
  if (typeof value === "string") return productText(value);
  if (Array.isArray(value)) return value.map(productData);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, productData(item)]));
  }
  return value;
}
