<script lang="ts">
	import { depthMapFor } from '#lib/geometry/depth-map.js';
	import { sketchTitle, type SketchRecord } from '#lib/store/records.js';
	import PrintDiagram from './PrintDiagram.svelte';

	/** A small picture of a sketch's diagram for lists: the whole bay, symbols shrunk, no labels. */
	let {
		sketch,
		title = sketchTitle(sketch),
		width = 120,
		height = 90
	}: { sketch: SketchRecord; title?: string; width?: number; height?: number } = $props();
	const depth = $derived(depthMapFor(sketch.document.scaleBreaks, sketch.depthFt));
</script>

<svg
	data-testid="sketch-thumbnail"
	role="img"
	aria-label="Diagram of {title}"
	{width}
	{height}
	viewBox="0 0 {width} {height}"
	class="block flex-none rounded-md border border-border bg-white"
>
	<PrintDiagram
		doc={sketch.document}
		canvas={{ widthFt: sketch.widthFt, depthFt: sketch.depthFt }}
		unit={sketch.unit}
		area={{ x: 3, y: 3, width: width - 6, height: height - 6 }}
		symbolPx={Math.max(6, height / 9)}
		{depth}
		bare
	/>
</svg>
