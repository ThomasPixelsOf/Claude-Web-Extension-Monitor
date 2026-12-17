// Types et constantes partages par l'arriere-plan, le popup et les scripts de page.

export const DEFAULT_URL = '';      // aucun tableau de bord par defaut : l'utilisateur saisit le sien (facultatif)
export const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,60}$/;
export const UUID_RE = /^[0-9a-f-]{36}$/;

/** Mesures EXACTES d'un message : reflexions, appels d'outils par famille, fichiers (nombre, octets), modifie apres coup. */
export interface Extras { th: number; tu: Record<string, number>; f: number; fb: number; ed: number; cx?: number }
export type Plan = 'payant' | 'gratuit' | 'inconnu';
export const PLANS: readonly Plan[] = ['payant', 'gratuit', 'inconnu'];

/** Taux lu sur la page Utilisation de claude.ai (pourcentages et minutes avant la remise a zero). */
export interface Rate { five: number | null; five_min: number | null; week: number | null; week_min: number | null }

export interface Settings { url: string; token: string; machine: string; paused: boolean; since?: number }

/** Photo d'un compte, gardee sur l'appareil (jamais affichee en chiffres : seulement nom, formule, actif ou non). */
/** Evenement de taux : remise a zero AVANT l'heure annoncee (gratuite), offre promotionnelle signalee par claude.ai, nouveau type de limite. */
export interface RateEvent { t: number; k: 'reset5' | 'resetW' | 'offre' | 'offreFin' | 'limite'; d: string }
export interface Account {
  label: string; labelAuto?: boolean; group?: string; plan: Plan; planAuto?: boolean; firstSeen: number; lastAct: number; lastModel?: string;
  rate: (Rate & { t: number }) | null; events?: RateEvent[]; kindsSeen?: string[]; promoOn?: string[]; models?: Record<string, [number, number]>; days: Record<string, number>; branches?: Record<string, [number, number]>; arts?: { n: number; views: number; published: number; t: number }; gone?: number; replies?: number; hist?: number; off?: boolean;
}

// Entree d'activite  (type commun ; la version lite n'envoie rien) .
export interface Entry {
  id: string; t: number; k: 'act' | 'rep' | 'msg' | 'rate' | 'acct' | 'del' | 'tok' | 'conv' | 'br' | 'art' | 'gone'; a: string; tok?: number; t2?: number; ex?: Extras; regen?: number; edits?: number; n?: number; views?: number; published?: number;
  m?: string; c?: string; s?: 'h' | 'a'; label?: string; plan?: Plan;
  five?: number | null; five_min?: number | null; week?: number | null; week_min?: number | null;
}

/** Nom affiche d'un compte : le nom tape par l'utilisateur s'il existe, sinon « Compte N (gratuit|abonnement) », numerote par ordre d'apparition. */
export function acctName(accts: Record<string, Account>, a: string, fixed?: Record<string, number>): string {      // fixed = numeros fixes donnes par le tableau de bord (memes sur toutes les machines)
  const v = accts[a]; if (!v) return 'Account ?';
  if (v.label && !v.labelAuto && /[\p{L}\p{N}]{2,}/u.test(v.label)) return v.label;
  const ids = Object.keys(accts).sort((x, y) => (accts[x]!.plan === 'payant' ? 0 : 1) - (accts[y]!.plan === 'payant' ? 0 : 1) || (accts[x]!.firstSeen || 0) - (accts[y]!.firstSeen || 0) || x.localeCompare(y));
  return 'Compte ' + ((fixed && fixed[a]) || ids.indexOf(a) + 1) + (v.plan === 'payant' ? ' (abonnement)' : v.plan === 'gratuit' ? ' (gratuit)' : '');
}

export interface Status { t?: number; ok?: boolean; msg?: string }

/** Resume LOCAL fusionne (tous les comptes), par jour : affiche dans le popup tant que l'extension n'est pas appairee. */
export interface DayStat { n: number; r: number; tk: number; cv: number; cc?: number; cu?: number; th?: number; tu?: Record<string, number>; f?: number; fb?: number; ed?: number }      // cc = conversations creees, cu = conversations utilisees
/** Tokens estimes par heure (debut d'heure en ms) et par modele : [entree, sortie]. 400 jours gardes, pour le graphique local du popup. */
export type HourTok = Record<string, Record<string, [number, number, number?]>>;      // [entree nouvelle, sortie, contexte relu (cache)]
export interface Store { settings: Settings; accts: Record<string, Account>; queue: Entry[]; status: Status; histSeen: string[]; local: Record<string, DayStat>; lastRate: (Rate & { t: number }) | null; hourTok: HourTok }

/** Messages entre le popup / les scripts de page et l'arriere-plan. */
export type Msg =
  | { type: 'ccCollect' }
  
  | ({ type: 'rate'; promo?: string[]; kinds?: string[] } & Rate)
  | { type: 'hist'; org: string; conv: string; model: string; msgs: [string, 'h' | 'a', number, number, string?, Extras?][]; regen?: number; edits?: number }      // [id, cote, heure ms, tokens estimes, modele, mesures exactes]
  | { type: 'arts'; org: string; n: number; views: number; published: number }
  | { type: 'group'; orgs: string[]; acc: string }
  | { type: 'gone'; org: string; n: number }
  | { type: 'convs'; org: string; list: [string, number, number, string][] }      // [id, debut ms, derniere activite ms, modele]
  | { type: 'tok'; org: string; conv: string; side: 'h' | 'a'; tok: number; model: string; dom?: boolean }
  | { type: 'setAcct'; a: string; label: string; plan: Plan }
  | { type: 'offAcct'; a: string; off: boolean }
  | { type: 'delAcct'; a: string }
  | { type: 'detach' }
  | { type: 'flush' }
  | { type: 'restart' }
  | { type: 'attach' }
  | { type: 'reattach' }
  | { type: 'hello' }
  | { type: 'whoami' }
  | { type: 'diag'; what: string }
  | { type: 'log'; msg: string }
  | { type: 'progress'; done: number; total: number; label: string; start?: number }
  | { type: 'plan'; org: string; plan: Plan }
  | { type: 'name'; org: string; name: string }
  | { type: 'fullReload'; win: boolean };

export function withDefaults(s: Partial<Store>): Store {
  return {
    settings: Object.assign({ url: DEFAULT_URL, token: '', machine: '', paused: false }, s.settings),
    accts: s.accts || {}, queue: s.queue || [], status: s.status || {}, histSeen: s.histSeen || [], local: s.local || {}, lastRate: s.lastRate || null, hourTok: s.hourTok || {},
  };
}
