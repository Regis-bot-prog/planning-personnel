<script lang="ts">
	import { push } from './push.svelte.js';
	import { auth } from './auth.svelte.js';

	// « Plus tard » cache le bandeau 7 jours, puis il revient tant que les alertes ne sont pas activées.
	const KEY = 'notif-banner-until';
	const WEEK = 7 * 24 * 3600 * 1000;
	let hidden = $state(typeof localStorage !== 'undefined' && Number(localStorage.getItem(KEY) ?? 0) > Date.now());
	const hide = () => {
		hidden = true;
		localStorage.setItem(KEY, String(Date.now() + WEEK));
	};
	// « Bloquées » : seulement sur téléphone (sur ordinateur, les alertes du téléphone suffisent).
	const phone = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
	const shown = ['default', 'ios-install', 'android-browser', ...(phone ? ['denied'] : [])];
</script>

{#if !hidden && !auth.viewing && shown.includes(push.status)}
	<div class="card noprint" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
		<p style="margin:0;flex:1;min-width:220px">
			{#if push.status === 'ios-install'}
				Pour être prévenu des changements sur iPhone, ajoutez l'application à l'écran d'accueil : touchez
				<b>Partager</b> (le carré avec une flèche) puis <b>Sur l'écran d'accueil</b>, et ouvrez-la depuis l'icône.
			{:else if push.status === 'android-browser'}
				Les notifications ne marchent pas dans cette fenêtre (ouverte depuis Gmail ou une autre application).
				Ouvrez <b>planning.maxi-pizz.fr</b> dans <b>Chrome</b>, touchez le menu <b>⋮</b> puis
				<b>Ajouter à l'écran d'accueil</b>, ouvrez l'application depuis l'icône et activez les notifications.
			{:else if push.status === 'denied'}
				Les notifications sont bloquées sur cet appareil. Pour les recevoir, autorisez-les dans les réglages
				du navigateur ou du téléphone (Notifications, puis Planning), puis rouvrez l'application.
			{:else}
				Recevez une notification quand votre planning est publié ou modifié.
			{/if}
		</p>
		{#if push.status === 'default'}
			<button class="p" disabled={push.busy} onclick={() => push.subscribe()}>Activer les notifications</button>
		{/if}
		<button class="link" onclick={hide}>Plus tard</button>
	</div>
{/if}
{#if push.error}<p class="err">{push.error}</p>{/if}
