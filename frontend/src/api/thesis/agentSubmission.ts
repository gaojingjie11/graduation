function requestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Browsers on a LAN without HTTPS may only expose getRandomValues.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (b,i) => ([4,6,8,10].includes(i) ? '-' : '') + b.toString(16).padStart(2,'0')).join('');
}

// Kept only in this workbench and cleared on identity or permission changes.
// A lost reply must not turn another click into a second business request.
export class SubmissionTickets {
  private readonly pending = new Map<string, { key: string; id: string }>();

  begin(conversation: string, fields: (string | undefined)[]) {
    const key = JSON.stringify(fields);
    const previous = this.pending.get(conversation);
    if (previous?.key === key) return previous.id;
    const id = requestId();
    this.pending.set(conversation, { key, id });
    return id;
  }

  finish(conversation: string, id: string) {
    if (this.pending.get(conversation)?.id === id) this.pending.delete(conversation);
  }

  clear() { this.pending.clear(); }
}
