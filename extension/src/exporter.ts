// EXPORT D'UNE CONVERSATION (onglet « Exporter » du popup) : lu dans l'onglet ouvert, UNIQUEMENT quand tu cliques, et seulement pour toi
// (presse-papiers ou fichier sur ton appareil). Ce texte n'est JAMAIS envoye au tableau de bord ni ailleurs.
//
// extractConversation est injectee telle quelle dans la page (chrome.scripting) : elle doit rester AUTONOME (aucune reference exterieure).

export interface ExportMsg { role: 'user' | 'assistant'; md: string; text: string; time?: string; body?: string; files?: string[] }
export interface ExportResult { site: string; title: string; url: string; msgs: ExportMsg[]; generic: boolean; full?: boolean; model?: string }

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

/** Export COMPLET d'une conversation claude.ai : relue directement aupres de claude.ai (arbre entier), au clic seulement.
 *  Injectee dans le monde de la page (MAIN) : AUTONOME. Le texte va dans le fichier telecharge, jamais dans l'extension ni au tableau de bord.
 *  o.th = reflexions, o.tools = appels d'outils, o.all = toutes les versions (regenerations, messages modifies). */
export async function extractClaudeFull(o: { th: boolean; tools: boolean; all: boolean }): Promise<ExportResult | null> {
  type J = Record<string, unknown>;
  const id = (location.pathname.match(/\/chat\/([0-9a-f-]{36})/) || [])[1]; if (!id) return null;
  const get = async (u: string): Promise<J | null> => { try { const r = await fetch(u, { credentials: 'same-origin', headers: { accept: 'application/json' } }); return r.ok ? await r.json() as J : null; } catch { return null; } };
  const mem = (window as unknown as { __consoIAConv?: { conv: string; org: string } }).__consoIAConv;
  const orgs: string[] = mem && mem.conv === id && mem.org ? [mem.org] : [];
  if (!orgs.length) { const l = await get('/api/organizations'); if (Array.isArray(l)) for (const x of l as J[]) if (x && typeof x.uuid === 'string') orgs.push(x.uuid); }
  let c: J | null = null;
  for (const org of orgs) { c = await get('/api/organizations/' + org + '/chat_conversations/' + id + '?tree=True&rendering_mode=messages&render_all_tools=true'); if (c && Array.isArray(c.chat_messages)) break; c = null; }
  if (!c) return null;
  const L = (c.chat_messages as J[]).filter(m => m && typeof m.uuid === 'string');
  const by = new Map(L.map(m => [m.uuid as string, m]));
  let list: J[];
  if (o.all) list = [...L].sort((a, b) => Date.parse(String(a.created_at)) - Date.parse(String(b.created_at)) || Number(a.index || 0) - Number(b.index || 0));
  else { list = []; let cur = typeof c.current_leaf_message_uuid === 'string' ? by.get(c.current_leaf_message_uuid) : L[L.length - 1]; const seen = new Set<string>(); while (cur && !seen.has(cur.uuid as string)) { seen.add(cur.uuid as string); list.unshift(cur); cur = typeof cur.parent_message_uuid === 'string' ? by.get(cur.parent_message_uuid) : undefined; } }
  const kids = new Map<string, number>(); for (const m of L) { const p = String(m.parent_message_uuid || ''); kids.set(p, (kids.get(p) || 0) + 1); }
  const fmt = (t: string) => { const d = Date.parse(t); return isNaN(d) ? '' : new Date(d).toLocaleString('en-GB'); };
  const fence = (s: string, lang = '') => { const n = Math.max(3, ...[...s.matchAll(/`{3,}/g)].map(x => x[0].length + 1)); return '`'.repeat(n) + lang + '\n' + s.replace(/\n$/, '') + '\n' + '`'.repeat(n); };
  const flat = (v: unknown): string => typeof v === 'string' ? v : Array.isArray(v) ? v.map(flat).filter(Boolean).join('\n') : v && typeof v === 'object' ? (typeof (v as J).text === 'string' ? (v as J).text as string : JSON.stringify(v, null, 2)) : '';
  const msgs: ExportMsg[] = [];
  for (const m of list) {
    const role: 'user' | 'assistant' = m.sender === 'human' ? 'user' : 'assistant';
    const md: string[] = [], tx: string[] = [];
    const blocks = Array.isArray(m.content) ? m.content as J[] : [{ type: 'text', text: m.text }];
    for (const b of blocks) {
      if (!b) continue;
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) { md.push(b.text); tx.push(b.text); }
      else if (b.type === 'thinking' && o.th) { const t = flat(b.thinking); if (t.trim()) { md.push('> **Thinking**\n>\n' + t.split('\n').map(l => '> ' + l).join('\n')); tx.push('[Thinking]\n' + t); } }
      else if (b.type === 'tool_use' && o.tools) { const inp = b.input === undefined ? '' : JSON.stringify(b.input, null, 2); md.push('**Tool: ' + String(b.name || '?') + '**\n\n' + fence(inp, 'json')); tx.push('[Tool: ' + String(b.name || '?') + ']\n' + inp); }
      else if (b.type === 'tool_result' && o.tools) { const r = flat(b.content); md.push('**Result' + (b.name ? ' (' + String(b.name) + ')' : '') + (b.is_error ? ' (error)' : '') + '**\n\n' + fence(r)); tx.push('[Result]\n' + r); }
    }
    const out = blocks.filter(b => b && b.type === 'tool_use' && /present_files/.test(String(b.name || ''))).flatMap(b => { const i = (b.input || {}) as J; return (Array.isArray(i.filepaths) ? i.filepaths : Array.isArray(i.files) ? i.files : []).map(x => String(x).split(/[\\/]/).pop() || '').filter(Boolean); });
    const files = [...(Array.isArray(m.attachments) ? m.attachments as J[] : []), ...(Array.isArray(m.files_v2) ? m.files_v2 as J[] : Array.isArray(m.files) ? m.files as J[] : [])].map(f => String(f && (f.file_name || f.name) || '')).filter(Boolean);
    if (files.length) { md.push('*Attached files: ' + files.join(', ') + '*'); tx.push('(Attached files: ' + files.join(', ') + ')'); }
    const alt = o.all && (kids.get(String(m.parent_message_uuid || '')) || 0) > 1 ? ' · other version' : '';
    const when = fmt(String(m.created_at || '')) + alt;
    if (!md.length && !out.length) { md.push('*(No content)*'); tx.push('(No content)'); }
    const ct = Date.parse(String(m.created_at || '')), dt = isNaN(ct) ? null : new Date(ct), p2 = (n: number) => String(n).padStart(2, '0');
    const time = dt ? dt.getFullYear() + '-' + p2(dt.getMonth() + 1) + '-' + p2(dt.getDate()) + ' ' + p2(dt.getHours()) + ':' + p2(dt.getMinutes()) + ':' + p2(dt.getSeconds()) : '';
    msgs.push({ role, time, body: tx.join('\n\n') || '(No content)', files: out, md: md.join('\n\n') + (when ? '\n\n*' + when + '*' : ''), text: tx.join('\n\n') + (when ? '\n(' + when + ')' : '') });
  }
  const model = typeof c.model === 'string' && c.model ? ' · ' + c.model : '';
  return msgs.length ? { site: 'Claude', title: (typeof c.name === 'string' && c.name) || document.title.replace(/\s*[-|·]\s*Claude.*$/i, '').trim() || 'Claude', url: location.href, generic: false, msgs, full: true, model: model.slice(3) } as ExportResult : null;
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
  if (kind === 'md') return '# ' + r.title + '\n\n*' + r.site + (r.model ? ' · ' + r.model : '') + ' · exported on ' + date + '*\n\n' + (r.generic ? r.msgs.map(m => m.md).join('\n\n') : r.msgs.map(m => '## ' + who(m) + '\n\n' + m.md).join('\n\n---\n\n')) + '\n';
  if (r.full) return 'From: ' + r.url + '\n\n\n\n' + r.msgs.map(m => (m.role === 'user' ? 'you asked' : 'claude response') + '\n\n' + (m.time ? 'message time: ' + m.time + '\n\n' : '') + (m.body || '') + (m.files && m.files.length ? '\n\n📦 **Files delivered**\n' + m.files.map(f => '- 📎 **' + f + '** · ' + ((f.match(/\.([A-Za-z0-9]+)$/) || [])[1] || '').toUpperCase()).join('\n') : '')).join('\n\n---\n\n') + '\n';      // format texte demande : you asked / claude response / message time
  return r.title + '\n' + r.site + (r.model ? ' · ' + r.model : '') + ' · exported on ' + date + '\n\n' + (r.generic ? r.msgs.map(m => m.text).join('\n\n') : r.msgs.map(m => who(m) + ' :\n' + m.text).join('\n\n')) + '\n';
}
