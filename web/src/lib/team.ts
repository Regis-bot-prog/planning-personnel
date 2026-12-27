import { auth } from './auth.svelte.js';
import { supabase } from './supabase';
import type { Person } from './types';

/** Appelle la fonction serveur « equipe » (actions réservées au gérant). */
export async function teamAction(action: 'inviter' | 'retirer' | 'reactiver', person_id: string) {
	const { data, error } = await supabase.functions.invoke('equipe', { body: { action, person_id } });
	if (error) {
		// Le message d'erreur précis renvoyé par la fonction est dans la réponse.
		let msg = error.message;
		try {
			const body = await (error as { context?: Response }).context?.json();
			if (body?.erreur) msg = body.erreur;
		} catch {
			/* garder le message d'origine */
		}
		throw new Error(msg);
	}
	return data as { ok: true; canal?: 'email' | 'sms' };
}

export async function listPeople(): Promise<Person[]> {
	if (auth.viewing) {
		// Aperçu d'un assistant : sa liste, calculée sous son identité.
		const { data, error } = await supabase.rpc('view_as', { p_person: auth.viewing.id, p_monday: '2000-01-03' });
		if (error) throw error;
		return ((data as { team: Person[] | null }).team ?? []) as Person[];
	}
	const { data, error } = await supabase.rpc('admin_people');
	if (error) throw error;
	return data as Person[];
}

export type PersonInput = Pick<
	Person,
	'full_name' | 'email' | 'phone' | 'sms_consent_at' | 'role' | 'home_site' | 'second_site' | 'managed_sites' | 'weekly_base' | 'cp_days' | 'end_date' | 'manager_level'
>;

export async function savePerson(id: string | null, input: PersonInput) {
	const row = {
		...input,
		manager_level: input.role === 'responsable' ? (input.manager_level ?? 'lecture') : null,
		managed_sites: input.role === 'assistant' ? input.managed_sites : []
	};
	const q = id
		? supabase.from('people').update(row).eq('id', id).select('id')
		: supabase.from('people').insert(row).select('id');
	const { data, error } = await q;
	if (error) throw error;
	if (!data?.length) throw new Error('Enregistrement refusé.');
	return data[0].id as string;
}

/** Nouvelle base hebdomadaire à partir d'une semaine (les semaines d'avant gardent l'ancienne). */
export async function changeBase(id: string, base: number, from: string) {
	const { error } = await supabase.rpc('change_weekly_base', { p_person: id, p_base: base, p_from: from });
	if (error) throw error;
}

/** Nouveau point de vente à partir d'une semaine (les semaines d'avant restent à l'ancien). */
export async function changeSite(id: string, site: number, second: number | null, from: string) {
	const { error } = await supabase.rpc('change_home_site', { p_person: id, p_site: site, p_second: second, p_from: from });
	if (error) throw error;
}

export async function renameSite(id: number, name: string) {
	const { error } = await supabase.from('sites').update({ name }).eq('id', id);
	if (error) throw error;
}

export async function setSiteCycle(id: number, show_cycle: boolean) {
	const { error } = await supabase.from('sites').update({ show_cycle }).eq('id', id);
	if (error) throw error;
}

export type TeamStatus = { person_id: string; last_sign_in_at: string | null; alerts: boolean };

/** Suivi des invitations : dernière connexion et alertes activées (gérant et assistant). */
export async function teamStatus(): Promise<Map<string, TeamStatus>> {
	const { data, error } = await supabase.rpc('team_status');
	if (error) throw error;
	return new Map((data as TeamStatus[]).map((s) => [s.person_id, s]));
}
