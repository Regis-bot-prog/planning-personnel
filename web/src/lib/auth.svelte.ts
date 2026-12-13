import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import type { Me, Site } from './types';

class AuthState {
	session = $state<Session | null>(null);
	me = $state<Me | null>(null);
	sites = $state<Site[]>([]);
	ready = $state(false);
	/** Aperçu « Voir comme » : la personne regardée, et le profil du gérant à rétablir. */
	viewing = $state<{ id: string; name: string } | null>(null);
	#ownMe: Me | null = null;
	/** Connecté à un compte qui n'a pas (ou plus) de fiche active. */
	noProfile = $state(false);

	#started = false;

	async start() {
		if (this.#started) return;
		this.#started = true;
		const { data } = await supabase.auth.getSession();
		await this.#apply(data.session);
		supabase.auth.onAuthStateChange((_event, session) => {
			// Ne pas appeler Supabase directement dans ce rappel (recommandation de supabase-js).
			setTimeout(() => this.#apply(session), 0);
		});
	}

	async #apply(session: Session | null) {
		const changed = session?.user.id !== this.session?.user.id;
		this.session = session;
		if (!session) {
			this.viewing = null;
			this.me = null;
			this.sites = [];
			this.noProfile = false;
		} else if (changed || !this.me) {
			await this.refresh();
		}
		this.ready = true;
	}

	async refresh() {
		const [{ data: me }, { data: sites }] = await Promise.all([
			supabase.rpc('me').maybeSingle<Me>(),
			supabase.from('sites').select('id, name').order('id')
		]);
		this.me = me ?? null;
		this.sites = (sites as Site[] | null) ?? [];
		this.noProfile = !me;
	}

	/** Le gérant regarde l'application comme une autre personne (lecture seule). */
	async startViewAs(personId: string, monday: string) {
		const { data, error } = await supabase.rpc('view_as', { p_person: personId, p_monday: monday });
		if (error) throw error;
		const me = (data as { me: Me | null }).me;
		if (!me) throw new Error('Aperçu impossible pour cette personne.');
		if (!this.viewing) this.#ownMe = this.me;
		this.viewing = { id: personId, name: me.full_name };
		this.me = { ...me, weekly_base: Number(me.weekly_base), managed_sites: me.managed_sites ?? [], preview: true };
	}

	stopViewAs() {
		if (!this.viewing) return;
		this.me = this.#ownMe;
		this.viewing = null;
	}

	siteName(id: number | null | undefined) {
		return this.sites.find((s) => s.id === id)?.name ?? '';
	}

	async signOut() {
		await supabase.auth.signOut();
	}
}

export const auth = new AuthState();
