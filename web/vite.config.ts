import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// Application à page unique : tout est servi en statique, les données viennent de Supabase.
			adapter: adapter({ fallback: '200.html' }),
			// Détecte une nouvelle mise en ligne : la navigation suivante recharge la page entière
			// (une appli restée ouverte sur le téléphone ne cherche pas d'anciens fichiers).
			version: { pollInterval: 60_000 }
		})
	],
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
