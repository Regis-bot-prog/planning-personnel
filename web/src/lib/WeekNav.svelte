<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { addDays, weekTitle } from './week.js';

	let { monday }: { monday: string } = $props();

	function go(n: number) {
		const url = new URL(page.url.href);
		url.searchParams.set('semaine', addDays(monday, n * 7));
		goto(url, { reset: false });
	}
</script>

<div class="bar">
	<button onclick={() => go(-1)} aria-label="Semaine précédente">‹</button>
	<h2>{weekTitle(monday)}</h2>
	<button onclick={() => go(1)} aria-label="Semaine suivante">›</button>
</div>
