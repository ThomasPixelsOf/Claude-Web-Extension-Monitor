// Lecture de la page Utilisation : textes FICTIFS au format de claude.ai (francais).
import { expect, test } from 'bun:test';
import { minutesToClock, parseUsage } from '../src/usage';

const now = new Date(2026, 11, 16, 10, 0);

test('session « dans 2 h 05 min » et semaine « le ven. 20:00 »', () => {
  expect(parseUsage('Session actuelle Réinitialisation dans 2 h 05 min 37 % utilisés Limites hebdomadaires Tous les modèles Réinitialisation le ven. 20:00 61 % utilisés', now))
    .toEqual({ five: 37, five_min: 125, week: 61, week_min: 3480 });
});

test('session « à 18:10 » au-dela de 5 h : pas de minutes ; semaine « dans 3 j 4 h »', () => {
  expect(parseUsage('Session actuelle Réinitialisation à 18:10 51 % utilisés Limites hebdomadaires Réinitialisation dans 3 j 4 h 88 % utilisés', now))
    .toEqual({ five: 51, five_min: null, week: 88, week_min: 4560 });
});

test('pourcentage avec virgule, texte sans taux', () => {
  expect(parseUsage('Session actuelle Réinitialisation dans 45 min 12,5 % utilisés', now).five).toBe(12.5);
  expect(parseUsage('Paramètres du compte', now)).toEqual({ five: null, five_min: null, week: null, week_min: null });
});

test('heure deja passee aujourd hui = demain ; jour de la semaine', () => {
  expect(minutesToClock(now, 9, 0, null)).toBe(23 * 60);
  expect(minutesToClock(now, 10, 0, 3)).toBe(7 * 24 * 60);      // mercredi 10:00 le mercredi a 10:00 = dans 7 jours
});

import { parseConversation, weightOf } from '../src/claudedata';
test('poids d un message : texte, reflexion, outils, pieces jointes', () => {
  expect(weightOf({ content: [{ type: 'text', text: 'abcd' }, { type: 'thinking', thinking: '12345678' }, { type: 'tool_use', input: { q: 'x' } }, { type: 'tool_result', content: [{ text: 'resultat' }] }], attachments: [{ extracted_content: 'x'.repeat(40) }] }))
    .toBe(4 + 8 + JSON.stringify({ q: 'x' }).length + 8 + 40);
  const c = parseConversation({ model: 'claude-opus-5-5', chat_messages: [{ uuid: 'm1', sender: 'human', created_at: '2026-12-16T10:00:00Z', text: 'x'.repeat(400) }] });
  expect(c && c.msgs[0]![3]).toBe(100);
});

test('contexte relu (cache) et regenerations, calcules sur l arbre des messages', () => {
  const m = (uuid: string, parent: string | null, sender: string, n: number) => ({ uuid, parent_message_uuid: parent, sender, created_at: '2026-12-16T10:00:00Z', content: [{ type: 'text', text: 'x'.repeat(n) }] });
  const c = parseConversation({ model: 'claude-sonnet-5-5', settings: { effort_level: 'high' }, chat_messages: [m('h1', null, 'human', 400), m('a1', 'h1', 'assistant', 800), m('h2', 'a1', 'human', 40), m('a2', 'h2', 'assistant', 80), m('a2b', 'h2', 'assistant', 80)] })!;
  expect(c.model).toBe('claude-sonnet-5-5 high');
  expect(c.regen).toBe(1);
  expect(c.msgs.find(x => x[0] === 'a1')![5].cx).toBe(0);
  expect(c.msgs.find(x => x[0] === 'a2')![5].cx).toBe(100 + 200);      // h1 + a1 relus en contexte avant h2
});
