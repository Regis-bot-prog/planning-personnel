import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { compose } from './compose.ts';

const people = new Map([
  ['e1', { id: 'e1', full_name: 'Camille Martin', email: 'c@x.fr', phone: null, sms_consent_at: null, role: 'employe', home_site: 1 }],
  ['g', { id: 'g', full_name: 'Gérant', email: 'g@x.fr', phone: null, sms_consent_at: null, role: 'gerant', home_site: null }]
]);
const sites = new Map([[1, 'Centre-ville'], [2, 'Gare']]);

Deno.test('publication : message à l’employé', () => {
  const m = compose(people.get('e1')!, [{ id: 1, kind: 'publication', person_id: 'e1', site_ids: [1], monday: '2026-12-14' }], people, sites, 'https://planning.test');
  assertEquals(m.title, 'Votre planning est disponible');
  assertStringIncludes(m.body, 'semaine du 14 décembre est disponible');
  assertStringIncludes(m.url, '/semaine?semaine=2026-12-14');
});

Deno.test('plusieurs changements rapprochés : un seul message, sans doublon', () => {
  const ev = { kind: 'modification' as const, person_id: 'e1', site_ids: [1], monday: '2026-12-14' };
  const m = compose(people.get('e1')!, [{ id: 1, ...ev }, { id: 2, ...ev }, { id: 3, ...ev, monday: '2026-12-21' }], people, sites, 'https://planning.test');
  assertEquals(m.title, 'Votre planning a changé');
  assertEquals(m.body.split('\n').length, 2);
});

Deno.test('gérant : nom de l’employé et soumission', () => {
  const m = compose(people.get('g')!, [
    { id: 1, kind: 'modification', person_id: 'e1', site_ids: [1], monday: '2026-12-14' },
    { id: 2, kind: 'soumission', person_id: null, site_ids: [2], monday: '2026-12-21' }
  ], people, sites, 'https://planning.test');
  assertEquals(m.title, 'Planning modifié');
  assertStringIncludes(m.body, 'Planning de Camille Martin modifié');
  assertStringIncludes(m.body, 'Gare : semaine du 21 décembre soumise');
  assertStringIncludes(m.url, '/tableau?semaine=2026-12-14');
});

Deno.test('congé : message rédigé par la base, lien vers les congés', () => {
  const m = compose(people.get('e1')!, [{ id: 9, kind: 'conge', person_id: 'e1', site_ids: [], monday: '2026-12-14', title: 'Congé accepté', message: 'Votre demande de congé le lundi 14 décembre est acceptée.' }], people, sites, 'https://planning.test');
  assertEquals(m.title, 'Congé accepté');
  assertEquals(m.body, 'Votre demande de congé le lundi 14 décembre est acceptée.');
  assertEquals(m.url, 'https://planning.test/conges');
});

Deno.test('agenda : message de la base, lien vers l’agenda', () => {
  const m = compose(people.get('e1')!, [{ id: 9, kind: 'agenda', person_id: 'e1', site_ids: [], monday: '2026-12-14', title: 'Agenda', message: 'Le gérant a ajouté une activité à votre agenda : jeudi 17 décembre : Banque.' }], people, sites, 'https://planning.test');
  assertEquals(m.title, 'Agenda');
  assertStringIncludes(m.body, 'Banque');
  assertStringIncludes(m.url, '/journal');
});
