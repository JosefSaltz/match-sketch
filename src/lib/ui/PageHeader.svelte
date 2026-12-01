<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import Button from './Button.svelte';
	import PanelHeader from './PanelHeader.svelte';

	/** Where the items render: inline in the bar, or stacked in the menu drawer. */
	export type ItemsPlace = 'bar' | 'menu';

	type Props = {
		/** The left side of the bar (the wordmark); it stays in the bar at every width. */
		brand: Snippet;
		/** The page's actions; rendered for the bar or the menu, whichever they fit. */
		items: Snippet<[ItemsPlace]>;
	};
	let { brand, items }: Props = $props();

	const uid = $props.id();
	const menuId = `${uid}-menu`;
	const titleId = `${uid}-menu-title`;

	let menu = $state<HTMLDialogElement>();
	/** True when the items wouldn't fit beside the brand on one row: they move into the menu. */
	let folded = $state(false);
	let menuOpen = $state(false);

	/**
	 * Folds the items into the menu whenever they wouldn't fit beside the brand, so the bar never
	 * wraps. The probe is an invisible copy of the items in one row, so their full width is known
	 * even while they sit in the menu; it, the brand and the row are re-measured as they resize.
	 */
	const foldToFit: Attachment<HTMLElement> = (row) => {
		const brandBox = row.querySelector<HTMLElement>('[data-brand]');
		const probe = row.querySelector<HTMLElement>('[data-probe]');
		if (!brandBox || !probe) return;
		const measure = () => {
			const style = getComputedStyle(row);
			const room = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
			const needed =
				brandBox.getBoundingClientRect().width +
				(parseFloat(style.columnGap) || 0) +
				probe.getBoundingClientRect().width;
			// A local, not `folded`: reading state here would re-run the attachment on every fold.
			const fits = needed <= room + 0.5;
			folded = !fits;
			// Unfolding (a wider window, a rotated phone) removes the menu, open or not.
			if (fits) menuOpen = false;
		};
		const observer = new ResizeObserver(measure);
		for (const el of [row, brandBox, probe]) observer.observe(el);
		measure();
		return () => observer.disconnect();
	};

	function openMenu() {
		menu?.showModal();
		menuOpen = true;
	}

	function closeMenu() {
		menu?.close();
	}

	/**
	 * Any action in the menu closes it first, in the capture phase, so a dialog the action opens
	 * isn't stacked over the drawer, and focus returns to the menu button when that dialog closes.
	 */
	function closeBeforeAction(e: MouseEvent) {
		if (e.target instanceof Element && e.target.closest('a, button')) closeMenu();
	}
</script>

<header class="bg-theme border-b-[3px] border-black">
	<div {@attach foldToFit} class="relative mx-auto flex max-w-6xl items-center gap-3 px-4 py-4">
		<div data-brand class="mr-auto shrink-0">{@render brand()}</div>
		{#if folded}
			<Button
				variant="icon"
				aria-label="Menu"
				title="Menu"
				aria-haspopup="dialog"
				aria-expanded={menuOpen}
				aria-controls={menuId}
				onclick={openMenu}
			>
				<svg
					class="size-6 fill-none stroke-current stroke-2"
					viewBox="0 0 24 24"
					stroke-linecap="round"
					aria-hidden="true"
				>
					<path d="M4 7h16M4 12h16M4 17h16" />
				</svg>
			</Button>
		{:else}
			<div class="flex shrink-0 items-center gap-3">{@render items('bar')}</div>
		{/if}
		<!-- Clipped so its full width never widens the page; never seen, read out or focused. -->
		<div class="pointer-events-none invisible absolute inset-0 overflow-hidden" aria-hidden="true">
			<div data-probe class="flex w-max items-center gap-3" inert>
				{@render items('bar')}
			</div>
		</div>
	</div>
</header>

{#if folded}
	<!-- Slides in from the right like the editor's menu drawer; a modal, so focus stays inside. -->
	<dialog
		bind:this={menu}
		id={menuId}
		aria-labelledby={titleId}
		class={[
			'fixed inset-y-0 right-0 left-auto m-0 flex h-dvh max-h-none w-[min(20rem,88vw)] max-w-none flex-col overflow-y-auto border-0 border-l-[3px] border-black bg-white p-0 text-text shadow-[-6px_0_0_#000] not-open:hidden',
			'translate-x-full transition-[translate,overlay,display] transition-discrete duration-250 ease-drawer open:translate-x-0 starting:open:translate-x-full motion-reduce:transition-none',
			'backdrop:bg-black/40 backdrop:opacity-0 backdrop:transition-[opacity,overlay,display] backdrop:transition-discrete backdrop:duration-250 open:backdrop:opacity-100 starting:open:backdrop:opacity-0 motion-reduce:backdrop:transition-none'
		]}
		onclose={() => (menuOpen = false)}
		onclick={(e) => {
			// A click on the dialog box itself, not its contents, is a click on the backdrop.
			if (e.target === e.currentTarget) closeMenu();
		}}
	>
		<PanelHeader title="Menu" id={titleId}>
			{#snippet actions()}
				<Button
					variant="icon"
					aria-label="Close menu"
					title="Close menu"
					aria-expanded={menuOpen}
					aria-controls={menuId}
					onclick={closeMenu}
				>
					<svg
						class="size-5 fill-none stroke-current stroke-2"
						viewBox="0 0 24 24"
						stroke-linecap="round"
						aria-hidden="true"
					>
						<path d="M6 6l12 12M18 6 6 18" />
					</svg>
				</Button>
			{/snippet}
		</PanelHeader>
		<div class="grid content-start" onclickcapture={closeBeforeAction} role="presentation">
			{@render items('menu')}
		</div>
	</dialog>
{/if}
