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
