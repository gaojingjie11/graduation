// Only these stable, locally authored messages may cross the MCP error boundary.
const messages = {
  INVALID_ARGUMENT: '工具参数无效，请核对授权目录与参数格式',
  INVALID_WINDOW: '时间范围无效，请检查起止顺序和 RFC3339 格式',
  UNKNOWN_METRIC: '指标编码无效，请从授权目录重新选择指标',
  NO_SAMPLES: '所选时间范围内有效采样不足，请调整查询窗口',
  ACCESS_DENIED: '该角色或设备不在当前授权范围内',
  SESSION_EXPIRED: '委派会话已失效',
  UNAVAILABLE: '工业数据服务暂时不可用',
} as const;

export type ToolErrorCode = keyof typeof messages;

export class IndustrialToolError extends Error {
  constructor(readonly code: ToolErrorCode) { super(messages[code]); }
}

export function toolErrorCode(value: unknown): ToolErrorCode {
  return typeof value === 'string' && Object.hasOwn(messages, value) ? value as ToolErrorCode : 'UNAVAILABLE';
}
