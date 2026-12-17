// Sur claude.ai uniquement. Quand la page Utilisation (Paramètres > Utilisation) est affichee, lit le taux et le passe a l'extension.
// Lit aussi les conversations (lecture active, ci-dessous) et relaie ce que hook.js voit passer : des identifiants, des heures et des nombres, jamais de texte.
import { parseUsage } from './usage';
const G = window as unknown as { __consoIAContent?: number };
const RUN = (G.__consoIAContent = (G.__consoIAContent || 0) + 1);      // reinjection : seule la DERNIERE copie travaille
const alive = () => G.__consoIAContent === RUN;
import type { Msg } from './shared';
import { parseConversation, parseList } from './claudedata';

let lastSent = '', lastAt = 0;
const send = (m: Msg) => { try { void chrome.runtime.sendMessage(m); } catch (e) { /* extension rechargee : la page sera relue au prochain passage */ } };

function check(): void {
  if (!/^\/settings\/usage/.test(location.pathname) || document.hidden) return;
  const r = parseUsage(document.body ? document.body.innerText : '', new Date());
  if (r.five === null && r.week === null) return;
  const key = [r.five, r.week].join('|');
  if (key === lastSent && Date.now() - lastAt < 5 * 60000) return;      // meme taux : au plus un releve toutes les 5 min tant que la page reste ouverte
  lastSent = key; lastAt = Date.now();
  send({ type: 'rate', ...r });
}

// LECTURE ACTIVE (la lecture au passage ne suffit pas sur tous les claude.ai) : meme principe que la page elle-meme, avec ta session,
// sans te gener : TOUTE la liste a l'ouverture, puis TOUTES les conversations pas encore lues ou modifiees (une toutes les 0,8 s, plus lent si claude.ai le demande, reprise a la prochaine ouverture),
// en pause pendant que tu tapes ; la conversation ouverte est relue juste apres chaque reponse de Claude.
// Le contenu n'est lu QUE pour mesurer (heure, cote, modele, longueur -> tokens estimes) : le texte n'est jamais garde ni envoye.
const convId = () => (location.pathname.match(/\/chat\/([0-9a-f-]{36})/) || [])[1] || '';
let typingAt = 0, scanning = false, gap = 800, lastStatus = 200;      // rythme ADAPTATIF : 0,8 s entre deux lectures, plus lent si claude.ai demande de ralentir
document.addEventListener('keydown', () => { typingAt = Date.now(); }, true);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
// FORMULE DETECTEE : capacites / niveau de limites de l'organisation (Pro, Max, Team = payant). Inconnu = on ne devine pas.
function detectPlans(orgs: unknown[]): void {
  for (const o of orgs as Record<string, unknown>[]) {
    if (!o || typeof o.uuid !== 'string') continue;
    const caps = (Array.isArray(o.capabilities) ? o.capabilities : []).map(String).join(' ').toLowerCase(), tier = String(o.rate_limit_tier || o.billing_type || '').toLowerCase();
    const bill = String(o.billing_type || '').toLowerCase(), label = String(o.plan_display_name || o.plan_display_label || '').toLowerCase();
    const paid = /pro|max|team|enterprise|raven/.test(caps) || /pro|max|team|enterprise|raven/.test(tier) || /subscription/.test(bill) || /pro|max|team|enterprise/.test(label), free = !paid && (/free|default_claude_ai$/.test(tier) || caps === 'chat' || /free|gratuit/.test(label));
    if (paid || free) send({ type: 'plan', org: o.uuid, plan: paid ? 'payant' : 'gratuit' });
  }
}
async function myOrg(): Promise<string> {
  try { const r = await chrome.runtime.sendMessage({ type: 'whoami' }) as { org?: string } | undefined; if (r && r.org) return r.org; } catch (e) { /* arriere-plan indisponible */ }
  try {      // aucune requete du site n'a encore montre le compte : on le demande (liste de tes organisations), comme la page le fait
    const j = await getJson('/api/organizations') as { uuid?: unknown }[] | null;
    const u = Array.isArray(j) ? j.find(o => o && typeof o.uuid === 'string') : null;
    if (Array.isArray(j)) detectPlans(j);
    return u ? String(u.uuid) : '';
  } catch (e) { return ''; }
}
const logm = (msg: string) => send({ type: 'log', msg });
let scanStart = 0;
const prog = (done: number, total: number, label: string) => send({ type: 'progress', done, total, label, start: scanStart });
async function getJson(path: string): Promise<unknown> {
  const r = await fetch(path, { credentials: 'include', headers: { accept: 'application/json' } });
  lastStatus = r.status;
  if (!r.ok) logm('Lecture refusée par claude.ai : ' + path.replace(/[0-9a-f-]{36}/g, ':id').split('?')[0] + ' (HTTP ' + r.status + ')');
  send({ type: 'diag', what: 'lecture ' + (path.includes('/chat_conversations/') ? 'conversation' : path.includes('chat_conversations') ? 'liste' : 'compte') + ' : ' + r.status });
  return r.ok ? r.json() : null;
}
// TAUX : /usage renvoie five_hour / seven_day { utilization (%), resets_at } -> releve comme sur la page Utilisation
async function readUsage(org: string): Promise<void> {
  const j = await getJson('/api/organizations/' + org + '/usage') as Record<string, { utilization?: unknown; resets_at?: unknown } | null> | null;
  if (!j) return;
  const one = (w: { utilization?: unknown; resets_at?: unknown } | null | undefined, maxMin: number): [number | null, number | null] => {
    if (!w || typeof w.utilization !== 'number') return [null, null];
    const r = Date.parse(String(w.resets_at || '')), min = isNaN(r) ? null : Math.round((r - Date.now()) / 60000);
    return [Math.max(0, Math.min(100, w.utilization)), min !== null && min > 0 && min <= maxMin ? min : null];
  };
  const [five, five_min] = one(j.five_hour, 300), [week, week_min] = one(j.seven_day, 10080);
  if (five === null && week === null) return;
  const o = j as unknown as Record<string, unknown>;
  const promo = Object.keys(o).filter(k => /promo|offer|bonus|trial|grant/i.test(k) && o[k] !== null && o[k] !== undefined && o[k] !== false).slice(0, 10);      // NOMS des champs d'offre remplis (jamais leur contenu)
  const kinds = (Array.isArray(o.limits) ? o.limits as Record<string, unknown>[] : []).slice(0, 20).map(l => [l.group, l.kind, l.scope].map(x => String(x ?? '-').replace(/[^\w.:-]/g, '').slice(0, 40)).join(':'));      // types de limites (ex. weekly:weekly_all:-) : une limite propre a un modele apparaitrait ici
  send({ type: 'rate', five, five_min, week, week_min, promo, kinds });
  logm('Taux relevé : session de 5 h ' + (five ?? '–') + ' %, semaine ' + (week ?? '–') + ' %');
}
// ARTEFACTS : nombre (crees, publies) et vues, depuis les listes que le site charge lui-meme ; lecture souple (format des vues non verifie)
async function readArtifacts(org: string): Promise<void> {
  let n = 0, views = 0, published = 0;
  for (let off = 0; off < 5000; off += 50) {
    const j = await getJson('/api/organizations/' + org + '/user_artifacts?limit=50&offset=' + off) as { artifacts?: unknown[]; next_cursor?: unknown } | null;
    const L = j && Array.isArray(j.artifacts) ? j.artifacts as Record<string, unknown>[] : [];
    n += L.length; for (const a of L) views += typeof a.view_count === 'number' ? a.view_count : 0;
    if (L.length < 50 || !j || !j.next_cursor) break;
    await sleep(400);
  }
  const p = await getJson('/api/organizations/' + org + '/published_artifacts') as unknown;
  if (Array.isArray(p)) { published = p.length; for (const a of p as Record<string, unknown>[]) views += typeof a.view_count === 'number' && !n ? a.view_count : 0; }
  // NOUVEAUX ARTEFACTS (« frames », page Artefacts de claude.ai depuis decembre 2026) : comptes en plus des anciens ; claude.ai n'y donne pas de nombre de vues
  const fr = await getJson('/api/frame/frames?limit=200&org=' + org) as { frames?: unknown } | null;
  if (fr && Array.isArray(fr.frames)) for (const f of fr.frames as Record<string, unknown>[]) { if (!f || f.rel !== 'mine' || typeof f.slug !== 'string' || framesSeen.has(f.slug)) continue; framesSeen.add(f.slug); n++; if (typeof f.audience === 'string' && f.audience !== 'owner') published++; }
  send({ type: 'arts', org, n, views, published });
  logm('Artefacts : ' + n + ' créé(s), ' + published + ' publié(s), ' + views + ' vue(s)');
}
async function readConversation(org: string, conv: string): Promise<void> {
  const j = await getJson('/api/organizations/' + org + '/chat_conversations/' + conv + '?tree=True&rendering_mode=messages&render_all_tools=true');
  const c = parseConversation(j); if (c && c.msgs.length) send({ type: 'hist', org, conv, model: c.model, msgs: c.msgs.slice(0, 5000), regen: c.regen, edits: c.edits });
}
const framesSeen = new Set<string>();      // un artefact n'est compte qu'une fois par passage, meme si la liste est commune a plusieurs organisations
async function scanAll(): Promise<void> {
  if (scanning || !alive()) return; scanning = true; framesSeen.clear();
  try {
    let org = ''; for (let i = 0; i < 5 && !org; i++) { org = await myOrg(); if (!org) await sleep(1500); }
    if (!org) { logm('Compte claude.ai introuvable : lecture annulée'); prog(0, 0, 'Compte claude.ai introuvable'); return; }
    // TOUTES TES ORGANISATIONS (ex. espace Team + espace personnel) : l'export officiel les regroupe, l'extension doit donc les lire toutes, chacune comme un compte a part
    const all = await getJson('/api/organizations') as Record<string, unknown>[] | null, orgs = [org];
    if (Array.isArray(all)) { detectPlans(all); for (const o of all) if (o && typeof o.uuid === 'string' && !orgs.includes(o.uuid) && (!Array.isArray(o.capabilities) || (o.capabilities as unknown[]).map(String).includes('chat'))) orgs.push(o.uuid); }
    logm(orgs.length + ' organisation(s) claude.ai à lire');
    const acc = await getJson('/api/account') as Record<string, unknown> | null;
    send({ type: 'group', orgs, acc: acc && typeof acc.uuid === 'string' ? acc.uuid : '' });      // organisations d'un MEME compte claude.ai : affichees ensemble dans l'onglet Comptes
    for (let n = 0; n < orgs.length; n++) {
      if (!alive()) return;
      const o = orgs[n]!;
      void (async () => {      // fiche de l'organisation : formule ; NOM = nom d'affichage du profil (organisation active) sinon nom de l'organisation (seulement si tu n'en as pas tape un)
        const f = await getJson('/api/organizations/' + o) as Record<string, unknown> | null;
        if (f && typeof f === 'object') detectPlans([f]);
        // NOM comme dans le menu de claude.ai : « Team · <formule> » pour l'espace d'equipe, « Personnel » pour l'espace personnel ; jamais un nom vide ou reduit a un signe
        const caps = f && Array.isArray(f.capabilities) ? (f.capabilities as unknown[]).map(String).join(' ') : '', plan = f && typeof f.plan_display_name === 'string' ? f.plan_display_name.trim() : '';
        const nm = /raven|team/i.test(caps) || /raven/i.test(String(f && f.rate_limit_tier || '')) ? 'Team' + (plan && !/team/i.test(plan) ? ' · ' + plan : '') : /chat/.test(caps) && !/pro|max/i.test(caps) ? 'Personnel' : (f && typeof f.name === 'string' && /[\p{L}\p{N}]{2,}/u.test(f.name) ? f.name : plan);
        if (nm) send({ type: 'name', org: o, name: String(nm).trim().slice(0, 30) });
      })().catch(() => { });
      void readUsage(o); setInterval(() => void readUsage(o), 5 * 60000);      // TAUX de chaque organisation en JSON, puis toutes les 5 min
      void readArtifacts(o);
      const r = await scanOrg(o, orgs.length > 1 ? ' (organisation ' + (n + 1) + ' / ' + orgs.length + ')' : '');
      if (r === 'stop') return;
    }
    prog(1, 1, 'Tout est lu');
  } catch (e) { send({ type: 'diag', what: 'lecture : erreur' }); logm('Erreur pendant la lecture : ' + String((e as Error).message || e).slice(0, 120)); prog(0, 0, 'Erreur pendant la lecture (voir Journal)'); } finally { scanning = false; }
}
async function scanOrg(org: string, tag: string): Promise<'ok' | 'stop'> {
  logm('Lecture de la liste des conversations' + tag + '…'); prog(0, 0, 'Lecture de la liste des conversations' + tag + '…');
  // TOUTE la liste, comme le site : chat_conversations_v2 page par page (has_more), conversations normales PUIS archivees ; l'ancienne adresse en secours
  const list: [string, number, number, string][] = [], ids = new Set<string>();
  const add = (page: [string, number, number, string][]) => { const fresh = page.filter(x => !ids.has(x[0])); fresh.forEach(x => ids.add(x[0])); list.push(...fresh); if (fresh.length) send({ type: 'convs', org, list: fresh }); return fresh.length; };
  for (const archived of ['false', 'true']) {
    for (let off = 0; off < 50000; off += 50) {
      const j = await getJson('/api/organizations/' + org + '/chat_conversations_v2?limit=50&offset=' + off + '&archived=' + archived) as { data?: unknown; has_more?: unknown } | null;
      if (!j) break;
      add(parseList(j)); prog(0, 0, 'Lecture de la liste des conversations' + tag + '… (' + list.length + ')');
      if (j.has_more !== true) break;
      await sleep(400);
    }
  }
  if (!list.length) for (let off = 0; off < 20000; off += 100) {      // secours : ancienne adresse
    const page = parseList(await getJson('/api/organizations/' + org + '/chat_conversations?limit=100&offset=' + off));
    if (!add(page) || page.length < 100) break;
    await sleep(800);
  }
  logm('Liste lue' + tag + ' : ' + list.length + ' conversation(s)');
  const key = 'lu:' + org, done = ((await chrome.storage.local.get(key))[key] || {}) as Record<string, number>;      // memoire de l'EXTENSION (rien n'est ecrit dans claude.ai)
  if (list.length) {      // SUPPRESSIONS : deja lue mais absente de la liste (ni normale ni archivee) = supprimee sur claude.ai ; ses chiffres restent
    const gk = 'gone:' + org, gone = ((await chrome.storage.local.get(gk))[gk] || {}) as Record<string, number>;
    let fresh = 0; for (const id of Object.keys(done)) if (!ids.has(id) && !gone[id]) { gone[id] = Date.now(); fresh++; }
    for (const id of Object.keys(gone)) if (ids.has(id)) delete gone[id];      // reapparue (restauree)
    await chrome.storage.local.set({ [gk]: gone });
    if (fresh) logm(fresh + ' conversation(s) supprimée(s) sur claude.ai depuis la dernière lecture' + tag + ' : leurs chiffres sont gardés');
    send({ type: 'gone', org, n: Object.keys(gone).length });
  }
  const todo = list.sort((a, b) => b[2] - a[2]).filter(x => done[x[0]] !== x[2]);      // pas encore lues, ou modifiees depuis
  scanStart = Date.now();
  logm(todo.length ? todo.length + ' conversation(s) à lire' + tag : 'Toutes les conversations sont déjà lues' + tag);
  let k = 0;
  for (const [id, , upd] of todo) {      // de la plus recente a la plus ancienne
    if (!alive()) return 'stop';      // une copie plus recente du script a pris le relais
    prog(k, todo.length, 'Lecture des conversations' + tag + ' : ' + k + ' / ' + todo.length);
    while (Date.now() - typingAt < 8000) { prog(k, todo.length, 'En pause pendant que tu écris : ' + k + ' / ' + todo.length); await sleep(2000); }      // seule ta frappe met en pause (la lecture continue onglet en arriere-plan)
    await readConversation(org, id);
    if (lastStatus === 429) { gap = Math.min(gap * 2, 10000); logm('claude.ai demande de ralentir : pause de 30 s, puis une lecture toutes les ' + (gap / 1000) + ' s'); prog(k, todo.length, 'claude.ai demande de ralentir : pause…'); await sleep(30000); continue; }
    if (lastStatus === 401 || lastStatus === 403) { logm('Accès refusé par claude.ai (HTTP ' + lastStatus + ')' + tag + ' : organisation passée'); return 'ok'; }
    done[id] = upd; k++;
    await chrome.storage.local.set({ [key]: done });
    await sleep(gap);
  }
  if (todo.length) logm('Lecture terminée' + tag + ' : ' + todo.length + ' conversation(s) lue(s)');
  return 'ok';
}
chrome.runtime.onMessage.addListener(m => {      // reponse de Claude terminee (vue par l'arriere-plan) : relire la conversation ouverte pour ses tokens
  if (m && (m as { type?: string }).type === 'replyDone') { const c = convId(); if (c) void sleep(2000).then(myOrg).then(org => { if (org) void readConversation(org, c); }); }
});
let lastPath = location.pathname;
setInterval(() => { if (location.pathname !== lastPath) { lastPath = location.pathname; const c = convId(); if (c) { const read = () => { if (alive() && convId() === c) void myOrg().then(org => { if (org) void readConversation(org, c); }); }; read(); setTimeout(read, 20000); setTimeout(read, 60000); } } }, 1000);      // conversation ouverte : lue tout de suite, puis rattrapage a 20 s et 60 s (nouvelle conversation : la reponse arrive apres)      // conversation ouverte : lue tout de suite
setTimeout(() => void scanAll(), 2500);
setInterval(() => { if (alive()) void scanAll(); }, 15 * 60000);      // VEILLE : onglet claude.ai ouvert = nouveau passage toutes les 15 min (seules les conversations nouvelles ou modifiees sont lues), popup ouvert ou non

window.addEventListener('message', e => {      // relais de hook.ts (monde de la page) : des identifiants, des heures et des NOMBRES, jamais de texte
  const d = e.data as { __consoIA?: unknown; kind?: unknown; org?: unknown; conv?: unknown; model?: unknown; msgs?: unknown; list?: unknown; side?: unknown; tok?: unknown } | null;
  if (e.source !== window || !d || d.__consoIA !== true) return;
  const org = String(d.org), conv = String(d.conv || '');
  if (d.kind === 'hist' && Array.isArray(d.msgs)) send({ type: 'hist', org, conv, model: String(d.model || ''), msgs: (d.msgs as [string, 'h' | 'a', number, number][]).slice(0, 5000) });
  else if (d.kind === 'convs' && Array.isArray(d.list)) send({ type: 'convs', org, list: (d.list as [string, number, number, string][]).slice(0, 2000) });
});

send({ type: 'hello' });      // cet onglet claude.ai est surveille (charge apres le demarrage de l'extension)
setInterval(() => { if (alive()) check(); }, 3000);
check();
