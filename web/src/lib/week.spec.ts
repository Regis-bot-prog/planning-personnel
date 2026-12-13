import { describe, expect, it } from 'vitest';
import { addDays, mondayOf, todayParis, weekDays, weekFromParam, weekTitle } from './week';

describe('dates', () => {
	it('lundi de la semaine', () => {
		expect(mondayOf('2026-12-14')).toBe('2026-12-14');
		expect(mondayOf('2026-12-20')).toBe('2026-12-14');
		expect(mondayOf('2027-01-01')).toBe('2026-12-28');
	});
	it('ajout de jours, y compris au changement d’heure', () => {
		expect(addDays('2027-03-27', 1)).toBe('2027-03-28');
		expect(addDays('2027-03-28', 1)).toBe('2027-03-29');
		expect(weekDays('2026-12-28')[6]).toBe('2027-01-03');
	});
	it("aujourd'hui en heure de Paris", () => {
		// 23 h 30 UTC le 31/12 = 0 h 30 le 1er janvier à Paris.
		expect(todayParis(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
	});
	it('titre de la semaine', () => {
		expect(weekTitle('2026-12-14')).toBe('Semaine du 14 déc. au 20 déc.');
	});
	it('semaine demandée dans l’adresse', () => {
		expect(weekFromParam('2026-12-17')).toBe('2026-12-14');
		expect(weekFromParam('nimporte')).toBe(mondayOf(todayParis()));
	});
});

describe('cycle S1 à S4', () => {
	it('suit le calendrier de Régis', async () => {
		const { cycleOf } = await import('./week');
		expect(['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04'].map(cycleOf)).toEqual([
			'S1', 'S2', 'S3', 'S4', 'S1', 'S2', 'S3'
		]);
		expect(cycleOf('2026-12-10')).toBe('S3');
	});
});
