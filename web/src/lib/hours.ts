// Calcul des heures, repris tel quel du prototype (planning.html).
// Heures supplémentaires = total de la semaine − base, sans majoration ni plafond.

export interface TimedShift {
	start: string | null; // "HH:MM" (ou "HH:MM:SS" venant de la base)
	end: string | null;
	site: number | null; // nul pour un congé
}

const minutes = (t: string) => {
	const [h, m] = t.split(':').map(Number);
	return h * 60 + m;
};

/** Durée d'un service en heures. Fin avant (ou égale au) début : le service finit le lendemain. */
export function shiftHours(s: TimedShift): number {
	if (!s.start || !s.end) return 0;
	let d = minutes(s.end) - minutes(s.start);
	if (d <= 0) d += 1440;
	return d / 60;
}

export const sumHours = (list: TimedShift[]) => list.reduce((t, s) => t + shiftHours(s), 0);

export interface WeekTotals {
	/** Heures affichées : sur le point de vente filtré, ou toutes si pas de filtre. */
	shown: number;
	/** Toutes les heures de la semaine, tous points de vente confondus. */
	all: number;
	/** Heures supplémentaires (0 si total ≤ base). */
	overtime: number;
}

/** Totaux d'une semaine pour un employé, avec le filtre par point de vente du prototype. */
export function weekTotals(shifts: TimedShift[], base: number, siteFilter: number | null = null): WeekTotals {
	const all = sumHours(shifts);
	const shown = siteFilter == null ? all : sumHours(shifts.filter((s) => s.site === siteFilter));
	return { shown, all, overtime: Math.max(0, all - base) };
}

/** Format français du prototype : « 7,5 h ». */
export const formatHours = (h: number) =>
	h.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' h';
