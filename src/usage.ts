// Lecture du TEXTE de la page Utilisation de claude.ai (meme regle que le script d'envoi des PC, llm-send.ps1) :
//   « Session actuelle ... Réinitialisation à 18:10 ... 51 % utilisés » ou « ... Réinitialisation dans 2 h 05 min ... »
//   « Limites hebdomadaires ... Réinitialisation le ven. 20:00 ... 88 % utilisés » ou « ... dans 3 j 4 h ... »
// Seuls des pourcentages et des minutes sortent d'ici ; tout le reste du texte est ignore.
import type { Rate } from './shared';

export function minutesToClock(now: Date, h: number, m: number, dow: number | null): number {
  const d = new Date(now.getTime()); d.setHours(h, m, 0, 0);
  if (dow !== null) d.setDate(d.getDate() + ((dow - d.getDay() + 7) % 7));
  if (d <= now) d.setDate(d.getDate() + (dow !== null ? 7 : 1));
  return (d.getTime() - now.getTime()) / 60000;
}

const DOWS: Record<string, number> = { dim: 0, lun: 1, mar: 2, mer: 3, jeu: 4, ven: 5, sam: 6 };
const num = (s: string) => parseFloat(s.replace(',', '.'));
const int = (s: string | undefined) => +(s || 0);

export function parseUsage(text: string, now: Date): Rate {
  const t = String(text || '').replace(/\s+/g, ' ');
  const res: Rate = { five: null, five_min: null, week: null, week_min: null };
  let m = t.match(/Session actuelle.*?R.{1,2}initialisation (?:\S{1,2} (\d{1,2})[:h](\d{2})|dans (?:(\d+) ?h)? ?(?:(\d+) ?min)?).*?(\d+(?:[.,]\d+)?) ?% utilis/i);
  if (m) {
    res.five = num(m[5]!);
    const mins = m[1] !== undefined ? minutesToClock(now, +m[1], +m[2]!, null) : int(m[3]) * 60 + int(m[4]);
    if (mins > 0 && mins <= 300) res.five_min = Math.round(mins);
  }
  m = t.match(/Limites hebdomadaires.*?R.{1,2}initialisation (?:le )?([A-Za-zÀ-ÿ]{3})[A-Za-zÀ-ÿ]*\.? (\d{1,2})[:h](\d{2}).*?(\d+(?:[.,]\d+)?) ?% utilis/i);
  const key = m ? m[1]!.toLowerCase().replace(/[éè]/g, 'e').replace(/û/g, 'u') : '';
  if (m && key in DOWS) {
    res.week = num(m[4]!);
    const mins = minutesToClock(now, +m[2]!, +m[3]!, DOWS[key]!);
    if (mins > 0 && mins <= 10080) res.week_min = Math.round(mins);
  } else {
    m = t.match(/Limites hebdomadaires.*?R.{1,2}initialisation dans (?:(\d+) ?j)? ?(?:(\d+) ?h)? ?(?:(\d+) ?min)?.*?(\d+(?:[.,]\d+)?) ?% utilis/i);
    if (m) {
      res.week = num(m[4]!);
      const mins = (int(m[1]) * 24 + int(m[2])) * 60 + int(m[3]);
      if (mins > 0 && mins <= 10080) res.week_min = mins;
    }
  }
  for (const k of ['five', 'week'] as const) {
    const v = res[k];
    if (v !== null && (!(v >= 0) || v > 100)) { res[k] = null; res[k === 'five' ? 'five_min' : 'week_min'] = null; }
  }
  return res;
}
