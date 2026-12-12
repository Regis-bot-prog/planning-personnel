<script lang="ts">
	import { auth } from '#lib/auth.svelte.js';
</script>

<div class="card">
	<h2 style="margin-top:0">Bonjour {auth.me?.full_name}</h2>
	<p class="note">Votre planning de la semaine s'affichera ici (étape « planning » en cours de construction).</p>
</div>
