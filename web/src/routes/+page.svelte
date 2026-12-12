<script lang="ts">
	import { goto } from '$app/navigation';
	import { auth } from '#lib/auth.svelte.js';

	// Page d'accueil : chacun arrive directement sur son écran.
	$effect(() => {
		if (auth.me) goto(auth.me.role === 'employe' ? '/semaine' : '/tableau', { replaceState: true });
	});
</script>

<p class="note">Chargement…</p>
