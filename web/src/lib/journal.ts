import { supabase } from './supabase.js';
import { addDays } from './week.js';

export interface JournalEntry {
	id: string;
	person_id: string;
	day: string;
	body: string;
	updated_at: string;
}

/** Notes d'une semaine (la base ne renvoie que ce que le connecté peut lire). */
export async function loadJournal(monday: string, person: string): Promise<JournalEntry[]> {
	const { data, error } = await supabase
		.from('journal')
		.select('id, person_id, day, body, updated_at')
		.eq('person_id', person)
		.gte('day', monday)
		.lte('day', addDays(monday, 6))
		.order('day');
	if (error) throw error;
	return (data ?? []) as JournalEntry[];
}

export async function saveJournal(person: string, day: string, body: string) {
	const { error } = await supabase
		.from('journal')
		.upsert({ person_id: person, day, body }, { onConflict: 'person_id,day' });
	if (error) throw error;
}

/** Assistants (pour le gérant). */
export async function listAssistants(): Promise<{ id: string; full_name: string }[]> {
	const { data, error } = await supabase.from('people').select('id, full_name').eq('role', 'assistant').eq('active', true).order('full_name');
	if (error) throw error;
	return data ?? [];
}

// --- Agenda : activités programmées par l'assistant (lues par le gérant).
export interface AgendaItem {
	id: string;
	person_id: string;
	day: string;
	start_time: string | null;
	end_time: string | null;
	title: string;
	done: boolean;
	created_by: string | null;
}

export async function loadAgenda(monday: string, person: string): Promise<AgendaItem[]> {
	const { data, error } = await supabase
		.from('agenda_items')
		.select('id, person_id, day, start_time, end_time, title, done, created_by')
		.eq('person_id', person)
		.gte('day', monday)
		.lte('day', addDays(monday, 6))
		.order('day')
		.order('start_time', { nullsFirst: true })
		.order('created_at');
	if (error) throw error;
	return (data ?? []) as AgendaItem[];
}

export async function saveAgendaItem(item: { id?: string; person_id: string; day: string; start_time: string | null; end_time: string | null; title: string }) {
	const row = { person_id: item.person_id, day: item.day, start_time: item.start_time || null, end_time: item.end_time || null, title: item.title.trim() };
	const { error } = item.id
		? await supabase.from('agenda_items').update(row).eq('id', item.id)
		: await supabase.from('agenda_items').insert(row);
	if (error) throw error;
}

export async function setAgendaDone(id: string, done: boolean) {
	const { error } = await supabase.from('agenda_items').update({ done }).eq('id', id);
	if (error) throw error;
}

export async function deleteAgendaItem(id: string) {
	const { error } = await supabase.from('agenda_items').delete().eq('id', id);
	if (error) throw error;
}
