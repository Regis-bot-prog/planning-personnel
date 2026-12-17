<script lang="ts">
	import { auth } from '#lib/auth.svelte.js';
	import { LEAVE_STATUS, NOTICE_DAYS, cancelLeave, decideLeave, listColleagues, listLeaves, requestLeave, watchLeaves, type Leave } from '#lib/leaves.js';
	import { addDays, longDay, todayParis } from '#lib/week.js';
	import { frenchError } from '#lib/supabase.js';

	// Demandes de congés : l'employé demande des journées entières ; le gérant,
	// le responsable et l'assistant de ses employés acceptent ou refusent.
	const today = todayParis();
	const limit = addDays(today, NOTICE_DAYS);
	const isGerant = $derived(auth.me?.role === 'gerant');
	const readonly = $derived(!!auth.me?.preview);

	let leaves = $state<Leave[]>([]);
	let loaded = $state(false);
	let error = $state('');
	let info = $state('');

	async function load() {
		try {
			leaves = await listLeaves();
			loaded = true;
		} catch (e) {
			error = frenchError((e as Error).message);
		}
	}
	load();
	$effect(() => watchLeaves(() => load()));

	const mine = $derived(leaves.filter((l) => l.mine));
	const toDecide = $derived(leaves.filter((l) => l.can_decide));
	const others = $derived(leaves.filter((l) => !l.mine && !l.can_decide).slice(0, 60));

	const period = (l: Leave) => (l.start_day === l.end_day ? `le ${longDay(l.start_day)}` : `du ${longDay(l.start_day)} au ${longDay(l.end_day)}`);
	const nbDays = (l: Leave) => (Date.parse(l.end_day) - Date.parse(l.start_day)) / 86_400_000 + 1;

	// --- Nouvelle demande
	let start = $state('');
	let end = $state('');
	let comment = $state('');
	let colleague = $state('');
	let colleagues = $state<{ id: string; full_name: string }[]>([]);
	$effect(() => {
		if (auth.me && auth.me.role !== 'gerant') listColleagues().then((c) => (colleagues = c), () => {});
	});
	let sending = $state(false);
	const late = $derived(!!start && start < limit);
	$effect(() => {
		if (start && (!end || end < start)) end = start;
	});
	async function send(e: SubmitEvent) {
		e.preventDefault();
		error = info = '';
		if (late && !colleague) {
			error = 'Demande hors délai : indiquez le collègue avec qui vous vous êtes arrangé.';
			return;
		}
		sending = true;
		try {
			await requestLeave(start, end, comment, late ? colleague : null);
			info = 'Demande envoyée. Vous serez prévenu de la réponse.';
			start = end = comment = colleague = '';
			await load();
		} catch (err) {
			error = frenchError((err as Error).message);
		} finally {
			sending = false;
		}
	}

	async function cancel(l: Leave) {
		error = info = '';
		try {
			await cancelLeave(l.id);
			info = 'Demande annulée.';
			await load();
		} catch (err) {
			error = frenchError((err as Error).message);
		}
	}

	// --- Décision
	let dlg = $state<HTMLDialogElement>();
	let deciding = $state<{ leave: Leave; accept: boolean } | null>(null);
	let note = $state('');
	let busy = $state(false);
	function ask(leave: Leave, accept: boolean) {
		deciding = { leave, accept };
		note = '';
		error = '';
		dlg?.showModal();
	}
	async function decide() {
		if (!deciding) return;
		const { leave, accept } = deciding;
		if (!accept && !isGerant && !note.trim()) {
			error = 'Indiquez le motif du refus : il sera transmis au gérant.';
			return;
		}
		busy = true;
		error = info = '';
		try {
			await decideLeave(leave.id, accept, note);
			info = accept
				? `Congé de ${leave.full_name} accepté : « Congé » est posé sur le planning${leave.published ? ' (semaine publiée : à valider par le gérant)' : ''}.`
				: `Congé de ${leave.full_name} refusé.`;
			dlg?.close();
			await load();
		} catch (err) {
			error = frenchError((err as Error).message);
		} finally {
			busy = false;
		}
	}
</script>

<h2>Congés</h2>
{#if info}<p class="ok" role="status">{info}</p>{/if}
{#if error && !deciding}<p class="err" role="alert">{error}</p>{/if}

{#if toDecide.length}
	<section class="card">
		<h3>Demandes à traiter ({toDecide.length})</h3>
		{#each toDecide as l (l.id)}
			<div class="leave">
				<div>
					<b>{l.full_name}</b> · {period(l)} <span class="note">({nbDays(l)} jour{nbDays(l) > 1 ? 's' : ''})</span>
					{#if l.late}<span class="tag off">Hors délai{l.colleague_name ? ` · arrangement avec ${l.colleague_name}` : ''}</span>{/if}
					{#if l.published}<span class="tag">Planning déjà publié</span>{/if}
					{#if l.comment}<p class="note quote">« {l.comment} »</p>{/if}
				</div>
				{#if !readonly}
					<div class="acts">
						<button class="p" onclick={() => ask(l, true)}>Accepter</button>
						<button class="d" onclick={() => ask(l, false)}>Refuser</button>
					</div>
				{/if}
			</div>
		{/each}
	</section>
{/if}

{#if !isGerant}
	<section class="card">
		<h3>Demander un congé</h3>
		<form onsubmit={send}>
			<div class="row">
				<div><label class="f" for="ls">Premier jour</label><input class="full" id="ls" type="date" min={addDays(today, 1)} required bind:value={start} disabled={readonly} /></div>
				<div><label class="f" for="le">Dernier jour</label><input class="full" id="le" type="date" min={start || addDays(today, 1)} required bind:value={end} disabled={readonly} /></div>
			</div>
			{#if late}
				<p class="warn" role="note">
					Demande hors délai (moins de {NOTICE_DAYS} jours avant le congé). Elle ne pourra être acceptée qu'avec un arrangement avec un
					collègue : indiquez lequel.
				</p>
				<label class="f" for="lk">Collègue avec qui vous vous êtes arrangé (obligatoire)</label>
				<select class="full" id="lk" required bind:value={colleague} disabled={readonly}>
					<option value="">Choisir…</option>
					{#each colleagues as c (c.id)}<option value={c.id}>{c.full_name}</option>{/each}
				</select>
			{/if}
			<label class="f" for="lc">Commentaire (facultatif)</label>
			<textarea class="full" id="lc" rows="2" maxlength="1000" bind:value={comment} disabled={readonly}></textarea>
			<p class="note">Journées entières uniquement. Demande à faire au moins {NOTICE_DAYS} jours à l'avance.</p>
			<button class="p" type="submit" disabled={sending || readonly}>{sending ? 'Envoi…' : 'Envoyer la demande'}</button>
		</form>
	</section>

	<section class="card">
		<h3>Mes demandes</h3>
		{#each mine as l (l.id)}
			<div class="leave">
				<div>
					{period(l)} <span class="st st-{l.status}">{LEAVE_STATUS[l.status]}</span>
					{#if l.late}<span class="tag off">Hors délai{l.colleague_name ? ` · arrangement avec ${l.colleague_name}` : ''}</span>{/if}
					{#if l.decision_note}<p class="note quote">Réponse : « {l.decision_note} »</p>{/if}
				</div>
				{#if l.status === 'en_attente' && !readonly}<button onclick={() => cancel(l)}>Annuler</button>{/if}
			</div>
		{:else}
			<p class="note">{loaded ? 'Aucune demande pour le moment.' : 'Chargement…'}</p>
		{/each}
	</section>
{/if}

{#if isGerant || others.length}
	<section class="card">
		<h3>Historique</h3>
		{#each others as l (l.id)}
			<div class="leave">
				<div>
					<b>{l.full_name}</b> · {period(l)} <span class="st st-{l.status}">{LEAVE_STATUS[l.status]}</span>
					{#if l.late}<span class="tag off">Hors délai{l.colleague_name ? ` · arrangement avec ${l.colleague_name}` : ''}</span>{/if}
					{#if l.decided_by_name}<span class="note"> par {l.decided_by_name}</span>{/if}
					{#if l.status === 'en_attente'}<p class="note">À décider par le gérant ou par l'assistant qui gère tous ses points de vente.</p>{/if}
					{#if l.decision_note}<p class="note quote">« {l.decision_note} »</p>{/if}
				</div>
			</div>
		{:else}
			<p class="note">{loaded ? 'Aucune demande traitée pour le moment.' : 'Chargement…'}</p>
		{/each}
	</section>
{/if}

<dialog bind:this={dlg} onclose={() => (deciding = null)}>
	{#if deciding}
		<p style="margin:0 0 10px">
			{deciding.accept ? 'Accepter' : 'Refuser'} le congé de <b>{deciding.leave.full_name}</b> {period(deciding.leave)} ?
		</p>
		{#if deciding.accept}
			<p class="note">
				« Congé » sera posé sur ces jours, à la place des services prévus.
				{#if deciding.leave.published}La semaine est déjà publiée : elle passera « à valider » par le gérant, et le remplacement sera à prévoir.{/if}
			</p>
		{/if}
		<label class="f" for="dn">{deciding.accept ? 'Message (facultatif)' : isGerant ? 'Motif (facultatif)' : 'Motif du refus (obligatoire, transmis au gérant)'}</label>
		<textarea class="full" id="dn" rows="2" maxlength="1000" bind:value={note}></textarea>
		{#if error}<p class="err" role="alert">{error}</p>{/if}
		<div class="acts">
			<button onclick={() => dlg?.close()}>Annuler</button>
			<button class={deciding.accept ? 'p' : 'd'} disabled={busy} onclick={decide}>{deciding.accept ? 'Accepter' : 'Refuser'}</button>
		</div>
	{/if}
</dialog>

<style>
	.leave{display:flex;gap:12px;align-items:flex-start;justify-content:space-between;padding:10px 0;border-top:1px solid var(--line)}
	.leave:first-of-type{border-top:0}
	.leave .acts{display:flex;gap:6px;flex-shrink:0}
	.quote{margin:4px 0 0}
	.warn{background:#fff4e6;color:#8a4b00;border-radius:8px;padding:8px 10px;margin:8px 0}
	.st{display:inline-block;font-size:12px;padding:1px 8px;border-radius:99px;margin-left:4px}
	.st-en_attente{background:#fff4e6;color:#8a4b00}.st-acceptee{background:#e3f4ea;color:#1e5631}
	.st-refusee{background:var(--c);color:var(--ci)}.st-annulee{background:var(--j);color:var(--ji)}
	.row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
	h3{margin:0 0 8px;font-size:16px}
	form{display:grid;gap:6px}
</style>
