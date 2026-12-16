// Lecture des DONNEES claude.ai (liste des conversations, une conversation) en formats souples. Partage par hook.ts (lecture au passage)
// et content.ts (lecture active). Ne renvoie que des identifiants, des heures, des modeles et des NOMBRES (tokens estimes = longueur / 4 ; le reste est COMPTE).
type Obj = Record<string, unknown>;
export const estTok = (n: number) => Math.max(0, Math.round(n / 4));

/** Texte AFFICHE d'un message (export). */
export function textOf(m: Obj): string {
  let s = typeof m.text === 'string' ? m.text : typeof m.content === 'string' ? m.content : '';
  if (Array.isArray(m.content)) for (const c of m.content as Obj[]) if (c && typeof c.text === 'string') s += (s ? '\n\n' : '') + c.text;
  return s;
}
const len = (v: unknown): number => typeof v === 'string' ? v.length : Array.isArray(v) ? v.reduce((n: number, x) => n + len(x), 0) : v && typeof v === 'object' ? len((v as Obj).text) + len((v as Obj).content) : 0;
/** TOUT ce qui pese dans le message, en caracteres : texte, reflexion, appels d'outils et leurs resultats, pieces jointes (contenu extrait). */
export function weightOf(m: Obj): number {
  let n = 0;
  if (Array.isArray(m.content)) for (const c of m.content as Obj[]) {
    if (!c) continue;
    n += len(c.text) + len(c.thinking);
    if (c.input !== undefined) n += JSON.stringify(c.input).length;      // appel d'outil : ses parametres
    if (c.type === 'tool_result') n += len(c.content);                    // resultat d'outil (recherche web, artefact...)
  } else n += len(m.text) + len(m.content);
  for (const k of ['attachments', 'files', 'files_v2'] as const) if (Array.isArray(m[k])) for (const a of m[k] as Obj[]) n += a ? len(a.extracted_content) : 0;
  return n;
}

/** Famille d'un outil (le NOM de l'outil seulement, jamais ses parametres) : recherche web, navigateur, creation de fichiers, connecteur, autre. */
export function toolFamily(name: string, integ: string): string {
  const n = name.toLowerCase(), g = integ.toLowerCase();
  if (/web_?search|websearch|web_fetch|webfetch/.test(n)) return 'web';
  if (/chrome|browser|computer/.test(n) || g === 'device') return 'nav';
  if (/bash|present_files|create_file|str_replace|file_creation/.test(n) || /file creation/.test(g)) return 'fichiers';
  if (n.startsWith('mcp__') || (g && g !== 'none')) return 'connecteur';
  return 'autre';
}

/** MESURES EXACTES d'un message (comptees, pas estimees) : reflexions, appels d'outils par famille, fichiers (nombre, octets), modifie apres coup ;
 *  cx = CONTEXTE relu pour une reponse de Claude (tokens estimes de la branche precedente) : lecture du cache. */
export interface Extras { th: number; tu: Record<string, number>; f: number; fb: number; ed: number; cx?: number }
export function extrasOf(m: Obj): Extras {
  const x: Extras = { th: 0, tu: {}, f: 0, fb: 0, ed: 0 };
  if (Array.isArray(m.content)) for (const c of m.content as Obj[]) {
    if (!c) continue;
    if (c.type === 'thinking') x.th++;
    if (c.type === 'tool_use') { const fam = toolFamily(String(c.name || ''), String(c.integration_name || '')); x.tu[fam] = (x.tu[fam] || 0) + 1; }
  }
  for (const a of (Array.isArray(m.attachments) ? m.attachments : []) as Obj[]) if (a) { x.f++; x.fb += typeof a.file_size === 'number' ? a.file_size : 0; }
  for (const a of (Array.isArray(m.files) ? m.files : Array.isArray(m.files_v2) ? m.files_v2 : []) as Obj[]) if (a && typeof a === 'object') { x.f++; x.fb += typeof a.size_bytes === 'number' ? a.size_bytes : 0; }
  const c0 = Date.parse(String(m.created_at || '')), u0 = Date.parse(String(m.updated_at || ''));
  if (!isNaN(c0) && !isNaN(u0) && u0 - c0 > 5000) x.ed = 1;      // modifie apres coup (plus de 5 s apres sa creation)
  return x;
}

const sideOf = (m: Obj): 'h' | 'a' | null => { const r = String(m.sender || m.role || (m.author as Obj | undefined)?.role || ''); return r === 'human' || r === 'user' ? 'h' : r === 'assistant' ? 'a' : null; };
const timeOf = (m: Obj) => Date.parse(String(m.created_at || m.createdAt || m.create_time || m.updated_at || ''));

export type MsgRow = [string, 'h' | 'a', number, number, string, Extras];      // [id, cote, heure ms, tokens estimes, « modele niveau », mesures exactes]
/** Conversation -> messages mesures + modele (avec le niveau d'effort) + regenerations / modifications. Le titre ne sort jamais du navigateur. */
export function parseConversation(j: unknown): { model: string; name: string; msgs: MsgRow[]; regen: number; edits: number; full: { role: 'user' | 'assistant'; text: string; t: number }[] } | null {
  const o = j as Obj | null, L = o && (Array.isArray(o.chat_messages) ? o.chat_messages : Array.isArray(o.messages) ? o.messages : null);
  if (!o || !L) return null;
  const eff = o.settings && typeof (o.settings as Obj).effort_level === 'string' ? String((o.settings as Obj).effort_level).replace(/[^a-z]/gi, '').slice(0, 12) : '';
  const conv = (typeof o.model === 'string' ? o.model : '') + (eff && typeof o.model === 'string' && o.model ? ' ' + eff : '');      // « modele niveau » (ex. claude-sonnet-5-5 high)
  const msgs: MsgRow[] = [], full: { role: 'user' | 'assistant'; text: string; t: number }[] = [];
  for (const m of L as Obj[]) {
    if (!m) continue;
    const s = sideOf(m), t = timeOf(m), text = textOf(m), id = typeof m.uuid === 'string' ? m.uuid : typeof m.id === 'string' ? m.id : '';
    if (!s) continue;
    full.push({ role: s === 'h' ? 'user' : 'assistant', text, t: isNaN(t) ? 0 : t });
    const mm = typeof m.model === 'string' && m.model ? m.model : conv;      // modele du message s'il est indique, sinon celui de la conversation
    if (id && !isNaN(t)) msgs.push([id, s, t, estTok(weightOf(m)), mm, extrasOf(m)]);
  }
  // BRANCHES : plusieurs messages avec le MEME parent = reponses regenerees (cote Claude) ou nouvelles versions de tes messages
  const sib = new Map<string, { h: number; a: number }>();
  for (const m of L as Obj[]) { if (!m || typeof m.parent_message_uuid !== 'string') continue; const s0 = sideOf(m); if (!s0) continue; const v = sib.get(m.parent_message_uuid) || { h: 0, a: 0 }; v[s0]++; sib.set(m.parent_message_uuid, v); }
  let regen = 0, edits = 0; for (const v of sib.values()) { regen += Math.max(0, v.a - 1); edits += Math.max(0, v.h - 1); }
  // CONTEXTE : a chaque reponse, claude.ai renvoie au modele toute la branche precedente. Pour chaque reponse : tokens des messages qui precedent ton message
  // (ton message lui-meme = entree nouvelle, deja comptee). Calcul exact sur l'arbre des messages, avec les tokens estimes.
  const byId = new Map<string, Obj>(); for (const m of L as Obj[]) if (m && typeof m.uuid === 'string') byId.set(m.uuid, m);
  const tokOf = new Map<string, number>(); for (const [id, m] of byId) tokOf.set(id, estTok(weightOf(m)));
  const cum = new Map<string, number>();
  const branch = (id: string): number => {
    const chain: string[] = [], guard = new Set<string>(); let cur: string | undefined = id, base = 0;
    while (cur && byId.has(cur) && !guard.has(cur)) { guard.add(cur); if (cum.has(cur)) { base = cum.get(cur)!; break; } chain.push(cur); const pv: unknown = byId.get(cur)!.parent_message_uuid; cur = typeof pv === "string" ? pv : undefined; }
    let total = base; for (let k = chain.length - 1; k >= 0; k--) { total += tokOf.get(chain[k]!) || 0; cum.set(chain[k]!, total); }
    return cum.get(id) || base;
  };
  for (const row of msgs) {
    if (row[1] !== 'a') continue;
    const m = byId.get(row[0]), p = m && typeof m.parent_message_uuid === 'string' ? m.parent_message_uuid : '', pm = p ? byId.get(p) : undefined, pp = pm && typeof pm.parent_message_uuid === 'string' ? pm.parent_message_uuid : '';
    row[5].cx = pp && byId.has(pp) ? branch(pp) : 0;
  }
  return { model: conv, name: typeof o.name === 'string' ? o.name : '', msgs, regen, edits, full };
}

/** Liste -> [id de la conversation, debut ms, derniere activite ms, modele][] */
export function parseList(j: unknown): [string, number, number, string][] {
  const o = j as Obj | null, L = Array.isArray(j) ? j : o && (Array.isArray(o.data) ? o.data : Array.isArray(o.conversations) ? o.conversations : null);
  const out: [string, number, number, string][] = [];
  for (const c of (L || []) as Obj[]) {
    if (!c || typeof c.uuid !== 'string') continue;
    const a = Date.parse(String(c.created_at || '')), b = Date.parse(String(c.updated_at || ''));
    if (!isNaN(a)) out.push([c.uuid, a, isNaN(b) ? a : b, typeof c.model === 'string' ? c.model : '']);
  }
  return out;
}
