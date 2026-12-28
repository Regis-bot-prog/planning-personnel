<script lang="ts">
	import { workDays } from '#lib/overtime.js';
	import { page } from '$app/state';
	import { auth } from '#lib/auth.svelte.js';
	import { statusLabel, copyWeek, clearWeek, loadWeek, loadPublished, rejectChanges, setWeekCycle, publishWeek, unpublishWeek, submitWeek, watchChanges, type WeekData, type WeekStatus } from '#lib/planning.js';
	import { formatHours, weekTotals } from '#lib/hours.js';
	import { DAYS, addDays, cycleOf, dayNum, todayParis, weekDays, weekFromParam, weekTitle } from '#lib/week.js';
	import { TYPES, isAllDay, canEditShift, canPlace, canWrite, gridPeople, mySites, hhmm, type PersonRow, type Shift } from '#lib/rules.js';
	import { frenchError } from '#lib/supabase.js';
	import WeekNav from '#lib/WeekNav.svelte';
	import NotifyBanner from '#lib/NotifyBanner.svelte';
	import DayEditor from '#lib/DayEditor.svelte';
	import { shareOrDownload, weekPdf } from '#lib/pdf.js';

	// Tableau employés × jours pour le gérant et les responsables.
	const monday = $derived(weekFromParam(page.url.searchParams.get('semaine')));
	let data = $state<WeekData | null>(null);
	// Gérant : version publiée, pour montrer ce qui a été modifié depuis.
	let published = $state<(Shift & { pub_site: number })[]>([]);
	let error = $state('');
	let info = $state('');

	async function load(m = monday) {
		try {
			const [d, pub] = await Promise.all([
				loadWeek(m),
				auth.me?.role === 'gerant' && !auth.viewing ? loadPublished(m) : Promise.resolve([])
			]);
			if (m === monday) {
				data = d;
				published = pub;
			}
			error = '';
		} catch (e) {
			error = frenchError((e as Error).message);
		}
	}
	$effect(() => {
		load(monday);
	});
	$effect(() => watchChanges(() => load()));

	const me = $derived(auth.me);
	const isGerant = $derived(me?.role === 'gerant');
	const isResp = $derived(me?.role === 'responsable');
	const isAsst = $derived(me?.role === 'assistant');
	// Responsable ou assistant : vue « établissement », sans publication.
	const isMgr = $derived(isResp || isAsst);
	// Onglets : gérant = tous les établissements + toute l'équipe ; assistant = les siens.
	const tabSites = $derived(isGerant ? auth.sites : isAsst ? auth.sites.filter((s) => mySites(me).includes(s.id)) : []);
	// Filtre par point de vente : libre pour le gérant, verrouillé pour un responsable.
	// Gérant : un onglet par établissement (le dernier choisi est retenu), ou toute l'équipe.
	const TAB_KEY = 'planning-onglet';
	const savedTab = (() => {
		try { const v = localStorage.getItem(TAB_KEY); return v === 'tous' ? null : v ? Number(v) : undefined; } catch { return undefined; }
	})();
	let gerantFilter = $state<number | null>(
		auth.me?.role === 'assistant'
			? savedTab != null && mySites(auth.me).includes(savedTab) ? savedTab : (mySites(auth.me)[0] ?? null)
			: savedTab === undefined ? (auth.sites[0]?.id ?? null) : savedTab
	);
	function pickTab(v: number | null) {
		gerantFilter = v;
		try { localStorage.setItem(TAB_KEY, v == null ? 'tous' : String(v)); } catch { /* navigation privée */ }
	}
	const filter = $derived(isResp ? (me?.home_site ?? null) : gerantFilter);

	const shifts = $derived(data?.shifts ?? []);
	const rows = $derived(gridPeople(me, data?.people ?? [], shifts, isResp ? null : filter));
	const of = (p: PersonRow, day: string) => shifts.filter((s) => s.person_id === p.id && s.day === day);
	const timed = (list: Shift[]) => list.map((s) => ({ start: s.start_time, end: s.end_time, site: s.site_id }));
	const totalsOf = (p: PersonRow) => weekTotals(timed(shifts.filter((s) => s.person_id === p.id)), p.weekly_base, filter);
	// Gérant seul : heures manquantes sur la semaine quand il y a une absence ou une maladie.
	// Un jour de congé est payé : il compte comme travaillé (base ÷ jours travaillés).
	// Règle de Régis : jusqu'à 12 h = 3 jours, jusqu'à 15 h = 4 jours, au-delà 5 jours.
	const missingOf = (p: PersonRow) => {
		const mine = shifts.filter((s) => s.person_id === p.id);
		if (!isGerant || p.role === 'gerant' || !mine.some((s) => s.kind === 'absence' || s.kind === 'maladie')) return 0;
		const conges = new Set(mine.filter((s) => s.kind === 'conge').map((s) => s.day)).size;
		const wd = workDays(p.weekly_base, p.cp_days);
		const paid = (Math.min(conges, wd) * p.weekly_base) / wd; // une semaine complète de congé = la base
		return Math.max(0, Math.round((p.weekly_base - totalsOf(p).all - paid) * 100) / 100);
	};
	// Total cumulé des employés affichés (hors gérant), visible du gérant seulement.
	const teamTotal = $derived.by(() => {
		const list = rows.filter((p) => p.role !== 'gerant').map(totalsOf);
		return { hours: list.reduce((a, t) => a + t.shown, 0), overtime: list.reduce((a, t) => a + t.overtime, 0) };
	});
	const teamTotalText = $derived(
		formatHours(teamTotal.hours) + (teamTotal.overtime > 0 ? `\ndont +${formatHours(teamTotal.overtime)} sup.` : '')
	);

	// Statut de la semaine par point de vente (absence de ligne = brouillon).
	const weekOf = (site: number) => data?.weeks.find((w) => w.site_id === site);
	const statusOf = (site: number): WeekStatus => weekOf(site)?.status ?? 'brouillon';
	// Déjà publiée (même si des modifications attendent la validation du gérant).
	const wasPublished = (site: number) => !!weekOf(site)?.published_at || statusOf(site) === 'publiee';
	const statusSites = $derived(
		isResp ? auth.sites.filter((s) => s.id === me?.home_site) : gerantFilter != null ? auth.sites.filter((s) => s.id === gerantFilter) : auth.sites
	);
	// Qui travaille sur la semaine : une autre personne a modifié un service il y a moins de 30 minutes.
	const ROLE_NAME: Record<string, string> = { gerant: 'gérant', responsable: "responsable d'équipe", assistant: 'assistant de direction' };
	const workingNotes = $derived.by(() => {
		if (!isGerant && !isMgr) return [];
		const now = Date.now();
		const by = new Map<string, { who: string; sites: string[]; at: number }>();
		for (const s of statusSites) {
			const w = weekOf(s.id);
			if (!w?.last_edit_at || !w.last_editor_id || w.last_editor_id === me?.id) continue;
			const at = Date.parse(w.last_edit_at);
			if (now - at > 30 * 60000) continue;
			if (!isGerant && w.gerant_editing && w.last_editor_role === 'gerant') continue;
			const who = w.last_editor_role === 'gerant' ? 'Le gérant' : `${w.last_editor_name ?? ''} (${ROLE_NAME[w.last_editor_role ?? ''] ?? ''})`;
			const e = by.get(w.last_editor_id) ?? { who, sites: [], at };
			e.sites.push(s.name);
			e.at = Math.max(e.at, at);
			by.set(w.last_editor_id, e);
		}
		return [...by.values()].map(
			(e) => `${e.who} travaille sur cette semaine${statusSites.length > 1 ? ` (${e.sites.join(', ')})` : ''} : dernière modification à ${new Date(e.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.`
		);
	});
	const pubSite = (p: PersonRow, s: Shift) => s.site_id ?? p.home_site;
	// Semaine publiée puis modifiée par un responsable ou l'assistant : en attente du gérant.
	const pending = (site: number) => statusOf(site) === 'soumise' && !!weekOf(site)?.published_at;
	const key = (s: Shift) => `${s.kind}|${s.start_time ?? ''}|${s.end_time ?? ''}|${s.site_id ?? ''}`;
	/** Gérant : texte « avant » d'une case modifiée depuis la publication (null si inchangée). */
	function changedBefore(p: PersonRow, day: string): string | null {
		if (!isGerant) return null;
		for (const site of auth.sites.map((x) => x.id)) {
			if (!pending(site) || (filter != null && site !== filter)) continue;
			const now = of(p, day).filter((s) => pubSite(p, s) === site).map(key).sort().join(';');
			const before = published.filter((s) => s.person_id === p.id && s.day === day && s.pub_site === site);
			if (now !== before.map(key).sort().join(';')) {
				return before.length ? before.map(cellText).join(' + ') : 'rien';
			}
		}
		return null;
	}
	const anyChanged = $derived(isGerant && rows.some((p) => weekDays(monday).some((d) => changedBefore(p, d) != null)));
	const dayPublished = (p: PersonRow, list: Shift[]) =>
		list.some((s) => { const site = pubSite(p, s); return site != null && wasPublished(site); }) ||
		(list.length === 0 && filter != null && wasPublished(filter));

	// Édition
	let editing = $state<{ person: PersonRow; day: string } | null>(null);
	// Cycle S1 à S4 de l'onglet : affiché si le point de vente l'utilise, et pour le personnel
	// seulement si le gérant ne l'a pas masqué cette semaine.
	const cycleSite = $derived(filter != null && auth.sites.find((s) => s.id === filter)?.show_cycle ? filter : null);
	const cycleHidden = $derived(cycleSite != null && !!weekOf(cycleSite)?.hide_cycle);
	// Gérant, ou assistant pour ses points de vente.
	const canCycle = $derived(cycleSite != null && (isGerant || (isAsst && mySites(me).includes(cycleSite))));
	async function toggleCycle(show: boolean) {
		if (cycleSite == null) return;
		error = '';
		try {
			await setWeekCycle(cycleSite, monday, show);
			await load();
		} catch (e) {
			error = frenchError((e as Error).message);
		}
	}

	// Responsable / assistant : semaine verrouillée pendant que le gérant la modifie.
	const lockedSite = (site: number | null) => !isGerant && site != null && !!weekOf(site)?.gerant_editing;
	function clickable(p: PersonRow, day: string) {
		const list = of(p, day);
		if (lockedSite(p.home_site) || list.some((s) => lockedSite(pubSite(p, s)))) return false;
		return canWrite(me) && (list.some((s) => canEditShift(me, p, s)) || canPlace(me, p, list.filter((s) => !canEditShift(me, p, s))));
	}

	// Soumission / publication
	let confirm = $state<{ action: 'submit' | 'publish' | 'copy' | 'clear' | 'unpublish' | 'reject'; site: number } | null>(null);
	let confirmDlg = $state<HTMLDialogElement>();
	let busy = $state(false);
	// Semaine à recopier : la précédente par défaut, ou une autre au choix (12 semaines avant, 4 après).
	let copySource = $state('');
	// Personne à recopier : vide = toutes les personnes affichées.
	let copyWho = $state('');
	const copyChoices = $derived(
		[...Array.from({ length: 12 }, (_, i) => addDays(monday, -7 * (i + 1))), ...Array.from({ length: 4 }, (_, i) => addDays(monday, 7 * (i + 1)))]
	);
	const showCycle = $derived(auth.sites.some((s) => s.show_cycle && (filter == null || s.id === filter)));
	const choiceLabel = (m: string) => {
		const d = (Date.parse(m) - Date.parse(monday)) / (7 * 86400000);
		const rel = d === -1 ? ' (précédente)' : d === 1 ? ' (suivante)' : '';
		return `${weekTitle(m)}${showCycle ? ' · ' + cycleOf(m) : ''}${rel}`;
	};
	function ask(action: 'submit' | 'publish' | 'copy' | 'clear' | 'unpublish' | 'reject', site: number) {
		if (action === 'copy') {
			copySource = addDays(monday, -7);
			copyWho = '';
		}
		confirm = { action, site };
		confirmDlg?.showModal();
	}
	async function doConfirm() {
		if (!confirm) return;
		busy = true;
		error = info = '';
		const { action, site } = confirm;
		try {
			if (action === 'copy') {
				const r = await copyWeek(me, copyWho ? rows.filter((p) => p.id === copyWho) : rows, shifts, monday, copySource);
				const pl = (n: number, w: string) => `${n} journée${n > 1 ? 's' : ''} ${w}${n > 1 ? 's' : ''}`;
				const parts = [r.copied && pl(r.copied, 'recopiée'), r.cleared && pl(r.cleared, 'vidée'), r.kept && `${pl(r.kept, 'laissée')} (service d'un autre point de vente)`].filter(Boolean);
				info = parts.length ? parts.join(', ') + '.' : 'Rien à changer : la semaine est déjà identique pour les personnes affichées.';
				if (r.failed.length) error = `Non recopié : ${r.failed.map(frenchError).join(' ; ')}`;
				await load();
				return;
			}
			if (action === 'clear') {
				const r = await clearWeek(me, rows, shifts, monday);
				info = r.cleared ? `Semaine vidée : ${r.cleared} journée${r.cleared > 1 ? 's' : ''} effacée${r.cleared > 1 ? 's' : ''}.` : 'Rien à effacer : la semaine est déjà vide pour les personnes affichées.';
				if (r.failed.length) error = `Non effacé : ${r.failed.map(frenchError).join(' ; ')}`;
				await load();
				return;
			}
			if (action === 'reject') {
				await rejectChanges(site, monday);
				info = `Modifications refusées pour ${auth.siteName(site)} : le planning est revenu à la version publiée. Personne n'est prévenu.`;
				await load();
				return;
			}
			if (action === 'unpublish') {
				await unpublishWeek(site, monday);
				info = `Publication annulée pour ${auth.siteName(site)} : la semaine est repassée en brouillon et les employés ne la voient plus.`;
				await load();
				return;
			}
			if (action === 'submit') await submitWeek(site, monday);
			else await publishWeek(site, monday);
			info =
				action === 'submit'
					? 'Semaine soumise : le gérant est prévenu.'
					: `Semaine publiée pour ${auth.siteName(site)} : les employés concernés déjà invités vont être prévenus.`;
			await load();
		} catch (e) {
			error = frenchError((e as Error).message);
		} finally {
			busy = false;
			confirmDlg?.close();
		}
	}

	// Impression : le navigateur sur ordinateur, un vrai fichier PDF sur téléphone
	// (l'impression y est souvent bloquée, surtout dans l'application installée sur iPhone).
	let pdfBusy = $state(false);
	// Responsable et assistant : impression seulement d'un planning validé par le gérant (Régis, 19/12).
	const canPrint = $derived(isGerant || statusSites.every((s) => statusOf(s.id) === 'publiee'));
	async function printOrPdf() {
		pdfBusy = true;
		error = info = '';
		try {
			const days = weekDays(monday);
			const pdfRows = rows.map((p) => {
				const t = totalsOf(p);
				return {
					name: p.full_name,
					sub: p.role === 'gerant' ? 'Gérant' : `${sitesOf(p)}\nbase ${formatHours(p.weekly_base)}`,
					cells: days.map((d) => of(p, d).map((s) => ({ text: cellText(s) + (s.site_id ? `\n${auth.siteName(s.site_id)}` : ''), kind: s.kind, other: filter != null && !isAllDay(s.kind) && s.site_id !== filter }))),
					total:
						formatHours(t.shown) +
						(filter != null && t.all !== t.shown ? `\n${formatHours(t.all)} au total` : '') +
						(p.role !== 'gerant' && t.overtime > 0 ? `\n+${formatHours(t.overtime)} sup.` : '')
				};
			});
			const where = filter != null ? auth.siteName(filter) : 'Tous les points de vente';
			const blob = await weekPdf(
				`Planning · ${weekTitle(monday)}${cycleSite != null && !cycleHidden ? ' · ' + cycleOf(monday) : ''}`,
				where,
				['Employé', ...days.map((d, i) => `${DAYS[i]} ${dayNum(d)}`), 'Total'],
				pdfRows,
				isGerant && rows.length ? { label: `Total cumulé de l'équipe${filter != null ? ' (' + auth.siteName(filter) + ')' : ''}`, total: teamTotalText } : undefined
			);
			const saved = await shareOrDownload(blob, `planning-${monday}${filter != null ? '-' + auth.siteName(filter).normalize('NFD').toLowerCase().replace(/[^a-z]+/g, '-') : ''}.pdf`);
			if (saved) info = 'PDF téléchargé : ouvrez-le (dossier Téléchargements) pour l\'imprimer.';
		} catch (e) {
			error = 'Le PDF n\'a pas pu être créé : ' + (e as Error).message;
		} finally {
			pdfBusy = false;
		}
	}

	const sitesOf = (p: PersonRow) => [p.home_site, p.second_site].filter((x) => x != null).map((x) => auth.siteName(x)).join(' + ');
	const today = todayParis();
	const cellText = (s: Shift) =>
		isAllDay(s.kind) ? TYPES[s.kind].label : `${hhmm(s.start_time)}–${hhmm(s.end_time)}`;
</script>

<NotifyBanner />
<WeekNav {monday} cycle={cycleSite != null && (canCycle || !cycleHidden)} cycleHidden={canCycle && cycleHidden} />
{#if canCycle}
	<label class="cycle-toggle noprint">
		<input type="checkbox" checked={!cycleHidden} disabled={!!auth.viewing} onchange={(e) => toggleCycle(e.currentTarget.checked)} />
		Montrer {cycleOf(monday)} au personnel cette semaine
	</label>
{/if}
{#if !canPrint}<p class="note noprint">Impression possible une fois ce planning validé par le gérant.</p>{/if}
{#each workingNotes as n (n)}<p class="note noprint working">{n}</p>{/each}
{#if !isGerant && statusSites.some((s) => weekOf(s.id)?.gerant_editing)}
	<p class="note noprint">Le gérant est en train de modifier cette semaine pour {statusSites.filter((s) => weekOf(s.id)?.gerant_editing).map((s) => s.name).join(', ')} : vous voyez la version publiée, et vous verrez ses changements quand il les aura validés. En attendant, ce planning ne peut pas être modifié.</p>
{/if}
{#if anyChanged}
	<p class="note noprint"><span class="legend-changed">Encadré orange</span> : journée modifiée depuis votre publication, en attente de votre validation (l'ancienne version est indiquée sous « Avant »).</p>
{/if}
{#if filter != null && data?.shifts.some((s) => s.site_id != null && s.site_id !== filter && rows.some((p) => p.id === s.person_id))}
	<p class="note noprint"><span class="legend-other">En vert</span> : service dans un autre établissement que {auth.siteName(filter)}.</p>
{/if}
<p class="note noprint">
	{#if isGerant}
		Touchez une case pour créer, modifier ou supprimer les services (2 par jour maximum, avec coupure).
	{:else if isAsst}
		{auth.siteName(filter)} : les employés de l'établissement et ceux qui viennent y travailler cette semaine. Vous modifiez les services de vos établissements, puis vous les soumettez au gérant.
	{:else if isResp && me?.manager_level === 'modification'}
		{auth.siteName(me?.home_site)} : vos employés (y compris ceux partagés avec un autre point de vente) et ceux qui viennent travailler chez vous cette semaine. Vous modifiez uniquement les services de votre point de vente ; les autres apparaissent en vert.
	{:else if isResp}
		{auth.siteName(me?.home_site)} : consultation seule.
	{/if}
</p>

{#if isGerant || isAsst}<p class="onlyprint"><b>{filter != null ? auth.siteName(filter) : "Toute l'équipe"}</b></p>{/if}
{#if tabSites.length > 1 || isGerant}
	<div class="tabs noprint" role="tablist" aria-label="Établissement">
		{#each tabSites as s (s.id)}
			<button role="tab" aria-selected={gerantFilter === s.id} onclick={() => pickTab(s.id)}>{s.name}</button>
		{/each}
		{#if isGerant}<button role="tab" aria-selected={gerantFilter == null} onclick={() => pickTab(null)}>Toute l'équipe</button>{/if}
	</div>
{/if}

<div class="status noprint">
	{#each statusSites as s (s.id)}
		{@const st = statusOf(s.id)}
		<div class="chip">
			<span>{s.name} :</span> <b class="st-{st}">{statusLabel(weekOf(s.id))}</b>
			{#if isGerant && pending(s.id)}
				<button class="p" onclick={() => ask('publish', s.id)}>Valider les modifications</button>
				<button class="d" onclick={() => ask('reject', s.id)}>Refuser les modifications</button>
			{:else if isGerant && st !== 'publiee'}
				<button class="p" onclick={() => ask('publish', s.id)}>Valider et publier</button>
			{/if}
			{#if isGerant && wasPublished(s.id) && !pending(s.id)}
				<button onclick={() => ask('unpublish', s.id)}>Annuler la publication</button>
			{:else if isMgr && canWrite(me) && st !== 'publiee' && !weekOf(s.id)?.gerant_editing}
				<button class="p" onclick={() => ask('submit', s.id)}>{st === 'soumise' ? 'Soumettre à nouveau' : 'Soumettre au gérant'}</button>
			{/if}
		</div>
	{/each}
	{#if isGerant || isAsst || isResp}
		<button style="margin-left:auto" disabled={pdfBusy || !canPrint} title={canPrint ? '' : 'Impression possible une fois le planning validé par le gérant'} onclick={printOrPdf}>{pdfBusy ? 'Préparation du PDF…' : 'Imprimer / PDF'}</button>
	{/if}
	{#if canWrite(me)}
		<button onclick={() => ask('copy', 0)}>Copier une semaine…</button>
		<button onclick={() => ask('clear', 0)}>Vider la semaine…</button>
	{/if}
</div>

{#if error}<p class="err" role="alert">{error}</p>{/if}
{#if info}<p class="ok" role="status">{info}</p>{/if}

{#if data}
	<div class="grid">
		<table>
			<thead>
				<tr>
					<th>Employé</th>
					{#each weekDays(monday) as d, i (d)}<th class:today={d === today}>{DAYS[i]} {dayNum(d)}</th>{/each}
					<th>{filter != null ? `Heures ${auth.siteName(filter)}` : 'Total / heures sup.'}</th>
				</tr>
			</thead>
			<tbody>
				{#each rows as p (p.id)}
					{@const t = totalsOf(p)}
					<tr>
						<td class="who">
							<b>{p.full_name}</b>
							<small>{p.role === 'gerant' ? 'Gérant' : `${sitesOf(p)} · base ${formatHours(p.weekly_base)}`}</small>
						</td>
						{#each weekDays(monday) as d (d)}
							{@const list = of(p, d)}
							{@const shown = list}
							{@const before = changedBefore(p, d)}
							<td class="c" class:changed={before != null}>
								<button
									class="cell"
									class:has={shown.length > 0}
									disabled={!clickable(p, d)}
									aria-label="{p.full_name}, {DAYS[weekDays(monday).indexOf(d)]}"
									onclick={() => (editing = { person: p, day: d })}
								>
									{#each shown as s (s.id)}
										<span class="sv t-{s.kind}" class:other={filter != null && s.site_id !== filter && !isAllDay(s.kind)}>
											{cellText(s)}{#if s.site_id}<br />{auth.siteName(s.site_id)}{/if}
										</span>
									{:else}
										{before != null ? 'Rien' : clickable(p, d) ? '+' : ''}
									{/each}
									{#if before != null}<small class="was">Avant : <s>{before}</s></small>{/if}
								</button>
							</td>
						{/each}
						<td>
							{formatHours(t.shown)}
							{#if filter != null && t.all !== t.shown}<br /><small class="note">{formatHours(t.all)} au total</small>{/if}
							{#if p.role !== 'gerant' && t.overtime > 0}<br /><b class="ot">+{formatHours(t.overtime)} sup.</b>{/if}
							{#if missingOf(p) > 0}<br /><b class="missing">−{formatHours(missingOf(p))} manquantes</b>{/if}
						</td>
					</tr>
				{:else}
					<tr><td colspan="9" class="note">Personne à afficher cette semaine.</td></tr>
				{/each}
			</tbody>
			{#if isGerant && rows.length}
				<tfoot>
					<tr class="team-total">
						<th colspan="8">Total cumulé de l'équipe{filter != null ? ` à ${auth.siteName(filter)}` : ''}</th>
						<td>
							<b>{formatHours(teamTotal.hours)}</b>
							{#if teamTotal.overtime > 0}<br /><b class="ot">dont +{formatHours(teamTotal.overtime)} sup.</b>{/if}
						</td>
					</tr>
				</tfoot>
			{/if}
		</table>
	</div>
{:else if !error}
	<p class="note">Chargement…</p>
{/if}

{#if editing}
	{@const e = editing}
	<DayEditor
		person={e.person}
		day={e.day}
		shifts={of(e.person, e.day)}
		published={dayPublished(e.person, of(e.person, e.day))}
		shiftsOn={(d) => of(e.person, d)}
		site={isGerant || isAsst ? filter : null}
		onclose={() => (editing = null)}
		onsaved={() => {
			info = '';
			load();
		}}
	/>
{/if}

<dialog bind:this={confirmDlg}>
	{#if confirm}
		<p style="margin:0">
			{#if confirm.action === 'copy'}
				<label for="copysrc"><b>Semaine à recopier</b></label><br />
				<select id="copysrc" bind:value={copySource} style="margin:6px 0 10px;max-width:100%">
					{#each copyChoices as m (m)}<option value={m}>{choiceLabel(m)}</option>{/each}
				</select><br />
				<label for="copywho"><b>Personne</b></label><br />
				<select id="copywho" bind:value={copyWho} style="margin:6px 0 10px;max-width:100%">
					<option value="">Toutes les personnes affichées</option>
					{#each rows.filter((p) => p.role !== 'gerant') as p (p.id)}<option value={p.id}>{p.full_name}</option>{/each}
				</select><br />
				{#if copyWho}Les services de <b>{rows.find((p) => p.id === copyWho)?.full_name}</b> seront recopiés dans la {weekTitle(monday).toLowerCase()}, jour par jour (lundi sur lundi, etc.). Les autres personnes ne changent pas.
				{:else}Ses services seront recopiés dans la {weekTitle(monday).toLowerCase()}{filter != null && isGerant ? ` pour les personnes affichées (${auth.siteName(filter)})` : ''}, jour par jour (lundi sur lundi, etc.).{/if}
				<b>La semaine affichée sera remplacée</b> : les services déjà prévus sont écrasés, et un jour vide dans la semaine recopiée sera vidé ici.
				Congés, absences et maladies compris.
				{#if statusSites.some((s) => statusOf(s.id) === 'publiee')}<br /><br />Cette semaine est déjà publiée pour au moins un point de vente : les employés concernés déjà invités seront prévenus des ajouts.{/if}
			{:else if confirm.action === 'clear'}
				Vider la {weekTitle(monday).toLowerCase()}{filter != null && isGerant ? ` pour les personnes affichées (${auth.siteName(filter)})` : ''} ? <b>Tous les services sont effacés</b>, congés, absences et maladies compris. Vous pourrez ensuite la remplir à nouveau.
				{#if statusSites.some((s) => statusOf(s.id) === 'publiee' || pending(s.id))}<br /><br />Cette semaine est déjà publiée pour au moins un point de vente : les employés ne verront le changement qu'après « Valider les modifications ».{/if}
			{:else if confirm.action === 'reject'}
				Refuser les modifications de la {weekTitle(monday).toLowerCase()} pour <b>{auth.siteName(confirm.site)}</b> ? Le planning revient exactement à la version que vous aviez publiée. Les employés ne voient aucun changement et ne reçoivent rien.
			{:else if confirm.action === 'unpublish'}
				Annuler la publication de la {weekTitle(monday).toLowerCase()} pour <b>{auth.siteName(confirm.site)}</b> ? Elle repassera en brouillon et les employés ne la verront plus jusqu'à la prochaine publication. Aucun message ne leur est envoyé.
			{:else if confirm.action === 'publish'}
				Publier la {weekTitle(monday).toLowerCase()} pour <b>{auth.siteName(confirm.site)}</b> ? Les employés concernés la verront. Seuls ceux qui ont déjà été invités seront prévenus (e-mail et notification) ; les autres ne reçoivent rien.
			{:else}
				Soumettre la {weekTitle(monday).toLowerCase()} au gérant pour validation ?
			{/if}
		</p>
		<div class="acts">
			<button onclick={() => confirmDlg?.close()}>{confirm.action === 'unpublish' || confirm.action === 'reject' ? 'Ne rien changer' : 'Annuler'}</button>
			<button class="p" disabled={busy} onclick={doConfirm}>{confirm.action === 'publish' ? 'Publier' : confirm.action === 'copy' ? 'Copier' : confirm.action === 'clear' ? 'Vider la semaine' : confirm.action === 'unpublish' ? 'Annuler la publication' : confirm.action === 'reject' ? 'Refuser les modifications' : 'Soumettre'}</button>
		</div>
	{/if}
</dialog>
