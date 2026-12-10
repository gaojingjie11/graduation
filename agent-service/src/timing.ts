import type { VaultTrace } from './vault-trace.js';

const phases = ['storageMs', 'keyIssueMs', 'abeDecMs', 'aesDecMs', 'mcpTransportMs', 'llmMs'] as const;
type Phase = typeof phases[number];
export type TimingBreakdown = Record<Phase | 'totalMs' | 'otherMs', number>;

/** Attribute each wall-clock interval to one active phase, from highest priority to lowest. */
export class TaskTiming {
  private readonly active = new Map<Phase, number>();
  private readonly durations: Record<Phase, number> = {
    storageMs: 0, keyIssueMs: 0, abeDecMs: 0, aesDecMs: 0, mcpTransportMs: 0, llmMs: 0,
  };
  private mcpWave?: { pending:number; start:number; trace:Required<VaultTrace> };
  private readonly started: number;
  private last: number;

  constructor(private readonly now = () => performance.now()) {
    this.started = this.last = now();
  }

  private advance() {
    const time = this.now();
    const phase = phases.find(item => this.active.has(item));
    if (phase) this.durations[phase] += time - this.last;
    this.last = time;
  }

  begin(phase: Phase): () => void {
    this.advance();
    this.active.set(phase, (this.active.get(phase) ?? 0) + 1);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.advance();
      const remaining = this.active.get(phase)! - 1;
      if (remaining) this.active.set(phase, remaining);
      else this.active.delete(phase);
    };
  }

  async measure<T>(phase: Phase, operation: () => Promise<T>): Promise<T> {
    const stop = this.begin(phase);
    try { return await operation(); } finally { stop(); }
  }

  async measureMcp<T>(operation: (trace: (value: VaultTrace) => void) => Promise<T>): Promise<T> {
    const stop = this.begin('mcpTransportMs');
    const wave = this.mcpWave ??= {pending:0,start:this.durations.mcpTransportMs,
      trace:{storageMs:0,keyIssueMs:0,abeAlgoMs:0,abeRpcMs:0,aesDecMs:0}};
    wave.pending++;
    try {
      return await operation(trace=>{
        wave.trace.storageMs += trace.storageMs;
        wave.trace.keyIssueMs += trace.keyIssueMs ?? 0;
        wave.trace.abeAlgoMs += trace.abeAlgoMs;
        wave.trace.abeRpcMs += trace.abeRpcMs;
        wave.trace.aesDecMs += trace.aesDecMs;
      });
    } finally {
      stop();
      if (--wave.pending === 0) {
        this.mcpWave = undefined;
        // Multiple reads can overlap. Allocate their reported time within the shared wall-clock interval.
        const {storageMs,keyIssueMs,abeAlgoMs,abeRpcMs,aesDecMs} = wave.trace;
        const abe = abeAlgoMs + abeRpcMs;
        const total = storageMs + keyIssueMs + abe + aesDecMs;
        const elapsed = this.durations.mcpTransportMs - wave.start;
        const scale = total > 0 ? Math.min(1,elapsed/total) : 0;
        this.durations.mcpTransportMs -= total * scale;
        this.durations.storageMs += storageMs * scale;
        this.durations.keyIssueMs += keyIssueMs * scale;
        this.durations.abeDecMs += abe * scale;
        this.durations.aesDecMs += aesDecMs * scale;
      }
    }
  }

  snapshot(): TimingBreakdown {
    this.advance();
    const totalMs = Math.round((this.last - this.started) * 1000) / 1000;
    const durations = { ...this.durations };
    for (const phase of phases) durations[phase] = Math.floor(Math.max(0,durations[phase]) * 1000) / 1000;
    const rest = totalMs - Object.values(durations).reduce((sum, value) => sum + value, 0);
    return { totalMs, otherMs: Math.max(0, Number(rest.toFixed(3))), ...durations };
  }
}
