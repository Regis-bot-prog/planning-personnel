<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { auth } from '#lib/auth.svelte.js';
	import { loadRange, watchChanges } from '#lib/planning.js';
	import { formatHours } from '#lib/hours.js';
	import { DAY_KINDS, countText, dateText, monthColumns, rowSegs, weekSegs, monthLabel, monthRecap, shiftMonth, type DayKind, type RecapRow, type RecapWeek } from '#lib/overtime.js';
	import { addDays, dayMonth, todayParis } from '#lib/week.js';
	import { attachedTo, baseAt, homeAt, type PersonRow, type Shift } from '#lib/rules.js';
	import { frenchError } from '#lib/supabase.js';
	import { shareOrDownload, tablePdf } from '#lib/pdf.js';

	// Récap du mois pour la paie (heures sup., congés, absences, maladie), réservé au gérant.
	const thisMonth = todayParis().slice(0, 7);
	const month = $derived.by(() => {
		const m = page.url.searchParams.get('mois');
		return m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : thisMonth;
	});
	const mondays = $derived(monthColumns(month));
	const nextMonthName = $derived(monthLabel(shiftMonth(month, 1)).split(' ')[0].toLowerCase());

	let data = $state<{ shifts: Shift[]; people: PersonRow[] } | null>(null);
	let error = $state('');
	let pdfBusy = $state(false);
	let info = $state('');

	async function load(m = month) {
		try {
			const w = monthColumns(m);
			const d = await loadRange(w[0], addDays(w[w.length - 1], 6));
			if (m === month) data = d;
			error = '';
		} catch (e) {
			error = frenchError((e as Error).message);
		}
	}
	$effect(() => {
		load(month);
		weekPick = {};
	});
	$effect(() => watchChanges(() => load()));

	let site = $state<number | null>(null);
	// Base du mois ; si elle a changé en cours de mois : « base 24 h → 30 h ».
	const baseText = (r: RecapRow) => {
		const list = [...new Set(r.weeks.filter((w) => w.counted).map((w) => baseAt(r.person, w.monday)))];
		if (!list.length) list.push(baseAt(r.person, r.weeks[0]?.monday ?? ''));
		return 'base ' + list.map((b) => formatHours(b)).join(' → ');
	};
	const all = $derived(data ? monthRecap(month, data.people, data.shifts) : []);
	// Point de vente du mois (changement daté pris en compte) ; plus personne après sa fin de contrat.
	const rows = $derived(
		(site == null ? all : all.filter((r) => r.weeks.some((w) => w.counted && homeAt(r.person, w.monday) === site) || (r.person.second_site != null && r.person.second_site === site)))
			.filter((r) => !r.person.end_date || r.person.end_date >= `${month}-01` || r.weeks.some((w) => w.worked > 0))
	);
	const weekSum = (i: number) => rows.reduce((t, r) => t + (r.weeks[i]?.counted ? r.weeks[i].overtime : 0), 0);
	const grand = $derived(rows.reduce((t, r) => t + r.overtime, 0));
	const countOf = (r: { days: Record<DayKind, string[]>; congeCount: number }, k: DayKind) => (k === 'conge' ? r.congeCount : r.days[k].length);
	const daySum = (k: DayKind) => rows.reduce((t, r) => t + countOf(r, k), 0);
	const jours = (n: number) => `${String(n).replace('.', ',')} j`;
	const weekDaysText = (w: RecapWeek, k: DayKind) =>
		`${KIND_SHORT[k]} ${dateText(weekSegs(w, k))}` +
		(k === 'conge' && w.fullWeek ? (w.congeCount ? ` (${countText(w.congeCount)})` : `, compté en ${nextMonthName}`) : '') +
		(k !== 'conge' && w.hours[k] > 0 ? ` (−${formatHours(w.hours[k])})` : '');
	const hoursOf = (r: { hours: RecapRow['hours'] }, k: DayKind) => (k === 'conge' ? 0 : r.hours[k]);
	const hoursText = (r: { hours: RecapRow['hours'] }, k: DayKind) => (k === 'conge' ? '' : ` −${formatHours(hoursOf(r, k))}`);
	const rowText = (r: RecapRow, k: DayKind) => `${countText(countOf(r, k))}${hoursText(r, k)} ${dateText(rowSegs(r, k))}`;
	const hourSum = (k: DayKind) => rows.reduce((t, r) => t + hoursOf(r, k), 0);
	const footText = (k: DayKind) => countText(daySum(k)) + (k === 'conge' || !hourSum(k) ? '' : ` −${formatHours(Math.round(hourSum(k) * 100) / 100)}`);

	const KIND_LABEL: Record<DayKind, string> = { conge: 'Congés', absence: 'Absences', maladie: 'Maladie' };
	const KIND_SHORT: Record<DayKind, string> = { conge: 'CP', absence: 'Absence', maladie: 'Maladie' };

	// Colonnes à imprimer (retenues sur cet appareil), pour ne pas renvoyer deux fois la même chose au comptable.
	type Col = 'weeks' | 'overtime' | DayKind | 'total';
	const COLS: { key: Col; label: string }[] = [
		{ key: 'weeks', label: 'Détail par semaine' },
		{ key: 'overtime', label: 'Heures sup. du mois' },
		{ key: 'conge', label: 'Congés' },
		{ key: 'absence', label: 'Absences' },
		{ key: 'maladie', label: 'Maladie' },
		{ key: 'total', label: 'Ligne Total' }
	];
	const COLS_KEY = 'recap-colonnes';
	let printCols = $state<Col[]>(COLS.map((c) => c.key).filter((k) => k !== 'total')); // la ligne Total ne part pas au comptable par défaut
	try {
		const saved = JSON.parse(localStorage.getItem(COLS_KEY) ?? 'null');
		if (Array.isArray(saved)) printCols = COLS.map((c) => c.key).filter((k) => saved.includes(k));
	} catch {
		/* réglage par défaut */
	}
	// Semaines à imprimer : par défaut, celles qui se terminent dans le mois (la dernière, à cheval,
	// sera envoyée avec le mois suivant). Choix propre à chaque mois, non retenu.
	let weekPick = $state<Record<string, boolean>>({});
	const weekOn = (m: string) => weekPick[m] ?? addDays(m, 6).slice(0, 7) === month;
	function toggleCol(k: Col, on: boolean) {
		printCols = COLS.map((c) => c.key).filter((x) => (x === k ? on : printCols.includes(x)));
		localStorage.setItem(COLS_KEY, JSON.stringify(printCols));
	}

	const sitesOf = (p: PersonRow) => [p.home_site, p.second_site].filter((x) => x != null).map((x) => auth.siteName(x!)).join(' + ');
	const weekHead = (m: string) => `${dayMonth(m)} au ${dayMonth(addDays(m, 6))}`;
	const otText = (w: RecapWeek) => (w.overtime > 0 ? '+' + formatHours(w.overtime) + (w.counted ? '' : ` (payé en ${nextMonthName})`) : '–');
	const go = (n: number) => goto(`?mois=${shiftMonth(month, n)}`);

	function pdfWeek(w: RecapWeek) {
		const lines = [otText(w)];
		for (const k of DAY_KINDS) if (w.days[k].length) lines.push(weekDaysText(w, k));
		return lines.join('\n');
	}

	async function printOrPdf() {
		if (!printCols.some((k) => k !== 'total')) {
			error = 'Cochez au moins une colonne à imprimer.';
			return;
		}
		pdfBusy = true;
		info = error = '';
		try {
			const has = (k: Col) => printCols.includes(k);
			const head = ['Employé'];
			const wIdx = has('weeks') ? mondays.map((m, i) => (weekOn(m) ? i : -1)).filter((i) => i >= 0) : [];
			head.push(...wIdx.map((i) => `Sem. ${weekHead(mondays[i])}`));
			if (has('overtime')) head.push('Heures sup. du mois');
			for (const k of DAY_KINDS) if (has(k)) head.push(KIND_LABEL[k]);
			const body = rows.map((r: RecapRow) => {
				// Deux points de vente : la base passe à la ligne entière, pour ne jamais couper « 12 h ».
				const sep = r.person.second_site != null ? '\n' : ' · ';
				const line = [`${r.person.full_name}\n${sitesOf(r.person)}${sep}${baseText(r)}`];
				line.push(...wIdx.map((i) => pdfWeek(r.weeks[i])));
				if (has('overtime')) line.push(formatHours(r.overtime));
				for (const k of DAY_KINDS) if (has(k)) line.push(countOf(r, k) ? rowText(r, k) : '–');
				return line;
			});
			const foot = ['Total'];
			foot.push(...wIdx.map((i) => formatHours(weekSum(i))));
			if (has('overtime')) foot.push(formatHours(grand));
			for (const k of DAY_KINDS) if (has(k)) foot.push(footText(k));
			const blob = await tablePdf(
				`Récap du mois · ${monthLabel(month)}`,
				`${site != null ? auth.siteName(site) : 'Tous les points de vente'} · d'après le planning · heures sup. : semaines terminées dans le mois · congés, absences, maladie : jours du mois`,
				head,
				body,
				has('total') ? foot : undefined,
				// Colonnes de synthèse en gras (heures sup., congés, absences, maladie).
				head.map((_, i) => i).filter((i) => i > wIdx.length),
				// Heures sup. en rouge : en tête de la case de la semaine, et la colonne du mois.
				(row, col) => {
					const r = rows[row];
					if (!r) return null;
					if (col >= 1 && col <= wIdx.length) return r.weeks[wIdx[col - 1]].overtime > 0 ? 'first' : null;
					if (has('overtime') && col === wIdx.length + 1) return r.overtime > 0 ? 'all' : null;
					return null;
				}
			);
			const saved = await shareOrDownload(blob, `recap-${month}.pdf`);
			if (saved) info = 'PDF téléchargé : ouvrez-le (dossier Téléchargements) pour l\'imprimer.';
		} catch (e) {
			error = frenchError((e as Error).message);
		} finally {
			pdfBusy = false;
		}
	}
</script>

<svelte:head><title>Récap du mois · {monthLabel(month)}</title></svelte:head>

<div class="bar noprint">
	<button aria-label="Mois précédent" onclick={() => go(-1)}>‹</button>
	<h2 style="margin:0">{monthLabel(month)}</h2>
	<button aria-label="Mois suivant" onclick={() => go(1)}>›</button>
	{#if month !== thisMonth}<button onclick={() => goto('?')}>Ce mois-ci</button>{/if}
	<button style="margin-left:auto" disabled={pdfBusy || !data} onclick={printOrPdf}>{pdfBusy ? 'Préparation du PDF…' : 'Imprimer / PDF'}</button>
</div>
<h2 class="onlyprint">Récap du mois · {monthLabel(month)}{site != null ? ' · ' + auth.siteName(site) : ''}</h2>

<div class="tabs noprint" role="tablist">
	<button role="tab" aria-selected={site == null} onclick={() => (site = null)}>Toute l'équipe</button>
	{#each auth.sites as s (s.id)}
		<button role="tab" aria-selected={site === s.id} onclick={() => (site = s.id)}>{s.name}</button>
	{/each}
</div>

<p class="note">
	Heures sup. = heures prévues au planning au-delà de la base hebdomadaire, semaine par semaine.
	Une semaine compte dans le mois où elle se termine (son dimanche) : une semaine à cheval est payée le mois suivant.
	Congés, absences et maladie sont comptés au jour près dans le mois. Heures d'absence et de maladie = heures manquantes
	de la semaine (base − heures prévues − congés payés), comme sur le planning. Une semaine complète de congé compte 3, 4 ou 5 jours
	selon la base (12 h, 15 h, au-delà) ; à cheval sur deux mois, elle est comptée en entier le mois où elle se termine.
</p>

<fieldset class="cols noprint">
	<legend>Colonnes à imprimer</legend>
	{#each COLS as c (c.key)}
		<label><input type="checkbox" checked={printCols.includes(c.key)} onchange={(e) => toggleCol(c.key, e.currentTarget.checked)} /> {c.label}</label>
	{/each}
	{#if printCols.includes('weeks')}
		<div class="weeks-pick">
			{#each mondays as m (m)}
				<label><input type="checkbox" checked={weekOn(m)} onchange={(e) => (weekPick = { ...weekPick, [m]: e.currentTarget.checked })} /> Sem. {weekHead(m)}</label>
			{/each}
		</div>
	{/if}
</fieldset>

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
						<th>Heures sup. du mois</th>
						{#each DAY_KINDS as k (k)}<th>{KIND_LABEL[k]}</th>{/each}
					</tr>
				</thead>
				<tbody>
					{#each rows as r (r.person.id)}
						<tr>
							<td>
								<b>{r.person.full_name}</b><br />
								<small>{sitesOf(r.person)} · {baseText(r)}</small>
							</td>
							{#each r.weeks as w (w.monday)}
								<td title="{formatHours(w.worked)} travaillées" class:later={!w.counted}>
									{#if w.overtime > 0}<b class="ot">+{formatHours(w.overtime)}</b>{#if !w.counted}<br /><small>payé en {nextMonthName}</small>{/if}{:else}<span style="color:var(--mute)">–</span>{/if}
									{#if w.worked > 0}<br /><small style="color:var(--mute)">{formatHours(w.worked)} prévues</small>{/if}
									{#each DAY_KINDS as k (k)}
										{#if w.days[k].length}<br /><small class="t-{k} dk">{weekDaysText(w, k)}</small>{/if}
									{/each}
								</td>
							{/each}
							<td><b class:ot={r.overtime > 0}>{formatHours(r.overtime)}</b></td>
							{#each DAY_KINDS as k (k)}
								<td>
									{#if countOf(r, k)}<b>{countText(countOf(r, k))}{hoursText(r, k)}</b><br /><small>{dateText(rowSegs(r, k))}</small>{:else}<span style="color:var(--mute)">–</span>{/if}
								</td>
							{/each}
						</tr>
					{/each}
				</tbody>
				<tfoot>
					<tr>
						<th>Total</th>
						{#each mondays as m, i (m)}<th>{formatHours(weekSum(i))}</th>{/each}
						<th>{formatHours(grand)}</th>
						{#each DAY_KINDS as k (k)}<th>{footText(k)}</th>{/each}
					</tr>
				</tfoot>
			</table>
		</div>
	{/if}
{:else if !error}
	<p class="note">Chargement…</p>
{/if}
