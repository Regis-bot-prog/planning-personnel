// Règles du planning côté interface. Elles reprennent celles de la base pour
// griser ce qui est interdit ; la base reste seule juge (elle refuse de toute façon).
import type { Me } from './types.js';

export type Kind = 'midi' | 'soir' | 'continu' | 'conge' | 'absence' | 'maladie';

/** Congé, absence ou maladie : journée entière, sans horaire ni point de vente. */
export const isAllDay = (k: Kind | '' | null | undefined) => k === 'conge' || k === 'absence' || k === 'maladie';

export interface Shift {
	id: string;
	person_id: string;
	day: string;
	slot: number;
	kind: Kind;
	start_time: string | null;
	end_time: string | null;
	site_id: number | null;
}

export interface PersonRow {
	id: string;
	full_name: string;
	role: 'employe' | 'responsable' | 'assistant' | 'gerant';
	home_site: number | null;
	/** Second point de vente de rattachement permanent (facultatif). */
	second_site?: number | null;
	weekly_base: number;
	active: boolean;
	/** Jours de CP pour une semaine complète de congé (vide : règle selon la base). */
	cp_days?: number | null;
	/** Dernier jour du contrat (vide : pas de fin prévue). */
	end_date?: string | null;
	/** Ancien point de vente, valable pour les semaines qui commencent avant site_from. */
	prev_home_site?: number | null;
	prev_second_site?: number | null;
	site_from?: string | null;
	/** Anciennes bases : chacune vaut pour les semaines qui commencent avant `until` (triées). */
	bases?: { until: string; base: number }[];
}

/** Point de vente de rattachement pour la semaine qui commence ce lundi. */
export function homeAt(p: PersonRow, monday: string): number | null {
	return p.site_from && p.prev_home_site != null && monday < p.site_from ? p.prev_home_site : p.home_site;
}

/** Second point de vente pour la semaine qui commence ce lundi. */
export function secondAt(p: PersonRow, monday: string): number | null {
	return p.site_from && monday < p.site_from ? (p.prev_second_site ?? null) : (p.second_site ?? null);
}

/** Encore sous contrat cette semaine-là ? */
export const inContract = (p: PersonRow, monday: string) => !p.end_date || p.end_date >= monday;

/** Base hebdomadaire de la personne pour la semaine qui commence ce lundi. */
export function baseAt(p: PersonRow, monday: string): number {
	for (const b of p.bases ?? []) if (monday < b.until) return b.base;
	return p.weekly_base;
}

/** La personne est-elle rattachée à ce point de vente (principal ou second) ? */
export const attachedTo = (p: PersonRow, site: number | null | undefined) =>
	site != null && (p.home_site === site || p.second_site === site);

export interface DraftShift {
	kind: Kind;
	start: string;
	end: string;
	site: number | null;
}

export const TYPES: Record<Kind, { label: string; start: string; end: string }> = {
	midi: { label: 'Midi', start: '11:30', end: '15:00' },
	soir: { label: 'Soir', start: '18:30', end: '23:00' },
	continu: { label: 'Service continu', start: '09:00', end: '17:00' },
	conge: { label: 'Congé', start: '', end: '' },
	absence: { label: 'Absence', start: '', end: '' },
	maladie: { label: 'Maladie', start: '', end: '' }
};

export const hhmm = (t: string | null) => (t ? t.slice(0, 5) : '');

export const canWrite = (me: Me | null) =>
	!!me && !me.preview &&
	(me.role === 'gerant' || me.role === 'assistant' || (me.role === 'responsable' && me.manager_level === 'modification'));

/** Établissements gérés : le sien pour un responsable, ceux attribués pour un assistant. */
export const mySites = (me: Me | null): number[] =>
	!me ? [] : me.role === 'responsable' ? (me.home_site != null ? [me.home_site] : []) : me.role === 'assistant' ? (me.managed_sites ?? []) : [];
const attachedAny = (p: PersonRow, sites: number[]) => sites.some((s) => attachedTo(p, s));
/** Responsable ou assistant : voit et gère un ou plusieurs établissements. */
export const isSiteManager = (me: Me | null) => me?.role === 'responsable' || me?.role === 'assistant';

/** Le connecté peut-il modifier ou supprimer ce service existant ? */
export function canEditShift(me: Me | null, person: PersonRow, s: Shift): boolean {
	if (!me) return false;
	if (me.role === 'gerant') return true;
	if (!canWrite(me)) return false;
	return (s.site_id != null && mySites(me).includes(s.site_id)) || (isAllDay(s.kind) && attachedAny(person, mySites(me)));
}

/**
 * Le connecté peut-il placer cette personne ce jour-là ? Un responsable ne place pas
 * un employé d'un autre point de vente un jour où celui-ci travaille dans son point
 * de rattachement, ni un jour de congé.
 */
export function canPlace(me: Me | null, person: PersonRow, dayShifts: Shift[]): boolean {
	if (!canWrite(me)) return false;
	if (me!.role === 'gerant' || attachedAny(person, mySites(me))) return true;
	return !dayShifts.some((s) => isAllDay(s.kind) || attachedTo(person, s.site_id));
}

const mins = (t: string) => {
	const [h, m] = t.split(':').map(Number);
	return h * 60 + m;
};

/** Vérifie une journée complète (services existants gardés + nouveaux). Renvoie un message ou null. */
export function validateDay(list: { kind: Kind; start: string | null; end: string | null; site: number | null }[]): string | null {
	if (list.length > 2) return '2 services maximum par jour.';
	if (list.some((s) => isAllDay(s.kind)) && list.length > 1) return 'Un congé, une absence ou une maladie occupe toute la journée.';
	for (const s of list) {
		if (isAllDay(s.kind)) continue;
		if (!s.start || !s.end) return 'Renseignez le début et la fin de chaque service.';
		if (s.start.slice(0, 5) === s.end.slice(0, 5)) return 'Le début et la fin doivent être différents.';
		if (!s.site) return 'Choisissez le point de vente.';
	}
	if (list.length === 2 && !isAllDay(list[0].kind) && !isAllDay(list[1].kind)) {
		const iv = list.map((s) => {
			const a = mins(s.start!);
			let b = mins(s.end!);
			if (b <= a) b += 1440;
			return [a, b];
		});
		if (iv[0][0] < iv[1][1] && iv[1][0] < iv[0][1]) return 'Les deux services de la journée se chevauchent.';
	}
	return null;
}

/**
 * Lignes du tableau. Gérant : tout le monde (avec le filtre du prototype : seules les
 * personnes ayant des heures sur le point choisi). Responsable : ses employés et ceux
 * qui viennent travailler chez lui cette semaine.
 */
export function gridPeople(me: Me | null, people: PersonRow[], shifts: Shift[], filter: number | null): PersonRow[] {
	if (!me) return [];
	const active = people.filter((p) => p.active);
	const worksAt = (p: PersonRow, site: number) => shifts.some((s) => s.person_id === p.id && s.site_id === site);
	if (isSiteManager(me)) {
		const site = filter ?? mySites(me)[0];
		return active.filter((p) => (attachedTo(p, site) && p.role !== 'gerant') || worksAt(p, site));
	}
	const staff = active.filter((p) => p.role !== 'gerant' || shifts.some((s) => s.person_id === p.id));
	return filter == null ? staff : staff.filter((p) => worksAt(p, filter) || (p.role !== 'gerant' && attachedTo(p, filter)));
}
