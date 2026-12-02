<script lang="ts">
	import { resolve } from '$app/paths';
	import { stageLink } from '#lib/print/input.js';
	import SketchPrintView from '#lib/print/SketchPrintView.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	{#if !data.sketch}<title>Sketch not found · Match Sketch</title>{/if}
</svelte:head>

{#if data.sketch}
	<SketchPrintView
		sketch={data.sketch}
		match={data.match}
		link={stageLink(location.origin, data.sketch, data.match)}
		homeHref={resolve('')}
		back={{
			href: resolve('/(app)/sketches/[id]', { id: data.sketch.id }),
			label: 'Back to sketch'
		}}
	/>
{:else}
	<main class="mx-auto max-w-2xl px-4 py-8">
		<h1 class="m-0 mb-3 font-display text-2xl tracking-wide uppercase">Sketch not found</h1>
		<p><a class="underline" href={resolve('')}>Back to your sketches</a></p>
	</main>
{/if}
