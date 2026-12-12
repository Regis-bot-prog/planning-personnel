import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import type { Me, Site } from './types';

class AuthState {
	session = $state<Session | null>(null);
	me = $state<Me | null>(null);
	sites = $state<Site[]>([]);
	ready = $state(false);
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

	siteName(id: number | null | undefined) {
		return this.sites.find((s) => s.id === id)?.name ?? '';
	}

	async signOut() {
		await supabase.auth.signOut();
	}
}

export const auth = new AuthState();
