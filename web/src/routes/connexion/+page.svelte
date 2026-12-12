<script lang="ts">
	import { supabase, frenchError } from '#lib/supabase.js';
	import { normalizePhone } from '#lib/phone.js';

	// Connexion sans mot de passe : lien et code reçus par e-mail, ou code reçu par SMS.
	let mode = $state<'email' | 'sms'>('email');
	let email = $state('');
	let phone = $state('');
	let code = $state('');
	let sentTo = $state<string | null>(null);
	let busy = $state(false);
	let error = $state('');

	async function send(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		busy = true;
		try {
			if (mode === 'email') {
				const addr = email.trim().toLowerCase();
				const { error: err } = await supabase.auth.signInWithOtp({
					email: addr,
					options: { shouldCreateUser: false, emailRedirectTo: location.origin }
				});
				if (err) throw err;
				sentTo = addr;
			} else {
				const num = normalizePhone(phone);
				if (!num) throw new Error('Numéro de téléphone invalide.');
				const { error: err } = await supabase.auth.signInWithOtp({
					phone: num,
					options: { shouldCreateUser: false }
				});
				if (err) throw err;
				sentTo = num;
			}
		} catch (err) {
			error = frenchError((err as Error).message);
		} finally {
			busy = false;
		}
	}

	async function verify(e: SubmitEvent) {
		e.preventDefault();
		if (!sentTo) return;
		error = '';
		busy = true;
		const token = code.replace(/\s/g, '');
		const { error: err } =
			mode === 'email'
				? await supabase.auth.verifyOtp({ email: sentTo, token, type: 'email' })
				: await supabase.auth.verifyOtp({ phone: sentTo, token, type: 'sms' });
		busy = false;
		if (err) error = frenchError(err.message);
		// En cas de succès, la mise en page redirige automatiquement vers le planning.
	}
</script>

<div class="card narrow">
	<h2 style="margin-top:0">Connexion</h2>
	{#if !sentTo}
		<p class="note">Pas de mot de passe : vous recevez un lien ou un code à usage unique.</p>
		<form onsubmit={send}>
			{#if mode === 'email'}
				<label class="f" for="email">Adresse e-mail</label>
				<input class="full" id="email" type="email" autocomplete="email" required bind:value={email} />
			{:else}
				<label class="f" for="phone">Numéro de téléphone portable</label>
				<input class="full" id="phone" type="tel" autocomplete="tel" required bind:value={phone} placeholder="06 12 34 56 78" />
			{/if}
			{#if error}<p class="err" role="alert">{error}</p>{/if}
			<div class="acts">
				<button class="p full" type="submit" disabled={busy}>
					{mode === 'email' ? 'Recevoir mon lien de connexion' : 'Recevoir un code par SMS'}
				</button>
			</div>
		</form>
		<p class="note" style="margin-top:14px">
			{#if mode === 'email'}
				Pas d'adresse e-mail ? <button class="link" onclick={() => ((mode = 'sms'), (error = ''))}>Se connecter par SMS</button>
			{:else}
				<button class="link" onclick={() => ((mode = 'email'), (error = ''))}>Se connecter par e-mail</button>
			{/if}
		</p>
	{:else}
		<p>
			{#if mode === 'email'}
				Un e-mail vient d'être envoyé à <b>{sentTo}</b>. Touchez le lien qu'il contient, ou saisissez ici le code à 6 chiffres.
			{:else}
				Un code à 6 chiffres vient d'être envoyé au <b>{sentTo}</b>.
			{/if}
		</p>
		<p class="note">Le lien et le code ne fonctionnent qu'une fois et restent valables 24 heures.</p>
		<form onsubmit={verify}>
			<label class="f" for="code">Code reçu</label>
			<input class="full" id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required bind:value={code} />
			{#if error}<p class="err" role="alert">{error}</p>{/if}
			<div class="acts">
				<button type="button" onclick={() => ((sentTo = null), (code = ''), (error = ''))}>Retour</button>
				<button class="p" type="submit" disabled={busy}>Valider</button>
			</div>
		</form>
	{/if}
</div>
