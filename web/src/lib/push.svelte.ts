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
		this.status = Notification.permission as 'default' | 'granted' | 'denied';
		// Déjà autorisé : on renvoie l'abonnement (il peut avoir changé, ou le compte connecté aussi).
		if (this.status === 'granted') this.subscribe().catch(() => {});
	}

	async subscribe() {
		if (!this.#reg || !VAPID) return;
		this.busy = true;
		this.error = '';
		try {
			const perm = await Notification.requestPermission();
			this.status = perm as 'default' | 'granted' | 'denied';
			if (perm !== 'granted') return;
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
		} catch (e) {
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
