import { describe, expect, it } from 'vitest';
import { canEditShift, canPlace, gridPeople, validateDay, type PersonRow, type Shift } from './rules';
import type { Me } from './types';

const me = (role: Me['role'], site: number | null = 1, level: Me['manager_level'] = 'modification'): Me => ({
	id: 'me', full_name: 'Moi', role, home_site: site, weekly_base: 35,
	manager_level: role === 'responsable' ? level : null, email: null, phone: null, managed_sites: []
});
const person = (id: string, home: number): PersonRow => ({ id, full_name: id, role: 'employe', home_site: home, weekly_base: 35, active: true });
const shift = (person_id: string, site: number | null, kind: Shift['kind'] = 'midi', day = '2026-12-14'): Shift => ({
	id: person_id + day + site, person_id, day, slot: 1, kind,
	start_time: kind === 'conge' ? null : '11:30', end_time: kind === 'conge' ? null : '15:00', site_id: site
});

describe('droits du responsable (miroir de la base)', () => {
	const gare = person('E3', 2);
	it('modifie un service dans son point de vente seulement', () => {
		expect(canEditShift(me('responsable'), gare, shift('E3', 1))).toBe(true);
		expect(canEditShift(me('responsable'), gare, shift('E3', 2))).toBe(false);
	});
	it('lecture seule : rien', () => {
		expect(canEditShift(me('responsable', 1, 'lecture'), gare, shift('E3', 1))).toBe(false);
		expect(canPlace(me('responsable', 1, 'lecture'), person('E1', 1), [])).toBe(false);
	});
	it('ne place pas un employé un jour où il travaille chez lui, ni un jour de congé', () => {
		expect(canPlace(me('responsable'), gare, [shift('E3', 2)])).toBe(false);
		expect(canPlace(me('responsable'), gare, [shift('E3', null, 'conge')])).toBe(false);
		expect(canPlace(me('responsable'), gare, [shift('E3', 3)])).toBe(true);
		expect(canPlace(me('responsable'), gare, [])).toBe(true);
	});
	it('le gérant peut tout', () => {
		expect(canEditShift(me('gerant', null), gare, shift('E3', 2))).toBe(true);
		expect(canPlace(me('gerant', null), gare, [shift('E3', 2)])).toBe(true);
	});
});

describe('contrôles d’une journée', () => {
	const s = (kind: Shift['kind'], start: string | null, end: string | null, site: number | null = 1) => ({ kind, start, end, site });
	it('coupure midi + soir acceptée', () => expect(validateDay([s('midi', '11:30', '15:00'), s('soir', '18:30', '23:00', 2)])).toBeNull());
	it('congé seul', () => expect(validateDay([s('conge', null, null, null), s('midi', '11:30', '15:00')])).toMatch(/congé/));
	it('chevauchement refusé', () => expect(validateDay([s('midi', '11:30', '15:00'), s('soir', '14:00', '20:00')])).toMatch(/chevauchent/));
	it('passage de minuit accepté', () => expect(validateDay([s('midi', '11:30', '15:00'), s('soir', '22:00', '02:00')])).toBeNull());
	it('début = fin refusé', () => expect(validateDay([s('midi', '11:30', '11:30')])).toMatch(/différents/));
});

describe('lignes du tableau', () => {
	const people = [person('E1', 1), person('E2', 1), person('E3', 2), person('E4', 3)];
	const shifts = [shift('E1', 1), shift('E3', 1, 'soir', '2026-12-16'), shift('E3', 2), shift('E4', 3)];
	it('responsable : ses employés + ceux qui viennent chez lui', () => {
		expect(gridPeople(me('responsable'), people, shifts, null).map((p) => p.id)).toEqual(['E1', 'E2', 'E3']);
	});
	it('gérant sans filtre : tout le monde', () => expect(gridPeople(me('gerant', null), people, shifts, null)).toHaveLength(4));
	it('gérant avec filtre : seulement ceux qui ont des heures sur ce point', () => {
		expect(gridPeople(me('gerant', null), people, shifts, 2).map((p) => p.id)).toEqual(['E3']);
	});
});

describe('employé sur deux points de vente', () => {
	const partage: PersonRow = { ...person('E5', 2), second_site: 1 };
	it('le responsable du second point le voit chaque semaine, le place et pose ses congés', () => {
		expect(gridPeople(me('responsable'), [partage], [], null).map((p) => p.id)).toEqual(['E5']);
		expect(canPlace(me('responsable'), partage, [shift('E5', 2)])).toBe(true);
		expect(canEditShift(me('responsable'), partage, shift('E5', null, 'conge'))).toBe(true);
		expect(canEditShift(me('responsable'), partage, shift('E5', 2))).toBe(false);
	});
	it('un responsable tiers ne le place pas un jour où il travaille sur un de ses deux points', () => {
		expect(canPlace(me('responsable', 3), partage, [shift('E5', 1)])).toBe(false);
	});
	it('le filtre du gérant montre les personnes rattachées même sans service', () => {
		expect(gridPeople(me('gerant', null), [partage, person('E4', 3)], [], 1).map((p) => p.id)).toEqual(['E5']);
	});
});

describe('assistant de direction', () => {
	const a: Me = { id: 'a', full_name: 'A', role: 'assistant', home_site: 1, weekly_base: 35, manager_level: null, email: null, phone: null, managed_sites: [1, 3] };
	it('modifie et place sur ses établissements seulement', () => {
		expect(canEditShift(a, person('E4', 3), shift('E4', 3))).toBe(true);
		expect(canEditShift(a, person('E3', 2), shift('E3', 2))).toBe(false);
		expect(canPlace(a, person('E4', 3), [])).toBe(true);
		expect(canPlace(a, person('E3', 2), [shift('E3', 2)])).toBe(false);
	});
	it('le tableau suit l\'onglet choisi', () => {
		const people = [person('E1', 1), person('E3', 2), person('E4', 3)];
		expect(gridPeople(a, people, [], 3).map((p) => p.id)).toEqual(['E4']);
		expect(gridPeople(a, people, [], null).map((p) => p.id)).toEqual(['E1']);
	});
});
