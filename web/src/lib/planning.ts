import { supabase } from './supabase.js';
import { auth } from './auth.svelte.js';
import { addDays } from './week.js';
import { baseAt, homeAt, secondAt, inContract, canEditShift, canPlace, hhmm, isAllDay, type DraftShift, type PersonRow, type Shift } from './rules.js';
import type { Me } from './types.js';

export type WeekStatus = 'brouillon' | 'soumise' | 'publiee';
export interface WeekRow {
	site_id: number;
	monday: string;
	status: WeekStatus;
	submitted_at: string | null;
	published_at: string | null;
	/** Le gérant modifie cette semaine publiée : les autres voient la version publiée. */
	gerant_editing?: boolean;
	/** Cycle S1 à S4 masqué au personnel cette semaine (choix du gérant). */
	hide_cycle?: boolean;
	/** Dernière personne à avoir modifié un service de la semaine, et quand. */
	last_editor_id?: string | null;
	last_editor_name?: string | null;
	last_editor_role?: string | null;
	last_edit_at?: string | null;
}

export interface WeekData {
	shifts: Shift[];
	people: PersonRow[];
	weeks: WeekRow[];
}

/** Anciennes bases hebdomadaires (base datée), rangées par personne. */
async function loadBases(people: PersonRow[], after: string): Promise<PersonRow[]> {
	const { data, error } = await supabase.from('base_history').select('person_id, until_monday, weekly_base').gt('until_monday', after).order('until_monday');
	if (error) throw error;
	const by = new Map<string, { until: string; base: number }[]>();
	for (const r of (data ?? []) as { person_id: string; until_monday: string; weekly_base: number }[])
		by.set(r.person_id, [...(by.get(r.person_id) ?? []), { until: r.until_monday, base: Number(r.weekly_base) }]);
	return people.map((x) => ({ ...x, bases: by.get(x.id) ?? [] }));
}

/** Charge une semaine. La base ne renvoie que ce que le connecté a le droit de voir. */
export async function loadWeek(monday: string): Promise<WeekData> {
	if (auth.viewing) {
		// Aperçu du gérant : calculé par la base sous l'identité de la personne regardée.
		const { data, error } = await supabase.rpc('view_as', { p_person: auth.viewing.id, p_monday: monday });
		if (error) throw error;
		const d = data as { shifts: Shift[]; people: PersonRow[]; weeks: WeekRow[] };
		return { shifts: d.shifts, people: d.people.map((x) => ({ ...x, weekly_base: Number(x.weekly_base) })), weeks: d.weeks };
	}
	const [s, p, w] = await Promise.all([
		supabase
			.from('shifts')
			.select('id, person_id, day, slot, kind, start_time, end_time, site_id')
			.gte('day', monday)
			.lte('day', addDays(monday, 6))
			.order('start_time', { ascending: true, nullsFirst: true }),
		supabase.from('people').select('id, full_name, role, home_site, second_site, weekly_base, active, cp_days, end_date, prev_home_site, prev_second_site, site_from').order('full_name'),
		supabase.from('weeks').select('site_id, monday, status, submitted_at, published_at, gerant_editing, hide_cycle, last_editor_id, last_editor_name, last_editor_role, last_edit_at').eq('monday', monday)
	]);
	const err = s.error ?? p.error ?? w.error;
	if (err) throw err;
	// Base de cette semaine-là (une base changée plus tard ne modifie pas les semaines d'avant).
	const people = (await loadBases(((p.data ?? []) as PersonRow[]).map((x) => ({ ...x, weekly_base: Number(x.weekly_base) })), monday)).map((x) => ({
		...x,
		weekly_base: baseAt(x, monday),
		// Point de vente de cette semaine-là, et plus personne après sa fin de contrat.
		home_site: homeAt(x, monday),
		second_site: secondAt(x, monday),
		bases: []
	})).filter((x) => inContract(x, monday));
	const weeks = (w.data ?? []) as WeekRow[];
	let shifts = (s.data ?? []) as Shift[];
	// Responsable / assistant : pendant que le gérant modifie une semaine publiée, on montre
	// la version publiée de ce point de vente (ses changements apparaîtront à sa validation).
	const editing = new Set(weeks.filter((x) => x.gerant_editing).map((x) => x.site_id));
	if (editing.size && auth.me?.role !== 'gerant') {
		const home = new Map(people.map((x) => [x.id, x.home_site]));
		const scope = (x: Shift) => x.site_id ?? home.get(x.person_id) ?? null;
		const pub = await loadPublished(monday);
		shifts = [
			...shifts.filter((x) => !editing.has(scope(x) as number)),
			...pub.filter((x) => editing.has(x.pub_site)).map(({ pub_site: _, ...x }) => x as Shift)
		].sort((a, b) => (a.start_time ?? '').localeCompare(b.start_time ?? ''));
	}
	return { shifts, people, weeks };
}

/**
 * Planning de l'employé connecté : la dernière version PUBLIÉE (validée par le gérant),
 * même si des changements attendent sa validation.
 */
export async function loadMine(monday: string): Promise<{ shifts: Shift[]; weeks: WeekRow[]; base?: number }> {
	if (auth.viewing) {
		const { data, error } = await supabase.rpc('view_as', { p_person: auth.viewing.id, p_monday: monday });
		if (error) throw error;
		const d = data as { published: Shift[]; weeks: WeekRow[] };
		return { shifts: d.published ?? [], weeks: d.weeks };
	}
	const me = auth.me?.id;
	const [s, w] = await Promise.all([
		supabase
			.from('published_shifts')
			.select('id, person_id, day, slot, kind, start_time, end_time, site_id')
			.eq('person_id', me ?? '')
			.gte('day', monday)
			.lte('day', addDays(monday, 6))
			.order('start_time', { ascending: true, nullsFirst: true }),
		supabase.from('weeks').select('site_id, monday, status, submitted_at, published_at, hide_cycle').eq('monday', monday)
	]);
	const err = s.error ?? w.error;
	if (err) throw err;
	// Base de cette semaine-là (si elle a changé depuis).
	const b = await supabase.from('base_history').select('weekly_base').eq('person_id', me ?? '').gt('until_monday', monday).order('until_monday').limit(1);
	const base = b.data?.length ? Number(b.data[0].weekly_base) : undefined;
	return { shifts: (s.data ?? []) as Shift[], weeks: (w.data ?? []) as WeekRow[], base };
}

/** Enregistre les services d'une journée (seuls ceux que le connecté peut modifier sont remplacés). */
export async function saveDay(person: string, day: string, shifts: DraftShift[]) {
	const { error } = await supabase.rpc('save_day', {
		p_person: person,
		p_day: day,
		p_shifts: shifts.map((s) => (isAllDay(s.kind) ? { kind: s.kind } : { kind: s.kind, start: s.start, end: s.end, site: s.site }))
	});
	if (error) throw error;
}

export async function submitWeek(site: number, monday: string) {
	const { error } = await supabase.rpc('submit_week', { p_site: site, p_monday: monday });
	if (error) throw error;
}

export async function publishWeek(site: number, monday: string) {
	const { error } = await supabase.rpc('publish_week', { p_site: site, p_monday: monday });
	if (error) throw error;
}

export async function unpublishWeek(site: number, monday: string) {
	const { error } = await supabase.rpc('unpublish_week', { p_site: site, p_monday: monday });
	if (error) throw error;
}

/**
 * Prévient quand la semaine change (modification par quelqu'un d'autre, publication),
 * pour que l'écran se mette à jour sans action. Renvoie la fonction d'arrêt.
 */
export function watchChanges(onChange: () => void): () => void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const bump = () => {
		clearTimeout(timer);
		timer = setTimeout(onChange, 300);
	};
	const channel = supabase
		.channel('planning')
		.on('postgres_changes', { event: '*', schema: 'public', table: 'shifts' }, bump)
		.on('postgres_changes', { event: '*', schema: 'public', table: 'weeks' }, bump)
		.on('postgres_changes', { event: '*', schema: 'public', table: 'published_shifts' }, bump)
		.subscribe();
	// En revenant sur l'application (téléphone sorti de veille, retour de réseau), on recharge
	// aussi ; et, par sécurité, toutes les 30 secondes tant que l'écran est affiché (le direct
	// peut être coupé sans prévenir sur téléphone).
	const onVisible = () => document.visibilityState === 'visible' && bump();
	const events = ['focus', 'pageshow', 'online'] as const;
	document.addEventListener('visibilitychange', onVisible);
	for (const ev of events) window.addEventListener(ev, onVisible);
	const poll = setInterval(onVisible, 30_000);
	return () => {
		clearTimeout(timer);
		clearInterval(poll);
		document.removeEventListener('visibilitychange', onVisible);
		for (const ev of events) window.removeEventListener(ev, onVisible);
		supabase.removeChannel(channel);
	};
}

/** Libellé du statut ; une semaine déjà publiée puis modifiée est « à valider ». */
export const statusLabel = (w: WeekRow | undefined) =>
	w?.gerant_editing && auth.me?.role !== 'gerant'
		? 'Publiée (le gérant la modifie)'
		: w?.status === 'soumise' && w.published_at ? 'Modifiée, à valider' : STATUS_LABEL[w?.status ?? 'brouillon'];

export const STATUS_LABEL: Record<WeekStatus, string> = {
	brouillon: 'Brouillon',
	soumise: 'Soumise au gérant',
	publiee: 'Publiée'
};

/**
 * Recopie une autre semaine (la précédente par défaut) pour les personnes données, en remplaçant
 * la semaine affichée (Régis, 15/12) : chaque journée reçoit les services du même jour de la semaine
 * source (congés, absences et maladies compris), et une journée vide dans la source est vidée.
 * Seuls les services que le connecté peut modifier sont touchés.
 */
export async function copyWeek(
	me: Me | null,
	people: PersonRow[],
	current: Shift[],
	monday: string,
	source = addDays(monday, -7)
): Promise<{ copied: number; cleared: number; kept: number; failed: string[] }> {
	if (source === monday) return { copied: 0, cleared: 0, kept: 0, failed: [] };
	const prev = (await loadWeek(source)).shifts;
	let copied = 0, cleared = 0, kept = 0;
	const failed: string[] = [];
	const same = (a: Shift[], b: DraftShift[]) =>
		a.length === b.length &&
		a.every((s, i) => s.kind === b[i].kind && (isAllDay(s.kind) || (hhmm(s.start_time) === b[i].start && hhmm(s.end_time) === b[i].end && s.site_id === b[i].site)));
	for (const p of people) {
		for (let i = 0; i < 7; i++) {
			const from = addDays(source, i), to = addDays(monday, i);
			const existing = current.filter((s) => s.person_id === p.id && s.day === to);
			const src = prev.filter((s) => s.person_id === p.id && s.day === from && canEditShift(me, p, s));
			const mine = existing.filter((s) => canEditShift(me, p, s));
			const others = existing.filter((s) => !canEditShift(me, p, s));
			const list: DraftShift[] = src.map((s) =>
				isAllDay(s.kind)
					? { kind: s.kind, start: '', end: '', site: null }
					: { kind: s.kind, start: hhmm(s.start_time), end: hhmm(s.end_time), site: s.site_id }
			);
			if (!list.length && !mine.length) continue;
			if (list.length && !canPlace(me, p, others)) {
				kept++;
				continue;
			}
			if (same(mine, list)) continue;
			try {
				await saveDay(p.id, to, list);
				if (list.length) copied++;
				else cleared++;
			} catch (e) {
				failed.push(`${p.full_name} (${to}) : ${(e as Error).message}`);
			}
		}
	}
	return { copied, cleared, kept, failed };
}

/** Vide la semaine : retire tous les services, congés, absences et maladies modifiables des personnes affichées. */
export async function clearWeek(
	me: Me | null,
	people: PersonRow[],
	current: Shift[],
	monday: string
): Promise<{ cleared: number; failed: string[] }> {
	let cleared = 0;
	const failed: string[] = [];
	for (const p of people) {
		for (let i = 0; i < 7; i++) {
			const day = addDays(monday, i);
			const mine = current.filter((s) => s.person_id === p.id && s.day === day && canEditShift(me, p, s));
			if (!mine.length) continue;
			try {
				await saveDay(p.id, day, []);
				cleared++;
			} catch (e) {
				failed.push(`${p.full_name} (${day}) : ${(e as Error).message}`);
			}
		}
	}
	return { cleared, failed };
}

/** Services et personnes sur une période (pages de 1000 lignes, limite du serveur). */
export async function loadRange(from: string, to: string): Promise<{ shifts: Shift[]; people: PersonRow[] }> {
	const shifts: Shift[] = [];
	for (let at = 0; ; at += 1000) {
		const { data, error } = await supabase
			.from('shifts')
			.select('id, person_id, day, slot, kind, start_time, end_time, site_id')
			.gte('day', from)
			.lte('day', to)
			.order('id')
			.range(at, at + 999);
		if (error) throw error;
		shifts.push(...((data ?? []) as Shift[]));
		if (!data || data.length < 1000) break;
	}
	const p = await supabase.from('people').select('id, full_name, role, home_site, second_site, weekly_base, active, cp_days, end_date, prev_home_site, prev_second_site, site_from').order('full_name');
	if (p.error) throw p.error;
	return { shifts, people: await loadBases(((p.data ?? []) as PersonRow[]).map((x) => ({ ...x, weekly_base: Number(x.weekly_base) })), from) };
}

/** Copie publiée de la semaine (gérant) : sert à montrer les modifications en attente. */
export async function loadPublished(monday: string): Promise<(Shift & { pub_site: number })[]> {
	const { data, error } = await supabase
		.from('published_shifts')
		.select('id, person_id, day, slot, kind, start_time, end_time, site_id, pub_site')
		.gte('day', monday)
		.lte('day', addDays(monday, 6));
	if (error) throw error;
	return (data ?? []) as (Shift & { pub_site: number })[];
}

/** Gérant : refuse les modifications en attente, le planning revient à la version publiée. */
export async function rejectChanges(site: number, monday: string) {
	const { error } = await supabase.rpc('reject_changes', { p_site: site, p_monday: monday });
	if (error) throw error;
}

/** Gérant : montrer ou non le cycle S1 à S4 au personnel pour une semaine et un point de vente. */
export async function setWeekCycle(site: number, monday: string, show: boolean) {
	const { error } = await supabase.rpc('set_week_cycle', { p_site: site, p_monday: monday, p_show: show });
	if (error) throw error;
}
