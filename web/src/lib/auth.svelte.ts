import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import type { Me, Site } from './types';

// Copie de secours du jeton de renouvellement dans un cookie de longue durée.
// Certaines « apps » web (Safari : Ajouter au Dock, écran d'accueil) perdent parfois
// le stockage local à la fermeture ; le cookie, lui, est conservé. Au lancement, s'il
// n'y a plus de session, on la reconstitue à partir de ce jeton.
const RT_COOKIE = 'planning_rt';
function saveRefreshToken(token: string | null) {
	if (typeof document === 'undefined') return;
	document.cookie = token
		? `${RT_COOKIE}=${encodeURIComponent(token)}; Max-Age=${400 * 86400}; Path=/; SameSite=Strict; Secure`
		: `${RT_COOKIE}=; Max-Age=0; Path=/; SameSite=Strict; Secure`;
}
function readRefreshToken(): string | null {
	if (typeof document === 'undefined') return null;
	const m = document.cookie.match(new RegExp(`(?:^|; )${RT_COOKIE}=([^;]*)`));
	return m ? decodeURIComponent(m[1]) : null;
}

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
		// Demande au navigateur de ne pas effacer les données de l'application.
		navigator.storage?.persist?.().catch(() => {});
		let { data } = await supabase.auth.getSession();
		if (!data.session) {
			const rt = readRefreshToken();
			if (rt) {
				const r = await supabase.auth.refreshSession({ refresh_token: rt });
				if (r.data.session) data = { session: r.data.session };
				else if (r.error && r.error.name !== 'AuthRetryableFetchError') saveRefreshToken(null);
			}
		}
		if (data.session?.refresh_token) saveRefreshToken(data.session.refresh_token);
		await this.#apply(data.session);
		supabase.auth.onAuthStateChange((event, session) => {
			if (session?.refresh_token) saveRefreshToken(session.refresh_token);
			else if (event === 'SIGNED_OUT') saveRefreshToken(null);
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
			supabase.from('sites').select('id, name, show_cycle').order('id')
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
		// « local » : ne déconnecte que cet appareil (par défaut, Supabase déconnecte tous les appareils).
		await supabase.auth.signOut({ scope: 'local' });
	}
}

export const auth = new AuthState();
