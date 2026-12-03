// Only these stable, locally authored messages may cross the MCP error boundary.
const messages = {
  DENY_POLICY: '当前主体不满足密文访问策略',
  DENY_GCM_AUTH: '密文或资源绑定校验失败',
  DENY_CRYPTO_UNAVAILABLE: '密码服务暂时不可用',
  DENY_STORAGE_UNAVAILABLE: '密文存储暂时不可用',
  DENY_AUDIT_UNAVAILABLE: '密文审计暂时不可用',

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
