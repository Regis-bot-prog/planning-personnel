import { describe, expect, it } from 'vitest';
import { monthOvertime, monthWeeks, shiftMonth, monthLabel } from './overtime.js';
import type { PersonRow, Shift } from './rules.js';

describe('monthWeeks', () => {
	it('prend les semaines dont le dimanche est dans le mois', () => {
		// Décembre 2026 : dimanches 6, 13, 20, 27.
		expect(monthWeeks('2026-12')).toEqual(['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21']);
		// Janvier 2027 : dimanches 3, 10, 17, 24, 31.
		expect(monthWeeks('2027-01')).toEqual(['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
		// Mois commençant un dimanche (novembre 2026).
		expect(monthWeeks('2026-11')[0]).toBe('2026-10-26');
	});
	it('change de mois et affiche le libellé', () => {
		expect(shiftMonth('2026-12', 1)).toBe('2027-01');
		expect(shiftMonth('2027-01', -1)).toBe('2026-12');
		expect(monthLabel('2026-12')).toBe('Décembre 2026');
	});
});

describe('monthOvertime', () => {
	const p = (id: string, role: PersonRow['role'], base: number): PersonRow => ({ id, full_name: id, role, home_site: 1, weekly_base: base, active: true });
	const s = (person_id: string, day: string, start: string, end: string): Shift =>
		({ id: day + start, person_id, day, slot: 1, kind: 'continu', start_time: start, end_time: end, site_id: 1 }) as Shift;
	it('additionne les heures sup. semaine par semaine, gérant exclu', () => {
		const shifts = [
			...['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map((d) => s('a', d, '09:00', '17:00')), // 40 h
			s('a', '2026-12-14', '09:00', '12:00'), // 3 h : pas de sup.
			s('g', '2026-12-07', '09:00', '23:00')
		];
		const rows = monthOvertime(['2026-12-07', '2026-12-14'], [p('a', 'employe', 35), p('g', 'gerant', 0)], shifts);
		expect(rows).toHaveLength(1);
		expect(rows[0].weeks).toEqual([5, 0]);
		expect(rows[0].worked).toEqual([40, 3]);
		expect(rows[0].total).toBe(5);
	});
});
