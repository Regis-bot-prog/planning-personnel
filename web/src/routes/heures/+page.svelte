<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { auth } from '#lib/auth.svelte.js';
	import { loadRange, watchChanges } from '#lib/planning.js';
	import { formatHours } from '#lib/hours.js';
	import { monthLabel, monthOvertime, monthWeeks, shiftMonth, type OvertimeRow } from '#lib/overtime.js';
	import { addDays, dayMonth, todayParis } from '#lib/week.js';
	import { attachedTo, type PersonRow, type Shift } from '#lib/rules.js';
	import { frenchError } from '#lib/supabase.js';
	import { shareOrDownload, tablePdf } from '#lib/pdf.js';

	// Heures supplémentaires du mois, réservé au gérant.
	const thisMonth = todayParis().slice(0, 7);
	const month = $derived.by(() => {
		const m = page.url.searchParams.get('mois');
		return m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : thisMonth;
	});
	const mondays = $derived(monthWeeks(month));

	let data = $state<{ shifts: Shift[]; people: PersonRow[] } | null>(null);
	let error = $state('');
	let pdfBusy = $state(false);
	let info = $state('');

	async function load(m = month) {
		try {
			const w = monthWeeks(m);
			const d = await loadRange(w[0], addDays(w[w.length - 1], 6));
			if (m === month) data = d;
			error = '';
		} catch (e) {
			error = frenchError((e as Error).message);
		}
	}
	$effect(() => {
		load(month);
	});
	$effect(() => watchChanges(() => load()));

	let site = $state<number | null>(null);
	const all = $derived(data ? monthOvertime(mondays, data.people, data.shifts) : []);
	const rows = $derived(site == null ? all : all.filter((r) => attachedTo(r.person, site)));
	const weekSum = (i: number) => rows.reduce((t, r) => t + r.weeks[i], 0);
	const grand = $derived(rows.reduce((t, r) => t + r.total, 0));

	const sitesOf = (p: PersonRow) => [p.home_site, p.second_site].filter((x) => x != null).map((x) => auth.siteName(x!)).join(' + ');
	const weekHead = (m: string) => `${dayMonth(m)} au ${dayMonth(addDays(m, 6))}`;
	const cell = (r: OvertimeRow, i: number) => (r.weeks[i] > 0 ? '+' + formatHours(r.weeks[i]) : '–');
	const go = (n: number) => goto(`?mois=${shiftMonth(month, n)}`);

	async function printOrPdf() {
		pdfBusy = true;
		info = '';
		try {
			const blob = await tablePdf(
				`Heures supplémentaires · ${monthLabel(month)}`,
				`${site != null ? auth.siteName(site) : 'Tous les points de vente'} · d'après le planning, semaines du lundi au dimanche`,
				['Employé', ...mondays.map(weekHead), 'Total du mois'],
				rows.map((r) => [`${r.person.full_name}\n${sitesOf(r.person)} · base ${formatHours(r.person.weekly_base)}`, ...mondays.map((_, i) => cell(r, i)), formatHours(r.total)]),
				['Total', ...mondays.map((_, i) => formatHours(weekSum(i))), formatHours(grand)]
			);
			const saved = await shareOrDownload(blob, `heures-sup-${month}.pdf`);
			if (saved) info = 'PDF téléchargé : ouvrez-le (dossier Téléchargements) pour l\'imprimer.';
		} catch (e) {
			error = frenchError((e as Error).message);
		} finally {
			pdfBusy = false;
		}
	}
</script>

<svelte:head><title>Heures supplémentaires · {monthLabel(month)}</title></svelte:head>

<div class="bar noprint">
	<button aria-label="Mois précédent" onclick={() => go(-1)}>‹</button>
	<h2 style="margin:0">{monthLabel(month)}</h2>
	<button aria-label="Mois suivant" onclick={() => go(1)}>›</button>
	{#if month !== thisMonth}<button onclick={() => goto('?')}>Ce mois-ci</button>{/if}
	<button style="margin-left:auto" disabled={pdfBusy || !data} onclick={printOrPdf}>{pdfBusy ? 'Préparation du PDF…' : 'Imprimer / PDF'}</button>
</div>
<h2 class="onlyprint">Heures supplémentaires · {monthLabel(month)}{site != null ? ' · ' + auth.siteName(site) : ''}</h2>

<div class="tabs noprint" role="tablist">
	<button role="tab" aria-selected={site == null} onclick={() => (site = null)}>Toute l'équipe</button>
	{#each auth.sites as s (s.id)}
		<button role="tab" aria-selected={site === s.id} onclick={() => (site = s.id)}>{s.name}</button>
	{/each}
</div>

<p class="note">
	Heures sup. = heures prévues au planning au-delà de la base hebdomadaire, semaine par semaine.
	Une semaine compte dans le mois où elle se termine (son dimanche).
</p>

{#if error}<p class="err" role="alert">{error}</p>{/if}
{#if info}<p class="ok" role="status">{info}</p>{/if}

{#if data}
	{#if rows.length === 0}
		<p class="note">Personne à afficher.</p>
	{:else}
		<div class="grid">
			<table class="otable">
				<thead>
					<tr>
						<th>Employé</th>
						{#each mondays as m (m)}<th>Sem. {weekHead(m)}</th>{/each}
						<th>Total du mois</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as r (r.person.id)}
						<tr>
							<td>
								<b>{r.person.full_name}</b><br />
								<small>{sitesOf(r.person)} · base {formatHours(r.person.weekly_base)}</small>
							</td>
							{#each mondays as m, i (m)}
								<td title="{formatHours(r.worked[i])} travaillées">
									{#if r.weeks[i] > 0}<b class="ot">{cell(r, i)}</b>{:else}<span style="color:var(--mute)">–</span>{/if}
									{#if r.worked[i] > 0}<br /><small style="color:var(--mute)">{formatHours(r.worked[i])} prévues</small>{/if}
								</td>
							{/each}
							<td><b class:ot={r.total > 0}>{formatHours(r.total)}</b></td>
						</tr>
					{/each}
				</tbody>
				<tfoot>
					<tr>
						<th>Total</th>
						{#each mondays as m, i (m)}<th>{formatHours(weekSum(i))}</th>{/each}
						<th>{formatHours(grand)}</th>
					</tr>
				</tfoot>
			</table>
		</div>
	{/if}
{:else if !error}
	<p class="note">Chargement…</p>
{/if}
