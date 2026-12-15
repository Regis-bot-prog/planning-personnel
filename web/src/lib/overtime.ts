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

// ---------------------------------------------------------------------------
// Récap de paie : heures sup. (à la semaine, comme ci-dessus) plus les jours de
// congé, d'absence et de maladie, comptés eux au jour près dans le mois civil
// (un congé du 28 décembre au 3 janvier compte du 28 au 31 en décembre).
// ---------------------------------------------------------------------------

export type DayKind = 'conge' | 'absence' | 'maladie';
export const DAY_KINDS: DayKind[] = ['conge', 'absence', 'maladie'];

/** Lundis de toutes les semaines qui touchent un jour du mois (4 à 6 colonnes). */
export function monthColumns(month: string): string[] {
	const [y, m] = month.split('-').map(Number);
	const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
	const out: string[] = [];
	for (let monday = mondayOf(`${month}-01`); monday <= last; monday = addDays(monday, 7)) out.push(monday);
	return out;
}

/** Jours travaillés par semaine selon la base (règle de Régis) : ≤ 12 h = 3, ≤ 15 h = 4, au-delà 5. */
export const workDays = (base: number) => (base <= 12 ? 3 : base <= 15 ? 4 : 5);

const half = (n: number) => Math.round(n * 2) / 2;

export interface RecapWeek {
	monday: string;
	/** Congé posé sur les 7 jours : la semaine compte pour workDays(base) jours. */
	fullWeek: boolean;
	/** Jours de congé comptés ce mois-ci pour cette semaine. */
	congeCount: number;
	/** La semaine se termine dans le mois : ses heures sup. comptent ce mois-ci. */
	counted: boolean;
	worked: number;
	overtime: number;
	/** Jours du mois (AAAA-MM-JJ) par type, dans cette semaine. */
	days: Record<DayKind, string[]>;
}

export interface RecapRow {
	person: PersonRow;
	weeks: RecapWeek[];
	overtime: number;
	days: Record<DayKind, string[]>;
	congeCount: number;
}

const noDays = (): Record<DayKind, string[]> => ({ conge: [], absence: [], maladie: [] });

export function monthRecap(month: string, people: PersonRow[], shifts: Shift[]): RecapRow[] {
	const cols = monthColumns(month);
	return people
		.filter((p) => p.role !== 'gerant')
		.map((p) => {
			const mine = shifts.filter((s) => s.person_id === p.id);
			const weeks = cols.map((monday): RecapWeek => {
				const end = addDays(monday, 6);
				const inWeek = mine.filter((s) => s.day >= monday && s.day <= end);
				const t = weekTotals(
					inWeek.map((s) => ({ start: s.start_time, end: s.end_time, site: s.site_id })),
					p.weekly_base
				);
				const days = noDays();
				for (const s of inWeek)
					if ((DAY_KINDS as string[]).includes(s.kind) && s.day.slice(0, 7) === month && !days[s.kind as DayKind].includes(s.day))
						days[s.kind as DayKind].push(s.day);
				for (const k of DAY_KINDS) days[k].sort();
				// Semaine complète de congé : workDays(base) jours. À cheval sur deux mois, au prorata
				// des jours de chaque mois (arrondi à la demi-journée, le total restant exact).
				const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
				const fullWeek = week.every((d) => inWeek.some((s) => s.day === d && s.kind === 'conge'));
				let congeCount = days.conge.length;
				if (fullWeek) {
					const wd = workDays(p.weekly_base);
					const firstMonth = week[0].slice(0, 7);
					const firstShare = half((wd * week.filter((d) => d.slice(0, 7) === firstMonth).length) / 7);
					congeCount = firstMonth === month ? firstShare : wd - firstShare;
				}
				return { monday, fullWeek, congeCount, counted: end.slice(0, 7) === month, worked: t.all, overtime: t.all > 0 ? t.overtime : 0, days };
			});
			const days = noDays();
			for (const w of weeks) for (const k of DAY_KINDS) days[k].push(...w.days[k]);
			const overtime = weeks.reduce((a, w) => a + (w.counted ? w.overtime : 0), 0);
			return { person: p, weeks, overtime, days, congeCount: weeks.reduce((a, w) => a + w.congeCount, 0) };
		})
		.filter((r) => r.person.active || r.weeks.some((w) => w.worked > 0) || DAY_KINDS.some((k) => r.days[k].length));
}

/** « 3, 7, 28 au 31 » : jours du mois, les jours qui se suivent regroupés. */
export function dayList(days: string[]): string {
	const n = [...new Set(days)].sort().map((d) => Number(d.slice(8, 10)));
	const parts: string[] = [];
	for (let i = 0; i < n.length; ) {
		let j = i;
		while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++;
		const a = n[i] === 1 ? '1er' : String(n[i]);
		parts.push(j - i >= 2 ? `${a} au ${n[j]}` : j > i ? `${a}, ${n[j]}` : a);
		i = j + 1;
	}
	return parts.join(', ');
}
