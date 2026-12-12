import { supabase } from './supabase.js';
import { addDays } from './week.js';
import type { DraftShift, PersonRow, Shift } from './rules.js';

export type WeekStatus = 'brouillon' | 'soumise' | 'publiee';
export interface WeekRow {
	site_id: number;
	monday: string;
	status: WeekStatus;
	submitted_at: string | null;
	published_at: string | null;
}

export interface WeekData {
	shifts: Shift[];
	people: PersonRow[];
	weeks: WeekRow[];
}

/** Charge une semaine. La base ne renvoie que ce que le connecté a le droit de voir. */
export async function loadWeek(monday: string): Promise<WeekData> {
	const [s, p, w] = await Promise.all([
		supabase
			.from('shifts')
			.select('id, person_id, day, slot, kind, start_time, end_time, site_id')
			.gte('day', monday)
			.lte('day', addDays(monday, 6))
			.order('start_time', { ascending: true, nullsFirst: true }),
		supabase.from('people').select('id, full_name, role, home_site, weekly_base, active').order('full_name'),
		supabase.from('weeks').select('site_id, monday, status, submitted_at, published_at').eq('monday', monday)
	]);
	const err = s.error ?? p.error ?? w.error;
	if (err) throw err;
	return {
		shifts: (s.data ?? []) as Shift[],
		people: ((p.data ?? []) as PersonRow[]).map((x) => ({ ...x, weekly_base: Number(x.weekly_base) })),
		weeks: (w.data ?? []) as WeekRow[]
	};
}

/** Enregistre les services d'une journée (seuls ceux que le connecté peut modifier sont remplacés). */
export async function saveDay(person: string, day: string, shifts: DraftShift[]) {
	const { error } = await supabase.rpc('save_day', {
		p_person: person,
		p_day: day,
		p_shifts: shifts.map((s) => (s.kind === 'conge' ? { kind: 'conge' } : { kind: s.kind, start: s.start, end: s.end, site: s.site }))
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
		.subscribe();
	// En revenant sur l'application (téléphone sorti de veille), on recharge aussi.
	const onVisible = () => document.visibilityState === 'visible' && bump();
	document.addEventListener('visibilitychange', onVisible);
	return () => {
		clearTimeout(timer);
		document.removeEventListener('visibilitychange', onVisible);
		supabase.removeChannel(channel);
	};
}

export const STATUS_LABEL: Record<WeekStatus, string> = {
	brouillon: 'Brouillon',
	soumise: 'Soumise au gérant',
	publiee: 'Publiée'
};
