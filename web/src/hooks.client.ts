import type { HandleClientError } from '@sveltejs/kit/hooks';

// Après une mise en ligne, une appli restée ouverte peut réclamer des fichiers qui
// n'existent plus : on recharge alors la page une fois au lieu d'afficher « 500 ».
const RELOAD_KEY = 'planning-reloaded-at';
function reloadOnce(): boolean {
	const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
	if (Date.now() - last < 30_000) return false;
	sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
	location.reload();
	return true;
}
const isChunkError = (m: string) =>
	/dynamically imported module|Importing a module script failed|module script|Failed to fetch|Load failed|text\/html/i.test(m);

if (typeof window !== 'undefined') {
	window.addEventListener('vite:preloadError', (e) => {
		if (reloadOnce()) e.preventDefault();
	});
}

export const handleError: HandleClientError = ({ error }) => {
	const message = error instanceof Error ? error.message : String(error);
	if (isChunkError(message)) reloadOnce();
	console.error(error);
	return { message: `Une erreur est survenue (${message}). Rechargez la page.` };
};
