import type { AgentConversation } from '../../api/thesis/agent';

export interface ContextReference {
  kind?: 'trend' | 'order' | 'device';
  pair?: string[];
  label: string;
  spec: string;
  alertId?: string;
  deviceCode: string;
}

export interface ComposerDraft {
  text: string;
  suggested: boolean;
  deviceCode: string;
  context?: ContextReference;
}

// The service checks the trimmed prompt including the quoted operating conditions.
export const promptLimit = 4000;
export function composePrompt(question: string, context?: ContextReference) {
  const text = question.trim();
  return context ? text + '\n\n【工况：' + context.label + '｜' + context.spec + '】' : text;
}

export function normalizeSearch(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s‐‑–—-]+/gu, '');
}

// Surface why a result matched without rendering any user text as HTML.
export function filterHistory(items: AgentConversation[], query: string) {
  const term = normalizeSearch(query);
  const previews = new Map<string, string>();
  if (!term) return { items, previews };
  const matches = items.filter(item => {
    if (normalizeSearch(item.title).includes(term)) return true;
    if (item.deviceCode && normalizeSearch(item.deviceCode).includes(term)) {
      previews.set(item.id, item.deviceCode);
      return true;
    }
    if (item.readOnly || !item.lastPrompt) return false;
    const prompt = item.lastPrompt.replace(/\s+/gu, ' ');
    if (!normalizeSearch(prompt).includes(term)) return false;
    // Preserve original device spelling even for queries like "rhf01".
    const chars = Array.from(prompt);
    const index = normalizeSearch(prompt).indexOf(term);
    let start = 0;
    let offset = 0;
    while (start < chars.length && offset < index) offset += normalizeSearch(chars[start++]).length;
    start = Math.max(0, start - 3);
    previews.set(item.id, (start ? '…' : '') + chars.slice(start, start + 48).join(''));
    return true;
  });
  return { items: matches, previews };
}
