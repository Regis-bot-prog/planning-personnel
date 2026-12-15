<script lang="ts">
	import { untrack } from 'svelte';
	import { auth } from './auth.svelte.js';
	import { saveDay } from './planning.js';
	import { frenchError } from './supabase.js';
	import { TYPES, isAllDay, attachedTo, canEditShift, mySites, canPlace, hhmm, validateDay, type DraftShift, type Kind, type PersonRow, type Shift } from './rules.js';
	import { DAYS, dayNum, longDay, mondayOf, weekDays } from './week.js';
	import { clipboard } from './clipboard.svelte.js';

	// Fenêtre d'édition d'une journée : 2 services maximum (coupure), congé seul.
	// Pour un responsable, les services d'un autre point de vente restent affichés en lecture.
	let {
		person,
		day,
		shifts,
		published,
		shiftsOn,
		site = null,
		onclose,
		onsaved
	}: {
		person: PersonRow;
		day: string;
		shifts: Shift[];
		published: boolean;
		/** Services déjà prévus pour cette personne un autre jour (pour la copie). */
		shiftsOn: (day: string) => Shift[];
		/** Établissement proposé par défaut pour un nouveau service (onglet du gérant). */
		site?: number | null;
		onclose: () => void;
		onsaved: () => void;
	} = $props();

	let dlg = $state<HTMLDialogElement>();
	const me = $derived(auth.me);
	const isResp = $derived(me?.role === 'responsable');
	const isAsst = $derived(me?.role === 'assistant');
	// Établissements proposés : tous pour le gérant, les siens pour un assistant.
	const siteChoices = $derived(isAsst ? auth.sites.filter((s) => mySites(me).includes(s.id)) : auth.sites);
	// Calculés une fois à l'ouverture.
	const init = untrack(() => ({ shifts, person }));
	const readonly = init.shifts.filter((s) => !canEditShift(auth.me, init.person, s));
	const editable = init.shifts.filter((s) => canEditShift(auth.me, init.person, s));
	const placeable = canPlace(auth.me, init.person, readonly) || editable.length > 0;
	const slots = Math.max(0, 2 - readonly.length);

	type Block = { kind: Kind | ''; start: string; end: string; site: number | null };
	const defaultSite = () =>
		auth.me?.role === 'responsable'
			? auth.me.home_site
			: auth.me?.role === 'assistant'
				? (untrack(() => site) ?? mySites(auth.me)[0])
				: (untrack(() => site) ?? person.home_site ?? auth.sites[0]?.id ?? 1);
	let blocks = $state<Block[]>(
		Array.from({ length: slots }, (_, i) => {
			const s = editable[i];
			return s
				? { kind: s.kind, start: hhmm(s.start_time), end: hhmm(s.end_time), site: s.site_id ?? defaultSite() }
				: { kind: '', start: '', end: '', site: defaultSite() };
		})
	);
	let error = $state('');
	let busy = $state(false);
	let confirmDelete = $state(false);
	// Copie vers d'autres jours de la même semaine.
	const week = untrack(() => weekDays(mondayOf(day)));
	const otherDays = week.filter((d) => d !== untrack(() => day));
	let copyTo = $state<string[]>([]);
	const dayLabel = (d: string) => `${DAYS[week.indexOf(d)]} ${dayNum(d)}`;

	async function copyDays(list: DraftShift[]): Promise<string[]> {
		const failed: string[] = [];
		for (const d of copyTo) {
			const ro = shiftsOn(d).filter((s) => !canEditShift(auth.me, person, s));
			const msg = validateDay([...ro.map((s) => ({ kind: s.kind, start: s.start_time, end: s.end_time, site: s.site_id })), ...list]);
			if (msg) {
				failed.push(`${dayLabel(d)} : ${msg}`);
				continue;
			}
			try {
				await saveDay(person.id, d, list);
			} catch (e) {
				failed.push(`${dayLabel(d)} : ${frenchError((e as Error).message)}`);
			}
		}
		return failed;
	}

	$effect(() => {
		dlg?.showModal();
	});

	function setKind(b: Block, k: Kind | '') {
		b.kind = k;
		if (k && !isAllDay(k)) {
			b.start = TYPES[k].start;
			b.end = TYPES[k].end;
		}
	}

	// Un responsable ne peut poser un congé qu'à ses propres employés.
	const kindOptions = $derived(
		(Object.keys(TYPES) as Kind[]).filter((k) => !isAllDay(k) || !(isResp || isAsst) || mySites(me).some((x) => attachedTo(person, x)))
	);

	async function save(list: DraftShift[], copy = false) {
		error = '';
		const all = [
			...readonly.map((s) => ({ kind: s.kind, start: s.start_time, end: s.end_time, site: s.site_id })),
			...list
		];
		const msg = validateDay(all);
		if (msg) return (error = msg);
		busy = true;
		try {
			await saveDay(person.id, day, list);
			const failed = copy ? await copyDays(list) : [];
			onsaved();
			if (failed.length) error = `Enregistré, mais la copie n'a pas pu se faire pour : ${failed.join(' ; ')}`;
			else dlg?.close();
		} catch (e) {
			error = frenchError((e as Error).message);
		} finally {
			busy = false;
		}
	}

	// Copier / coller une journée (vers un autre jour ou un autre employé).
	const filled = $derived(blocks.filter((b) => b.kind));
	let copied = $state(false);
	const clipText = (list: { kind: Kind; start: string; end: string; site: number | null }[]) =>
		!list.length ? 'Aucun service' : list.map((b) => (isAllDay(b.kind) ? TYPES[b.kind as Kind].label : `${b.start}–${b.end}${b.site ? ' ' + auth.siteName(b.site) : ''}`)).join(' + ');
	function copyDay() {
		clipboard.value = {
			from: `${person.full_name}, ${longDay(day)}`,
			shifts: filled.map((b) => ({ kind: b.kind as Kind, start: b.start, end: b.end, site: isAllDay(b.kind) ? null : b.site }))
		};
		copied = true;
	}
	function pasteDay() {
		const clip = clipboard.value;
		if (!clip) return;
		const list = clip.shifts.some((s) => isAllDay(s.kind)) ? clip.shifts.filter((s) => isAllDay(s.kind)).slice(0, 1) : clip.shifts;
		error = '';
		if (list.some((s) => !kindOptions.includes(s.kind))) return (error = 'Vous ne pouvez pas poser ce type de service à cette personne.');
		if (list.length > blocks.length) return (error = `Il ne reste que ${blocks.length} service possible ce jour-là.`);
		blocks = blocks.map((b, i) => {
			const c = list[i];
			if (!c) return { kind: '', start: '', end: '', site: defaultSite() };
			const okSite = c.site != null && siteChoices.some((x) => x.id === c.site) && !isResp;
			return { kind: c.kind, start: c.start, end: c.end, site: okSite ? c.site : defaultSite() };
		});
	}

	// Congé sur toute la semaine (lundi → dimanche) en une fois.
	const canConge = $derived(kindOptions.includes('conge'));
	let confirmWeek = $state(false);
	async function wholeWeekConge() {
		confirmWeek = false;
		copyTo = [...otherDays];
		await save([{ kind: 'conge', start: '', end: '', site: null }], true);
	}

	function submit(e: SubmitEvent) {
		e.preventDefault();
		let list: DraftShift[] = blocks
			.filter((b) => b.kind)
			.map((b) => ({ kind: b.kind as Kind, start: b.start, end: b.end, site: isAllDay(b.kind) ? null : b.site }));
		{ const day = list.find((s) => isAllDay(s.kind)); if (day) list = [{ kind: day.kind, start: '', end: '', site: null }]; }
		save(list, true);
	}
</script>

<dialog bind:this={dlg} onclose={onclose}>
	<h3 style="margin:0 0 4px">{person.full_name}</h3>
	<p class="note" style="margin:0">{longDay(day)}</p>

	{#each readonly as s (s.id)}
		<div class="ro">
			<b>{TYPES[s.kind].label}</b>
			{isAllDay(s.kind) ? '· toute la journée' : `· ${hhmm(s.start_time)} – ${hhmm(s.end_time)} · ${auth.siteName(s.site_id)}`}
			<br /><small>Service d'un autre point de vente : non modifiable.</small>
		</div>
	{/each}

	{#if !placeable || slots === 0}
		<p class="note" style="margin-top:12px">
			{readonly.some((s) => isAllDay(s.kind))
				? `Cette personne est en ${TYPES[readonly.find((s) => isAllDay(s.kind))!.kind].label.toLowerCase()} ce jour-là.`
				: slots === 0
					? 'La journée compte déjà 2 services.'
					: 'Cette personne travaille ce jour-là dans son point de vente de rattachement : vous ne pouvez pas la placer chez vous.'}
		</p>
		<div class="acts"><button onclick={() => dlg?.close()}>Fermer</button></div>
	{:else}
		<form onsubmit={submit}>
			<div class="clip">
				<button type="button" onclick={copyDay}>{copied ? 'Copié ✓' : 'Copier'}</button>
				{#if clipboard.value && !copied}
					<button type="button" onclick={pasteDay}>Coller</button>
					<small>{clipText(clipboard.value.shifts)}<br />copié de {clipboard.value.from}</small>
				{:else if copied}
					<small>Ouvrez maintenant le jour d'un autre employé (ou un autre jour) et touchez « Coller ».</small>
				{/if}
			</div>
			{#if canConge}
				<div class="wk">
					{#if confirmWeek}
						<p style="margin:0 0 8px">Mettre {person.full_name} en congé du {dayLabel(week[0])} au {dayLabel(week[6])} ? Les services prévus ces jours-là seront remplacés.</p>
						<div class="acts" style="margin:0">
							<button type="button" onclick={() => (confirmWeek = false)}>Non</button>
							<button type="button" class="p" disabled={busy} onclick={wholeWeekConge}>Oui, toute la semaine</button>
						</div>
					{:else}
						<button type="button" onclick={() => (confirmWeek = true)}>Congé toute la semaine</button>
					{/if}
				</div>
			{/if}
			{#each blocks as b, i (i)}
				<div class="blk">
					<label class="f" for="ty{i}">Service {readonly.length + i + 1}</label>
					<select class="full" id="ty{i}" value={b.kind} onchange={(e) => setKind(b, e.currentTarget.value as Kind | '')}>
						<option value="">Aucun</option>
						{#each kindOptions as k (k)}<option value={k}>{TYPES[k].label}</option>{/each}
					</select>
					{#if b.kind && !isAllDay(b.kind)}
						<div class="row">
							<div><label class="f" for="st{i}">Début</label><input class="full" type="time" id="st{i}" required bind:value={b.start} /></div>
							<div><label class="f" for="en{i}">Fin</label><input class="full" type="time" id="en{i}" required bind:value={b.end} /></div>
						</div>
						<label class="f" for="pl{i}">Point de vente</label>
						<select class="full" id="pl{i}" bind:value={b.site} disabled={isResp}>
							{#each siteChoices as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
						</select>
					{/if}
				</div>
			{/each}
			{#if slots === 2}
				<p class="note" style="margin:10px 0 0">Pour une coupure, renseignez le service 1 (midi) et le service 2 (soir). Un service qui finit après minuit est compté jusqu'au lendemain.</p>
			{/if}
			<fieldset class="copy">
				<legend>Copier aussi ces services vers</legend>
				<div class="days">
					{#each otherDays as d (d)}
						<label><input type="checkbox" value={d} bind:group={copyTo} /> {dayLabel(d)}</label>
					{/each}
				</div>
				{#if copyTo.length}<p class="note" style="margin:6px 0 0">{filled.length ? 'Les services déjà prévus ces jours-là seront remplacés.' : 'Aucun service : les jours cochés seront vidés.'}</p>{/if}
			</fieldset>
			{#if published}<p class="note" style="margin:10px 0 0">{me?.role === 'gerant'
				? 'Semaine publiée : la personne ne verra ce changement et ne sera prévenue qu\'après « Valider les modifications ».'
				: 'Semaine publiée : le gérant doit valider ce changement. La personne ne le verra et ne sera prévenue qu\'après sa validation.'}</p>{/if}
			{#if error}<p class="err" role="alert">{error}</p>{/if}

			{#if confirmDelete}
				<div class="ro">
					Supprimer {editable.length > 1 ? 'les services' : 'le service'} de cette journée ?
					<div class="acts" style="margin-top:8px">
						<button type="button" onclick={() => (confirmDelete = false)}>Non</button>
						<button type="button" class="d" disabled={busy} onclick={() => save([])}>Oui, supprimer</button>
					</div>
				</div>
			{:else}
				<div class="acts">
					{#if editable.length}<button type="button" class="d" onclick={() => (confirmDelete = true)}>Supprimer</button>{/if}
					<button type="button" onclick={() => dlg?.close()}>Annuler</button>
					<button class="p" type="submit" disabled={busy}>Enregistrer</button>
				</div>
			{/if}
		</form>
	{/if}
</dialog>
