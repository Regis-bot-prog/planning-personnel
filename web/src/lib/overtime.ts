// Heures supplémentaires par mois, pour le gérant.
// Les heures sup. se calculent à la semaine (total − base). Une semaine est comptée
// dans le mois où elle se termine (son dimanche), pour ne jamais la couper en deux.
import { weekTotals } from './hours.js';
import { addDays, mondayOf } from './week.js';
import { baseAt, type PersonRow, type Shift } from './rules.js';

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
				return weekTotals(list, baseAt(p, m));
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
export const workDays = (base: number, cpDays?: number | null) => cpDays || (base <= 12 ? 3 : base <= 15 ? 4 : 5);

export interface RecapWeek {
	monday: string;
	/** Congé posé sur les 7 jours : la semaine compte pour workDays(base) jours. */
	fullWeek: boolean;
	/** Jours de congé comptés ce mois-ci pour cette semaine. */
	congeCount: number;
	/** Heures manquantes de la semaine attribuées à l'absence / la maladie, pour les jours du mois. */
	hours: { absence: number; maladie: number };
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
	hours: { absence: number; maladie: number };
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
				const base = baseAt(p, monday);
				const t = weekTotals(
					inWeek.map((s) => ({ start: s.start_time, end: s.end_time, site: s.site_id })),
					base
				);
				const days = noDays();
				for (const s of inWeek)
					if ((DAY_KINDS as string[]).includes(s.kind) && s.day.slice(0, 7) === month && !days[s.kind as DayKind].includes(s.day))
						days[s.kind as DayKind].push(s.day);
				for (const k of DAY_KINDS) days[k].sort();
				// Semaine complète de congé : workDays(base) jours, tous comptés dans le mois où la
				// semaine se termine (Régis, 15/12 : le logiciel de paie ne reprend pas le mois suivant).
				const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
				const fullWeek = week.every((d) => inWeek.some((s) => s.day === d && s.kind === 'conge'));
				const congeCount = fullWeek ? (end.slice(0, 7) === month ? workDays(base, p.cp_days) : 0) : days.conge.length;
				// Heures manquantes, comme sur le planning : base − heures prévues − congés payés
				// (un jour de congé = base ÷ jours travaillés). Partagées entre absence et maladie au
				// prorata des jours, et seulement pour les jours qui tombent dans le mois.
				const hours = { absence: 0, maladie: 0 };
				const allDays = (k: string) => new Set(inWeek.filter((s) => s.kind === k).map((s) => s.day));
				const ab = allDays('absence'), ma = allDays('maladie');
				if (ab.size + ma.size > 0) {
					const wd = workDays(base, p.cp_days);
					const paid = (Math.min(allDays('conge').size, wd) * base) / wd;
					const missing = Math.max(0, base - t.all - paid);
					const per = missing / (ab.size + ma.size);
					const r2 = (n: number) => Math.round(n * 100) / 100;
					hours.absence = r2(per * days.absence.length);
					hours.maladie = r2(per * days.maladie.length);
				}
				return { monday, fullWeek, congeCount, hours, counted: end.slice(0, 7) === month, worked: t.all, overtime: t.all > 0 ? t.overtime : 0, days };
			});
			const days = noDays();
			// Une semaine complète comptée le mois suivant n'apparaît pas dans le total de ce mois.
			for (const w of weeks) for (const k of DAY_KINDS) if (!(k === 'conge' && w.fullWeek && !w.congeCount)) days[k].push(...w.days[k]);
			const overtime = weeks.reduce((a, w) => a + (w.counted ? w.overtime : 0), 0);
			const hours = {
				absence: Math.round(weeks.reduce((a, w) => a + w.hours.absence, 0) * 100) / 100,
				maladie: Math.round(weeks.reduce((a, w) => a + w.hours.maladie, 0) * 100) / 100
			};
			return { person: p, weeks, overtime, days, hours, congeCount: weeks.reduce((a, w) => a + w.congeCount, 0) };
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

// --- Libellés lisibles pour le comptable : « le 4/12 et le 5/12 », « du 7/12 au 13/12 ».
const dm = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;
type Seg = [string, string];

/** Jours consécutifs regroupés en périodes [début, fin]. */
function runs(days: string[]): Seg[] {
	const out: Seg[] = [];
	for (const d of [...new Set(days)].sort()) {
		const last = out[out.length - 1];
		if (last && addDays(last[1], 1) === d) last[1] = d;
		else out.push([d, d]);
	}
	return out;
}

/** « le 5/12 », « le 4/12 et le 5/12 », « du 7/12 au 13/12 et le 20/12 ». */
export function dateText(segs: Seg[]): string {
	const parts: string[] = [];
	for (const [a, b] of segs) {
		if (a === b) parts.push(`le ${dm(a)}`);
		else if (addDays(a, 1) === b) parts.push(`le ${dm(a)}`, `le ${dm(b)}`);
		else parts.push(`du ${dm(a)} au ${dm(b)}`);
	}
	return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} et ${parts[parts.length - 1]}`;
}

export const countText = (n: number) => `${String(n).replace('.', ',')} ${n > 1 ? 'jours' : 'jour'}`;

/** Périodes d'une semaine (semaine complète de congé = lundi au dimanche). */
export function weekSegs(w: RecapWeek, k: DayKind): Seg[] {
	return k === 'conge' && w.fullWeek ? [[w.monday, addDays(w.monday, 6)]] : runs(w.days[k]);
}

/** Périodes du mois pour la colonne récapitulative (semaines complètes comptées ailleurs exclues). */
export function rowSegs(r: RecapRow, k: DayKind): Seg[] {
	const segs: Seg[] = [];
	for (const w of r.weeks) {
		if (!w.days[k].length || (k === 'conge' && w.fullWeek && !w.congeCount)) continue;
		for (const s of weekSegs(w, k)) {
			const last = segs[segs.length - 1];
			if (last && addDays(last[1], 1) === s[0] && !(k === 'conge' && w.fullWeek)) last[1] = s[1];
			else segs.push([...s]);
		}
	}
	return segs;
}
