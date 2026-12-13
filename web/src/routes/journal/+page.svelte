<script lang="ts">
	import { page } from '$app/state';
	import { auth } from '#lib/auth.svelte.js';
	import { listAssistants, loadJournal, saveJournal, type JournalEntry } from '#lib/journal.js';
	import { addDays, longDay, todayParis, weekDays, weekFromParam } from '#lib/week.js';
	import { frenchError } from '#lib/supabase.js';
	import WeekNav from '#lib/WeekNav.svelte';

	// Journal de bord de l'assistant de direction : il note sa journée,
	// seul le gérant peut le lire. Une note se corrige le jour même et le lendemain.
	const monday = $derived(weekFromParam(page.url.searchParams.get('semaine')));
	const isAsst = $derived(auth.me?.role === 'assistant');
	const today = todayParis();
	const editable = (d: string) => isAsst && !auth.me?.preview && (d === today || d === addDays(today, -1));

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
	let drafts = $state<Record<string, string>>({});
	let error = $state('');
	let saved = $state<string | null>(null);
	let busy = $state<string | null>(null);

	async function load(m: string, person: string) {
		try {
			const list = await loadJournal(m, person);
			if (m !== monday || person !== who) return;
			entries = list;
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
	const at = (iso: string) => new Date(iso).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

	async function save(d: string) {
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
</script>

<h2 style="margin-top:0">Journal de bord</h2>
<p class="note">
	{#if isAsst}
		Notez ce que vous faites dans la journée. Seul le gérant peut lire ce journal. Une note se corrige le jour même et le lendemain, ensuite elle est figée.
	{:else}
		Le compte rendu quotidien de l'assistant de direction. Lui seul l'écrit, vous seul le lisez.
	{/if}
</p>

{#if !isAsst && assistants.length > 1}
	<label class="f" for="who">Assistant</label>
	<select id="who" bind:value={who}>
		{#each assistants as a (a.id)}<option value={a.id}>{a.full_name}</option>{/each}
	</select>
{/if}

{#if !isAsst && assistants.length === 0 && auth.me}
	<p class="note">Aucun assistant de direction pour le moment. Créez-le dans « Équipe et droits » avec le rôle Assistant de direction.</p>
{:else}
	<WeekNav {monday} />
	{#if error}<p class="err" role="alert">{error}</p>{/if}
	{#each weekDays(monday) as d (d)}
		{@const e = entryOf(d)}
		{#if editable(d) || e?.body || d === today}
			<div class="card journal" class:today={d === today}>
				<div class="jh">
					<b style="text-transform:capitalize">{longDay(d)}</b>
					{#if e}<small class="note">modifié le {at(e.updated_at)}</small>{/if}
				</div>
				{#if editable(d)}
					<textarea rows="6" aria-label="Note du {longDay(d)}" bind:value={drafts[d]} placeholder="Ce que vous avez fait aujourd'hui : visites, réunions, livraisons, problèmes rencontrés…"></textarea>
					<div class="acts" style="margin-top:8px">
						{#if saved === d && busy !== d}<span class="ok" role="status">Enregistré</span>{/if}
						<button class="p" disabled={busy === d} onclick={() => save(d)}>Enregistrer</button>
					</div>
				{:else if e?.body}
					<p class="jb">{e.body}</p>
				{:else}
					<p class="note" style="margin:0">Rien de noté pour l'instant.</p>
				{/if}
			</div>
		{/if}
	{/each}
	{#if !weekDays(monday).some((d) => editable(d) || entryOf(d)?.body || d === today)}
		<p class="note">Aucune note cette semaine.</p>
	{/if}
{/if}
