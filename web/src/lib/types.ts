export type Role = 'employe' | 'responsable' | 'assistant' | 'gerant';
export type Level = 'lecture' | 'modification';

export interface Me {
	id: string;
	full_name: string;
	role: Role;
	home_site: number | null;
	weekly_base: number;
	manager_level: Level | null;
	email: string | null;
	phone: string | null;
	/** Établissements attribués (assistant de direction). */
	managed_sites: number[];
	/** Aperçu « Voir comme » du gérant : lecture seule. */
	preview?: boolean;
}

export interface Person {
	id: string;
	auth_user_id: string | null;
	full_name: string;
	email: string | null;
	phone: string | null;
	sms_consent_at: string | null;
	role: Role;
	home_site: number | null;
	second_site: number | null;
	managed_sites: number[];
	weekly_base: number;
	cp_days?: number | null;
	end_date?: string | null;
	prev_home_site?: number | null;
	prev_second_site?: number | null;
	site_from?: string | null;
	manager_level: Level | null;
	active: boolean;
}

export interface Site {
	id: number;
	name: string;
	/** Afficher le cycle S1 à S4 sur le planning de ce point de vente. */
	show_cycle: boolean;
}

export const ROLE_LABEL: Record<Role, string> = {
	employe: 'Employé',
	responsable: "Responsable d'équipe",
	assistant: 'Assistant de direction',
	gerant: 'Gérant'
};
