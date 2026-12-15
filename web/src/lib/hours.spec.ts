import { describe, expect, it } from 'vitest';
import { formatHours, shiftHours, sumHours, weekTotals, type TimedShift } from './hours';

const midi = (site = 1): TimedShift => ({ start: '11:30', end: '15:00', site });
const soir = (site = 1): TimedShift => ({ start: '18:30', end: '23:00', site });
const conge: TimedShift = { start: null, end: null, site: null };

describe('durée des services (identique au prototype)', () => {
	it('types par défaut', () => {
		expect(shiftHours(midi())).toBe(3.5);
		expect(shiftHours(soir())).toBe(4.5);
		expect(shiftHours({ start: '09:00', end: '17:00', site: 1 })).toBe(8);
	});
	it('congé : 0 h', () => expect(shiftHours(conge)).toBe(0));
	it('passage de minuit : fin le lendemain', () => {
		expect(shiftHours({ start: '22:00', end: '02:00', site: 1 })).toBe(4);
	});
	it('accepte les heures venant de la base (HH:MM:SS)', () => {
		expect(shiftHours({ start: '11:30:00', end: '15:00:00', site: 1 })).toBe(3.5);
	});
	it('coupure midi + soir', () => expect(sumHours([midi(), soir()])).toBe(8));
});

describe('totaux de la semaine', () => {
	// Semaine type du prototype pour Camille Martin (base 35) : midi+soir 5 jours = 40 h.
	const week = [midi(1), soir(2), midi(2), soir(3), midi(3), soir(1), midi(1), soir(2), midi(2), soir(3)];
	it('heures supplémentaires = total − base', () => {
		expect(weekTotals(week, 35)).toEqual({ shown: 40, all: 40, overtime: 5 });
	});
	it('pas d’heures supplémentaires sous la base', () => {
		expect(weekTotals([midi()], 35).overtime).toBe(0);
	});
	it('filtre par point de vente : heures faites sur ce point seulement', () => {
		const t = weekTotals(week, 35, 2);
		expect(t.shown).toBe(3.5 + 4.5 + 3.5 + 4.5);
		expect(t.all).toBe(40);
	});
	it('format français', () => {
		expect(formatHours(7.5)).toBe('7,5 h');
		expect(formatHours(40)).toBe('40 h');
		expect(formatHours(3.75)).toBe('3,75 h');
		expect(formatHours(11.75)).toBe('11,75 h');
	});
});
