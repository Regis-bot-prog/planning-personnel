<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { auth } from '#lib/auth.svelte.js';
	import { configured } from '#lib/supabase.js';
	import { push } from '#lib/push.svelte.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	auth.start();
	push.start();

	const PUBLIC = ['/connexion'];
	const GERANT_ONLY = ['/equipe'];

	// Redirige vers la connexion si besoin, et protège les écrans du gérant.
	// (L'interface ne fait que suivre : les droits réels sont appliqués par la base.)
	$effect(() => {
		if (!auth.ready) return;
		const path = page.url.pathname;
		if (!auth.session && !PUBLIC.includes(path)) goto('/connexion', { replace: true });
		else if (auth.session && path === '/connexion' && auth.me) goto('/', { replace: true });
		else if (auth.me && auth.me.role !== 'gerant' && GERANT_ONLY.includes(path)) goto('/', { replace: true });
	});

	const links = $derived(
		!auth.me
			? []
			: auth.me.role === 'employe'
				? [{ href: '/semaine', label: 'Mon planning' }]
				: [
						{ href: '/tableau', label: 'Planning' },
						...(auth.me.role === 'gerant' ? [{ href: '/equipe', label: 'Équipe et droits' }] : [])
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
