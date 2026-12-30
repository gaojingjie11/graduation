type Outcome = 'success' | 'upstream_failure' | 'neutral';
type Admission = (outcome: Outcome) => void;
type EndpointState = { failures: number; openedUntil: number; probing: boolean; generation: number };

export class ModelCircuit {
  private readonly endpoints = new Map<string, EndpointState>();

  constructor(
    private readonly failureLimit = 3,
    private readonly cooldownMs = 15000,
    private readonly now = Date.now,
  ) {}

  isOpen(endpoint: string): boolean {
    const state = this.endpoints.get(this.key(endpoint));
    return Boolean(state && (state.probing || state.openedUntil > this.now()));
  }

  acquire(endpoint: string): Admission | undefined {
    const key = this.key(endpoint);
    if (this.isOpen(key)) return;
    const state = this.endpoints.get(key) ?? { failures: 0, openedUntil: 0, probing: false, generation: 0 };
    this.endpoints.set(key, state);
    const generation = state.generation;
    const probe = state.openedUntil !== 0;
    if (probe) state.probing = true;
    let completed = false;

    return outcome => {
      if (completed || state.generation !== generation) return;
      completed = true;
      if (probe) state.probing = false;
      if (outcome === 'success') {
        state.failures = 0;
        state.openedUntil = 0;
      } else if (outcome === 'upstream_failure' && (++state.failures >= this.failureLimit || probe)) {
        state.openedUntil = this.now() + this.cooldownMs;
        // Outstanding calls predate this outage and cannot close the circuit.
        state.generation++;
      }
    };
  }

  private key(endpoint: string) {
    return endpoint.replace(/\/+$/u, '');
  }
}
