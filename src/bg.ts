// ARRIERE-PLAN de l'extension. Ne lit RIEN de lui-meme : il observe seulement les requetes que TES onglets claude.ai envoient deja
// (aucune requete vers claude.ai n'est faite par l'extension), et recoit le taux et l'historique lus par les scripts de page.
//
// Compartiments par compte : l'identifiant d'organisation present dans l'adresse des requetes claude.ai est transforme tout de suite
// en EMPREINTE irreversible (SHA-256) ; l'identifiant lui-meme n'est jamais stocke ni envoye. Pareil pour la conversation et les messages.
// Du corps de la requete d'envoi d'un message, seul le champ « model » est lu ; le texte est ignore et jamais garde.
//
// File d'attente : tout est d'abord ecrit sur l'appareil (chrome.storage.local). Des que le tableau de bord repond, la file est envoyee ;
// le tableau de bord renvoie la liste des entrees qu'il a bien enregistrees, et SEULES celles-ci sont supprimees de l'appareil.
import { DEFAULT_URL, MODEL_RE, PLANS, UUID_RE, withDefaults } from './shared';
import type { Account, Entry, Extras, Msg, Plan, Rate, Store } from './shared';

const SALT = 'conso-ia-web:v1:';
const MAX_QUEUE = 20000, BATCH = 500;
const ORG_RE = /\/api\/organizations\/([0-9a-f-]{36})(?:\/|$)/;
const SEND_RE = /\/api\/organizations\/([0-9a-f-]{36})\/chat_conversations(?:_v\d+)?\/([0-9a-f-]{36})\/[a-z_]*completion/i;
const API = { urls: ['https://claude.ai/api/organizations/*'] };

const tabOrg = new Map<number, string>();      // onglet -> organisation vue en dernier (memoire du service, jamais stockee)
const reqModel = new Map<string, string>();    // requete d'envoi -> modele (pour compter la reponse de Claude quand elle se termine bien)
let lastOrg: string | null = null;
const knownOrgs = new Set<string>();

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
async function hash(s: string, len: number): Promise<string> { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(SALT + s))).slice(0, len); }
function newId(): string { const a = new Uint8Array(16); crypto.getRandomValues(a); return hex(a); }
function dayKey(d = new Date()): string { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

// toutes les modifications du stockage passent l'une apres l'autre (le service peut recevoir plusieurs evenements a la fois)
let chain: Promise<unknown> = Promise.resolve();
function mutate(fn: (s: Store) => void | Promise<void>): Promise<unknown> {
  chain = chain.then(async () => {
    const s = withDefaults(await chrome.storage.local.get(['settings', 'accts', 'queue', 'status', 'histSeen', 'local', 'lastRate', 'hourTok']) as Partial<Store>);
    await fn(s);
    await chrome.storage.local.set(s);
  }).catch(e => console.warn('stockage', e));
  return chain;
}
function acct(s: Store, a: string): Account {
  if (!s.settings.since) s.settings.since = Date.now();      // date d'installation : l'historique ne rattrape que ce qui precede
  return s.accts[a] = s.accts[a] || { label: '', plan: 'inconnu', firstSeen: Date.now(), lastAct: 0, rate: null, days: {} };
}
/** Resume local fusionne par jour (n = tes messages, r = reponses, tk = tokens estimes, cv = conversations actives) : 40 jours gardes. */
function bump(s: Store, tMs: number, f: 'n' | 'r' | 'tk' | 'cv' | 'cc' | 'cu', v: number): void {
  const k = dayKey(new Date(tMs)), d = s.local[k] = s.local[k] || { n: 0, r: 0, tk: 0, cv: 0 }; d[f] = (d[f] || 0) + v;
  const old = dayKey(new Date(Date.now() - 40 * 86400000)); for (const x of Object.keys(s.local)) if (x < old) delete s.local[x];
}
function cleanEx(v: unknown): Extras | undefined {      // mesures exactes recues de la page : uniquement des nombres
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>, n = (x: unknown) => typeof x === 'number' && x >= 0 && x < 1e10 ? Math.round(x) : 0, tu: Record<string, number> = {};
  if (o.tu && typeof o.tu === 'object') for (const [k, x] of Object.entries(o.tu as Record<string, unknown>)) if (/^[a-z]{2,12}$/.test(k)) tu[k] = n(x);
  const e: Extras = { th: n(o.th), tu, f: n(o.f), fb: n(o.fb), ed: n(o.ed) ? 1 : 0, cx: n(o.cx) };
  return e.th || e.f || e.ed || e.cx || Object.keys(tu).length ? e : undefined;
}
function bumpEx(s: Store, tMs: number, ex: Extras): void {      // mesures exactes par jour (graphique local, totaux)
  const k = dayKey(new Date(tMs)), d = s.local[k] = s.local[k] || { n: 0, r: 0, tk: 0, cv: 0 };
  d.th = (d.th || 0) + ex.th; d.f = (d.f || 0) + ex.f; d.fb = (d.fb || 0) + ex.fb; d.ed = (d.ed || 0) + ex.ed;
  (d as { cx?: number }).cx = ((d as { cx?: number }).cx || 0) + (ex.cx || 0);
  d.tu = d.tu || {}; for (const [f, v] of Object.entries(ex.tu)) d.tu[f] = (d.tu[f] || 0) + v;
}
function bumpTok(s: Store, tMs: number, model: string, side: 'h' | 'a' | 'c', tk: number): void {      // c = contexte relu (cache)      // graphique local : tokens par heure et par modele
  if (tMs < Date.now() - 400 * 86400000 || !tk) return;
  const hk = String(Math.floor(tMs / 3600000) * 3600000), m = (MODEL_RE.test(model) ? model : '') || 'inconnu', o = s.hourTok[hk] = s.hourTok[hk] || {}, v = o[m] = o[m] || [0, 0, 0];
  const i = side === 'h' ? 0 : side === 'a' ? 1 : 2; v[i] = (v[i] || 0) + tk;
  const old = Date.now() - 400 * 86400000; for (const k of Object.keys(s.hourTok)) if (+k < old) delete s.hourTok[k];      // tout l'historique (400 jours, comme le tableau de bord)
}
const ignored = (s: Store, a: string) => !!(s.accts[a] && s.accts[a].off);      // plus de pause globale (bouton retire) : seul un compte desactive est ignore      // pause ou compte desactive dans la liste
function enqueue(s: Store, e: Omit<Entry, 'id' | 't'> & Partial<Pick<Entry, 'id' | 't'>>): void {
  s.queue.push({ id: newId(), t: Date.now() / 1000, ...e } as Entry);
  if (s.queue.length > MAX_QUEUE) s.queue.splice(0, s.queue.length - MAX_QUEUE);
}

// --- un message envoye sur claude.ai, puis la reponse de Claude quand elle se termine bien
async function recordMessage(org: string, conv: string, model: string): Promise<void> {
  const a = await hash(org, 24), c = await hash(conv, 16);
  await mutate(s => {
    if (ignored(s, a)) return;
    const ac = acct(s, a), k = dayKey(), old = dayKey(new Date(Date.now() - 40 * 86400000));
    ac.lastAct = Date.now(); ac.lastModel = model || ac.lastModel || '';
    ac.days[k] = (ac.days[k] || 0) + 1;
    for (const d of Object.keys(ac.days)) if (d < old) delete ac.days[d];
    bump(s, Date.now(), 'n', 1);
    enqueue(s, { k: 'act', a, m: model, c });
  });
  flushSoon();
}
async function recordReply(org: string, conv: string, model: string): Promise<void> {
  const a = await hash(org, 24), c = await hash(conv, 16);
  await mutate(s => { if (ignored(s, a)) return; const ac = acct(s, a); ac.replies = (ac.replies || 0) + 1; bump(s, Date.now(), 'r', 1); enqueue(s, { k: 'rep', a, m: model, c }); });
  flushSoon();
}

// --- HISTORIQUE : les messages d'une conversation que la page charge (avant l'installation seulement : apres, ils sont deja comptes en direct)
async function recordHistory(org: string, conv: string, model: string, msgs: unknown[], regen = 0, edits = 0): Promise<void> {
  const a = await hash(org, 24), c = await hash(conv, 16), rows: [string, 'h' | 'a', number, number, string, Extras | undefined][] = [];
  for (const x of msgs) {
    if (!Array.isArray(x) || typeof x[0] !== 'string' || (x[1] !== 'h' && x[1] !== 'a') || typeof x[2] !== 'number') continue;
    rows.push([await hash('msg:' + x[0], 32), x[1], x[2], typeof x[3] === 'number' && x[3] >= 0 ? Math.min(x[3], 2e6) : 0, typeof x[4] === 'string' && MODEL_RE.test(x[4]) ? x[4] : model, cleanEx(x[5])]);      // empreinte stable : le meme message revu n'est jamais recompte (ici ni sur le tableau de bord)
  }
  await mutate(s => {
    if (ignored(s, a)) return;
    if (!s.settings.since) s.settings.since = Math.min(Date.now(), ...Object.values(s.accts).map(v => v.firstSeen || Date.now()));
    const seen = new Set(s.histSeen); let n = 0;
    const ac0 = acct(s, a); ac0.branches = ac0.branches || {}; ac0.branches[c] = [Math.max(0, regen | 0), Math.max(0, edits | 0)];      // regenerations / modifications : derniere valeur par conversation (jamais additionnee deux fois)
    for (const [id, side, t, tk, msgModel, ex] of rows) {
      if (seen.has(id)) continue;      // deja lu : jamais compte deux fois
      seen.add(id); n++;
      const mm = MODEL_RE.test(msgModel) ? msgModel : '';
      if (tk) { bump(s, t, 'tk', tk); bumpTok(s, t, mm, side, tk); }
      if (ex) { bumpEx(s, t, ex); if (ex.cx) bumpTok(s, t, mm, 'c', ex.cx); }
      if (t < s.settings.since) { bump(s, t, side === 'h' ? 'n' : 'r', 1); enqueue(s, { id, k: 'msg', a, c, s: side, t: t / 1000, tok: tk, m: mm, ...(ex ? { ex } : {}) }); }      // avant l'installation : le message ET ses tokens
      else if (tk || ex) enqueue(s, { id, k: 'tok', a, c, s: side, t: t / 1000, tok: tk, m: mm, ...(ex ? { ex } : {}) });      // apres : seulement ses tokens (le message est deja compte en direct)
    }
    if (n) { const ac = acct(s, a); ac.hist = (ac.hist || 0) + n; s.histSeen = [...seen].slice(-60000); }
    enqueue(s, { id: c + 'b' + String(regen | 0) + 'e' + String(edits | 0) + '0'.repeat(16), k: 'br', a, c, regen: regen | 0, edits: edits | 0 });
  });
  flushSoon();
}

// --- tokens ESTIMES (longueur du texte / 4) de ton envoi et de la reponse de Claude, sans compter un message de plus
async function recordTokens(org: string, conv: string, side: 'h' | 'a', tok: number, model: string): Promise<void> {
  const a = await hash(org, 24), c = await hash(conv, 16), tk = Math.min(Math.max(0, Math.round(tok)), 2e6);
  if (!tk) return;
  await mutate(s => { if (ignored(s, a)) return; bump(s, Date.now(), 'tk', tk); bumpTok(s, Date.now(), model, side, tk); enqueue(s, { k: 'tok', a, c, s: side, tok: tk, m: MODEL_RE.test(model) ? model : '' }); });
  flushSoon();
}
// --- LISTE des conversations (barre laterale) : chaque conversation marque son debut et sa derniere activite (sans compter de messages)
async function recordConvs(org: string, list: unknown[]): Promise<void> {
  const a = await hash(org, 24), rows: [string, string, number, number, string][] = [];
  for (const x of list) {
    if (!Array.isArray(x) || typeof x[0] !== 'string' || typeof x[1] !== 'number' || typeof x[2] !== 'number') continue;
    rows.push([await hash('conv:' + x[0] + ':' + x[2], 32), await hash(x[0], 16), x[1], x[2], typeof x[3] === 'string' && MODEL_RE.test(x[3]) ? x[3] : '']);      // l'heure de derniere activite fait partie de l'empreinte : une conversation reprise est remarquee
  }
  await mutate(s => {
    if (ignored(s, a)) return;
    const seen = new Set(s.histSeen); let n = 0;
    for (const [id, c, t0, t1, m] of rows) { if (seen.has(id)) continue; seen.add(id); n++; bump(s, t1, 'cv', 1); bump(s, t1, 'cu', 1); if (!seen.has('cc:' + c)) { seen.add('cc:' + c); bump(s, t0, 'cc', 1); } enqueue(s, { id, k: 'conv', a, c, t: t0 / 1000, t2: t1 / 1000, m }); }      // creee le jour de son debut (une fois), utilisee le jour de sa derniere activite
    if (n) { acct(s, a); s.histSeen = [...seen].slice(-60000); }
  });
  flushSoon();
}

// --- DIAGNOSTIC (memoire de session, jamais envoye) : type de chaque requete claude.ai, identifiants masques, sans parametres ni contenu
let diagTimer: ReturnType<typeof setTimeout> | undefined;
const diagMem: { req: Record<string, [number, boolean]>; hook: Record<string, number>; tabs: number; since: number } = { req: {}, hook: {}, tabs: 0, since: Date.now() };
function diagSave(): void { clearTimeout(diagTimer); diagTimer = setTimeout(() => void chrome.storage.session.set({ diag: diagMem }), 500); }
chrome.webRequest.onBeforeRequest.addListener(d => {
  try {
    const u = new URL(d.url), path = u.pathname.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id').replace(/\/\d{3,}(?=\/|$)/g, '/:n');
    const key = d.method + ' ' + path, known = ORG_RE.test(d.url) && (SEND_RE.test(d.url) || /\/chat_conversations(?:\/[0-9a-f-]{36})?(?:\?|$)/.test(d.url) || /\/usage/.test(d.url));
    const e = diagMem.req[key] || [0, known]; e[0]++; diagMem.req[key] = e;
    const keys = Object.keys(diagMem.req); if (keys.length > 80) delete diagMem.req[keys[0]!];
    diagSave();
  } catch (e) { /* adresse illisible */ }
  return undefined;
}, { urls: ['https://claude.ai/api/*'] });
// --- JOURNAL (onglet Journal) : tout ce que fait l'extension, horodate ; 500 lignes gardees, jamais envoye
let logBuf: string[] | null = null, logTimer: ReturnType<typeof setTimeout> | undefined;
async function log(msg: string): Promise<void> {
  if (!logBuf) logBuf = ((await chrome.storage.local.get('log')).log as string[] | undefined) || [];
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
  logBuf.push(d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + '  ' + msg);
  if (logBuf.length > 500) logBuf.splice(0, logBuf.length - 500);
  clearTimeout(logTimer); logTimer = setTimeout(() => void chrome.storage.local.set({ log: logBuf }), 300);
}
void log('Extension démarrée (version ' + chrome.runtime.getManifest().version + ')');
// SANS DOUBLON : un « compte » sans aucune activite ni reglage (organisation seulement vue au passage) est retire
void mutate(s => {
  for (const [a, v] of Object.entries(s.accts)) {
    const used = (v.hist || 0) > 0 || (v.replies || 0) > 0 || v.lastAct > 0 || !!v.rate || !!v.label || (v.plan !== 'inconnu' && !v.planAuto) || v.off || Object.keys(v.days || {}).length > 0;
    if (!used) { delete s.accts[a]; void log('Compte sans activité retiré (doublon probable) : ' + a.slice(0, 8)); }
  }
});
// MIGRATION (une seule fois) : les anciennes versions ne gardaient que 8 jours de tokens -> relecture complete pour afficher TOUT l'historique.
// Les comptes de messages du jour sont gardes ; le tableau de bord ignore les empreintes deja recues (rien en double).
void (async () => {
  const all = await chrome.storage.local.get(null) as Record<string, unknown> & { schema?: number };
  if ((all.schema || 0) >= 2) return;
  const lu = Object.keys(all).filter(k => k.startsWith('lu:'));
  await mutate(s => { s.hourTok = {}; for (const d of Object.values(s.local)) d.tk = 0; s.histSeen = []; });
  if (lu.length) await chrome.storage.local.remove(lu);
  await chrome.storage.local.set({ schema: 2 });
  void log('Relecture complète programmée : tout l\'historique sera reconstruit à la prochaine ouverture de claude.ai');
})();
function diagHook(kind: string): void { diagMem.hook[kind] = (diagMem.hook[kind] || 0) + 1; diagSave(); }

chrome.webRequest.onBeforeRequest.addListener(d => {
  const o = d.url.match(ORG_RE);
  if (!o) return;
  if (d.tabId >= 0) tabOrg.set(d.tabId, o[1]!);
  lastOrg = o[1]!;
  if (!knownOrgs.has(o[1]!) && /\/(chat_conversations|usage)/.test(d.url)) {      // compte cree SEULEMENT pour une organisation vraiment utilisee (conversations, taux) : pas pour une organisation vue au passage (ex. espace personnel a cote d'un Team)
    knownOrgs.add(o[1]!);
    void hash(o[1]!, 24).then(a => { void log('Compte claude.ai détecté (' + a.slice(0, 8) + ')'); return mutate(s => { if (!s.accts[a]) acct(s, a); }); });
  }
  const m = d.method === 'POST' ? d.url.match(SEND_RE) : null;
  if (!m) return;
  let model = '';
  try {
    const raw = d.requestBody?.raw?.[0]?.bytes;
    if (raw) { const j = JSON.parse(new TextDecoder().decode(raw)) as { model?: unknown }; if (typeof j.model === 'string' && MODEL_RE.test(j.model)) model = j.model; }
  } catch (e) { /* corps illisible : modele inconnu */ }
  reqModel.set(d.requestId, model);
  void recordMessage(m[1]!, m[2]!, model);
  return undefined;
}, API, ['requestBody']);
chrome.webRequest.onCompleted.addListener(d => {
  const m = d.method === 'POST' && d.statusCode === 200 ? d.url.match(SEND_RE) : null;
  const model = reqModel.get(d.requestId) || ''; reqModel.delete(d.requestId);
  if (m) { void recordReply(m[1]!, m[2]!, model); if (d.tabId >= 0) void chrome.tabs.sendMessage(d.tabId, { type: 'replyDone' }).catch(() => { }); }
}, API);
chrome.webRequest.onErrorOccurred.addListener(d => { reqModel.delete(d.requestId); }, API);
chrome.tabs.onRemoved.addListener(id => { tabOrg.delete(id); });

// --- messages du popup et des scripts de page
const num = (v: unknown, lo: number, hi: number): number | null => typeof v === 'number' && v >= lo && v <= hi ? v : null;
chrome.runtime.onMessage.addListener((msg: Msg, sender, reply) => {
  const done = () => reply({ ok: true });
  switch (msg && msg.type) {
    case 'rate': {
      diagHook('page Utilisation');
      const m = msg as Extract<Msg, { type: 'rate' }>, org = sender.tab?.id !== undefined ? tabOrg.get(sender.tab.id) || lastOrg : null;
      if (!org) return;      // compte pas encore reconnu dans cet onglet : le releve suivant (3 s plus tard) aura l'organisation
      const r: Rate = { five: num(m.five, 0, 100), five_min: num(m.five_min, 0, 300), week: num(m.week, 0, 100), week_min: num(m.week_min, 0, 10080) };
      if (r.five === null && r.week === null) return;
      void hash(org, 24).then(a => mutate(s => { if (ignored(s, a)) return; acct(s, a).rate = { t: Date.now(), ...r }; s.lastRate = { t: Date.now(), ...r }; enqueue(s, { k: 'rate', a, ...r }); })).then(flushSoon);
      return;
    }
    case 'hist': {
      diagHook('conversation ouverte');
      const m = msg as Extract<Msg, { type: 'hist' }>;
      if (sender.tab && UUID_RE.test(m.org) && UUID_RE.test(m.conv) && Array.isArray(m.msgs)) void recordHistory(m.org, m.conv, m.model, m.msgs, Number(m.regen) || 0, Number(m.edits) || 0);
      return;
    }
    case 'hello': {      // onglet claude.ai charge APRES le demarrage de l'extension : il est surveille
      const id = sender.tab?.id;
      diagMem.tabs++; diagSave();
      if (id !== undefined) void chrome.storage.session.get('live').then(x => chrome.storage.session.set({ live: [...new Set([...((x as { live?: number[] }).live || []), id])] }));
      return;
    }
    case 'arts': {      // artefacts : derniere photo par compte (nombre, publies, vues)
      const m = msg as Extract<Msg, { type: 'arts' }>;
      if (!UUID_RE.test(m.org)) return;
      const num0 = (x: unknown) => typeof x === 'number' && x >= 0 && x < 1e9 ? Math.round(x) : 0;
      void hash(m.org, 24).then(a => mutate(s => { const ac = s.accts[a]; if (!ac) return; ac.arts = { n: num0(m.n), views: num0(m.views), published: num0(m.published), t: Date.now() }; enqueue(s, { k: 'art', a, n: ac.arts.n, views: ac.arts.views, published: ac.arts.published }); })).then(flushSoon);
      return;
    }
    case 'group': {      // organisations d'un meme compte claude.ai (empreinte du compte, ou a defaut de la 1re organisation de la session)
      const m = msg as Extract<Msg, { type: 'group' }>;
      const orgs = (Array.isArray(m.orgs) ? m.orgs : []).filter(o => UUID_RE.test(o)); if (!orgs.length) return;
      void (async () => { const g = await hash('acct:' + (UUID_RE.test(m.acc) ? m.acc : orgs[0]), 12), hs = await Promise.all(orgs.map(o => hash(o, 24))); await mutate(s => { for (const a of hs) if (s.accts[a]) s.accts[a].group = g; }); })();
      return;
    }
    case 'gone': {      // conversations deja lues qui ont disparu de claude.ai (supprimees) : leurs chiffres restent, on compte combien
      const m = msg as Extract<Msg, { type: 'gone' }>;
      if (!UUID_RE.test(m.org)) return;
      void hash(m.org, 24).then(a => mutate(s => { const ac = s.accts[a]; if (!ac) return; const n = Math.max(0, Math.min(1e6, Math.round(Number(m.n) || 0))); if (ac.gone === n) return; ac.gone = n; enqueue(s, { k: 'gone', a, n }); })).then(flushSoon);
      return;
    }
    case 'whoami': { const id = sender.tab?.id; reply({ org: (id !== undefined && tabOrg.get(id)) || lastOrg || '' }); return true; }
    case 'diag': { diagHook(String((msg as { what?: string }).what || '').slice(0, 60)); return; }
    case 'log': { void log(String((msg as { msg?: string }).msg || '').slice(0, 200)); return; }
    case 'progress': { const m = msg as Extract<Msg, { type: 'progress' }>; void chrome.storage.session.set({ progress: { done: m.done, total: m.total, label: String(m.label).slice(0, 120), t: Date.now(), start: m.start || 0 } }); return; }
    case 'name': {      // nom du compte repris de claude.ai, seulement si tu n'en as pas tape un
      const m = msg as Extract<Msg, { type: 'name' }>;
      if (!UUID_RE.test(m.org) || !m.name) return;
      void hash(m.org, 24).then(a => mutate(s => { const ac = acct(s, a); /* un nom tape reste prioritaire, sauf s'il est vide ou reduit a un signe (« . ») */ if (ac.label && !ac.labelAuto && /[\p{L}\p{N}]{2,}/u.test(ac.label)) return; const nm = String(m.name).replace(/[^\p{L}\p{N} .'()·-]/gu, '').trim().slice(0, 30); if (!/[\p{L}\p{N}]{2,}/u.test(nm) || ac.label === nm) return; ac.label = nm; ac.labelAuto = true; enqueue(s, { k: 'acct', a, label: ac.label, plan: ac.plan }); void log('Nom du compte repris de claude.ai (' + a.slice(0, 8) + ')'); })).then(flushSoon);
      return;
    }
    case 'plan': {      // formule detectee automatiquement ; un reglage MANUEL reste prioritaire
      const m = msg as Extract<Msg, { type: 'plan' }>;
      if (!UUID_RE.test(m.org) || !(PLANS as readonly string[]).includes(m.plan)) return;
      void hash(m.org, 24).then(a => mutate(s => { const ac = acct(s, a); if (ac.plan !== 'inconnu' && !ac.planAuto) return; if (ac.plan === m.plan) return; ac.plan = m.plan; ac.planAuto = true; enqueue(s, { k: 'acct', a, label: ac.label, plan: ac.plan }); void log('Formule détectée automatiquement : ' + m.plan + ' (' + a.slice(0, 8) + ')'); })).then(flushSoon);
      return;
    }
    case 'convs': { diagHook('liste des conversations'); const m = msg as Extract<Msg, { type: 'convs' }>; if (sender.tab && UUID_RE.test(m.org) && Array.isArray(m.list)) void recordConvs(m.org, m.list); return; }
    case 'tok': { diagHook((msg as { dom?: boolean }).dom ? 'tokens (affichage)' : 'tokens'); const m = msg as Extract<Msg, { type: 'tok' }>; if (!UUID_RE.test(m.org) && sender.tab?.id !== undefined) m.org = tabOrg.get(sender.tab.id) || lastOrg || ''; if (sender.tab && UUID_RE.test(m.org) && UUID_RE.test(m.conv) && (m.side === 'h' || m.side === 'a') && typeof m.tok === 'number') void recordTokens(m.org, m.conv, m.side, m.tok, String(m.model || '')); return; }
    case 'setAcct': {      // nom et formule d'un compte (envoyes au tableau de bord pour que tous les appareils les partagent)
      const m = msg as Extract<Msg, { type: 'setAcct' }>;
      void mutate(s => { const ac = acct(s, m.a); ac.label = String(m.label || '').slice(0, 30); ac.labelAuto = false; ac.planAuto = false; ac.plan = (PLANS as readonly string[]).includes(m.plan) ? m.plan as Plan : 'inconnu'; enqueue(s, { k: 'acct', a: m.a, label: ac.label, plan: ac.plan }); }).then(flushSoon).then(done);
      return true;
    }
    case 'offAcct': { const m = msg as Extract<Msg, { type: 'offAcct' }>; void mutate(s => { const ac = s.accts[m.a]; if (ac) ac.off = !!m.off; }).then(done); return true; }
    case 'delAcct': {      // croix + confirmation dans le popup : le compte disparait de l'appareil ET du tableau de bord (il reapparait s'il est de nouveau utilise ; pour l'ignorer : Desactiver)
      const m = msg as Extract<Msg, { type: 'delAcct' }>;
      void mutate(s => { delete s.accts[m.a]; s.queue = s.queue.filter(e => e.a !== m.a); enqueue(s, { k: 'del', a: m.a }); }).then(flushSoon).then(done);
      return true;
    }
    case 'detach': void openWindow().then(done); return true;
    case 'attach': void attach().then(done); return true;
    case 'reattach': void reattach().then(ok => reply({ ok })); return true;
    case 'fullReload': {      // fichiers mis a jour : fermer la fenetre detachee, noter quoi rouvrir, puis relancer
      const m = msg as Extract<Msg, { type: 'fullReload' }>;
      void (async () => {
        await chrome.storage.local.set({ reopen: m.win ? 'win' : 'popup' });
        await attach();
        chrome.runtime.reload();
      })();
      return;
    }
    case 'flush': void flush().then(done); return true;
    case 'restart':      // relance douce depuis le popup : on repart d'un etat propre et on renvoie la file
      tabOrg.clear(); reqModel.clear(); flushing = false; clearTimeout(timer);
      void mutate(s => { s.status = {}; }).then(() => flush()).then(done);
      return true;
  }
  return undefined;
});

// --- envoi au tableau de bord (avec confirmation entree par entree)
let flushing = false, timer: ReturnType<typeof setTimeout> | undefined;
function flushSoon(): void { clearTimeout(timer); timer = setTimeout(() => void flush(), 4000); }
async function setStatus(ok: boolean, msg: string): Promise<void> { await mutate(s => { s.status = { t: Date.now(), ok, msg }; }); }
async function flush(): Promise<void> {
  if (flushing) return; flushing = true;
  try {
    for (let round = 0; round < 40; round++) {
      const s = withDefaults(await chrome.storage.local.get(['settings', 'queue']) as Partial<Store>);
      if (!s.queue.length || !s.settings.token) break;
      const url = String(s.settings.url || DEFAULT_URL).replace(/\/+$/, ''), batch = s.queue.slice(0, BATCH);
      let res: Response, j: { ok?: boolean; acked?: string[]; rejected?: string[]; error?: string } | null = null;
      try {
        res = await fetch(url + '/api/web', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': s.settings.token }, body: JSON.stringify({ entries: batch }), cache: 'no-store' });
        j = await res.json().catch(() => null);
      } catch (e) { await setStatus(false, 'Tableau de bord injoignable (hors ligne ou adresse injoignable) : les relevés restent sur cet appareil.'); void log('Envoi impossible : tableau de bord injoignable (' + batch.length + ' en attente)'); break; }
      if (!res.ok || !j || !j.ok) { void log('Envoi refusé par le tableau de bord (HTTP ' + res.status + ')'); await setStatus(false, res.status === 401 ? 'Jeton refusé ou expiré : refais l\'appairage dans Réglages.' : 'Envoi refusé (' + res.status + (j && j.error ? ' : ' + j.error : '') + ').'); break; }
      const acked = j.acked || [], rejected = j.rejected || [], gone = new Set([...acked, ...rejected]);
      void log('Envoyé au tableau de bord : ' + acked.length + ' confirmé(s)' + (rejected.length ? ', ' + rejected.length + ' refusé(s)' : ''));
      await mutate(st => {
        st.queue = st.queue.filter(e => !gone.has(e.id));      // SEULEMENT ce que le tableau de bord a confirme
        st.status = { t: Date.now(), ok: true, msg: 'Envoyé : ' + acked.length + ' relevé(s) confirmé(s)' + (rejected.length ? ', ' + rejected.length + ' refusé(s)' : '') + '.' };
      });
      if (!gone.size) break;
    }
  } finally { flushing = false; }
}

// --- FENETRE DETACHEE (comme le « pop out » de Bitwarden) : une seule a la fois ; l'icone ouvre toujours le popup normal, qui ferme alors la fenetre
async function openWindow(): Promise<void> {
  const { win } = await chrome.storage.session.get('win') as { win?: number };
  if (win !== undefined) { try { await chrome.windows.update(win, { focused: true }); return; } catch (e) { /* fermee entre-temps */ } }
  // UNE SEULE fenetre detachee : on cherche aussi une fenetre deja ouverte que la memoire de session ne connait plus (apres une relance)
  const rt = chrome.runtime as typeof chrome.runtime & { getContexts?: (f: { contextTypes: string[] }) => Promise<{ documentUrl?: string; windowId: number }[]> };
  if (rt.getContexts) {
    const open = (await rt.getContexts({ contextTypes: ['TAB'] })).find(c => (c.documentUrl || '').includes('popup.html?win=1'));
    if (open && open.windowId >= 0) { await chrome.storage.session.set({ win: open.windowId }); await chrome.windows.update(open.windowId, { focused: true }); return; }
  }
  if (opening) return;      // deux demandes en meme temps (double clic) : une seule fenetre
  opening = true;
  try { await createWindow(); } finally { opening = false; }
}
let opening = false;
async function createWindow(): Promise<void> {
  const saved = (await chrome.storage.local.get('winBounds')).winBounds as { left: number; top: number; width: number; height: number } | undefined;
  if (saved && saved.width >= 400 && saved.height >= 300) {      // taille et position MEMORISEES (la derniere fois que tu l'as ajustee)
    const w0 = await chrome.windows.create({ url: chrome.runtime.getURL('popup.html?win=1'), type: 'popup', left: saved.left, top: saved.top, width: saved.width, height: saved.height });
    if (w0?.id !== undefined) await chrome.storage.session.set({ win: w0.id });
    return;
  }
  const W = 1100, H = 800, pos: { left?: number; top?: number } = {};
  try {      // a l'endroit du popup : en haut a droite de la fenetre du navigateur, sous l'icone de l'extension
    const b = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    if (b.left !== undefined && b.top !== undefined && b.width !== undefined) { pos.left = Math.max(b.left, b.left + b.width - W - 12); pos.top = b.top + 78; }
  } catch (e) { /* position par defaut du navigateur */ }
  const w = await chrome.windows.create({ url: chrome.runtime.getURL('popup.html?win=1'), type: 'popup', width: W, height: H, ...pos });
  if (w?.id === undefined) return;
  await chrome.storage.session.set({ win: w.id });
}
chrome.windows.onBoundsChanged.addListener(async w => {      // tu deplaces ou redimensionnes la fenetre detachee : on retient sa taille et sa position
  const { win } = await chrome.storage.session.get('win') as { win?: number };
  if (w.id === undefined || w.id !== win || w.width === undefined || w.height === undefined || w.left === undefined || w.top === undefined) return;
  await chrome.storage.local.set({ winBounds: { left: w.left, top: w.top, width: w.width, height: w.height } });
});
chrome.windows.onRemoved.addListener(async id => {
  const { win } = await chrome.storage.session.get('win') as { win?: number };
  if (id === win) await chrome.storage.session.remove('win');
});
chrome.runtime.onStartup.addListener(() => void chrome.action.setPopup({ popup: 'popup.html' }));      // anciennes versions : remettre le popup sur l'icone
void chrome.action.setPopup({ popup: 'popup.html' });

/** Ouvre le popup de l'icone ; le navigateur rend la main a sa fenetre quelques instants apres une relance ou une fermeture : plusieurs essais pendant ~3 s. */
async function showPopup(): Promise<boolean> {
  const rt = chrome.runtime as typeof chrome.runtime & { getContexts?: (f: { contextTypes: string[] }) => Promise<unknown[]> };
  for (const wait of [150, 500, 1000, 1200]) {
    await new Promise(r => setTimeout(r, wait));
    try {
      const w = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
      await chrome.action.openPopup(w && w.id !== undefined ? { windowId: w.id } : {});
    } catch (e) { continue; }
    await new Promise(r => setTimeout(r, 300));
    if (!rt.getContexts) return true;      // navigateur qui ne sait pas verifier (Firefox) : openPopup y fonctionne
    if ((await rt.getContexts({ contextTypes: ['POPUP'] })).length) return true;
  }
  return false;
}

// --- RATTACHER (depuis la fenetre detachee) : fermer la fenetre, remettre le popup sur l'icone, et l'ouvrir
async function attach(): Promise<void> {      // ferme la fenetre detachee (le popup normal, toujours sur l'icone, l'a remplacee)
  const { win } = await chrome.storage.session.get('win') as { win?: number };
  await chrome.storage.session.remove('win');
  if (win !== undefined) { try { await chrome.windows.remove(win); } catch (e) { /* deja fermee */ } }
}

// --- RATTACHER : le navigateur n'ouvre le popup que dans SA fenetre active -> la remettre devant, ouvrir le popup, puis fermer la fenetre detachee
async function reattach(): Promise<boolean> {
  let target: number | undefined;
  try { target = (await chrome.windows.getLastFocused({ windowTypes: ['normal'] })).id; } catch (e) { /* aucune fenetre */ }      // la derniere fenetre de navigation utilisee
  if (target === undefined) return false;
  await chrome.windows.update(target, { focused: true });
  for (const wait of [120, 300, 600]) {
    await new Promise(r => setTimeout(r, wait));
    try { await chrome.action.openPopup({ windowId: target }); await attach(); return true; } catch (e) { /* encore refuse : nouvel essai */ }
  }
  const { win } = await chrome.storage.session.get('win') as { win?: number };
  if (win !== undefined) { try { await chrome.windows.update(win, { focused: true }); } catch (e) { /* fermee */ } }      // refuse : on rend la fenetre detachee avec son message
  return false;
}

// --- RELANCE depuis le popup : on rouvre ce qui etait ouvert (popup, ou fenetre detachee si le navigateur refuse d'ouvrir le popup seul)
void (async () => {
  const { reopen } = await chrome.storage.local.get('reopen') as { reopen?: string };
  if (!reopen) return;
  await chrome.storage.local.remove('reopen');
  if (reopen === 'popup' && await showPopup()) return;
  await openWindow();      // popup refuse ou invisible : la fenetre detachee, pour que la page se reaffiche toujours
})();

// ONGLETS claude.ai DEJA OUVERTS au demarrage ou apres une mise a jour : on y reinjecte les scripts (sans recharger l'onglet), la recolte demarre tout de suite
async function injectOpenTabs(why: string): Promise<void> {
  const tabs = await chrome.tabs.query({ url: 'https://claude.ai/*' });
  for (const t of tabs) {
    if (t.id === undefined) continue;
    try {
      await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['hook.js'], world: 'MAIN' });
      await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['content.js'] });
    } catch (e) { void log('Onglet claude.ai non relancé (' + String((e as Error).message || e).slice(0, 80) + ')'); }
  }
  if (tabs.length) void log(tabs.length + ' onglet(s) claude.ai déjà ouvert(s) : récolte relancée sans recharger (' + why + ')');
}
chrome.runtime.onInstalled.addListener(d => void injectOpenTabs(d.reason === 'install' ? 'installation' : 'mise à jour'));
chrome.runtime.onStartup.addListener(() => void injectOpenTabs('démarrage du navigateur'));

void chrome.alarms.create('flush', { periodInMinutes: 1 });      // file non vide et tableau de bord revenu : nouvel essai chaque minute (file vide : rien n'est envoye)
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'flush') void flush(); });
