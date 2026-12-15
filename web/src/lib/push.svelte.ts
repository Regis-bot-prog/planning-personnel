import { supabase } from './supabase.js';

const VAPID = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;

export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isAndroid = () => /android/i.test(navigator.userAgent);
export const isStandalone = () =>
	matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function urlBase64ToUint8Array(base64: string) {
	const padding = '='.repeat((4 - (base64.length % 4)) % 4);
	const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
	return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

class PushState {
	/** 'unsupported' | 'ios-install' (iPhone hors écran d'accueil) | 'android-browser' (navigateur intégré, ex. Gmail) | 'default' | 'granted' | 'denied' */
	status = $state<'unsupported' | 'ios-install' | 'android-browser' | 'default' | 'granted' | 'denied'>('unsupported');
	busy = $state(false);
	error = $state('');
	#reg: ServiceWorkerRegistration | null = null;

	async start() {
		if (!('serviceWorker' in navigator)) {
			if (isAndroid() && VAPID) this.status = 'android-browser';
			return;
		}
		try {
			this.#reg = await navigator.serviceWorker.register('/sw.js');
		} catch {
			return;
		}
		if (!('PushManager' in window) || !('Notification' in window) || !VAPID) {
			this.status = isIos() && !isStandalone() ? 'ios-install' : isAndroid() && VAPID ? 'android-browser' : 'unsupported';
			return;
		}
		this.status = await this.#permission();
		// Déjà autorisé : on renvoie l'abonnement (il peut avoir changé, ou le compte connecté aussi).
		if (this.status === 'granted') this.subscribe().catch(() => {});
	}

	/**
	 * Sans rien demander : renvoie l'abonnement de l'appareil au serveur. Appelé quand
	 * l'application revient au premier plan, car l'iPhone et le Mac changent parfois
	 * d'abonnement sans relancer l'application (l'ancien ne reçoit alors plus rien).
	 */
	async refresh() {
		if (!this.#reg || !VAPID || this.status !== 'granted' || this.busy) return;
		try {
			const sub =
				(await this.#reg.pushManager.getSubscription()) ??
				(await this.#reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID) }));
			const json = sub.toJSON();
			await supabase.rpc('save_push_subscription', { p_endpoint: json.endpoint, p_p256dh: json.keys?.p256dh, p_auth: json.keys?.auth });
		} catch {
			/* sans gravité : on réessaiera au prochain retour */
		}
	}

	// Sur iPhone, Notification.permission peut dire « bloqué » alors que les notifications
	// sont autorisées dans Réglages : on croit d'abord l'abonnement existant, puis le
	// gestionnaire d'envoi, et seulement en dernier Notification.permission.
	async #permission(): Promise<'default' | 'granted' | 'denied'> {
		try {
			if (await this.#reg?.pushManager.getSubscription()) return 'granted';
		} catch {
			/* on continue */
		}
		try {
			const st = await this.#reg?.pushManager.permissionState({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID!) });
			if (st === 'granted') return 'granted';
			if (st === 'prompt') return 'default';
		} catch {
			/* on continue */
		}
		const p = Notification.permission;
		// iPhone : un « bloqué » non confirmé laisse quand même essayer le bouton.
		return p === 'denied' && isIos() ? 'default' : (p as 'default' | 'granted' | 'denied');
	}

	async subscribe() {
		if (!this.#reg || !VAPID) return;
		this.busy = true;
		this.error = '';
		try {
			const perm = await Notification.requestPermission();
			this.status = perm as 'default' | 'granted' | 'denied';
			// iPhone : la réponse peut être fausse ; on tente l'abonnement quand même.
			if (perm !== 'granted' && !isIos()) return;
			const sub =
				(await this.#reg.pushManager.getSubscription()) ??
				(await this.#reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID) }));
			const json = sub.toJSON();
			const { error } = await supabase.rpc('save_push_subscription', {
				p_endpoint: json.endpoint,
				p_p256dh: json.keys?.p256dh,
				p_auth: json.keys?.auth
			});
			if (error) throw error;
			this.status = 'granted';
		} catch (e) {
			if (this.status === 'denied') return; // vraiment refusé : le bandeau l'explique déjà
			this.error = "Impossible d'activer les notifications sur cet appareil.";
			console.error(e);
		} finally {
			this.busy = false;
		}
	}

	/** À la déconnexion : efface les données du planning gardées sur l'appareil. */
	clearCache() {
		navigator.serviceWorker?.controller?.postMessage('clear-data');
	}
}

export const push = new PushState();
