import { describe, expect, it } from 'vitest';
import { countText, dateText, dayList, monthColumns, workDays, monthOvertime, monthRecap, monthWeeks, shiftMonth, monthLabel } from './overtime.js';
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

describe('récap de paie', () => {
	const p = (id: string, base: number): PersonRow => ({ id, full_name: id, role: 'employe', home_site: 1, weekly_base: base, active: true });
	const day = (person_id: string, d: string, kind: string): Shift =>
		({ id: d + kind, person_id, day: d, slot: 1, kind, start_time: null, end_time: null, site_id: 1 }) as unknown as Shift;
	const s = (person_id: string, d: string, start: string, end: string): Shift =>
		({ id: d + start, person_id, day: d, slot: 1, kind: 'continu', start_time: start, end_time: end, site_id: 1 }) as Shift;
	it('colonnes : toutes les semaines qui touchent le mois', () => {
		expect(monthColumns('2026-12')).toEqual(['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
		expect(monthColumns('2027-02')).toEqual(['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22']);
	});
	it('congés au jour près dans le mois, heures sup. de la semaine à cheval reportées', () => {
		const shifts = [
			...['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'].map((d) => day('a', d, 'conge')), // semaine incomplète
			day('a', '2026-11-30', 'maladie'),
			day('a', '2026-12-03', 'maladie'),
			day('a', '2026-12-10', 'absence'),
			...['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-26'].map((d) => s('a', d, '09:00', '17:00'))
		];
		const [r] = monthRecap('2026-12', [p('a', 35)], shifts);
		expect(r.days.conge).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']);
		expect(r.days.maladie).toEqual(['2026-12-03']);
		expect(r.days.absence).toEqual(['2026-12-10']);
		expect(r.overtime).toBe(5);
		expect(r.weeks[4].counted).toBe(false);
		const [j] = monthRecap('2027-01', [p('a', 35)], shifts);
		expect(j.days.conge).toEqual(['2027-01-01', '2027-01-02']);
	});
	it('liste des jours', () => {
		expect(dayList(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2026-12-03'])).toBe('3, 28 au 31');
		expect(dayList(['2027-01-01', '2027-01-02'])).toBe('1er, 2');
		expect(dayList([])).toBe('');
	});
});

describe('semaine complète de congé', () => {
	const p = (id: string, base: number): PersonRow => ({ id, full_name: id, role: 'employe', home_site: 1, weekly_base: base, active: true });
	const day = (person_id: string, d: string): Shift =>
		({ id: d, person_id, day: d, slot: 1, kind: 'conge', start_time: null, end_time: null, site_id: 1 }) as unknown as Shift;
	const week = (m: string) => Array.from({ length: 7 }, (_, i) => { const d = new Date(m + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });
	it('règle des jours travaillés', () => {
		expect([workDays(12), workDays(15), workDays(24), workDays(35)]).toEqual([3, 4, 5, 5]);
	});
	it('une semaine complète compte 3, 4 ou 5 jours selon la base', () => {
		const shifts = ['a', 'b', 'c'].flatMap((id) => week('2026-12-07').map((d) => day(id, d)));
		const rows = monthRecap('2026-12', [p('a', 12), p('b', 15), p('c', 35)], shifts);
		expect(rows.map((r) => r.congeCount)).toEqual([3, 4, 5]);
		expect(rows[0].days.conge).toHaveLength(7);
	});
	it('semaine à cheval : tout compté le mois où elle se termine', () => {
		const shifts = ['a', 'c'].flatMap((id) => week('2026-12-28').map((d) => day(id, d)));
		const dec = monthRecap('2026-12', [p('a', 12), p('c', 35)], shifts);
		const jan = monthRecap('2027-01', [p('a', 12), p('c', 35)], shifts);
		expect(dec.map((r) => r.congeCount)).toEqual([0, 0]);
		expect(dec[0].days.conge).toEqual([]);
		expect(dec[0].weeks[4].fullWeek).toBe(true);
		expect(jan.map((r) => r.congeCount)).toEqual([3, 5]);
	});
	it('quelques jours seulement : au jour près', () => {
		const [r] = monthRecap('2026-12', [p('a', 12)], week('2026-12-07').slice(0, 2).map((d) => day('a', d)));
		expect(r.congeCount).toBe(2);
	});
});

describe('libellés du récap', () => {
	it('dates lisibles', () => {
		expect(dateText([['2026-12-05', '2026-12-05']])).toBe('le 5/12');
		expect(dateText([['2026-12-04', '2026-12-05']])).toBe('le 4/12 et le 5/12');
		expect(dateText([['2026-12-07', '2026-12-13']])).toBe('du 7/12 au 13/12');
		expect(dateText([['2026-12-01', '2026-12-01'], ['2026-12-07', '2026-12-09'], ['2026-12-20', '2026-12-20']])).toBe('le 1/12, du 7/12 au 9/12 et le 20/12');
		expect(countText(1)).toBe('1 jour');
		expect(countText(5)).toBe('5 jours');
	});
});

describe('heures d\'absence et de maladie', () => {
	const p = (id: string, base: number): PersonRow => ({ id, full_name: id, role: 'employe', home_site: 1, weekly_base: base, active: true });
	const d = (person_id: string, day: string, kind: string): Shift =>
		({ id: day + kind, person_id, day, slot: 1, kind, start_time: null, end_time: null, site_id: 1 }) as unknown as Shift;
	const s = (person_id: string, day: string, start: string, end: string): Shift =>
		({ id: day + start, person_id, day, slot: 1, kind: 'continu', start_time: start, end_time: end, site_id: 1 }) as Shift;
	it('heures manquantes réparties entre absence et maladie', () => {
		// base 35 h : 3 jours travaillés à 7 h (21 h), 1 absence, 1 maladie → 14 h manquantes, 7 h chacune
		const shifts = [
			...['2026-12-07', '2026-12-08', '2026-12-09'].map((x) => s('a', x, '09:00', '16:00')),
			d('a', '2026-12-10', 'absence'),
			d('a', '2026-12-11', 'maladie')
		];
		const [r] = monthRecap('2026-12', [p('a', 35)], shifts);
		expect(r.hours).toEqual({ absence: 7, maladie: 7 });
	});
	it('un congé payé n\'est pas compté comme manquant', () => {
		// base 12 h (3 jours = 4 h/jour) : 1 congé, 1 maladie, 4 h travaillées → 4 h de maladie
		const shifts = [d('a', '2026-12-07', 'conge'), d('a', '2026-12-08', 'maladie'), s('a', '2026-12-09', '09:00', '13:00')];
		const [r] = monthRecap('2026-12', [p('a', 12)], shifts);
		expect(r.hours).toEqual({ absence: 0, maladie: 4 });
	});
});

describe('base datée', () => {
	it('prend l’ancienne base avant la date du changement', async () => {
		const { baseAt } = await import('./rules.js');
		const p = { id: 'x', full_name: 'x', role: 'employe' as const, home_site: 1, weekly_base: 30, active: true, bases: [{ until: '2027-01-04', base: 24 }, { until: '2027-02-01', base: 28 }] };
		expect(baseAt(p, '2026-12-28')).toBe(24);
		expect(baseAt(p, '2027-01-04')).toBe(28);
		expect(baseAt(p, '2027-01-25')).toBe(28);
		expect(baseAt(p, '2027-02-01')).toBe(30);
	});
});
