export interface VaultTrace {
  storageMs: number;
  abeAlgoMs: number;
  abeRpcMs: number;
  aesDecMs: number;
  keyIssueMs?: number;
}

export const vaultTraceKey = 'industrial/vaultTiming';
export const vaultTimingFields = ['storageMs', 'abeAlgoMs', 'abeRpcMs', 'aesDecMs', 'keyIssueMs'] as const;

export function vaultTrace(value: unknown): VaultTrace | undefined {
  if (typeof value !== 'object' || !value) return;
  const trace = value as Record<string, unknown>;
  if (vaultTimingFields.every(key => (key === 'keyIssueMs' && trace[key] === undefined) ||
    (typeof trace[key] === 'number' && Number.isFinite(trace[key]) && Number(trace[key]) >= 0))) return trace as unknown as VaultTrace;
}
