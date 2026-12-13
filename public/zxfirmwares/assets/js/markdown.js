/**
 * Safe CommonMark + GFM table renderer backed by local vendor markdown-it.
 * Builds DOM strictly from an allowlist (html: false, zero innerHTML).
 */
import MarkdownIt from '../vendor/markdown-it.mjs';

const parser = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
  maxNesting: 32,
});

const ALLOWED_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'blockquote',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'strong', 'em', 's', 'a',
]);

function safeHref(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  if (raw.startsWith('#')) return { kind: 'anchor', href: raw };
  try {
    const u = new URL(raw);
    if ((u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password) {
      return { kind: 'external', href: u.href };
    }
  } catch {
    return null;
  }
  return null;
}

export function renderMarkdown(source, doc = document) {
  const root = doc.createElement('div');
  root.className = 'md-prose';
  const text = typeof source === 'string' ? source : '';
  if (!text.trim()) {
    const p = doc.createElement('p');
    p.className = 'text-muted';
    p.textContent = 'No content yet.';
    root.append(p);
    return root;
  }

  const tokens = parser.parse(text.slice(0, 512 * 1024), {});

  function walk(list, parent) {
    const stack = [parent];
    for (const token of list) {
      const current = stack[stack.length - 1];
      if (token.type === 'inline') {
        walk(token.children || [], current);
        continue;
      }
      if (token.nesting === -1) {
        if (stack.length > 1) stack.pop();
        continue;
      }
      if (token.nesting === 1) {
        if (!ALLOWED_TAGS.has(token.tag)) {
          stack.push(current);
          continue;
        }
        let targetParent = current;
        if (token.tag === 'table') {
          const wrap = doc.createElement('div');
          wrap.className = 'md-table-wrap';
          current.append(wrap);
          targetParent = wrap;
        }
        let el;
        if (token.tag === 'a') {
          const link = safeHref(token.attrGet('href'));
          if (link) {
            el = doc.createElement('a');
            el.href = link.href;
            if (link.kind === 'external') {
              el.target = '_blank';
              el.rel = 'noopener noreferrer';
            }
          } else {
            el = doc.createElement('span');
          }
        } else {
          el = doc.createElement(token.tag);
          if (token.tag === 'th') el.scope = 'col';
        }
        targetParent.append(el);
        stack.push(el);
        continue;
      }
      if (token.type === 'text') {
        current.append(doc.createTextNode(token.content));
      } else if (token.type === 'code_inline') {
        const code = doc.createElement('code');
        code.textContent = token.content;
        current.append(code);
      } else if (token.type === 'fence' || token.type === 'code_block') {
        const pre = doc.createElement('pre');
        const code = doc.createElement('code');
        code.textContent = token.content;
        pre.append(code);
        current.append(pre);
      } else if (token.type === 'softbreak') {
        current.append(doc.createTextNode(' '));
      } else if (token.type === 'hardbreak') {
        current.append(doc.createElement('br'));
      } else if (token.type === 'hr') {
        current.append(doc.createElement('hr'));
      } else if (token.content) {
        current.append(doc.createTextNode(token.content));
      }
    }
  }

  walk(tokens, root);
  return root;
}
