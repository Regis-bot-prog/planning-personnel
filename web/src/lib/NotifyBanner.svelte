<script lang="ts">
	import { push } from './push.svelte.js';
	import { auth } from './auth.svelte.js';

	let hidden = $state(typeof localStorage !== 'undefined' && localStorage.getItem('notif-banner-hidden') === '1');
	const hide = () => {
		hidden = true;
		localStorage.setItem('notif-banner-hidden', '1');
	};
</script>

{#if !hidden && !auth.viewing && (push.status === 'default' || push.status === 'ios-install')}
	<div class="card noprint" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
		{#if push.status === 'ios-install'}
			<p style="margin:0;flex:1;min-width:220px">
				Pour être prévenu des changements sur iPhone, ajoutez l'application à l'écran d'accueil : touchez
				<b>Partager</b> (le carré avec une flèche) puis <b>Sur l'écran d'accueil</b>, et ouvrez-la depuis l'icône.
			</p>
		{:else}
			<p style="margin:0;flex:1;min-width:220px">Recevez une notification quand votre planning est publié ou modifié.</p>
			<button class="p" disabled={push.busy} onclick={() => push.subscribe()}>Activer les notifications</button>
		{/if}
		<button class="link" onclick={hide}>Plus tard</button>
	</div>
{/if}
{#if push.error}<p class="err">{push.error}</p>{/if}
