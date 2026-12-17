import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true });
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content);

export function citationLabel(id: string) {
  return id.replace(/^H(\d+)(E\d+)$/, '第 $1 轮 · $2');
}

markdown.renderer.rules.table_open = (tokens, index, options, _env, renderer) =>
  '<div class="reply-table" role="region" aria-label="回答表格" tabindex="0">' + renderer.renderToken(tokens, index, options);
markdown.renderer.rules.table_close = () => '</table></div>';

markdown.inline.ruler.before('link', 'evidence', (state, silent) => {
  if (state.src[state.pos] !== '[' || ('linkLevel' in state && state.linkLevel)) return false;
  const match = state.src.slice(state.pos).match(/^\[((?:H\d+)?E\d+)\]/);
  if (!match) return false;
  if (!silent) {
    const id = match[1];
    const label = citationLabel(id);
    const open = state.push('link_open', 'a', 1);
    open.attrs = [
      ['href', '#evidence-' + id],
      ['data-evidence', id],
      ['aria-label', '查看证据 ' + label],
      ['class', 'evidence-reference'],
    ];
    state.push('text', '', 0).content = label;
    state.push('link_close', 'a', -1);
  }
  state.pos += match[0].length;
  return true;
});

// Use the rendered Markdown structure so examples in code blocks never become navigation targets.
export function renderReply(text: string) {
  const env = {};
  const tokens = markdown.parse(text.replace(/<br\s*\/?>/gi, ' · '), env);
  const sections: string[] = [];
  const history = new Set<string>();
  for (const [index, inline] of tokens.entries()) {
    if (inline.type !== 'inline' || !inline.children) continue;
    for (const child of inline.children) {
      const id = child.attrGet('data-evidence');
      if (id?.startsWith('H')) history.add(id);
    }
    const open = tokens[index - 1];
    if (open?.level !== 0) continue;
    if (open.type === 'paragraph_open' && /^\*\*[^*\n]{1,36}\*\*$/.test(inline.content)) {
      open.attrSet('class', 'report-heading');
      open.attrSet('role', 'heading');
      open.attrSet('aria-level', '3');
    } else if (open.type !== 'heading_open') continue;
    const label = inline.children.map(child => child.content).join('').trim();
    if (!label) continue;
    open.attrSet('data-section', String(sections.length));
    open.attrSet('tabindex', '-1');
    sections.push(label);
  }
  return { html: markdown.renderer.render(tokens, markdown.options, env), sections, history };
}
