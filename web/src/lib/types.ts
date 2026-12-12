export type Role = 'employe' | 'responsable' | 'gerant';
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
	weekly_base: number;
	manager_level: Level | null;
	active: boolean;
}

export interface Site {
	id: number;
	name: string;
}

export const ROLE_LABEL: Record<Role, string> = {
	employe: 'Employé',
	responsable: 'Responsable',
	gerant: 'Gérant'
};
