// Heures supplémentaires par mois, pour le gérant.
// Les heures sup. se calculent à la semaine (total − base). Une semaine est comptée
// dans le mois où elle se termine (son dimanche), pour ne jamais la couper en deux.
import { weekTotals } from './hours.js';
import { addDays, mondayOf } from './week.js';
import type { PersonRow, Shift } from './rules.js';

/** Lundis des semaines rattachées au mois « AAAA-MM » (celles dont le dimanche tombe dans le mois). */
export function monthWeeks(month: string): string[] {
	const first = `${month}-01`;
	let monday = mondayOf(first); // la semaine du 1er se termine forcément dans le mois
	const out: string[] = [];
	while (addDays(monday, 6).slice(0, 7) === month) {
		out.push(monday);
		monday = addDays(monday, 7);
	}
	return out;
}

export const shiftMonth = (month: string, n: number) => {
	const [y, m] = month.split('-').map(Number);
	const d = new Date(Date.UTC(y, m - 1 + n, 1));
	return d.toISOString().slice(0, 7);
};

export const monthLabel = (month: string) => {
	const s = new Date(month + '-01T00:00:00Z').toLocaleDateString('fr-FR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
	return s.charAt(0).toUpperCase() + s.slice(1);
};

export interface OvertimeRow {
	person: PersonRow;
	/** Heures travaillées par semaine (même ordre que les lundis). */
	worked: number[];
	/** Heures sup. par semaine. */
	weeks: number[];
	total: number;
}

/** Heures sup. de chaque salarié (gérant exclu) sur les semaines données. */
export function monthOvertime(mondays: string[], people: PersonRow[], shifts: Shift[]): OvertimeRow[] {
	return people
		.filter((p) => p.role !== 'gerant')
		.map((p) => {
			const mine = shifts.filter((s) => s.person_id === p.id);
			const per = mondays.map((m) => {
				const end = addDays(m, 6);
				const list = mine.filter((s) => s.day >= m && s.day <= end).map((s) => ({ start: s.start_time, end: s.end_time, site: s.site_id }));
				return weekTotals(list, p.weekly_base);
			});
			const weeks = per.map((t) => (t.all > 0 ? t.overtime : 0));
			return { person: p, worked: per.map((t) => t.all), weeks, total: weeks.reduce((a, b) => a + b, 0) };
		})
		.filter((r) => r.person.active || r.worked.some((h) => h > 0));
}
