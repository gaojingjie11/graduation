const phases = ['storageMs', 'abeDecMs', 'aesDecMs', 'mcpTransportMs', 'llmMs'] as const;
type Phase = typeof phases[number];
export type TimingBreakdown = Record<Phase | 'totalMs' | 'otherMs', number>;

/** Attribute each wall-clock interval to one active phase, from highest priority to lowest. */
export class TaskTiming {
  private readonly active = new Map<Phase, number>();
  private readonly durations: Record<Phase, number> = {
    storageMs: 0, abeDecMs: 0, aesDecMs: 0, mcpTransportMs: 0, llmMs: 0,
  };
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

  snapshot(): TimingBreakdown {
    this.advance();
    const totalMs = Math.round(this.last - this.started);
    const durations = { ...this.durations };
    for (const phase of phases) durations[phase] = Math.floor(durations[phase]);
    const otherMs = totalMs - Object.values(durations).reduce((sum, value) => sum + value, 0);
    return { totalMs, otherMs, ...durations };
  }
}
