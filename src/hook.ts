// Monde de la PAGE claude.ai (lance avant le code du site). Lit au passage les reponses que le site recoit DEJA (aucune requete en plus),
// par fetch ET par XMLHttpRequest, avec des formats souples (le site change parfois le nom de ses champs) :
//   - la LISTE des conversations (barre laterale) : debut, derniere activite, modele ;
//   - une CONVERSATION ouverte : identifiant, cote (toi ou Claude) et heure de chaque message ;
//   - ton ENVOI et la REPONSE de Claude en cours.
// Vers l'extension ne partent que des identifiants, des heures et des NOMBRES (tokens estimes = longueur du texte / 4).
// La derniere conversation ouverte reste en MEMOIRE DE LA PAGE (jamais stockee ni envoyee) : l'onglet Exporter la lit a ta demande, pour un export complet et fidele.
export {};
import { weightOf } from './claudedata';

const UUID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
const LIST = new RegExp('/api/organizations/' + UUID + '/chat_conversations(?:_v\\d+)?/?(?:\\?|$)');
const CONV = new RegExp('/api/organizations/' + UUID + '/chat_conversations(?:_v\\d+)?/' + UUID + '/?(?:\\?|$)');
const SEND = new RegExp('/api/organizations/' + UUID + '/chat_conversations(?:_v\\d+)?/' + UUID + '/[a-z_]*completion', 'i');
const tok = (n: number) => Math.max(0, Math.round(n / 4));
const post = (d: Record<string, unknown>) => window.postMessage({ __consoIA: true, ...d }, location.origin);
type Obj = Record<string, unknown>;

/** Texte d'un message, quelle que soit sa forme (text, content texte, blocs content[].text). */
function textOf(m: Obj): string {
  let s = typeof m.text === 'string' ? m.text : typeof m.content === 'string' ? m.content : '';
  if (Array.isArray(m.content)) for (const c of m.content as Obj[]) if (c && typeof c.text === 'string') s += (s ? '\n\n' : '') + c.text;
  return s;
}
const sideOf = (m: Obj): 'h' | 'a' | null => { const r = String(m.sender || m.role || (m.author as Obj | undefined)?.role || ''); return r === 'human' || r === 'user' ? 'h' : r === 'assistant' ? 'a' : null; };
const timeOf = (m: Obj) => Date.parse(String(m.created_at || m.createdAt || m.create_time || m.updated_at || ''));

interface MemConv { org: string; conv: string; name: string; model: string; messages: { role: 'user' | 'assistant'; text: string; t: number }[] }
const W = window as unknown as { __consoIAConv?: MemConv };

function onConversation(org: string, conv: string, j: unknown): void {
  const o = j as Obj | null, L = o && (Array.isArray(o.chat_messages) ? o.chat_messages : Array.isArray(o.messages) ? o.messages : null);
  if (!o || !L) return;
  const model = typeof o.model === 'string' ? o.model : '', msgs: [string, 'h' | 'a', number, number][] = [], mem: MemConv['messages'] = [];
  for (const m of L as Obj[]) {
    if (!m) continue;
    const s = sideOf(m), t = timeOf(m), text = textOf(m), id = typeof m.uuid === 'string' ? m.uuid : typeof m.id === 'string' ? m.id : '';
    if (!s) continue;
    mem.push({ role: s === 'h' ? 'user' : 'assistant', text, t: isNaN(t) ? 0 : t });
    if (id && !isNaN(t)) msgs.push([id, s, t, tok(weightOf(m))]);
  }
  W.__consoIAConv = { org, conv, name: typeof o.name === 'string' ? o.name : '', model, messages: mem };
  if (msgs.length) post({ kind: 'hist', org, conv, model, msgs });
}

function onList(org: string, j: unknown): void {
  const o = j as Obj | null, L = Array.isArray(j) ? j : o && (Array.isArray(o.data) ? o.data : Array.isArray(o.conversations) ? o.conversations : null);
  if (!L) return;
  const list: [string, number, number, string][] = [];
  for (const c of L as Obj[]) {
    if (!c || typeof c.uuid !== 'string') continue;
    const a = Date.parse(String(c.created_at || '')), b = Date.parse(String(c.updated_at || ''));
    if (!isNaN(a)) list.push([c.uuid, a, isNaN(b) ? a : b, typeof c.model === 'string' ? c.model : '']);
  }
  if (list.length) post({ kind: 'convs', org, list: list.slice(0, 2000) });
}

/** Reponse en flux (SSE) : seule la LONGUEUR des morceaux de texte de Claude est additionnee. */
function onReplyText(org: string, conv: string, body: string, model: string): void {
  let n = 0;
  for (const line of body.split('\n')) {
    if (!line.startsWith('data:')) continue;
    try {
      const d = JSON.parse(line.slice(5)) as { completion?: unknown; delta?: { text?: unknown; type?: unknown } };
      if (typeof d.completion === 'string') n += d.completion.length;
      else if (d.delta && typeof d.delta.text === 'string') n += d.delta.text.length;
    } catch (e) { /* ligne non JSON */ }
  }
  void n; void org; void conv; void model;      // les tokens viennent des messages de la conversation (empreinte par message : jamais comptes deux fois)
}
function onSendBody(org: string, conv: string, body: unknown): string {
  let model = '';
  try {
    const b = typeof body === 'string' ? JSON.parse(body) as Obj : null;
    if (b && typeof b.model === 'string') model = b.model;
  } catch (e) { /* corps illisible */ }
  return model;
}
const json = (s: string) => { try { return JSON.parse(s) as unknown; } catch (e) { return null; } };

// --- fetch
const HW = window as unknown as { __consoIAHook?: boolean };
if (!HW.__consoIAHook) { HW.__consoIAHook = true; installHooks(); }      // reinjection : jamais deux enveloppes autour de fetch
function installHooks(): void {
const original = window.fetch;
window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const p = original.call(this, input, init);
  try {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = ((init && init.method) || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    let m: RegExpMatchArray | null;
    if (method === 'POST' && (m = url.match(SEND))) {
      const org = m[1]!, conv = m[2]!, model = onSendBody(org, conv, init && init.body);
      p.then(r => r.ok ? r.clone().text() : '').then(t => { if (t) onReplyText(org, conv, t, model); }).catch(() => { });
    } else if (method === 'GET' && (m = url.match(CONV))) { const org = m[1]!, conv = m[2]!; p.then(r => r.clone().json()).then(j => onConversation(org, conv, j)).catch(() => { }); }
    else if (method === 'GET' && (m = url.match(LIST))) { const org = m[1]!; p.then(r => r.clone().json()).then(j => onList(org, j)).catch(() => { }); }
  } catch (e) { /* jamais bloquer le site */ }
  return p;
} as typeof fetch;

// --- XMLHttpRequest (meme lecture, pour le cas ou le site l'utilise)
const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
XMLHttpRequest.prototype.open = function (this: XMLHttpRequest & { __ci?: [string, string] }, method: string, url: string | URL, ...rest: unknown[]) {
  this.__ci = [String(method).toUpperCase(), String(url)];
  return (XO as (...a: unknown[]) => void).call(this, method, url, ...rest);
} as typeof XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.send = function (this: XMLHttpRequest & { __ci?: [string, string] }, body?: Document | XMLHttpRequestBodyInit | null) {
  try {
    const [method, url] = this.__ci || ['', ''];
    let m: RegExpMatchArray | null;
    if (method === 'POST' && (m = url.match(SEND))) { const org = m[1]!, conv = m[2]!, model = onSendBody(org, conv, body); this.addEventListener('load', () => { if (this.status === 200) onReplyText(org, conv, String(this.responseText || ''), model); }); }
    else if (method === 'GET' && (m = url.match(CONV))) { const org = m[1]!, conv = m[2]!; this.addEventListener('load', () => onConversation(org, conv, json(String(this.responseText || '')))); }
    else if (method === 'GET' && (m = url.match(LIST))) { const org = m[1]!; this.addEventListener('load', () => onList(org, json(String(this.responseText || '')))); }
  } catch (e) { /* jamais bloquer le site */ }
  return XS.call(this, body);
};
}
