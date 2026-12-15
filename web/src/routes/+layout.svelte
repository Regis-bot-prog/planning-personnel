<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { goto } from '$app/navigation';
	import { page, updated } from '$app/state';
	import { auth } from '#lib/auth.svelte.js';
	import { configured, supabase } from '#lib/supabase.js';
	import { push } from '#lib/push.svelte.js';
	import type { LayoutProps } from './$types';
	import { ROLE_LABEL } from '#lib/types.js';

	let { children }: LayoutProps = $props();

	auth.start();
	push.start();

	// Nouvelle version en ligne : une application restée ouverte en arrière-plan (téléphone)
	// se recharge en revenant au premier plan, avant qu'on ait commencé à y taper quoi que ce soit.
	$effect(() => {
		const onVis = async () => {
			if (document.visibilityState === 'hidden') {
				if (updated.current) location.reload();
			} else if (updated.current || (await updated.check().catch(() => false))) {
				location.reload();
			}
		};
		document.addEventListener('visibilitychange', onVis);
		return () => document.removeEventListener('visibilitychange', onVis);
	});
	// Application restée au premier plan (ordinateur) : rechargement dès qu'aucune fenêtre
	// de saisie n'est ouverte, pour ne jamais rester sur une ancienne version.
	$effect(() => {
		if (!updated.current) return;
		const tryReload = () => {
			const busy = document.querySelector('dialog[open]') || document.activeElement?.matches('input, textarea, select');
			if (!busy) location.reload();
		};
		tryReload();
		const t = setInterval(tryReload, 5000);
		return () => clearInterval(t);
	});

	// Dernière activité, visible du gérant dans « Équipe et droits » (au plus toutes les 5 minutes).
	let lastTouch = 0;
	const touch = () => {
		if (!auth.me || auth.viewing || document.visibilityState !== 'visible' || Date.now() - lastTouch < 5 * 60_000) return;
		lastTouch = Date.now();
		supabase.rpc('touch_seen').then(() => {}, () => {});
		push.refresh();
	};
	$effect(() => {
		if (auth.me) touch();
	});
	$effect(() => {
		document.addEventListener('visibilitychange', touch);
		window.addEventListener('focus', touch);
		return () => {
			document.removeEventListener('visibilitychange', touch);
			window.removeEventListener('focus', touch);
		};
	});

	const PUBLIC = ['/connexion'];
	// Écrans réservés : rôle(s) autorisé(s).
	const RESERVED: Record<string, string[]> = { '/equipe': ['gerant', 'assistant'], '/journal': ['gerant', 'assistant'], '/heures': ['gerant'] };

	// Redirige vers la connexion si besoin, et protège les écrans du gérant.
	// (L'interface ne fait que suivre : les droits réels sont appliqués par la base.)
	$effect(() => {
		if (!auth.ready) return;
		const path = page.url.pathname;
		if (!auth.session && !PUBLIC.includes(path)) goto('/connexion', { replace: true });
		else if (auth.session && path === '/connexion' && auth.me) goto('/', { replace: true });
		else if (auth.me && RESERVED[path] && !RESERVED[path].includes(auth.me.role)) goto('/', { replace: true });
	});

	const links = $derived(
		!auth.me
			? []
			: auth.me.role === 'employe'
				? [{ href: '/semaine', label: 'Mon planning' }, { href: '/conges', label: 'Congés' }]
				: [
						{ href: '/tableau', label: 'Planning' },
						{ href: '/conges', label: 'Congés' },
						...(auth.me.role === 'gerant' || auth.me.role === 'assistant'
							? [{ href: '/equipe', label: 'Équipe et droits' }, { href: '/journal', label: 'Journal de bord' }]
							: []),
						...(auth.me.role === 'gerant' && !auth.me.preview ? [{ href: '/heures', label: 'Heures sup.' }] : [])
					]
	);
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<header class="top">
	<h1>Planning</h1>
	{#if auth.me}
		<nav aria-label="Navigation principale">
			{#each links as l (l.href)}
				<a href={l.href} aria-current={page.url.pathname === l.href ? 'page' : undefined}>{l.label}</a>
			{/each}
			<button class="link" onclick={() => (push.clearCache(), auth.signOut())}>Se déconnecter</button>
		</nav>
	{/if}
</header>

{#if auth.viewing && auth.me}
	<div class="preview noprint" role="status">
		<span>Aperçu : vous voyez l'application comme <b>{auth.me.full_name}</b> ({ROLE_LABEL[auth.me.role]}). Rien ne peut être modifié.</span>
		<button onclick={() => (auth.stopViewAs(), goto('/equipe'))}>Revenir à mon compte</button>
	</div>
{/if}

<main>
	{#if !configured}
		<div class="card narrow">
			<p class="err">Application non configurée : renseignez VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY.</p>
		</div>
	{:else if !auth.ready}
		<p class="note">Chargement…</p>
	{:else if auth.session && auth.noProfile}
		<div class="card narrow">
			<p>Votre compte n'est pas (ou plus) actif. Contactez votre gérant.</p>
			<button onclick={() => auth.signOut()}>Se déconnecter</button>
		</div>
	{:else}
		{@render children()}
	{/if}
</main>
