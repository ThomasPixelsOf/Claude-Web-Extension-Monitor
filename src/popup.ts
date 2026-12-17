// POPUP (ou fenetre detachee) :  panneau local (chiffres, taux et tokens dessines sur l'appareil), liste des comptes, reglages.
import { DEFAULT_URL, withDefaults } from './shared';
import type { Msg, Store } from './shared';
import { extractClaudeData, extractConversation, formatExport } from './exporter';
import type { ExportResult } from './exporter';
import { toDocx, toHtml, toJson, toMermaid } from './formats';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const inp = (id: string) => $<HTMLInputElement>(id);
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const hm = (t: number) => new Date(t).toLocaleString('fr-CH', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const send = (m: Msg) => chrome.runtime.sendMessage(m);
let S: Store = withDefaults({});
if (new URLSearchParams(location.search).get('win') === '1') document.body.classList.add('win');
else void chrome.runtime.sendMessage({ type: 'attach' }).catch(() => undefined);      // UNE SEULE FENETRE : le popup s'ouvre -> la fenetre detachee se ferme
// BARRE DE DEFILEMENT MAISON du contenu (main) : glisser garde la position meme si le curseur s'eloigne de la barre (la barre native de Windows revient en arriere)
(() => {
  const main = document.querySelector('main')!, sb = document.getElementById('sb')!, th = sb.querySelector('i')!;
  const draw = () => {
    const r = main.getBoundingClientRect(), ch = main.clientHeight, sh = main.scrollHeight;
    if (sh <= ch + 1) { sb.hidden = true; return; }
    sb.hidden = false; sb.style.top = r.top + 'px'; sb.style.height = ch + 'px';
    const h = Math.max(24, ch * ch / sh); th.style.height = h + 'px'; th.style.top = (main.scrollTop / (sh - ch)) * (ch - h) + 'px';
  };
  main.addEventListener('scroll', draw, { passive: true }); window.addEventListener('resize', draw);
  new ResizeObserver(draw).observe(main); new MutationObserver(() => requestAnimationFrame(draw)).observe(main, { childList: true, subtree: true, attributes: true });
  let y0 = 0, s0 = 0;
  th.addEventListener('pointerdown', e => { e.preventDefault(); th.setPointerCapture(e.pointerId); y0 = e.clientY; s0 = main.scrollTop; sb.classList.add('drag'); });
  th.addEventListener('pointermove', e => { if (!th.hasPointerCapture(e.pointerId)) return; const ch = main.clientHeight, h = th.offsetHeight; main.scrollTop = s0 + (e.clientY - y0) * (main.scrollHeight - ch) / Math.max(1, ch - h); });
  const end = (e: PointerEvent) => { if (th.hasPointerCapture(e.pointerId)) th.releasePointerCapture(e.pointerId); sb.classList.remove('drag'); };
  th.addEventListener('pointerup', end); th.addEventListener('pointercancel', end);
  sb.addEventListener('pointerdown', e => { if (e.target !== sb) return; const r = th.getBoundingClientRect(); main.scrollBy({ top: (e.clientY < r.top ? -1 : 1) * main.clientHeight * 0.9 }); });      // clic dans le rail : une page
  draw();
})();

async function load(): Promise<void> { S = withDefaults(await chrome.storage.local.get(['settings', 'accts', 'queue', 'status', 'local', 'lastRate', 'hourTok']) as Partial<Store>); }
const base = () => String(S.settings.url || DEFAULT_URL).replace(/\/+$/, '');

function renderState(): void {
  const st = S.status, q = S.queue.length, dot = document.querySelector('#state i')!;
  dot.className = st.ok ? 'ok' : st.t ? 'bad' : '';
   void st; void q; dot.className = 'ok'; $('state-t').textContent = 'Tout reste sur cet appareil : rien n\'est envoyé.'; 
}

function ask(text: string, okLabel: string): Promise<boolean> {      // petite confirmation dans le popup (la boite du navigateur peut fermer le popup)
  return new Promise(res => {
    const d = document.createElement('div'); d.className = 'dlg';
    d.innerHTML = '<div class="dlg-in"><p>' + esc(text) + '</p><div class="row" style="justify-content:flex-end"><button class="ib" data-r="0">Annuler</button><button class="ib danger" data-r="1">' + esc(okLabel) + '</button></div></div>';
    d.addEventListener('click', e => { const b = (e.target as HTMLElement).closest('button'); if (!b) return; d.remove(); res(b.dataset.r === '1'); });
    document.body.appendChild(d); d.querySelector<HTMLButtonElement>('[data-r="0"]')!.focus();
  });
}

// LISTE DES COMPTES (choix de l'utilisateur) : aucun chiffre par compte n'est affiche ; seulement le nom, la formule, desactiver ou supprimer.
function renderAccts(): void {
  const list = Object.entries(S.accts).sort((a, b) => String(a[1].group || a[0]).localeCompare(String(b[1].group || b[0])) || (a[1].plan === 'payant' ? -1 : 1));      // organisations d'un meme compte regroupees
  if (!list.length) { $('accts').innerHTML = '<div class="msg">Aucun compte vu pour l\'instant. Ouvre claude.ai et envoie un message, ou ouvre Paramètres &gt; Utilisation : le compte apparaît ici.</div>'; return; }
  const dd = (t: number) => new Date(t).toLocaleDateString('fr-CH', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const accExtra = (v: typeof list[number][1]) => {
    const mods = Object.entries(v.models || {}).sort((x, y) => x[1][0] - y[1][0]);
    const evs = (v.events || []).slice().reverse();
    const nR = evs.filter(e => e.k === 'reset5' || e.k === 'resetW').length, nO = evs.filter(e => e.k === 'offre' || e.k === 'limite').length;
    return '<div class="note" style="margin-top:6px">'
      + (mods.length ? '<b>Modèles utilisés</b> (d\'après tes conversations) : ' + mods.map(([m, q]) => esc(m) + ' <span class="muted">(' + (dd(q[0]) === dd(q[1]) ? dd(q[0]) : dd(q[0]) + ' → ' + dd(q[1])) + ')</span>').join(' · ') : 'Modèles utilisés : pas encore lus')
      + '<br><b>Remises à zéro avant l\'heure</b> : ' + nR + ' · <b>offres ou limites nouvelles</b> : ' + nO + ' <span class="muted">(suivies depuis la v0.13.1, à chaque relevé du taux)</span>'
      + (evs.length ? '<br>' + evs.slice(0, 8).map(e => dd(e.t) + ' ' + new Date(e.t).toLocaleTimeString('fr-CH', { hour: '2-digit', minute: '2-digit' }) + ' · ' + esc(e.d)).join('<br>') : '')
      + '</div>';
  };
  const card = ([a, v]: [string, typeof list[number][1]]) => '<div class="acc' + (v.off ? ' off' : '') + '" data-a="' + esc(a) + '"><div class="row">'
      + '<input class="lab" maxlength="30" placeholder="Nom du compte (ex. Pro)" value="' + esc(v.label || '') + '">'
      + '<select class="plan" title="' + (v.planAuto ? 'Détectée automatiquement (tu peux la changer)' : 'Formule du compte') + '"><option value="inconnu">Formule ?</option><option value="payant">Payant' + (v.planAuto && v.plan === 'payant' ? ' (auto)' : '') + '</option><option value="gratuit">Gratuit' + (v.planAuto && v.plan === 'gratuit' ? ' (auto)' : '') + '</option></select>'
      + '<span class="tag" title="Empreinte du compte (irréversible) : rien de personnel">' + esc(a.slice(0, 8)) + '</span>'
      + '<button class="ib tog" aria-pressed="' + (!v.off) + '" title="' + (v.off ? 'Ce compte est ignoré : clique pour le réactiver' : 'Ce compte est relevé : clique pour l\'ignorer') + '">' + (v.off ? 'Désactivé' : 'Actif') + '</button>'
      + '<button class="ib del" title="Supprimer ce compte" aria-label="Supprimer ce compte"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>'
      + '</div>' + accExtra(v) + '</div>';
  const groups = new Map<string, typeof list>(); for (const e of list) { const g = e[1].group || 'seul:' + e[0]; groups.set(g, [...(groups.get(g) || []), e]); }
  $('accts').innerHTML = [...groups.entries()].map(([g, es]) => es.length > 1 || !g.startsWith('seul:')
      ? '<div class="grp"><div class="grp-h"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 20c1-4 4-6 8-6s7 2 8 6"/></svg>Compte claude.ai <span class="tag">' + esc(g.slice(0, 8)) + '</span><span class="note">' + es.length + ' organisation' + (es.length > 1 ? 's' : '') + '</span></div>' + es.map(card).join('') + '</div>'
      : es.map(card).join('')).join('')
    + '<p class="note">Payant : son taux va aussi dans la courbe principale du tableau de bord. Désactivé : l\'extension ignore ce compte. Supprimer : ses données partent de cet appareil et du tableau de bord (il réapparaît s\'il est de nouveau utilisé).</p>';
  for (const el of document.querySelectorAll<HTMLElement>('.acc')) {
    const a = el.dataset.a!, lab = el.querySelector<HTMLInputElement>('.lab')!, plan = el.querySelector<HTMLSelectElement>('.plan')!;
    plan.value = S.accts[a]!.plan || 'inconnu';
    const save = () => send({ type: 'setAcct', a, label: lab.value.trim(), plan: plan.value as 'payant' }).then(refresh);
    plan.addEventListener('change', save);
    lab.addEventListener('change', save);
    el.querySelector('.tog')!.addEventListener('click', () => send({ type: 'offAcct', a, off: !S.accts[a]!.off }).then(refresh));
    el.querySelector('.del')!.addEventListener('click', async () => {
      const nm = S.accts[a]!.label || 'le compte ' + a.slice(0, 8);
      if (await ask('Êtes-vous sûr de vouloir supprimer « ' + nm + ' » ? Ses données seront effacées de cet appareil et du tableau de bord.', 'Supprimer')) await send({ type: 'delAcct', a }).then(refresh);
    });
  }
}

// CAPTURES LOCALES (tous les comptes fusionnes), affichees tant que l'extension n'est pas appairee : rien ne reste invisible en attendant l'envoi au tableau de bord
// TON TAUX DANS LE TEMPS, dessine par l'extension a partir de SES releves (aucun tableau de bord) : semaine (epais, bleu), session de 5 h (fin, orange), 7 derniers jours
function rateChart(): string {
  const ids = Object.keys(RH).filter(a => RH[a]!.length).sort((x, y) => RH[y]![RH[y]!.length - 1]![0] - RH[x]![RH[x]!.length - 1]![0]);
  const box = (inner: string) => '<div style="background:var(--card);border-radius:10px;padding:8px 10px;margin-top:8px"><div style="font-weight:600;font-size:13px;display:flex;align-items:center;gap:8px">Ton taux dans le temps <span class="note" style="font-weight:400">(relevé sur cet appareil toutes les 5 min quand claude.ai est ouvert ; retombe à 0 à chaque remise à zéro)</span>' + sel + '</div>' + inner + '</div>';
  let sel = '';
  if (!ids.length) return box('<div class="note" style="padding:14px 0">Pas encore de relevé du taux : ouvre claude.ai, il est lu toutes les 5 minutes.</div>');
  if (!ids.includes(rhAcct)) rhAcct = ids[0]!;
  if (ids.length > 1) sel = '<select id="rh-acct" style="margin-left:auto">' + ids.map(a => '<option value="' + esc(a) + '"' + (a === rhAcct ? ' selected' : '') + '>' + esc((S.accts[a] && S.accts[a]!.label) || 'compte ' + a.slice(0, 8)) + '</option>').join('') + '</select>';
  const W = 740, H = 170, L = 34, B = 18, now = Date.now(), t0 = now - 7 * 86400000, pts = RH[rhAcct]!.filter(p => p[0] >= t0 - 86400000);
  const X = (t: number) => L + Math.max(0, (t - t0) / (now - t0)) * (W - L - 6), Y = (v: number) => H - B - v / 100 * (H - B - 8);
  let svg = [0, 25, 50, 75, 100].map(v => '<line x1="' + L + '" x2="' + (W - 6) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '" stroke="#2a2a30"/><text x="' + (L - 4) + '" y="' + (Y(v) + 3).toFixed(1) + '" fill="#8a8a8e" font-size="9" text-anchor="end">' + v + ' %</text>').join('');
  for (let d = 0; d <= 7; d++) { const dt = new Date(now - (7 - d) * 86400000); dt.setHours(0, 0, 0, 0); if (dt.getTime() < t0) continue; svg += '<line x1="' + X(dt.getTime()).toFixed(1) + '" x2="' + X(dt.getTime()).toFixed(1) + '" y1="4" y2="' + (H - B) + '" stroke="#2a2a30" stroke-dasharray="2 3"/><text x="' + X(dt.getTime()).toFixed(1) + '" y="' + (H - 4) + '" fill="#8a8a8e" font-size="9" text-anchor="middle">' + dt.toLocaleDateString('fr-CH', { day: '2-digit', month: '2-digit' }) + '</text>'; }
  const line = (i: 1 | 2, col: string, w: number) => { let d = '', prev: number | null = null; for (const p of pts) { const v = p[i]; if (v === null) continue; const x = X(p[0]).toFixed(1); d += (prev === null ? 'M' + x + ' ' + Y(v).toFixed(1) : 'H' + x + 'V' + Y(v).toFixed(1)); prev = v; } if (prev !== null) d += 'H' + X(now).toFixed(1); return d ? '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="' + w + '" stroke-linejoin="round"/>' : ''; };      // paliers : la valeur reste jusqu'au releve suivant
  svg += line(2, '#4a8cff', 2.6) + line(1, '#f5a623', 1.6);
  for (const p of pts) if (p[0] >= t0) svg += '<rect x="' + (X(p[0]) - 2).toFixed(1) + '" y="0" width="4" height="' + (H - B) + '" fill="transparent"><title>' + new Date(p[0]).toLocaleString('fr-CH', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' · session de 5 h : ' + (p[1] ?? '–') + ' % · semaine : ' + (p[2] ?? '–') + ' %</title></rect>';
  return box('<svg viewBox="0 0 ' + W + ' ' + H + '" style="height:' + H + 'px;width:100%">' + svg + '</svg><div class="note" style="display:flex;gap:14px;margin:4px 0 0"><span><i style="display:inline-block;width:14px;height:3px;background:#4a8cff;vertical-align:middle"></i> Semaine</span><span><i style="display:inline-block;width:14px;height:2px;background:#f5a623;vertical-align:middle"></i> Session de 5 h</span></div>');
}
document.addEventListener('change', e => { const t = e.target as HTMLSelectElement; if (t && t.id === 'rh-acct') { rhAcct = t.value; renderLocal(); } });
function renderLocal(): void {
  const box = $('local');
  pushLocal();
          // le mini tableau de bord dessine deja ces captures (meme graphique) : ce panneau ne sert que si le tableau de bord est injoignable
  const day = (d: Date) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const z = { n: 0, r: 0, tk: 0, cv: 0 };
  const today = S.local[day(new Date())] || z, nf = new Intl.NumberFormat('fr-CH'), lr = S.lastRate;
  // GRAPHIQUE LOCAL : tokens estimes par modele et par heure (7 jours), comme la version du tableau de bord, calcule sur cet appareil seulement
  const HR = 3600000, h1 = Math.floor(Date.now() / HR) * HR, h0 = h1 - 7 * 24 * HR, W = 740, H = 150, L = 34, B = 18;
  const nice = (m: string) => { const x = m.toLowerCase().replace(/^claude-?/, '').replace(/-?\d{8}$/, ''), f = x.match(/opus|sonnet|haiku/); if (m === 'inconnu') return 'Modèle inconnu'; if (!f) return m; const v = x.replace(f[0], '').replace(/^-+|-+$/g, '').replace(/-+/g, '.'); return f[0][0]!.toUpperCase() + f[0].slice(1) + (v ? ' ' + v : ''); };
  const famCol = (m: string) => /opus/i.test(m) ? '#f5a623' : /sonnet/i.test(m) ? '#3dd68c' : /haiku/i.test(m) ? '#4cc3ff' : '#d97757';
  const models = [...new Set(Object.entries(S.hourTok).filter(([k]) => +k >= h0).flatMap(([, o]) => Object.keys(o)))].sort();
  const tot = (hk: number, m: string) => { const v = (S.hourTok[String(hk)] || {})[m]; return v ? v[0] + v[1] : 0; };
  let max = 1; for (let hk = h0; hk <= h1; hk += HR) for (const m of models) max = Math.max(max, tot(hk, m));
  const X = (hk: number) => L + (hk - h0) / (h1 - h0) * (W - L - 6), Y = (v: number) => H - B - v / max * (H - B - 8);
  const fmt = (n: number) => n >= 1e6 ? (n / 1e6).toFixed(1) + ' M' : n >= 1e3 ? (n / 1e3).toFixed(1) + ' k' : String(Math.round(n));
  let svg = [0, 0.5, 1].map(f => '<line x1="' + L + '" x2="' + (W - 6) + '" y1="' + Y(max * f).toFixed(1) + '" y2="' + Y(max * f).toFixed(1) + '" stroke="#2a2a30"/><text x="' + (L - 4) + '" y="' + (Y(max * f) + 3).toFixed(1) + '" fill="#8a8a8e" font-size="9" text-anchor="end">' + fmt(max * f) + '</text>').join('');
  for (let d = 0; d <= 7; d++) { const hk = h1 - (7 - d) * 24 * HR, dt = new Date(hk); svg += '<text x="' + X(hk).toFixed(1) + '" y="' + (H - 4) + '" fill="#8a8a8e" font-size="9" text-anchor="middle">' + String(dt.getDate()).padStart(2, '0') + '.' + String(dt.getMonth() + 1).padStart(2, '0') + '</text>'; }
  for (const m of models) { let d = ''; for (let hk = h0; hk <= h1; hk += HR) d += (hk === h0 ? 'M' : 'L') + X(hk).toFixed(1) + ' ' + Y(tot(hk, m)).toFixed(1); svg += '<path d="' + d + '" fill="none" stroke="' + famCol(m) + '" stroke-width="1.6"/>'; }
  for (let hk = h0; hk <= h1; hk += HR) {      // survol : detail de l'heure (entree / sortie par modele)
    const rows = models.map(m => { const v = (S.hourTok[String(hk)] || {})[m]; return v && v[0] + v[1] ? nice(m) + ' : ' + fmt(v[0] + v[1]) + ' (entrée ' + fmt(v[0]) + ', sortie ' + fmt(v[1]) + ')' : ''; }).filter(Boolean);
    if (rows.length) svg += '<rect x="' + (X(hk) - 3).toFixed(1) + '" y="0" width="6" height="' + (H - B) + '" fill="transparent"><title>' + new Date(hk).toLocaleString('fr-CH', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + '\n' + rows.join('\n') + '</title></rect>';
  }
  const legendHtml = models.length ? '<div class="note" style="display:flex;gap:14px;margin:6px 0 0">' + models.map(m => '<span><i style="display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:5px;background:' + famCol(m) + '"></i>' + esc(nice(m)) + '</span>').join('') + '</div>' : '';
  box.innerHTML = '<div class="kv"><div><span>Tes messages aujourd\'hui</span><b>' + nf.format(today.n) + '</b></div><div><span>Réponses de Claude</span><b>' + nf.format(today.r) + '</b></div>'
    + '<div><span>Tokens estimés aujourd\'hui</span><b>' + nf.format(today.tk) + '</b></div><div><span>Dernier taux lu</span><b>' + (lr ? (lr.five ?? '–') + ' % · ' + (lr.week ?? '–') + ' %' : '–') + '</b></div></div>'
    + '<div style="background:var(--card);border-radius:10px;padding:8px 10px;margin-top:8px"><div style="font-weight:600;font-size:13px">Claude web : tokens estimés par modèle <span class="note">(7 derniers jours, par heure, récoltés sur cet appareil ; au survol : détail)</span></div>'
    + rateChart()
    + (models.length ? '<svg viewBox="0 0 ' + W + ' ' + H + '" style="height:' + H + 'px">' + svg + '</svg>' + legendHtml : '<div class="note" style="padding:14px 0">Pas encore de tokens estimés : envoie un message ou ouvre une conversation sur claude.ai.</div>') + '</div>'
    + '<p class="note">Tous comptes confondus, d\'après la longueur du texte (estimation). Pas encore envoyé au tableau de bord : appaire l\'extension dans Réglages ; l\'équivalent API s\'affichera alors avec les prix officiels.' + (lr ? ' Taux : session de 5 h · semaine, lu le ' + hm(lr.t) + '.' : '') + '</p>';
  box.hidden = false;
}

 
function pushLocal(): void { }
async function renderDash(): Promise<void> { const m = document.getElementById('dash-msg'); if (m) m.remove(); }
function renderSet(): void { }
 

let RH: Record<string, [number, number | null, number | null][]> = {}, rhAcct = '';      // historique du taux, par compte (sur l'appareil)
async function refresh(): Promise<void> {
  await load(); RH = ((await chrome.storage.local.get('rateHist')).rateHist || {}) as typeof RH; renderState(); renderLocal();
  const ae = document.activeElement;
  if (!(ae && $('accts').contains(ae) && /^(INPUT|SELECT)$/.test(ae.tagName))) renderAccts();      // jamais pendant que tu tapes un nom de compte
}

document.querySelectorAll<HTMLButtonElement>('nav button').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.pane').forEach(p => p.classList.toggle('on', p.id === 'p-' + b.dataset.p));
}));
  
$('reload').addEventListener('click', async () => {      // ACTUALISER : l'arriere-plan repart (etat, envoi de la file), cette page se recharge sur place
  $('state-t').textContent = 'Actualisation…';
  await send({ type: 'restart' });
  location.reload();
});
$('restart').addEventListener('click', () => {      // REDEMARRER : relance complete de l'extension (charge les fichiers mis a jour), puis reouverture
  $('state-t').textContent = 'Redémarrage…';
  void send({ type: 'fullReload', win: document.body.classList.contains('win') });
});      // la file d'attente et les reglages sont dans chrome.storage : rien n'est perdu
$('attach').addEventListener('click', async () => {      // l'arriere-plan remet la fenetre du navigateur devant, y ouvre le popup, puis ferme cette fenetre
  $('state-t').textContent = 'Retour au popup…';
  const r = await send({ type: 'reattach' }) as { ok?: boolean } | undefined;
  if (!r || !r.ok) {      // navigateur qui refuse toujours : la fenetre reste, avec la marche a suivre (jamais d'ecran vide)
    $('state-t').textContent = 'Le navigateur bloque l\'ouverture automatique : clique sur l\'icône de l\'extension pour revenir au popup (cette fenêtre se fermera toute seule).';
    document.querySelector('#state i')!.className = 'ok';
  }
});
if (!document.body.classList.contains('win')) void send({ type: 'attach' });      // popup normal ouvert (clic sur l'icone) : la fenetre detachee, s'il y en a une, se ferme ; jamais les deux
$('detach').addEventListener('click', () => { void send({ type: 'detach' }).then(() => window.close()); });
// --- EXPORTER : lecture de l'onglet ouvert a la demande (permission activeTab), resultat seulement pour toi
let EXP: ExportResult | null = null;
async function targetTab(): Promise<chrome.tabs.Tab | undefined> {
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true, windowType: 'normal' });
  return t;
}
$('exp-read').addEventListener('click', async () => {
  const st = $('exp-state'); st.textContent = 'Lecture…'; $('exp-actions').hidden = true; $('exp-prev').hidden = true; EXP = null;
  try {
    const tab = await targetTab();
    if (!tab || tab.id === undefined) { st.textContent = 'Aucun onglet trouvé.'; return; }
    EXP = null;
    if (/^https:\/\/claude\.ai\//.test(tab.url || '')) {      // Claude : les donnees completes de la conversation (texte d'origine, heures), pas l'affichage
      try { const [d] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: extractClaudeData }); EXP = (d && d.result) as ExportResult | null; } catch (e) { /* lecture des donnees impossible : affichage */ }
    }
    if (!EXP) { const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractConversation }); EXP = (res && res.result) as ExportResult | null; }
    if (!EXP || !EXP.msgs.length) { st.textContent = 'Rien à exporter sur cette page.'; return; }
    st.textContent = EXP.site + (EXP.site === 'Claude' && !EXP.generic && /\(\d/.test(EXP.msgs[0]?.text || '') ? ' (données complètes de la conversation)' : '') + ' · ' + (EXP.generic ? 'contenu de la page (site non reconnu message par message)' : EXP.msgs.length + ' message' + (EXP.msgs.length > 1 ? 's' : '')) + ' · « ' + EXP.title + ' »';
    $('exp-actions').hidden = false; const p = $('exp-prev'); p.textContent = formatExport(EXP, 'md').slice(0, 3000); p.hidden = false;
  } catch (e) {
    st.textContent = document.body.classList.contains('win') ? 'Depuis la fenêtre détachée, la page n\'est lisible que sur claude.ai : ouvre le popup avec l\'icône, sur la page à exporter.' : 'Page illisible (page du navigateur ou boutique d\'extensions ?).';
  }
});
type Fmt = 'md' | 'txt' | 'pdf' | 'docx' | 'json' | 'mmd' | 'html';
const textOf = (r: ExportResult, f: Fmt): string => f === 'md' || f === 'txt' ? formatExport(r, f) : f === 'json' ? toJson(r) : f === 'mmd' ? toMermaid(r) : toHtml(r);
const fileName = (r: ExportResult) => (r.title || r.site).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'conversation';
function download(data: BlobPart, type: string, name: string): void {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function syncFmt(): void { const f = $<HTMLSelectElement>('exp-fmt').value as Fmt; $('exp-copy').hidden = f === 'pdf' || f === 'docx'; $('exp-dl').textContent = f === 'pdf' ? 'Ouvrir pour PDF' : 'Télécharger'; }
$('exp-fmt').addEventListener('change', syncFmt); syncFmt();
$('exp-copy').addEventListener('click', async () => {
  if (!EXP) return; const f = $<HTMLSelectElement>('exp-fmt').value as Fmt;
  await navigator.clipboard.writeText(textOf(EXP, f)); $('exp-state').textContent = 'Copié dans le presse-papiers.';
});
$('exp-dl').addEventListener('click', async () => {
  if (!EXP) return; const f = $<HTMLSelectElement>('exp-fmt').value as Fmt, name = fileName(EXP), st = $('exp-state');
  if (f === 'pdf') {      // mise en page A4 par le navigateur (pas de debordement), puis « Enregistrer en PDF » dans la fenetre d'impression
    await chrome.storage.session.set({ print: toHtml(EXP) }); await chrome.tabs.create({ url: chrome.runtime.getURL('print.html') });
    st.textContent = 'Page d\'impression ouverte : choisis « Enregistrer au format PDF ».'; return;
  }
  if (f === 'docx') { download(toDocx(EXP) as BlobPart, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', name + '.docx'); st.textContent = 'Fichier ' + name + '.docx téléchargé.'; return; }
  const types: Record<string, string> = { md: 'text/markdown', txt: 'text/plain', json: 'application/json', mmd: 'text/plain', html: 'text/html' };
  download(textOf(EXP, f), types[f]! + ';charset=utf-8', name + '.' + f); st.textContent = 'Fichier ' + name + '.' + f + ' téléchargé.';
});
// --- DIAGNOSTIC : types de requetes claude.ai vues (identifiants masques) et ce que l'extension en a tire
async function renderDiag(): Promise<void> {
  const { diag } = await chrome.storage.session.get('diag') as { diag?: { req: Record<string, [number, boolean]>; hook: Record<string, number>; tabs: number; since: number } };
  if (!diag) { $('diag').textContent = 'Aucune requête claude.ai vue depuis le démarrage de l\'extension : ouvre ou recharge claude.ai, puis Actualiser.'; return; }
  const req = Object.entries(diag.req).sort((a, b) => b[1][0] - a[1][0]).map(([k, v]) => (v[1] ? '[reconnu]  ' : '[ignoré]   ') + k + '  ×' + v[0]);
  $('diag').textContent = 'Version ' + chrome.runtime.getManifest().version + ' · depuis ' + hm(diag.since) + ' · onglets claude.ai lus : ' + diag.tabs + '\nLu dans la page : ' + (Object.entries(diag.hook).map(([k, v]) => k + ' ×' + v).join(', ') || 'rien') + '\n\n' + req.join('\n');
}
$('diag-refresh').addEventListener('click', () => void renderDiag());
$('diag-copy').addEventListener('click', async () => { await renderDiag(); await navigator.clipboard.writeText($('diag').textContent || ''); $('diag-msg').textContent = 'Copié.'; });
void renderDiag();
$('wipe').addEventListener('click', async () => {
  if (!(await ask('Effacer les comptes, la file d\'attente non envoyée et le jeton de cet appareil ? Ce qui est déjà sur le tableau de bord n\'est pas touché.', 'Effacer'))) return;
  await chrome.storage.local.clear(); await refresh(); renderSet();
});
$('ver').textContent = 'v' + chrome.runtime.getManifest().version;      // version, a droite de la barre d'onglets
// ETAT DE MISE A JOUR : fichiers du dossier plus recents que la version qui tourne (fiable, compare par l'extension) ; sinon derniere version publiee, connue du tableau de bord
const newer = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function checkUpdate(): Promise<void> {
  const cur = chrome.runtime.getManifest().version, b = $<HTMLButtonElement>('upd-state');
  let disk = '', pub = '';
  try { disk = String(((await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json()) as { version?: string }).version || ''); } catch (e) { /* illisible */ }
   void pub; 
  b.classList.remove('ready'); b.disabled = true; b.textContent = 'À jour'; b.title = 'Tu as la dernière version (' + cur + ')'; b.dataset.act = '';
  if (disk && newer(disk, cur)) { b.disabled = false; b.classList.add('ready'); b.textContent = 'Mise à jour prête'; b.title = 'Version ' + disk + ' dans le dossier : clique pour redémarrer dessus'; b.dataset.act = 'restart'; }
  else if (pub && newer(pub, cur)) { b.disabled = false; b.classList.add('ready'); b.textContent = 'Mise à jour disponible'; b.title = 'Version ' + pub + ' publiée : clique pour télécharger le paquet'; b.dataset.act = 'download'; }
}
$('upd-state').addEventListener('click', () => {
  const act = $('upd-state').dataset.act;
  if (act === 'restart') void send({ type: 'fullReload', win: document.body.classList.contains('win') });
  else if (act === 'download') $('update').click();
});
void checkUpdate(); setInterval(() => void checkUpdate(), 60000);
$('update').addEventListener('click', () => {      // telecharge le paquet de la DERNIERE release (le bon selon le navigateur) ; l'installation reste manuelle (interdite aux extensions)
  const pkg = /firefox/i.test(navigator.userAgent) ? 'firefox' : 'chromium';
  void chrome.tabs.create({ url: 'https://github.com/ThomasPixelsOf/Claude-Web-Extension-Monitor/releases/latest/download/claude-web-monitor-' + pkg + '.zip' });
  $('update-steps').hidden = false; $('update-msg').textContent = 'Version installée : ' + chrome.runtime.getManifest().version;
});
// --- ACTIVITE EN DIRECT (zone de la barre d'onglets) et JOURNAL
const popupOpenedAt = Date.now();
const speedHist: [number, number][] = [];
let lastProg: { done: number; total: number; label: string; t: number; pct: number; el: number; rate: number; left: number; running: boolean; stale: boolean } | null = null;
// DETAIL (facon « Plus de details » de la copie Windows) : pourcentage, element en cours, restants, temps ecoule / restant, vitesse et son graphique
function renderDetail(): void {
  const p = lastProg, box = $('pdet');
  if (!p) { box.innerHTML = '<div class="note">Aucune lecture en cours. Ouvre claude.ai pour lancer la récolte.</div>'; return; }
  const dur = (ms: number) => { const s0 = Math.round(ms / 1000); return s0 < 60 ? s0 + ' s' : s0 < 3600 ? Math.floor(s0 / 60) + ' min ' + String(s0 % 60).padStart(2, '0') + ' s' : Math.floor(s0 / 3600) + ' h ' + String(Math.round(s0 % 3600 / 60)).padStart(2, '0') + ' min'; };
  const max = Math.max(1, ...speedHist.map(x => x[1])), W = 352, Hh = 54;
  const path = speedHist.length > 1 ? speedHist.map((x, k) => (k ? 'L' : 'M') + (k / (speedHist.length - 1) * W).toFixed(1) + ' ' + (Hh - 4 - x[1] / max * (Hh - 10)).toFixed(1)).join('') : '';
  box.innerHTML = '<div class="row" style="justify-content:space-between"><b>Récolte claude.ai</b><span class="note">' + (p.running ? 'en cours' : p.stale ? 'interrompue' : 'terminée') + '</span></div>'
    + '<b class="big">' + (p.total ? p.pct + ' %' : '–') + '</b> <span class="note">terminé</span>'
    + '<div id="prog-b2" style="height:8px;background:#26262c;border-radius:4px;margin-top:6px;overflow:hidden"><i style="display:block;height:100%;width:' + p.pct + '%;background:linear-gradient(90deg,#2fbf71,#3dd68c)"></i></div>'
    + '<div class="kv2"><span>En cours</span><b>' + esc(p.label) + '</b><span>Conversations</span><b>' + p.done + ' / ' + p.total + ' (' + Math.max(0, p.total - p.done) + ' restantes)</b>'
    + '<span>Temps écoulé</span><b>' + (p.el ? dur(p.el) : '–') + '</b><span>Temps restant</span><b>' + (p.running && p.left ? '~' + dur(p.left) : '–') + '</b>'
    + '<span>Vitesse</span><b>' + (p.rate ? (p.rate * 60000).toFixed(1) + ' conversations / min' : '–') + '</b></div>'
    + '<svg viewBox="0 0 ' + W + ' ' + Hh + '" preserveAspectRatio="none">' + (path ? '<path d="' + path + ' L' + W + ' ' + Hh + ' L0 ' + Hh + 'Z" fill="rgba(61,214,140,.18)"/><path d="' + path + '" fill="none" stroke="#3dd68c" stroke-width="1.5"/>' : '<text x="8" y="30" fill="#8a8a8e" font-size="11">Le débit apparaît pendant la lecture</text>') + '</svg>';
}
document.addEventListener('click', e => { const inside = (e.target as HTMLElement).closest('#prog, #pdet'); if ((e.target as HTMLElement).closest('#prog')) { $('pdet').hidden = !$('pdet').hidden; if (!$('pdet').hidden) renderDetail(); } else if (!inside) $('pdet').hidden = true; });
async function renderProgress(): Promise<void> {
  const { progress } = await chrome.storage.session.get('progress') as { progress?: { done: number; total: number; label: string; t: number; start?: number } };
  const t = $('prog-t'), b = $('prog-b'), i = b.querySelector('i') as HTMLElement;
  b.classList.remove('busy');
  if (!progress) {      // rien ne remonte encore : l'onglet claude.ai est-il ouvert ?
    const tabs = await chrome.tabs.query({ url: 'https://claude.ai/*' });
    if (!tabs.length) t.textContent = 'Ouvre claude.ai pour lancer la récolte';
    else { const age = Date.now() - (popupOpenedAt || Date.now()); t.textContent = age < 30000 ? 'claude.ai est ouvert : la récolte démarre…' : 'claude.ai est ouvert mais rien ne remonte : recharge son onglet (F5)'; if (age < 30000) b.classList.add('busy'); }
    i.style.width = '0'; return;
  }
  const stale = Date.now() - progress.t > 120000 && progress.done < progress.total;
  b.classList.remove('run');
  const running = progress.total > 0 && progress.done < progress.total && !stale, pct = progress.total ? Math.round(progress.done / progress.total * 100) : 0;
  const el = progress.start ? Date.now() - progress.start : 0, rate = el > 3000 && progress.done ? progress.done / el : 0, left = rate ? (progress.total - progress.done) / rate : 0;      // vitesse et temps restant, comme la copie de fichiers de Windows
  if (running) { speedHist.push([Date.now(), rate * 60000]); if (speedHist.length > 120) speedHist.shift(); }
  const dur = (ms: number) => { const s0 = Math.round(ms / 1000); return s0 < 60 ? s0 + ' s' : s0 < 3600 ? Math.round(s0 / 60) + ' min' : Math.floor(s0 / 3600) + ' h ' + String(Math.round(s0 % 3600 / 60)).padStart(2, '0'); };
  t.textContent = stale ? 'Lecture interrompue (onglet claude.ai fermé ?) : ' + progress.done + ' / ' + progress.total
    : running ? pct + ' % · ' + progress.done + ' / ' + progress.total + ' conversations' + (left ? ' · reste ~' + dur(left) : '') + (/pause|ralentir/i.test(progress.label) ? ' · ' + progress.label.split(':')[0] : '')
    : progress.label + (progress.label === 'Tout est lu' ? ' (' + hm(progress.t) + ')' : '');
  if (progress.total > 0) { i.style.width = pct + '%'; if (running) b.classList.add('run'); } else if (/…$/.test(progress.label)) b.classList.add('busy'); else i.style.width = progress.label === 'Tout est lu' ? '100%' : '0';
  lastProg = { ...progress, pct, el, rate, left, running, stale }; if (!$('pdet').hidden) renderDetail();
}
async function renderLog(): Promise<void> { const { log } = await chrome.storage.local.get('log') as { log?: string[] }; $('log').textContent = (log || []).slice().reverse().join('\n') || 'Rien pour l\'instant.'; }
$('log-copy').addEventListener('click', async () => { const { log } = await chrome.storage.local.get('log') as { log?: string[] }; await navigator.clipboard.writeText((log || []).join('\n')); $('log-msg').textContent = 'Journal copié.'; });
$('log-export').addEventListener('click', async () => {      // le navigateur interdit d'ecrire dans le dossier de l'extension : le fichier va dans Telechargements
  const { log } = await chrome.storage.local.get('log') as { log?: string[] }, d = new Date();
  download((['Usage Monitor for Claude ' + chrome.runtime.getManifest().version + ' · journal exporté le ' + d.toLocaleString('fr-CH'), ''].concat(log || [])).join('\r\n'), 'text/plain;charset=utf-8', 'claude-web-monitor-journal-' + d.toISOString().slice(0, 10) + '.txt');
  $('log-msg').textContent = 'Journal exporté dans tes téléchargements.';
});
$('cap-export').addEventListener('click', async () => {      // SAUVEGARDE COMPLETE de la capture (au cas ou le compte claude.ai disparait) : tout le stockage SAUF le jeton, le journal et la position de la fenetre
  const all = await chrome.storage.local.get(null) as Record<string, unknown>;
  const settings = { ...(all.settings as Record<string, unknown> || {}) }; delete settings.token;
  const out: Record<string, unknown> = { format: 'claude-web-monitor-capture', version: chrome.runtime.getManifest().version, exported: new Date().toISOString() };
  for (const [k, v] of Object.entries(all)) if (!['log', 'winBounds', 'reopen', 'queue'].includes(k)) out[k] = k === 'settings' ? settings : v;
  download(JSON.stringify(out), 'application/json', 'claude-web-monitor-capture-' + new Date().toISOString().slice(0, 10) + '.json');
  $('log-msg').textContent = 'Capture sauvegardée dans tes téléchargements (sans texte ni jeton).';
});
$('stats-export').addEventListener('click', async () => {      // CHIFFRES SEULEMENT, pour comparer avec l'export officiel : comptes par jour, conversations lues (identifiants), nombre de messages vus
  const all = await chrome.storage.local.get(null) as Record<string, unknown> & { local?: Record<string, unknown>; histSeen?: string[]; accts?: Record<string, { plan?: string }> };
  const read: Record<string, number> = {}; for (const [k, v] of Object.entries(all)) if (k.startsWith('lu:') && v && typeof v === 'object') Object.assign(read, v as Record<string, number>);
  const out = { version: chrome.runtime.getManifest().version, exported: new Date().toISOString(), since: (all.settings as { since?: number } | undefined)?.since || 0,
    days: all.local || {}, conversationsRead: Object.keys(read), messagesSeen: (all.histSeen || []).filter(x => !x.startsWith('cc:')).length, accounts: Object.keys(all.accts || {}).length, perConversation: {} as Record<string, number[]>,
    perConversationColumns: ['toi', 'claude', 'premier', 'dernier', 'reflexions', 'appels_outils', 'fichiers', 'octets_fichiers', 'modifies_apres_coup', 'regenerations', 'versions_modifiees', 'compte'],
    accountsList: [] as { id: string; groupe: string; formule: string }[] };
  const accts = (all.accts || {}) as Record<string, { group?: string; plan?: string; branches?: Record<string, [number, number]> }>, owner: Record<string, number> = {};
  Object.entries(accts).forEach(([id, v], i) => { out.accountsList.push({ id: id.slice(0, 8), groupe: (v.group || '').slice(0, 8), formule: v.plan || 'inconnu' }); for (const c of Object.keys(v.branches || {})) owner[c] = i; });      // empreintes courtes seulement
  for (const r of Object.values((all.msgIdx || {}) as Record<string, [number, 0 | 1, number, string, { th?: number; tu?: Record<string, number>; f?: number; fb?: number; ed?: number } | 0, string?]>)) {
    if (!r[5]) continue;
    const q = out.perConversation[r[5]] = out.perConversation[r[5]] || [0, 0, r[0], r[0], 0, 0, 0, 0, 0, 0, 0, -1];
    q[r[1]]!++; q[2] = Math.min(q[2]!, r[0]); q[3] = Math.max(q[3]!, r[0]);
    const ex = r[4]; if (ex) { q[4]! += ex.th || 0; q[5]! += Object.values(ex.tu || {}).reduce((x, y) => x + y, 0); q[6]! += ex.f || 0; q[7]! += ex.fb || 0; q[8]! += ex.ed || 0; }
  }
  for (const [c, q] of Object.entries(out.perConversation)) { const o = owner[c]; if (o !== undefined) { const br = Object.values(accts)[o]!.branches![c]!; q[9] = br[0]; q[10] = br[1]; q[11] = o; } }      // regenerations / versions : derniere valeur lue par conversation      // par conversation (empreinte) : [toi, Claude, premier, dernier message]
  download(JSON.stringify(out, null, 1), 'application/json', 'claude-web-monitor-statistiques-' + new Date().toISOString().slice(0, 10) + '.json');
  $('log-msg').textContent = 'Statistiques exportées dans tes téléchargements (chiffres seulement, aucun texte).';
});
void renderProgress(); void renderLog();
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'session' && ch.progress) void renderProgress(); if (area === 'local' && ch.log) void renderLog(); });
setInterval(() => void renderProgress(), 1500);
chrome.storage.onChanged.addListener(() => void refresh());


void (async () => { await load(); renderState(); renderLocal(); renderAccts(); renderSet(); await renderDash(); })();
