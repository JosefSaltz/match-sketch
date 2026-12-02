<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import EditorView from '#lib/editor/components/EditorView.svelte';
	import { effectiveStageNumber, sketchTitle } from '#lib/store/records.js';
	import { syncState } from '#lib/sync/loop.svelte.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/** The last pull revision acted on; plain, so handling it doesn't re-run the effect. */
	let handled = 0;

	$effect(() => {
		const revision = syncState.revision;
		if (revision === handled) return;
		handled = revision;
		const sketch = data.sketch;
		// Re-read when a pull changed this sketch, or when the sketch wasn't here yet (a link opened
		// on a device before its first pull).
		const changed = syncState.changed.some((c) => c.table === 'sketches' && c.id === sketch?.id);
		if (!sketch || changed) untrack(() => void invalidateAll());
	});
</script>

<svelte:head>
	<title
		>{data.sketch
			? `${sketchTitle(data.sketch, effectiveStageNumber(data.sketch, data.match?.order ?? null))} · Match Sketch`
			: 'Sketch not found · Match Sketch'}</title
	>
</svelte:head>

{#if data.sketch}
	{#key `${data.sketch.id}:${data.sketch.version}`}
		<EditorView sketch={data.sketch} match={data.match} onstale={() => void invalidateAll()} />
	{/key}
{:else}
	<main class="mx-auto max-w-2xl px-4 py-8">
		<h1 class="m-0 mb-3 font-display text-2xl tracking-wide uppercase">Sketch not found</h1>
		<p><a class="underline" href={resolve('')}>Back to your sketches</a></p>
	</main>
{/if}
