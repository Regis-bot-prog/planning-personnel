<script lang="ts">
	import { page } from '$app/state';
	import { auth } from '#lib/auth.svelte.js';
	import { loadMine, watchChanges, type WeekRow } from '#lib/planning.js';
	import { formatHours, shiftHours, weekTotals } from '#lib/hours.js';
	import { DAYS, dayMonth, todayParis, weekDays, weekFromParam } from '#lib/week.js';
	import { TYPES, hhmm, isAllDay, type Shift } from '#lib/rules.js';
	import WeekNav from '#lib/WeekNav.svelte';
	import NotifyBanner from '#lib/NotifyBanner.svelte';

	// Vue de l'employé : uniquement son planning, et seulement les semaines publiées
	// (la base ne lui renvoie rien d'autre).
	const monday = $derived(weekFromParam(page.url.searchParams.get('semaine')));
	let data = $state<{ shifts: Shift[]; weeks: WeekRow[]; base?: number } | null>(null);
	let error = $state('');

	async function load(m: string) {
		try {
			const d = await loadMine(m);
			if (m === monday) data = d;
			error = '';
		} catch (e) {
			error = (e as Error).message;
		}
	}
	$effect(() => {
		load(monday);
	});
	$effect(() => watchChanges(() => load(monday)));

	const mine = $derived((data?.shifts ?? []).filter((s) => s.person_id === auth.me?.id));
	const byDay = (day: string) => mine.filter((s) => s.day === day);
	const base = $derived(Number(data?.base ?? auth.me?.weekly_base ?? 0));
	const totals = $derived(weekTotals(mine.map((s) => ({ start: s.start_time, end: s.end_time, site: s.site_id })), base));
	const published = $derived((data?.weeks ?? []).some((w) => w.published_at != null));
	const today = todayParis();

	const time = (s: Shift) => (isAllDay(s.kind) ? 'Toute la journée' : `${hhmm(s.start_time)} – ${hhmm(s.end_time)}`);
</script>

<NotifyBanner />
<WeekNav {monday} cycle={!!auth.sites.find((s) => s.id === auth.me?.home_site)?.show_cycle && !(data?.weeks ?? []).find((w) => w.site_id === auth.me?.home_site)?.hide_cycle} />
{#if error}<p class="err" role="alert">{error}</p>{/if}

{#if data}
	{#if !mine.length && !published}
		<p class="note">Le planning de cette semaine n'est pas encore publié. Vous serez prévenu dès qu'il sera disponible.</p>
	{/if}
	{#each weekDays(monday) as d, i (d)}
		{@const list = byDay(d)}
		<div class="day" class:today={d === today}>
			<div class="dl"><b>{DAYS[i]}</b><span>{dayMonth(d)}</span></div>
			{#if list.length}
				<div class="shs">
					{#each list as s (s.id)}
						<div class="sh t-{s.kind}">
							<b>{TYPES[s.kind].label}</b>
							<span>{time(s)}{s.site_id ? ' · ' + auth.siteName(s.site_id) : ''}{!isAllDay(s.kind) ? ' · ' + formatHours(shiftHours({ start: s.start_time, end: s.end_time, site: s.site_id })) : ''}</span>
						</div>
					{/each}
					{#if list.length === 2 && list[0].end_time && list[1].start_time}
						<div class="gap">Coupure de {hhmm(list[0].end_time)} à {hhmm(list[1].start_time)}</div>
					{/if}
				</div>
			{:else if mine.length || published}
				<div class="off">Repos</div>
			{/if}
		</div>
	{/each}
	<p class="tot">
		Total de la semaine : <b>{formatHours(totals.all)}</b>{#if auth.me?.role !== 'gerant'}{' '}sur une base de {formatHours(base)}{/if}
		{#if auth.me?.role !== 'gerant' && totals.overtime > 0}· <b class="ot">{formatHours(totals.overtime)} d'heures supplémentaires</b>{/if}
	</p>
{:else if !error}
	<p class="note">Chargement…</p>
{/if}
