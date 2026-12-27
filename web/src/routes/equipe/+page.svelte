<script lang="ts">
	import { auth } from '#lib/auth.svelte.js';
	import { normalizePhone } from '#lib/phone.js';
	import { changeBase, changeSite, listPeople, renameSite, savePerson, setSiteCycle, teamAction, teamStatus, type PersonInput, type TeamStatus } from '#lib/team.js';
	import { ROLE_LABEL, type Person, type Role, type Level } from '#lib/types.js';
	import { mySites } from '#lib/rules.js';
	import { goto } from '$app/navigation';
	import { mondayOf, todayParis } from '#lib/week.js';
	import { workDays } from '#lib/overtime.js';
	const shortDate = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

	// Écran du gérant : employés, responsables, droits et points de vente.
	// L'assistant de direction y gère les employés de ses établissements.
	const isAsst = $derived(auth.me?.role === 'assistant');
	const mine = $derived(mySites(auth.me));
	const isGerantMe = $derived(auth.me?.role === 'gerant');
	const canManage = (p: Person) =>
		!auth.me?.preview &&
		p.id !== auth.me?.id &&
		(isGerantMe ||
			(isAsst && p.role === 'employe' && p.home_site != null && mine.includes(p.home_site) && (p.second_site == null || mine.includes(p.second_site))));
	const canEdit = (p: Person) => isGerantMe || canManage(p);
	const canPreview = (p: Person) => isGerantMe && p.active && !!p.auth_user_id && p.id !== auth.me?.id;
	async function preview(p: Person) {
		error = '';
		try {
			await auth.startViewAs(p.id, mondayOf(todayParis()));
			goto('/');
		} catch (e) {
			error = (e as Error).message;
		}
	}
	const formSites = $derived(isAsst ? auth.sites.filter((s) => mine.includes(s.id)) : auth.sites);
	let people = $state<Person[]>([]);
	let loading = $state(true);
	let error = $state('');
	let info = $state('');
	let showInactive = $state(false);
	let status = $state<Map<string, TeamStatus>>(new Map());
	const parisDay = (d: Date) => d.toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
	const lastSeen = (iso: string) => {
		const d = new Date(iso);
		const time = d.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
		if (parisDay(d) === parisDay(new Date())) return `aujourd'hui à ${time}`;
		if (parisDay(d) === parisDay(new Date(Date.now() - 86_400_000))) return `hier à ${time}`;
		return 'le ' + d.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short' });
	};

	// Numéro de chargement : une réponse plus ancienne n'écrase jamais une plus récente.
	let seq = 0;
	async function load() {
		loading = true;
		const n = ++seq;
		try {
			const list = await listPeople();
			// Le suivi est un plus : s'il échoue, la liste reste affichée.
			const st = await teamStatus().catch(() => new Map());
			if (n !== seq) return;
			people = list;
			status = st;
			error = '';
		} catch (e) {
			error = (e as Error).message;
		} finally {
			loading = false;
		}
	}
	load();

	// Mise à jour discrète (sans « Chargement… ») : en revenant sur l'application et toutes les
	// 30 secondes, pour voir sans relancer qu'une personne a accepté l'invitation.
	async function refresh() {
		if (document.visibilityState !== 'visible' || loading || saving || acting) return;
		const n = ++seq;
		try {
			const [list, st] = await Promise.all([listPeople(), teamStatus()]);
			if (n !== seq) return;
			people = list;
			status = st;
		} catch {
			/* on réessaiera au prochain passage */
		}
	}
	$effect(() => {
		const events = ['focus', 'pageshow', 'online'] as const;
		document.addEventListener('visibilitychange', refresh);
		for (const ev of events) window.addEventListener(ev, refresh);
		const poll = setInterval(refresh, 30_000);
		return () => {
			clearInterval(poll);
			document.removeEventListener('visibilitychange', refresh);
			for (const ev of events) window.removeEventListener(ev, refresh);
		};
	});

	// Gérants à part, en haut de la liste, puis la direction, puis l'équipe.
	const group = (p: Person) => (p.role === 'gerant' ? 0 : p.role === 'assistant' ? 1 : 2);
	const GROUP_LABEL = ['Direction', 'Assistant', 'Équipe'];
	const visible = $derived(people.filter((p) => showInactive || p.active).sort((a, b) => group(a) - group(b)));

	// --- Fiche (création / modification)
	let dlg = $state<HTMLDialogElement>();
	let editId = $state<string | null>(null);
	let form = $state({
		full_name: '',
		email: '',
		phone: '',
		sms_consent: false,
		role: 'employe' as Role,
		home_site: 1 as number | null,
		second_site: null as number | null,
		managed_sites: [] as number[],
		weekly_base: 35,
		base_from: '',
		cp_days: 5,
		end_date: '',
		site_from: '',
		manager_level: 'lecture' as Level
	});
	// Base changée sur une fiche existante : à partir de quelle semaine ?
	const oldBase = $derived(editId ? Number(people.find((p) => p.id === editId)?.weekly_base ?? 0) : null);
	const baseChanged = $derived(oldBase != null && Number(form.weekly_base) !== oldBase);
	// Point de vente changé sur une fiche existante (hors gérant) : à partir de quelle semaine ?
	const oldSite = $derived(editId ? (people.find((p) => p.id === editId)?.home_site ?? null) : null);
	const oldSecond = $derived(editId ? (people.find((p) => p.id === editId)?.second_site ?? null) : null);
	const siteChanged = $derived(
		editId != null && form.role !== 'gerant' && oldSite != null && (form.home_site !== oldSite || (form.second_site === form.home_site ? null : form.second_site) !== oldSecond)
	);
	let formError = $state('');
	let saving = $state(false);

	function openForm(p: Person | null) {
		editId = p?.id ?? null;
		formError = '';
		form = {
			full_name: p?.full_name ?? '',
			email: p?.email ?? '',
			phone: p?.phone ?? '',
			sms_consent: Boolean(p?.sms_consent_at),
			role: p?.role ?? 'employe',
			home_site: p?.home_site ?? formSites[0]?.id ?? 1,
			second_site: p?.second_site ?? null,
			managed_sites: [...(p?.managed_sites ?? [])],
			weekly_base: Number(p?.weekly_base ?? 35),
			base_from: mondayOf(todayParis()),
			end_date: p?.end_date ?? '',
			site_from: mondayOf(todayParis()),
			cp_days: Number(p?.cp_days ?? workDays(Number(p?.weekly_base ?? 35))),
			manager_level: p?.manager_level ?? 'lecture'
		};
		dlg?.showModal();
	}

	async function submitForm(e: SubmitEvent) {
		e.preventDefault();
		formError = '';
		const phone = form.phone.trim() ? normalizePhone(form.phone) : null;
		if (form.phone.trim() && !phone) return (formError = 'Numéro de téléphone invalide.');
		if (!form.email.trim() && !phone) return (formError = 'Renseignez un e-mail ou un téléphone pour pouvoir inviter la personne.');
		if (form.role === 'assistant' && !form.managed_sites.length) return (formError = "Cochez au moins un établissement pour l'assistant.");
		const existing = people.find((p) => p.id === editId);
		const input: PersonInput = {
			full_name: form.full_name.trim(),
			email: form.email.trim().toLowerCase() || null,
			phone,
			sms_consent_at: form.sms_consent && phone ? (existing?.sms_consent_at ?? new Date().toISOString()) : null,
			role: form.role,
			home_site: form.role === 'gerant' ? form.home_site || null : form.home_site,
			second_site: form.role === 'gerant' || form.second_site === form.home_site ? null : form.second_site,
			managed_sites: form.role === 'assistant' ? form.managed_sites : [],
			weekly_base: Math.max(0, Math.min(60, Number(form.weekly_base) || 0)),
			cp_days: form.role === 'gerant' ? null : Math.max(1, Math.min(6, Math.round(Number(form.cp_days)) || 5)),
			manager_level: form.role === 'responsable' ? form.manager_level : null,
			end_date: form.role === 'gerant' ? null : form.end_date || null
		};
		saving = true;
		try {
			if (editId && (baseChanged || siteChanged)) {
				// La fiche d'abord (base et point de vente inchangés), puis les changements datés.
				await savePerson(editId, {
					...input,
					weekly_base: baseChanged ? (oldBase ?? input.weekly_base) : input.weekly_base,
					home_site: siteChanged ? oldSite : input.home_site,
					second_site: siteChanged ? oldSecond : input.second_site
				});
				if (baseChanged) await changeBase(editId, input.weekly_base, form.base_from || mondayOf(todayParis()));
				if (siteChanged && input.home_site != null) await changeSite(editId, input.home_site, input.second_site, form.site_from || mondayOf(todayParis()));
			} else await savePerson(editId, input);
			dlg?.close();
			info = editId ? 'Fiche enregistrée.' : `${input.full_name} a été ajouté(e). Pensez à l'inviter.`;
			await load();
		} catch (err) {
			formError = (err as Error).message;
		} finally {
			saving = false;
		}
	}

	// --- Actions sur l'accès
	let confirmDlg = $state<HTMLDialogElement>();
	let toRemove = $state<Person | null>(null);
	let acting = $state<string | null>(null);

	async function act(action: 'inviter' | 'retirer' | 'reactiver', p: Person) {
		acting = p.id;
		error = '';
		info = '';
		try {
			const r = await teamAction(action, p.id);
			info =
				action === 'inviter'
					? `Invitation envoyée à ${p.full_name} par ${r.canal === 'sms' ? 'SMS' : 'e-mail'}.`
					: action === 'retirer'
						? `${p.full_name} a été retiré(e) : son accès est coupé.`
						: `${p.full_name} a de nouveau accès.`;
			await load();
		} catch (err) {
			error = (err as Error).message;
		} finally {
			acting = null;
		}
	}

	function askRemove(p: Person) {
		toRemove = p;
		confirmDlg?.showModal();
	}

	// --- Points de vente
	let siteNames = $state<Record<number, string>>({});
	$effect(() => {
		siteNames = Object.fromEntries(auth.sites.map((s) => [s.id, s.name]));
	});
	async function toggleCycle(id: number, on: boolean) {
		try {
			await setSiteCycle(id, on);
			await auth.refresh();
			info = on ? 'Cycle S1 à S4 affiché pour ce point de vente.' : 'Cycle S1 à S4 masqué pour ce point de vente.';
		} catch (err) {
			error = (err as Error).message;
		}
	}
	async function saveSite(id: number) {
		const name = (siteNames[id] ?? '').trim();
		if (!name || name === auth.siteName(id)) return;
		try {
			await renameSite(id, name);
			await auth.refresh();
			info = 'Point de vente renommé.';
		} catch (err) {
			error = (err as Error).message;
		}
	}
</script>

<h2>Équipe et droits</h2>
{#if error}<p class="err" role="alert">{error}</p>{/if}
{#if info}<p class="ok" role="status">{info}</p>{/if}

<div class="card">
	<div class="row" style="align-items:center">
		<label style="flex:2"><input type="checkbox" bind:checked={showInactive} /> Afficher les personnes retirées</label>
		{#if !auth.me?.preview}<div style="flex:0;text-align:right"><button class="p" onclick={() => openForm(null)}>Ajouter une personne</button></div>{/if}
	</div>
	{#if loading}
		<p class="note">Chargement…</p>
	{:else}
		<div class="scroll">
			<table>
				<thead>
					<tr><th>Nom</th><th>Rôle</th><th>Point de vente</th><th>Base</th><th>Accès</th><th></th></tr>
				</thead>
				<tbody>
					{#each visible as p, i (p.id)}
						{#if i === 0 || group(visible[i - 1]) !== group(p)}
							<tr class="grp"><th colspan="6">{GROUP_LABEL[group(p)]}</th></tr>
						{/if}
						<tr>
							<td><b>{p.full_name}</b><br /><small class="note">{p.email ?? p.phone ?? 'sans coordonnées'}</small></td>
							<td>
								{ROLE_LABEL[p.role]}
								{#if p.role === 'responsable'}
									<br /><span class="tag on">{p.manager_level === 'modification' ? 'Modification' : 'Lecture seule'}</span>
								{/if}
							</td>
							<td>
								{p.role === 'gerant' ? 'Tous' : auth.siteName(p.home_site)}{#if p.second_site}<br />+ {auth.siteName(p.second_site)}{/if}
								{#if p.site_from && p.prev_home_site && p.site_from > mondayOf(todayParis())}<br /><small class="note">avant le {shortDate(p.site_from)} : {auth.siteName(p.prev_home_site)}{p.prev_second_site ? ` + ${auth.siteName(p.prev_second_site)}` : ''}</small>{/if}
								{#if p.end_date}<br /><small class="note" class:ended={p.end_date < todayParis()}>Fin de contrat le {shortDate(p.end_date)}</small>{/if}
								{#if p.role === 'assistant'}<br /><small class="note">Gère : {p.managed_sites.map((x) => auth.siteName(x)).join(', ')}</small>{/if}
							</td>
							<td style="white-space:nowrap">{p.role === 'gerant' ? '' : `${p.weekly_base} h`}</td>
							<td>
								{#if !p.active}<span class="tag off">Retiré</span>
								{:else if p.auth_user_id}
									{@const st = status.get(p.id)}
									{#if st?.last_sign_in_at}
										<span class="tag on nw">Connecté</span><br /><small class="note">dernière activité {lastSeen(st.last_sign_in_at)}</small>
									{:else}
										<span class="tag nw">Invité</span><br /><small class="note">pas encore connecté</small>
									{/if}
									{#if st?.alerts}<br /><span class="tag on nw">Alertes activées</span>{/if}
								{:else}<span class="tag">Pas encore invité</span>{/if}
							</td>
							<td style="white-space:nowrap">
								{#if p.active}
									{#if canEdit(p)}<button onclick={() => openForm(p)}>Modifier</button>{/if}
									{#if canPreview(p)}<button onclick={() => preview(p)}>Voir comme</button>{/if}
									{#if canManage(p)}
										<button disabled={acting === p.id} onclick={() => act('inviter', p)}>
											{p.auth_user_id ? 'Renvoyer le lien' : 'Inviter'}
										</button>
										<button class="d" disabled={acting === p.id} onclick={() => askRemove(p)}>Retirer</button>
									{/if}
								{:else if canManage(p)}
									<button disabled={acting === p.id} onclick={() => act('reactiver', p)}>Réactiver</button>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>

{#if isGerantMe}
<div class="card">
	<h3 style="margin-top:0">Points de vente</h3>
	{#each auth.sites as s (s.id)}
		<div class="row" style="margin-bottom:8px">
			<input aria-label="Nom du point de vente {s.id}" bind:value={siteNames[s.id]} onchange={() => saveSite(s.id)} />
			<label style="flex:0 0 auto;display:flex;gap:6px;align-items:center;font-size:14px;white-space:nowrap">
				<input type="checkbox" checked={s.show_cycle} onchange={(e) => toggleCycle(s.id, e.currentTarget.checked)} /> Cycle S1 à S4
			</label>
		</div>
	{/each}
</div>
{/if}

<dialog bind:this={dlg}>
	<form onsubmit={submitForm}>
		<h3 style="margin:0">{editId ? 'Modifier la fiche' : 'Ajouter une personne'}</h3>
		<label class="f" for="fn">Nom et prénom</label>
		<input class="full" id="fn" required maxlength="100" bind:value={form.full_name} />
		<label class="f" for="fe">E-mail</label>
		<input class="full" id="fe" type="email" bind:value={form.email} />
		<label class="f" for="fp">Téléphone portable (pour un employé sans e-mail)</label>
		<input class="full" id="fp" type="tel" bind:value={form.phone} placeholder="06 12 34 56 78" />
		{#if form.phone.trim()}
			<label style="display:block;margin-top:8px;font-size:14px">
				<input type="checkbox" bind:checked={form.sms_consent} /> La personne accepte de recevoir des SMS (codes de connexion, avis de secours)
			</label>
		{/if}
		<div class="row">
			<div>
				<label class="f" for="fr">Rôle</label>
				<select class="full" id="fr" bind:value={form.role} disabled={isAsst}>
					<option value="employe">Employé</option>
					{#if !isAsst}
						<option value="responsable">Responsable d'équipe</option>
						<option value="assistant">Assistant de direction</option>
						<option value="gerant">Gérant</option>
					{/if}
				</select>
			</div>
			<div>
				<label class="f" for="fs">Point de vente de rattachement</label>
				<select class="full" id="fs" bind:value={form.home_site}>
					{#if form.role === 'gerant'}<option value={null}>Aucun</option>{/if}
					{#each formSites as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
				</select>
			</div>
		</div>
		{#if form.role === 'assistant'}
			<fieldset class="copy">
				<legend>Établissements dont il s'occupe (planning et équipe)</legend>
				<div class="days">
					{#each auth.sites as s (s.id)}
						<label><input type="checkbox" value={s.id} bind:group={form.managed_sites} /> {s.name}</label>
					{/each}
				</div>
			</fieldset>
		{/if}
		{#if form.role !== 'gerant'}
			<label class="f" for="fs2">Second point de vente (si la personne travaille toujours sur deux points)</label>
			<select class="full" id="fs2" bind:value={form.second_site}>
				<option value={null}>Aucun</option>
				{#each formSites.filter((s) => s.id !== form.home_site) as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
			</select>
			{#if siteChanged}
				<label class="f" for="fsd">Nouveaux points de vente à partir de la semaine du</label>
				<input id="fsd" type="date" bind:value={form.site_from} />
				<p class="note">Les semaines d'avant restent au planning de {auth.siteName(oldSite)}{oldSecond ? ` + ${auth.siteName(oldSecond)}` : ''}.</p>
			{/if}
			{#if form.role === 'responsable' && form.second_site}<p class="note" style="margin:6px 0 0">Ses droits de responsable d'équipe restent limités à son point de vente principal.</p>{/if}
		{/if}
		{#if form.role === 'responsable'}
			<label class="f" for="fl">Niveau d'accès</label>
			<select class="full" id="fl" bind:value={form.manager_level}>
				<option value="lecture">Lecture seule</option>
				<option value="modification">Lecture et modification du planning de son point de vente</option>
			</select>
		{/if}
		{#if form.role !== 'gerant'}
			<label class="f" for="fb">Base hebdomadaire (heures)</label>
			<input id="fb" type="number" min="0" max="60" step="0.5" bind:value={form.weekly_base} />
			{#if baseChanged}
				<label class="f" for="fbd">Nouvelle base à partir de la semaine du</label>
				<input id="fbd" type="date" bind:value={form.base_from} />
				<p class="note">Les semaines d'avant gardent l'ancienne base ({oldBase} h) : heures sup. et récap du mois ne changent pas pour elles. Si vous choisissez un autre jour que le lundi, le changement compte à partir du lundi de cette semaine.</p>
			{/if}
			<label class="f" for="fen">Fin de contrat (dernier jour travaillé, facultatif)</label>
			<input id="fen" type="date" bind:value={form.end_date} />
			{#if form.end_date}<p class="note">La personne n'apparaîtra plus au planning des semaines qui commencent après cette date, et aucun service ne pourra lui être donné après.</p>{/if}
			<label class="f" for="fcp">Jours de CP comptés pour une semaine complète de congé</label>
			<input id="fcp" type="number" min="1" max="6" step="1" bind:value={form.cp_days} />
		{/if}
		{#if formError}<p class="err" role="alert">{formError}</p>{/if}
		<div class="acts">
			<button type="button" onclick={() => dlg?.close()}>Annuler</button>
			<button class="p" type="submit" disabled={saving}>Enregistrer</button>
		</div>
	</form>
</dialog>

<dialog bind:this={confirmDlg}>
	<p style="margin:0">
		Retirer <b>{toRemove?.full_name}</b> ? Son accès est coupé immédiatement et ses services à venir sont supprimés.
		L'historique est conservé.
	</p>
	<div class="acts">
		<button onclick={() => confirmDlg?.close()}>Annuler</button>
		<button
			class="d"
			onclick={() => {
				confirmDlg?.close();
				if (toRemove) act('retirer', toRemove);
			}}>Retirer</button
		>
	</div>
</dialog>
