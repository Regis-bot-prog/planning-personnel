import { supabase } from './supabase.js';

export type LeaveStatus = 'en_attente' | 'acceptee' | 'refusee' | 'annulee';

export interface Leave {
	id: string;
	person_id: string;
	full_name: string;
	start_day: string;
	end_day: string;
	comment: string | null;
	late: boolean;
	status: LeaveStatus;
	colleague_name: string | null;
	decided_by_name: string | null;
	decided_at: string | null;
	decision_note: string | null;
	created_at: string;
	mine: boolean;
	can_decide: boolean;
	published: boolean;
}

export const LEAVE_STATUS: Record<LeaveStatus, string> = {
	en_attente: 'En attente',
	acceptee: 'Acceptée',
	refusee: 'Refusée',
	annulee: 'Annulée'
};

/** Délai minimum avant le premier jour demandé. */
export const NOTICE_DAYS = 15;

export async function listLeaves(): Promise<Leave[]> {
	const { data, error } = await supabase.rpc('list_leaves');
	if (error) throw error;
	return (data ?? []) as Leave[];
}

export async function requestLeave(start: string, end: string, comment: string, colleague: string | null) {
	const { error } = await supabase.rpc('request_leave', { p_start: start, p_end: end, p_comment: comment, p_colleague: colleague });
	if (error) throw error;
}

export async function cancelLeave(id: string) {
	const { error } = await supabase.rpc('cancel_leave', { p_id: id });
	if (error) throw error;
}

export async function decideLeave(id: string, accept: boolean, note: string) {
	const { error } = await supabase.rpc('decide_leave', { p_id: id, p_accept: accept, p_note: note });
	if (error) throw error;
}

/** Recharge quand une demande change (direct), en revenant sur l'appli et toutes les 30 s. */
export function watchLeaves(onChange: () => void): () => void {
	const channel = supabase
		.channel('conges')
		.on('postgres_changes', { event: '*', schema: 'public', table: 'leave_requests' }, onChange)
		.subscribe();
	const onVisible = () => document.visibilityState === 'visible' && onChange();
	document.addEventListener('visibilitychange', onVisible);
	const poll = setInterval(onVisible, 30_000);
	return () => {
		clearInterval(poll);
		document.removeEventListener('visibilitychange', onVisible);
		supabase.removeChannel(channel);
	};
}

/** Collègues des mêmes points de vente (pour une demande hors délai). */
export async function listColleagues(): Promise<{ id: string; full_name: string }[]> {
	const { data, error } = await supabase.rpc('list_colleagues');
	if (error) throw error;
	return data ?? [];
}
