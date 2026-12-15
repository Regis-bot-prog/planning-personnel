// Service worker : ouverture rapide et consultation hors ligne de la dernière semaine vue,
// réception des notifications.
const VERSION = 'v1';
const SHELL = `planning-shell-${VERSION}`;
const DATA = `planning-data-${VERSION}`;

self.addEventListener('install', (e) => {
	e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/200.html', '/manifest.webmanifest', '/icon-192.png'])));
	self.skipWaiting();
});

self.addEventListener('activate', (e) => {
	e.waitUntil(
		caches.keys().then((keys) => Promise.all(keys.filter((k) => ![SHELL, DATA].includes(k)).map((k) => caches.delete(k))))
	);
	self.clients.claim();
});

self.addEventListener('message', (e) => {
	// À la déconnexion, on efface les données gardées sur l'appareil.
	if (e.data === 'clear-data') caches.delete(DATA);
});

self.addEventListener('fetch', (e) => {
	const req = e.request;
	if (req.method !== 'GET') return;
	const url = new URL(req.url);

	// Pages de l'application : réseau d'abord, sinon la page gardée en cache.
	if (req.mode === 'navigate' && url.origin === location.origin) {
		e.respondWith(fetch(req).catch(() => caches.match('/200.html')));
		return;
	}
	// Fichiers versionnés de l'application : cache d'abord.
	if (url.origin === location.origin && url.pathname.startsWith('/_app/immutable/')) {
		e.respondWith(
			caches.match(req).then(
				(hit) => hit || fetch(req).then((res) => {
					const copy = res.clone();
					caches.open(SHELL).then((c) => c.put(req, copy));
					return res;
				})
			)
		);
		return;
	}
	// Lectures du planning (Supabase) : réseau d'abord, dernière réponse en secours hors ligne.
	if (url.pathname.startsWith('/rest/v1/') && !url.pathname.includes('/rpc/')) {
		e.respondWith(
			fetch(req)
				.then((res) => {
					if (res.ok) {
						const copy = res.clone();
						caches.open(DATA).then((c) => c.put(req, copy));
					}
					return res;
				})
				.catch(() => caches.open(DATA).then((c) => c.match(req)).then((hit) => hit || Response.error()))
		);
	}
});

self.addEventListener('push', (e) => {
	let msg = { title: 'Planning', body: '', url: '/' };
	try {
		msg = { ...msg, ...e.data.json() };
	} catch {
		/* message vide */
	}
	e.waitUntil(
		self.registration.showNotification(msg.title, {
			body: msg.body,
			icon: '/icon-192.png',
			badge: '/icon-192.png',
			data: { url: msg.url },
			// Une étiquette différente à chaque avis : sinon le nouvel avis remplace l'ancien
			// encore affiché, sans bannière ni son.
			tag: 'planning-' + Date.now()
		})
	);
});

self.addEventListener('notificationclick', (e) => {
	e.notification.close();
	const target = e.notification.data?.url || '/';
	e.waitUntil(
		self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
			for (const c of list) {
				if ('focus' in c) {
					c.navigate(target);
					return c.focus();
				}
			}
			return self.clients.openWindow(target);
		})
	);
});
