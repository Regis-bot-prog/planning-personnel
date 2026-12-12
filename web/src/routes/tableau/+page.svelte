<script lang="ts">
	import { auth } from '#lib/auth.svelte.js';
	import { ROLE_LABEL } from '#lib/types.js';
</script>

<div class="card">
	<h2 style="margin-top:0">Bonjour {auth.me?.full_name}</h2>
	<p class="note">
		{auth.me ? ROLE_LABEL[auth.me.role] : ''}{auth.me?.role === 'responsable'
			? ` · ${auth.siteName(auth.me.home_site)} · ${auth.me.manager_level === 'modification' ? 'lecture et modification' : 'lecture seule'}`
			: ''}
	</p>
	<p class="note">Le tableau du planning s'affichera ici (étape « planning » en cours de construction).</p>
</div>
