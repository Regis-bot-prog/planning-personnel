// Dates au format AAAA-MM-JJ, calculées en UTC pour éviter les effets du changement d'heure.
// « Aujourd'hui » est toujours pris dans le fuseau Europe/Paris.

export const DAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

const toDate = (iso: string) => new Date(iso + 'T00:00:00Z');
const toIso = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(iso: string, n: number): string {
	const d = toDate(iso);
	d.setUTCDate(d.getUTCDate() + n);
	return toIso(d);
}

export function mondayOf(iso: string): string {
	const d = toDate(iso);
	return addDays(iso, -((d.getUTCDay() + 6) % 7));
}

export function todayParis(now = new Date()): string {
	return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(now);
}

export const weekDays = (monday: string) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));

const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
	toDate(iso).toLocaleDateString('fr-FR', { timeZone: 'UTC', ...opts });

/** « Semaine du 14 déc. au 20 déc. » comme dans le prototype. */
export const weekTitle = (monday: string) =>
	`Semaine du ${fmt(monday, { day: 'numeric', month: 'short' })} au ${fmt(addDays(monday, 6), { day: 'numeric', month: 'short' })}`;

export const longDay = (iso: string) => fmt(iso, { weekday: 'long', day: 'numeric', month: 'long' });
export const dayNum = (iso: string) => toDate(iso).getUTCDate();
export const dayMonth = (iso: string) => `${toDate(iso).getUTCDate()}/${toDate(iso).getUTCMonth() + 1}`;

/** Lundi valide passé dans l'adresse (?semaine=AAAA-MM-JJ), sinon la semaine en cours. */
export function weekFromParam(param: string | null): string {
	if (param && /^\d{4}-\d{2}-\d{2}$/.test(param) && !isNaN(toDate(param).getTime())) return mondayOf(param);
	return mondayOf(todayParis());
}

/** Cycle de 4 semaines S1 à S4, en continu d'une année à l'autre (lundi 7/12/2026 = S3). */
export function cycleOf(monday: string): string {
	const weeks = Math.round((toDate(mondayOf(monday)).getTime() - toDate('2026-12-07').getTime()) / (7 * 86400000));
	return `S${(((weeks + 2) % 4) + 4) % 4 + 1}`;
}
