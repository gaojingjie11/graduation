import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { serviceRoot } from './config.js';

export interface KnowledgeChunk { id: string; title: string; source: string; content: string }
function terms(text: string): Set<string> {
  const normalized = text.toLowerCase();
  const words = normalized.match(/[a-z0-9_-]+|[\u4e00-\u9fff]{2,}/g) ?? [];
  return new Set(words.flatMap((word) => /^[\u4e00-\u9fff]+$/.test(word)
    ? Array.from({ length: word.length - 1 }, (_, index) => word.slice(index, index + 2)) : [word]));
}
export async function searchKnowledge(query: string): Promise<KnowledgeChunk[]> {
  const wanted = terms(query);
  const root = resolve(serviceRoot, 'knowledge');
  const chunks: (KnowledgeChunk & { score: number })[] = [];
  for (const filename of (await readdir(root)).filter((file) => file.endsWith('.md'))) {
    const text = await readFile(resolve(root, filename), 'utf8');
    const title = text.split('\n')[0].replace(/^#\s*/, '');
    for (const [index, section] of text.split(/^## /m).entries()) {
      if (index === 0) continue;
      const [heading, ...lines] = section.split('\n');
      const content = lines.join('\n').trim();
      const present = terms(heading + ' ' + content);
      const score = [...wanted].filter((word) => present.has(word)).length;
      if (score) chunks.push({ id: filename + '#' + index, title: heading, source: title, content, score });
    }
  }
  return chunks.sort((a, b) => b.score - a.score).slice(0, 4).map(({ score: _score, ...chunk }) => chunk);
}
