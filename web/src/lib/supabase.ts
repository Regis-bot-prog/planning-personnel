import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const configured = Boolean(url && key);

// La session est gardée sur l'appareil et renouvelée automatiquement :
// l'employé reste connecté sans redemander de lien chaque semaine.
export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing', {
	auth: {
		persistSession: true,
		autoRefreshToken: true,
		detectSessionInUrl: true,
		// Flux « implicit » : le lien reçu par e-mail fonctionne même s'il est ouvert
		// dans un autre navigateur que celui qui l'a demandé (cas des invitations).
		flowType: 'implicit'
	}
});

/** Message d'erreur lisible en français pour les erreurs les plus courantes. */
export function frenchError(message: string | undefined): string {
	if (!message) return 'Une erreur est survenue.';
	const m = message.toLowerCase();
	if (m.includes('expired') || m.includes('invalid')) return 'Code incorrect ou expiré. Demandez un nouveau code.';
	if (m.includes('signups not allowed') || m.includes('user not found'))
		return "Aucun compte n'existe pour cette adresse. Demandez une invitation à votre gérant.";
	if (m.includes('rate limit') || m.includes('security purposes'))
		return 'Trop de demandes. Patientez une minute avant de réessayer.';
	return message;
}
