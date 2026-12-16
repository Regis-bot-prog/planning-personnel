<script lang="ts">
	import { page } from '$app/state';
	import { auth } from '#lib/auth.svelte.js';
	import {
		deleteAgendaItem,
		listAssistants,
		loadAgenda,
		loadJournal,
		saveAgendaItem,
		saveJournal,
		setAgendaDone,
		type AgendaItem,
		type JournalEntry
	} from '#lib/journal.js';
	import { hhmm } from '#lib/rules.js';
	import { addDays, longDay, todayParis, weekDays, weekFromParam } from '#lib/week.js';
	import { frenchError } from '#lib/supabase.js';
	import WeekNav from '#lib/WeekNav.svelte';

	// Agenda et journal de bord de l'assistant de direction, semaine par semaine.
	// - Activités programmées : il les ajoute, modifie ou supprime tant que le jour n'est pas passé,
	//   et peut les cocher « faites » le jour même ou le lendemain.
	// - Compte rendu : une note par jour, modifiable le jour même et le lendemain.
	// Lui seul écrit, seul le gérant lit.
	const monday = $derived(weekFromParam(page.url.searchParams.get('semaine')));
	const isAsst = $derived(auth.me?.role === 'assistant' && !auth.me?.preview);
	const today = todayParis();
	const yesterday = addDays(today, -1);
	const noteEditable = (d: string) => isAsst && (d === today || d === yesterday);
	const isGerant = $derived(auth.me?.role === 'gerant' && !auth.me?.preview);
	// Programmer : l'assistant dans son agenda, le gérant dans celui de l'assistant affiché.
	const canPlan = (d: string) => (isAsst || isGerant) && d >= today;
	// Une activité du gérant : l'assistant peut seulement la cocher.
	const byGerant = (i: AgendaItem) => i.created_by != null && i.created_by !== i.person_id;
	const canEdit = (i: AgendaItem) => canPlan(i.day) && (isGerant || !byGerant(i));
	const canTick = (d: string) => isAsst && d >= yesterday && d <= today;

	let assistants = $state<{ id: string; full_name: string }[]>([]);
	let who = $state<string | null>(null);
	$effect(() => {
		if (!auth.me) return;
		if (auth.me.role === 'assistant') who = auth.me.id;
		else
			listAssistants().then((a) => {
				assistants = a;
				who ??= a[0]?.id ?? null;
			}, (e) => (error = frenchError((e as Error).message)));
	});

	let entries = $state<JournalEntry[]>([]);
	let items = $state<AgendaItem[]>([]);
	let drafts = $state<Record<string, string>>({});
	let error = $state('');
	let saved = $state<string | null>(null);
	let busy = $state<string | null>(null);

	async function load(m: string, person: string) {
		try {
			const [list, agenda] = await Promise.all([loadJournal(m, person), loadAgenda(m, person)]);
			if (m !== monday || person !== who) return;
			entries = list;
			items = agenda;
			drafts = Object.fromEntries(weekDays(m).map((d) => [d, list.find((e) => e.day === d)?.body ?? '']));
			error = '';
		} catch (e) {
			error = frenchError((e as Error).message);
		}
	}
	$effect(() => {
		if (who) load(monday, who);
	});

	const entryOf = (d: string) => entries.find((e) => e.day === d);
	const itemsOf = (d: string) => items.filter((i) => i.day === d);
	const at = (iso: string) => new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
	const timeOf = (i: AgendaItem) => (i.start_time ? hhmm(i.start_time) + (i.end_time ? '–' + hhmm(i.end_time) : '') : 'Dans la journée');

	async function saveNote(d: string) {
		if (!who) return;
		busy = d;
		error = '';
		try {
			await saveJournal(who, d, drafts[d] ?? '');
			saved = d;
			await load(monday, who);
		} catch (e) {
			error = frenchError((e as Error).message);
		} finally {
			busy = null;
		}
	}

	// Fenêtre d'ajout / modification d'une activité
	let dlg = $state<HTMLDialogElement>();
	let form = $state<{ id?: string; day: string; start: string; end: string; title: string } | null>(null);
	let formError = $state('');
	function openForm(day: string, item?: AgendaItem) {
		form = item
			? { id: item.id, day: item.day, start: hhmm(item.start_time), end: hhmm(item.end_time), title: item.title }
			: { day, start: '', end: '', title: '' };
		formError = '';
		queueMicrotask(() => dlg?.showModal());
	}
	async function submitForm(e: SubmitEvent) {
		e.preventDefault();
		if (!form || !who) return;
		if (!form.title.trim()) return (formError = "Indiquez l'activité.");
		if (form.day < today) return (formError = 'Choisissez un jour à venir (ou aujourd\'hui).');
		if (form.end && !form.start) return (formError = "Indiquez l'heure de début.");
		if (form.end && form.end <= form.start) return (formError = "L'heure de fin doit être après l'heure de début.");
		busy = 'form';
		try {
			await saveAgendaItem({ id: form.id, person_id: who, day: form.day, start_time: form.start || null, end_time: form.end || null, title: form.title });
			dlg?.close();
			await load(monday, who);
		} catch (err) {
			formError = frenchError((err as Error).message);
		} finally {
			busy = null;
		}
	}
	async function removeItem() {
		if (!form?.id || !who) return;
		busy = 'form';
		try {
			await deleteAgendaItem(form.id);
			dlg?.close();
			await load(monday, who);
		} catch (err) {
			formError = frenchError((err as Error).message);
		} finally {
			busy = null;
		}
	}
	async function tick(i: AgendaItem, done: boolean) {
		try {
			await setAgendaDone(i.id, done);
			i.done = done;
		} catch (err) {
			error = frenchError((err as Error).message);
		}
	}
</script>

<h2 style="margin-top:0">Agenda et journal de bord</h2>
<p class="note">
	{#if isAsst}
		Programmez vos activités à l'avance, cochez-les une fois faites, et notez le compte rendu de votre journée.
		Seul le gérant peut lire cet agenda. Une activité se modifie tant que son jour n'est pas passé ; le compte rendu se corrige le jour même et le lendemain.
	{:else}
		L'agenda de l'assistant de direction : ses activités programmées et son compte rendu de chaque journée. Vous seul le lisez.
		Vous pouvez aussi lui ajouter une activité : il est prévenu aussitôt, et pourra la cocher une fois faite.
	{/if}
</p>

{#if !isAsst && assistants.length > 1}
	<label class="f" for="who">Assistant</label>
	<select id="who" bind:value={who}>
		{#each assistants as a (a.id)}<option value={a.id}>{a.full_name}</option>{/each}
	</select>
{/if}

{#if auth.me?.role !== 'assistant' && assistants.length === 0 && auth.me}
	<p class="note">Aucun assistant de direction pour le moment. Créez-le dans « Équipe et droits » avec le rôle Assistant de direction.</p>
{:else}
	<WeekNav {monday} />
	{#if error}<p class="err" role="alert">{error}</p>{/if}
	<div class="agenda">
		{#each weekDays(monday) as d (d)}
			{@const e = entryOf(d)}
			{@const list = itemsOf(d)}
			<section class="aday" class:today={d === today} class:past={d < today} aria-label={longDay(d)}>
				<h3>{longDay(d)}{#if d === today}<span class="tag">Aujourd'hui</span>{/if}</h3>
				<div class="acol">
					<div class="asub">Activités prévues</div>
					{#each list as i (i.id)}
						<div class="aitem" class:done={i.done}>
							{#if canTick(d)}
								<input type="checkbox" checked={i.done} aria-label="Fait : {i.title}" onchange={(ev) => tick(i, ev.currentTarget.checked)} />
							{:else if i.done}<span class="chk" title="Fait">✓</span>{/if}
							<span class="atime">{timeOf(i)}</span>
							<span class="atitle">{i.title}</span>
							{#if byGerant(i)}<span class="tag by">{isGerant ? 'Ajoutée par vous' : 'Ajoutée par le gérant'}</span>{/if}
							{#if canEdit(i)}<button class="link" onclick={() => openForm(d, i)}>Modifier</button>{/if}
						</div>
					{:else}
						<p class="note" style="margin:2px 0">Rien de prévu.</p>
					{/each}
					{#if canPlan(d)}<button class="add" onclick={() => openForm(d)}>+ Ajouter une activité</button>{/if}
				</div>
				<div class="acol">
					<div class="asub">Compte rendu {#if e}<small class="note">· modifié le {at(e.updated_at)}</small>{/if}</div>
					{#if noteEditable(d)}
						<textarea rows="4" aria-label="Compte rendu du {longDay(d)}" bind:value={drafts[d]} placeholder="Ce que vous avez fait : visites, réunions, livraisons, problèmes rencontrés…"></textarea>
						<div class="acts" style="margin-top:6px">
							{#if saved === d && busy !== d}<span class="ok" role="status">Enregistré</span>{/if}
							<button class="p" disabled={busy === d} onclick={() => saveNote(d)}>Enregistrer</button>
						</div>
					{:else if e?.body}
						<p class="jb">{e.body}</p>
					{:else}
						<p class="note" style="margin:2px 0">{d > today ? '—' : 'Rien de noté.'}</p>
					{/if}
				</div>
			</section>
		{/each}
	</div>
{/if}

{#if form}
	<dialog bind:this={dlg} onclose={() => (form = null)}>
		<h3 style="margin:0 0 8px">{form.id ? "Modifier l'activité" : 'Nouvelle activité'}</h3>
		<form onsubmit={submitForm}>
			<label class="f" for="ad">Jour</label>
			<input class="full" id="ad" type="date" min={today} required bind:value={form.day} />
			<div class="row">
				<div><label class="f" for="as">Début (facultatif)</label><input class="full" id="as" type="time" bind:value={form.start} /></div>
				<div><label class="f" for="ae">Fin (facultatif)</label><input class="full" id="ae" type="time" bind:value={form.end} /></div>
			</div>
			<label class="f" for="at">Activité</label>
			<textarea class="full" id="at" rows="3" maxlength="500" required bind:value={form.title} placeholder="Ex. : visite HOUDAIN, inventaire, rendez-vous fournisseur…"></textarea>
			{#if formError}<p class="err" role="alert">{formError}</p>{/if}
			<div class="acts">
				{#if form.id}<button type="button" class="d" disabled={busy === 'form'} onclick={removeItem}>Supprimer</button>{/if}
				<button type="button" onclick={() => dlg?.close()}>Annuler</button>
				<button class="p" type="submit" disabled={busy === 'form'}>Enregistrer</button>
			</div>
		</form>
	</dialog>
{/if}
