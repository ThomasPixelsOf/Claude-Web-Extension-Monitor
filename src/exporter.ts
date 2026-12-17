// EXPORT D'UNE CONVERSATION (onglet « Exporter » du popup) : lu dans l'onglet ouvert, UNIQUEMENT quand tu cliques, et seulement pour toi
// (presse-papiers ou fichier sur ton appareil). Ce texte n'est JAMAIS envoye au tableau de bord ni ailleurs.
//
// extractConversation est injectee telle quelle dans la page (chrome.scripting) : elle doit rester AUTONOME (aucune reference exterieure).

export interface ExportMsg { role: 'user' | 'assistant'; md: string; text: string }
export interface ExportResult { site: string; title: string; url: string; msgs: ExportMsg[]; generic: boolean }

/** Export a partir des DONNEES de la conversation que claude.ai a chargees (texte d'origine, complet, meme les messages non affiches).
 *  Injectee dans le monde de la page (MAIN). Renvoie null si aucune conversation chargee ne correspond a l'onglet. */
export function extractClaudeData(): ExportResult | null {
  const mem = (window as unknown as { __consoIAConv?: { conv: string; name: string; model: string; messages: { role: 'user' | 'assistant'; text: string; t: number }[] } }).__consoIAConv;
  const id = (location.pathname.match(/\/chat\/([0-9a-f-]{36})/) || [])[1];
  if (!mem || !id || mem.conv !== id || !mem.messages.length) return null;
  const fmt = (t: number) => t ? new Date(t).toLocaleString('en-GB') : '';
  return { site: 'Claude', title: mem.name || document.title.replace(/\s*[-|·]\s*Claude.*$/i, '').trim() || 'Claude', url: location.href, generic: false,
    msgs: mem.messages.filter(m => m.text).map(m => ({ role: m.role, md: m.text + (m.t ? '\n\n*' + fmt(m.t) + '*' : ''), text: m.text + (m.t ? '\n(' + fmt(m.t) + ')' : '') })) };
}

export function extractConversation(): ExportResult {
  // --- HTML -> Markdown (titres, listes, code, gras, italique, liens, citations, tableaux)
  const md = (root: Element): string => {
    const walk = (n: Node, ctx: { list: string[] }): string => {
      if (n.nodeType === Node.TEXT_NODE) return (n.textContent || '').replace(/\s+/g, ' ');
      if (n.nodeType !== Node.ELEMENT_NODE) return '';
      const e = n as HTMLElement, tag = e.tagName.toLowerCase();
      if (['script', 'style', 'button', 'svg', 'noscript'].includes(tag) || e.getAttribute('aria-hidden') === 'true') return '';
      const kids = () => [...e.childNodes].map(c => walk(c, ctx)).join('');
      switch (tag) {
        case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': return '\n\n' + '#'.repeat(+tag[1]!) + ' ' + kids().trim() + '\n\n';
        case 'p': return '\n\n' + kids().trim() + '\n\n';
        case 'br': return '\n';
        case 'hr': return '\n\n---\n\n';
        case 'strong': case 'b': { const k = kids().trim(); return k ? '**' + k + '**' : ''; }
        case 'em': case 'i': { const k = kids().trim(); return k ? '*' + k + '*' : ''; }
        case 'a': { const k = kids().trim(), h = e.getAttribute('href') || ''; return h && !h.startsWith('javascript:') ? '[' + k + '](' + h + ')' : k; }
        case 'code': return e.closest('pre') ? (e.textContent || '') : '`' + (e.textContent || '') + '`';
        case 'pre': { const c = e.querySelector('code'), lang = ((c && c.className) || '').match(/language-([\w+-]+)/); return '\n\n```' + (lang ? lang[1] : '') + '\n' + (e.textContent || '').replace(/\n$/, '') + '\n```\n\n'; }
        case 'blockquote': return '\n\n' + kids().trim().split('\n').map(l => '> ' + l).join('\n') + '\n\n';
        case 'ul': case 'ol': { ctx.list.push(tag); const out = '\n' + [...e.children].map((li, i) => { const pre = '  '.repeat(ctx.list.length - 1) + (tag === 'ol' ? (i + 1) + '. ' : '- '); return pre + walk(li, ctx).trim(); }).join('\n') + '\n'; ctx.list.pop(); return out; }
        case 'li': return kids();
        case 'table': {
          const rows = [...e.querySelectorAll('tr')].map(tr => [...tr.querySelectorAll('th,td')].map(c => (c.textContent || '').trim().replace(/\|/g, '\\|')));
          if (!rows.length) return '';
          const w = Math.max(...rows.map(r => r.length)), line = (r: string[]) => '| ' + Array.from({ length: w }, (_, i) => r[i] || '').join(' | ') + ' |';
          return '\n\n' + [line(rows[0]!), '|' + ' --- |'.repeat(w), ...rows.slice(1).map(line)].join('\n') + '\n\n';
        }
        default: return kids();
      }
    };
    return walk(root, { list: [] }).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  };
  const txt = (e: Element) => ((e as HTMLElement).innerText || e.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  const pack = (role: 'user' | 'assistant', e: Element): ExportMsg => ({ role, md: md(e), text: txt(e) });
  const host = location.hostname, out: ExportMsg[] = [];
  let site = host, generic = false;

  if (/(^|\.)claude\.ai$/.test(host)) {
    site = 'Claude';
    for (const e of document.querySelectorAll('[data-testid="user-message"], .font-claude-response, .font-claude-message'))
      out.push(pack(e.matches('[data-testid="user-message"]') ? 'user' : 'assistant', e));
  } else if (/(^|\.)(chatgpt\.com|chat\.openai\.com)$/.test(host)) {
    site = 'ChatGPT';
    for (const e of document.querySelectorAll('[data-message-author-role]')) {
      const role = e.getAttribute('data-message-author-role') === 'user' ? 'user' : 'assistant';
      out.push(pack(role, e.querySelector('.markdown') || e.querySelector('.whitespace-pre-wrap') || e));
    }
  } else if (/(^|\.)gemini\.google\.com$/.test(host)) {
    site = 'Gemini';
    for (const e of document.querySelectorAll('user-query, model-response'))
      out.push(pack(e.tagName.toLowerCase() === 'user-query' ? 'user' : 'assistant', e.querySelector('.query-text') || e.querySelector('message-content') || e));
  }
  if (!out.length) {      // autre site (Mistral, Perplexity, Copilot, DeepSeek, Grok...) ou page changee : tout le contenu principal, sans decoupage par message
    generic = true;
    const main = document.querySelector('main') || document.body;
    out.push({ role: 'assistant', md: md(main), text: txt(main) });
  }
  return { site, title: document.title.replace(/\s*[-|·]\s*(Claude|ChatGPT|Gemini).*$/i, '').trim() || site, url: location.href, msgs: out.filter(m => m.text), generic };
}

/** Met en forme l'export : Markdown (titres par message) ou texte brut. */
export function formatExport(r: ExportResult, kind: 'md' | 'txt'): string {
  const date = new Date().toLocaleString('en-GB');
  const who = (m: ExportMsg) => m.role === 'user' ? 'Toi' : r.site;
  if (kind === 'md') return '# ' + r.title + '\n\n*' + r.site + ' · exported on ' + date + '*\n\n' + (r.generic ? r.msgs.map(m => m.md).join('\n\n') : r.msgs.map(m => '## ' + who(m) + '\n\n' + m.md).join('\n\n---\n\n')) + '\n';
  return r.title + '\n' + r.site + ' · exported on ' + date + '\n\n' + (r.generic ? r.msgs.map(m => m.text).join('\n\n') : r.msgs.map(m => who(m) + ' :\n' + m.text).join('\n\n')) + '\n';
}
