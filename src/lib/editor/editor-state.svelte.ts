import { getEntry } from '../catalog/index';
import { snapPoint, snapStepFeet } from '../geometry/snap';
import type { CanvasSize, Point, Size } from '../geometry/types';
import {
	angleFromPointer,
	resizeFromCorner,
	rotateWorld,
	type Corner
} from '../geometry/transform';
import {
	fitViewport,
	screenToWorld,
	worldToScreen,
	zoomAt,
	zoomLimitsFor,
	type Viewport
} from '../geometry/viewport';
import { depthMapFor, toDrawn, toTrue, type DepthMap } from '../geometry/depth-map';
import { gridChoice, gridSpacing, type GridChoice } from '../geometry/grid';
import {
	emptySketchDocument,
	type Anchor,
	type Meaning,
	type SketchDisplay,
	type SketchDocument,
	type StageBrief,
	type Step
} from '../model/sketch';
import { stepsFromText } from '../model/procedure';
import { markObjects, setStepArrows } from './walkthrough';
import type { Share } from '../model/share';
import { nextShare, type ShareAction } from '../store/share';
import { effectiveStageNumber, now, sketchTitle, type SketchRecord } from '../store/records';
import {
	addAnnotation,
	anchorAt,
	itemPosition,
	resolveAnchor,
	setAnchor,
	setText
} from './annotations';
import { movedBeyond, TAP_SLOP_PX } from './gestures';
import { createHistory, type History } from './history';
import {
	addObject,
	clampInside,
	deleteItems,
	duplicateObjects,
	MIN_SIZE_FT,
	moveItems,
	reorder,
	setObjectProps,
	type ObjectPatch
} from './ops';
import { SaveQueue, type SaveStatus } from './save-queue';
import { DragSwing } from './swing.svelte';
import { clickStepFt, gridCell } from './grid-cross';
import { dangerZones, NO_DANGER_ZONES, type DangerToggles, type ZoneSet } from '../safety/zones';

export type { SaveStatus };

export type NudgeDir = 'left' | 'right' | 'up' | 'down';

/** The match a sketch belongs to: its name, and its sketches' ids in stage order. */
export type MatchContext = { id: string; name: string; order: string[] };

/** Palette tools that draw annotations instead of placing symbols. */
export type AnnotationTool = 'text' | 'arrow' | 'measure';

/** An in-progress drag of the selection, previewed until release. */
type MoveDrag = {
	ids: string[];
	anchorId: string;
	/** Screen offset from the press to the grabbed item's position, kept under the pointer. */
	grab: Point;
	base: SketchDocument;
	/** Where the press started on screen; nothing moves until the pointer leaves the slop. */
	startScreen: Point;
	slopPx: number;
	started: boolean;
	/** The grid cell the grabbed item was last in, for drag clicks. */
	cell?: string;
};

/** An in-progress drag of a resize or rotate handle, previewed until release. */
type HandleDrag =
	| { kind: 'resize'; id: string; corner: Corner; grab: Point; base: SketchDocument }
	| { kind: 'rotate'; id: string; base: SketchDocument };

/**
 * An in-progress drag of an arrow or measure line's end: drawing a new line (`isNew`, moving its
 * `to` end) or re-anchoring one end of an existing line. The other end stays at `fixed`.
 */
type LinkDrag = {
	id: string;
	isNew: boolean;
	type: 'arrow' | 'measure';
	end: 'from' | 'to';
	fixed: Anchor;
	base: SketchDocument;
};

/**
 * A line end attaches to a footprint (a box, a wall) only when pressed this close to its center;
 * elsewhere inside it is open ground, so the MD can measure from any point in a shooting area.
 */
export const ATTACH_PX = 16;

/** Rotation snaps to this many degrees unless Shift is held. */
export const ROTATE_SNAP_DEG = 15;

export type EditorDeps = {
	/** Writes the document to IndexedDB, stamped with the time of the edit. */
	save: (doc: SketchDocument, at: string) => Promise<void>;
	/** Called when a dragged item crosses a grid line (the editor plays a click). */
	onGridCross?: () => void;
	/** A synchronous copy of the newest edit that survives a reload (see store/journal). */
	journal?: { write: (doc: SketchDocument, at: string) => void; clear: () => void };
	/** Saves the sketch's share link (in order with document saves; see sketch-saver). */
	setShare?: (share: Share) => Promise<void>;
};

const FIT_PADDING_PX = 48;

/**
 * Editor state for one sketch. Documents are immutable values held in `$state.raw` (no deep
 * proxies), so they can go straight into history and IndexedDB.
 */
export class EditorState {
	readonly sketch: SketchRecord;
	/** The sketch's match, when it belongs to one (loaded with the sketch). */
	readonly match: MatchContext | null;
	#deps: EditorDeps;
	#history: History<SketchDocument>;

	#current = $state.raw<SketchDocument>(emptySketchDocument());
	/** A temporary document shown while dragging; committed on release. */
	preview = $state.raw<SketchDocument | null>(null);
	doc = $derived(this.preview ?? this.#current);

	/** Size of the canvas element in px; bound directly by the canvas component. */
	screenWidth = $state(0);
	screenHeight = $state(0);
	screen: Size = $derived({ width: this.screenWidth, height: this.screenHeight });

	/** Set once the user zooms or pans; until then the view fits the bay (and refits on resize). */
	#manualViewport = $state.raw<Viewport | null>(null);
	/** The sketch's scale break as a depth map (spec §7.4), or null. */
	depth: DepthMap | null = $derived(depthMapFor(this.doc.scaleBreaks, this.canvas.depthFt));
	/** A manual zoom/pan keeps its scale and offsets but always draws through the current break. */
	viewport: Viewport = $derived({
		...(this.#manualViewport ?? fitViewport(this.canvas, this.screen, FIT_PADDING_PX, this.depth)),
		depth: this.depth
	});

	selection = $state.raw<string[]>([]);
	/** The selected objects, in document order. */
	selectedObjects = $derived(this.doc.objects.filter((o) => this.selection.includes(o.id)));
	/** The selected annotations, in document order. */
	selectedAnnotations = $derived(this.doc.annotations.filter((a) => this.selection.includes(a.id)));
	/** Which danger zone layers are drawn. View state only: never committed, saved or shared. */
	dangerZones = $state<DangerToggles>({ ...NO_DANGER_ZONES });
	/** The zones to draw, from the live document (so they follow a drag in progress). */
	zones: ZoneSet = $derived(dangerZones(this.doc, this.dangerZones, this.selection));
	armedSymbolId = $state<string | null>(null);
	/** The armed annotation tool; arming one disarms the symbol and the other way round. */
	tool = $state<AnnotationTool | null>(null);
	saveStatus = $state<SaveStatus>('saved');
	canUndo = $state(false);
	canRedo = $state(false);
	/** The swing of the items being dragged (visual only). */
	readonly swing = new DragSwing();
	/** The sketch's read-only link (spec §7.11); not part of the document, so not undoable. */
	share = $state.raw<Share | null>(null);
	/** Which tab the right column shows. */
	panel = $state<'properties' | 'brief' | 'walkthrough'>('properties');
	/** The walkthrough step being marked (Walkthrough tab), if it still exists. */
	activeStepId = $state<string | null>(null);
	activeStep: Step | null = $derived(
		this.doc.brief.steps.find((s) => s.id === this.activeStepId && s.text.trim() !== '') ?? null
	);
	/** The field being typed in; its keystrokes share one undo step (see setBrief). */
	#typing: string | null = null;
	#queue: SaveQueue<{ doc: SketchDocument; at: string }>;

	constructor(sketch: SketchRecord, deps: EditorDeps, match: MatchContext | null = null) {
		this.sketch = sketch;
		this.match = match;
		this.#deps = deps;
		this.#history = createHistory(sketch.document);
		this.share = sketch.share;
		this.#current = sketch.document;
		this.#queue = new SaveQueue(
			({ doc, at }) => deps.save(doc, at),
			(status) => {
				this.saveStatus = status;
				if (status === 'saved') deps.journal?.clear();
			}
		);
	}

	/** Marks the selected objects in the active step with `meaning`; `null` clears them. */
	markSelected(meaning: Meaning | null): void {
		const step = this.activeStep;
		const ids = this.selectedObjects.map((o) => o.id);
		if (!step || !ids.length) return;
		this.commit(markObjects(this.#current, step.id, ids, meaning));
	}

	/** Removes one object's mark from the active step. */
	clearMark(objectId: string): void {
		const step = this.activeStep;
		if (step) this.commit(markObjects(this.#current, step.id, [objectId], null));
	}

	/** Shows the selected arrows in the active step, or stops showing them. */
	setSelectedArrowsInStep(include: boolean): void {
		const step = this.activeStep;
		const ids = this.selectedAnnotations.filter((a) => a.type === 'arrow').map((a) => a.id);
		if (!step || !ids.length) return;
		this.commit(setStepArrows(this.#current, step.id, ids, include));
	}

	/** Turns sharing on or off, or resets the link (see `nextShare`). */
	changeShare(action: ShareAction): Promise<void> {
		this.share = nextShare(this.share, action);
		return this.#deps.setShare?.(this.share) ?? Promise.resolve();
	}

	/** The typed stage number, else the sketch's place in its match. */
	get stageNumber(): string {
		return effectiveStageNumber(
			{ id: this.sketch.id, document: this.doc },
			this.match?.order ?? null
		);
	}

	get title(): string {
		return sketchTitle({ document: this.doc }, this.stageNumber);
	}

	/** The sketch's own copy of the bay dimensions. */
	get canvas(): CanvasSize {
		return { widthFt: this.sketch.widthFt, depthFt: this.sketch.depthFt };
	}

	commit(next: SketchDocument): void {
		this.#typing = null;
		// A change from elsewhere (e.g. a key press) ends any drag, so its release can't undo it.
		this.#endDrags();
		this.#history.push(next);
		this.#show(next);
	}

	undo(): void {
		if (!this.#history.canUndo) return;
		this.#typing = null;
		this.#endDrags();
		this.#show(this.#history.undo());
	}

	redo(): void {
		if (!this.#history.canRedo) return;
		this.#typing = null;
		this.#endDrags();
		this.#show(this.#history.redo());
	}

	/** Makes `doc` current and saves it right away: journal first (synchronous), then IndexedDB. */
	#show(doc: SketchDocument): void {
		this.#current = doc;
		this.preview = null;
		this.canUndo = this.#history.canUndo;
		this.canRedo = this.#history.canRedo;
		// Undo can remove selected items; keep only those that still exist.
		const kept = this.selection.filter(
			(id) => doc.objects.some((o) => o.id === id) || doc.annotations.some((a) => a.id === id)
		);
		if (kept.length !== this.selection.length) this.selection = kept;
		// One timestamp per edit, shared by the journal and the stored sketch, so recovery can tell
		// which is newer even when an earlier save lands after this edit was journaled.
		const at = now();
		this.#deps.journal?.write(doc, at);
		this.#queue.save({ doc, at });
	}

	#endDrags(): void {
		this.#move = null;
		this.dragOff = false;
		this.#handle = null;
		this.#link = null;
		this.preview = null;
	}

	setPreview(doc: SketchDocument | null): void {
		this.preview = doc;
	}

	/** Arms a palette symbol so the next tap on the stage places it; `null` disarms. */
	arm(symbolId: string | null): void {
		this.armedSymbolId = symbolId;
		if (symbolId) this.tool = null;
	}

	armTool(tool: AnnotationTool | null): void {
		this.tool = tool;
		if (tool) this.armedSymbolId = null;
	}

	/**
	 * Places a text label reading "Text" at a screen point (snapped, inside the bay), selects it,
	 * shows the Properties tab so it can be typed, and disarms the tool. Returns its id.
	 */
	placeText(screenPt: Point): string {
		const world = screenToWorld(screenPt, this.viewport);
		const at = clampInside(snapPoint(world, this.snapStep()), this.canvas);
		const id = crypto.randomUUID();
		this.commit(addAnnotation(this.#current, { id, type: 'text', ...at, text: 'Text' }));
		this.selection = [id];
		this.panel = 'properties';
		this.tool = null;
		return id;
	}

	#link: LinkDrag | null = null;

	/** The object a line end at `screenPt` attaches to: symbols anywhere, footprints near their center. */
	#attachTo(hitObjectId: string | null, screenPt: Point): string | null {
		const obj = hitObjectId ? this.doc.objects.find((o) => o.id === hitObjectId) : undefined;
		if (!obj) return null;
		if (getEntry(obj.symbolId)?.kind !== 'footprint') return obj.id;
		const at = worldToScreen(obj, this.viewport);
		return Math.hypot(at.x - screenPt.x, at.y - screenPt.y) <= ATTACH_PX ? obj.id : null;
	}

	/** Starts drawing a line with the armed arrow or measure tool; the press is its start. */
	beginLink(screenPt: Point, hitObjectId: string | null): void {
		const type = this.tool;
		if (type !== 'arrow' && type !== 'measure') return;
		const base = this.#current;
		hitObjectId = this.#attachTo(hitObjectId, screenPt);
		const world = screenToWorld(screenPt, this.viewport);
		this.#link = {
			id: crypto.randomUUID(),
			isNew: true,
			type,
			end: 'to',
			fixed: anchorAt(base, hitObjectId, world, this.canvas, this.snapStep()),
			base
		};
	}

	/** Starts dragging one end of an existing line; the other end stays put. */
	beginEndpoint(id: string, end: 'from' | 'to'): void {
		const base = this.#current;
		const a = base.annotations.find((x) => x.id === id);
		if (!a || a.type === 'text') return;
		this.#link = { id, isNew: false, type: a.type, end, fixed: end === 'to' ? a.from : a.to, base };
	}

	/** Previews the line with its moving end on the object under the pointer, or a snapped point. */
	updateLink(screenPt: Point, hitObjectId: string | null): void {
		const l = this.#link;
		if (!l) return;
		const world = screenToWorld(screenPt, this.viewport);
		const hit = this.#attachTo(hitObjectId, screenPt);
		const moving = anchorAt(l.base, hit, world, this.canvas, this.snapStep());
		this.preview = l.isNew
			? addAnnotation(l.base, { id: l.id, type: l.type, from: l.fixed, to: moving })
			: setAnchor(l.base, l.id, l.end, moving);
	}

	/**
	 * Commits the previewed line once. A new line is selected and its tool disarmed. A line whose
	 * ends land on the same spot (a tap, or both ends on one object) commits nothing.
	 */
	endLink(): void {
		const l = this.#link;
		const preview = this.preview;
		this.#link = null;
		const a = preview?.annotations.find((x) => x.id === l?.id);
		if (!l || !preview || !a || a.type === 'text') {
			this.preview = null;
			return;
		}
		const from = resolveAnchor(preview, a.from);
		const to = resolveAnchor(preview, a.to);
		if (!from || !to || (from.x === to.x && from.y === to.y)) {
			this.preview = null;
			return;
		}
		this.commit(preview);
		if (l.isNew) {
			this.selection = [l.id];
			this.tool = null;
		}
	}

	cancelLink(): void {
		this.#link = null;
		this.preview = null;
	}

	/** Sets a text label's text; blank text keeps the old text. */
	setText(id: string, text: string): void {
		const next = setText(this.#current, id, text);
		if (next !== this.#current) this.commit(next);
	}

	/**
	 * Places a new object at a screen point (snapped, clamped to the bay), commits it, selects
	 * it, and disarms. Returns the new object's id.
	 */
	placeAt(symbolId: string, screenPt: Point): string {
		const entry = getEntry(symbolId);
		if (!entry) throw new Error(`Unknown symbol: ${symbolId}`);
		const world = screenToWorld(screenPt, this.viewport);
		const { doc, id } = addObject(this.#current, entry, world, this.canvas, this.snapStep());
		this.commit(doc);
		this.selection = [id];
		this.armedSymbolId = null;
		return id;
	}

	/** Back to fitting the whole bay; stays fitted through resizes until the next zoom or pan. */
	fit(): void {
		this.#manualViewport = null;
	}

	zoomBy(factor: number, at?: Point): void {
		const p = at ?? { x: this.screen.width / 2, y: this.screen.height / 2 };
		const fitScale = fitViewport(this.canvas, this.screen, FIT_PADDING_PX, this.depth).scale;
		this.#manualViewport = zoomAt(this.viewport, p, factor, zoomLimitsFor(fitScale));
	}

	panBy(dxPx: number, dyPx: number): void {
		const vp = this.viewport;
		this.#manualViewport = { ...vp, offsetX: vp.offsetX + dxPx, offsetY: vp.offsetY + dyPx };
	}

	snapStep(): number | null {
		return snapStepFeet(this.doc.display.snap);
	}

	select(ids: string[], mode: 'replace' | 'toggle' = 'replace'): void {
		if (mode === 'replace') {
			this.selection = [...ids];
			return;
		}
		const kept = this.selection.filter((id) => !ids.includes(id));
		const added = ids.filter((id) => !this.selection.includes(id));
		this.selection = [...kept, ...added];
	}

	clearSelection(): void {
		if (this.selection.length) this.selection = [];
	}

	deleteSelected(): void {
		if (!this.selection.length) return;
		this.commit(deleteItems(this.#current, this.selection));
		this.selection = [];
	}

	/** Copies the selection one snap step (or 1 ft) right and toward the shooter, then selects the copies. */
	duplicateSelected(): void {
		if (!this.selection.length) return;
		const step = this.snapStep() ?? 1;
		const { doc, ids } = duplicateObjects(
			this.#current,
			this.selection,
			{ x: step, y: -step },
			this.canvas
		);
		this.commit(doc);
		this.selection = ids;
	}

	/** Moves the selection by one snap step (or 1 ft); "up" is downrange. */
	nudge(dir: NudgeDir): void {
		if (!this.selection.length) return;
		const s = this.snapStep() ?? 1;
		const delta = {
			left: { x: -s, y: 0 },
			right: { x: s, y: 0 },
			up: { x: 0, y: s },
			down: { x: 0, y: -s }
		}[dir];
		this.commit(moveItems(this.#current, this.selection, delta, this.canvas));
	}

	setProps(id: string, patch: ObjectPatch): void {
		this.commit(setObjectProps(this.#current, id, patch, this.canvas));
	}

	bringToFront(id: string): void {
		this.commit(reorder(this.#current, id, 'front'));
	}

	sendToBack(id: string): void {
		this.commit(reorder(this.#current, id, 'back'));
	}

	/**
	 * Changes brief fields. `typing` names the field being typed in: consecutive calls with the
	 * same name replace the last undo step instead of adding one, so a field visit undoes in one
	 * step while every keystroke is still saved. Any other edit, undo, redo or `endTyping` ends it.
	 */
	setBrief(patch: Partial<StageBrief>, typing?: string): void {
		const doc = this.#current;
		const next = { ...doc, brief: { ...doc.brief, ...patch } };
		if (typing !== undefined && typing === this.#typing) {
			this.#history.replace(next);
			this.#show(next);
			return;
		}
		this.commit(next);
		this.#typing = typing ?? null;
	}

	/** Ends the current typing run (the field lost focus). */
	endTyping(): void {
		this.#typing = null;
	}

	/**
	 * Sets the procedure from its text: each line stays the step it was (with its walkthrough
	 * highlights) as far as the line diff can tell (spec §7.10).
	 */
	setProcedure(text: string): void {
		this.setBrief({ steps: stepsFromText(this.#current.brief.steps, text) }, 'procedure');
	}

	addNoteSection(): void {
		const notes = this.#current.brief.notes;
		this.setBrief({ notes: [...notes, { id: crypto.randomUUID(), title: '', body: '' }] });
	}

	updateNoteSection(id: string, patch: { title?: string; body?: string }, typing?: string): void {
		const notes = this.#current.brief.notes.map((n) => (n.id === id ? { ...n, ...patch } : n));
		this.setBrief({ notes }, typing);
	}

	removeNoteSection(id: string): void {
		this.setBrief({ notes: this.#current.brief.notes.filter((n) => n.id !== id) });
	}

	/** Draws everything beyond `fromFt` (true feet) as a not-to-scale strip; `null` turns it off. */
	setScaleBreak(fromFt: number | null): void {
		const doc = this.#current;
		const scaleBreaks = fromFt === null ? [] : [{ fromFt, toFt: this.canvas.depthFt }];
		this.commit({ ...doc, scaleBreaks });
	}

	/** Turns the grid off, back to the fine grid, or to guide lines every `choice` feet. */
	setGrid(choice: GridChoice): void {
		const doc = this.#current;
		const rest: SketchDisplay = { ...doc.display };
		delete rest.gridFt;
		const display: SketchDisplay =
			choice === 'off'
				? { ...rest, showGrid: false }
				: choice === 'fine'
					? { ...rest, showGrid: true }
					: { ...rest, showGrid: true, gridFt: choice };
		this.commit({ ...doc, display });
	}

	setDisplay(patch: Partial<SketchDisplay>): void {
		const doc = this.#current;
		this.commit({ ...doc, display: { ...doc.display, ...patch } });
	}

	#move: MoveDrag | null = null;
	/** A drag has left the stage: releasing now removes what is dragged (like pulling off a dock). */
	dragOff = $state(false);

	/**
	 * Starts dragging the current selection, grabbed by object `id` at a screen point. Nothing
	 * moves until the pointer travels more than `slopPx`, so a wobbly tap stays a tap.
	 */
	beginMove(id: string, screenPt: Point, slopPx = TAP_SLOP_PX): void {
		const ids = this.selection.includes(id) ? this.selection : [id];
		const anchor = itemPosition(this.#current, id);
		const at = anchor ? worldToScreen(anchor, this.viewport) : screenPt;
		this.#move = {
			ids,
			anchorId: id,
			grab: { x: at.x - screenPt.x, y: at.y - screenPt.y },
			base: this.#current,
			startScreen: screenPt,
			slopPx,
			started: false
		};
	}

	/** Previews the move. With snap on, the grabbed object lands on the grid; the rest follow. */
	updateMove(screenPt: Point): void {
		const m = this.#move;
		if (!m) return;
		if (!m.started) {
			if (!movedBeyond(m.startScreen, screenPt, m.slopPx)) return;
			m.started = true;
		}
		const anchor = itemPosition(m.base, m.anchorId);
		if (!anchor) return;
		// The grabbed item's point stays at the same screen offset from the pointer, so it lands
		// under the hand even across a scale break; the rest of the selection follows in true feet.
		const target = snapPoint(
			screenToWorld({ x: screenPt.x + m.grab.x, y: screenPt.y + m.grab.y }, this.viewport),
			this.snapStep()
		);
		const delta = { x: target.x - anchor.x, y: target.y - anchor.y };
		this.preview =
			delta.x === 0 && delta.y === 0 ? null : moveItems(m.base, m.ids, delta, this.canvas);
		this.swing.move(m.ids, screenPt);
		this.#clickOnCross(m, anchor, target);
	}

	/** Tells the editor when the grabbed item crosses into another grid cell. */
	#clickOnCross(m: MoveDrag, from: Point, at: Point): void {
		const step = clickStepFt({
			snapFt: this.snapStep(),
			grid: gridChoice(this.doc.display),
			fineFt: gridSpacing(this.snapStep() ?? 1, this.viewport.scale)
		});
		if (!step) return;
		m.cell ??= gridCell(from, step);
		const cell = gridCell(at, step);
		if (cell !== m.cell) this.#deps.onGridCross?.();
		m.cell = cell;
	}

	#handle: HandleDrag | null = null;

	/**
	 * Starts resizing from a corner. `screenPt` is where the handle was grabbed; the corner then
	 * keeps that offset from the pointer instead of jumping to it.
	 */
	beginResize(id: string, corner: Corner, screenPt?: Point): void {
		const base = this.#current;
		let grab = { x: 0, y: 0 };
		const obj = base.objects.find((o) => o.id === id);
		const entry = obj && getEntry(obj.symbolId);
		if (obj && screenPt && entry?.kind === 'footprint') {
			const half = {
				x: ((obj.widthFt ?? entry.footprint.widthFt) / 2) * (corner.endsWith('e') ? 1 : -1),
				y: ((obj.depthFt ?? entry.footprint.depthFt) / 2) * (corner.startsWith('n') ? 1 : -1)
			};
			const off = rotateWorld(half, obj.rotation);
			const press = this.#localPoint(obj, screenPt);
			grab = { x: obj.x + off.x - press.x, y: obj.y + off.y - press.y };
		}
		this.#handle = { kind: 'resize', id, corner, grab, base };
	}

	/**
	 * A screen point in an object's drawn frame: feet from the object's position at the stage's
	 * scale, as drawn. Footprints draw at full scale even inside a scale break, so handles work here.
	 */
	#localPoint(obj: Point, screenPt: Point): Point {
		const c = worldToScreen(obj, this.viewport);
		const s = this.viewport.scale;
		return { x: obj.x + (screenPt.x - c.x) / s, y: obj.y + (c.y - screenPt.y) / s };
	}

	beginRotate(id: string): void {
		this.#handle = { kind: 'rotate', id, base: this.#current };
	}

	/** Previews a handle drag: resize snaps sizes to the snap step; rotation snaps to 15° unless Shift. */
	updateHandle(screenPt: Point, opts: { shiftKey: boolean }): void {
		const h = this.#handle;
		if (!h) return;
		const obj = h.base.objects.find((o) => o.id === h.id);
		if (!obj) return;
		if (h.kind === 'rotate') {
			// Measured on screen (y flipped so up is downrange), so a break can't skew the angle.
			const c = worldToScreen(obj, this.viewport);
			const rotation = angleFromPointer(
				{ x: c.x, y: -c.y },
				{ x: screenPt.x, y: -screenPt.y },
				opts.shiftKey ? null : ROTATE_SNAP_DEG
			);
			this.preview =
				rotation === obj.rotation ? null : setObjectProps(h.base, h.id, { rotation }, this.canvas);
			return;
		}
		const entry = getEntry(obj.symbolId);
		if (entry?.kind !== 'footprint') return;
		const box = {
			x: obj.x,
			y: obj.y,
			rotation: obj.rotation,
			widthFt: obj.widthFt ?? entry.footprint.widthFt,
			depthFt: obj.depthFt ?? entry.footprint.depthFt
		};
		const local = this.#localPoint(obj, screenPt);
		const pointer = { x: local.x + h.grab.x, y: local.y + h.grab.y };
		const next = resizeFromCorner(box, h.corner, pointer, this.snapStep(), MIN_SIZE_FT);
		// The new center was found in the drawn frame; map its depth back to true feet.
		const y = toTrue(toDrawn(obj.y, this.depth) + (next.y - obj.y), this.depth);
		this.preview = setObjectProps(h.base, h.id, { ...next, y }, this.canvas);
	}

	/** Commits the previewed handle drag once; a press without a change commits nothing. */
	endHandle(): void {
		const preview = this.preview;
		this.#handle = null;
		if (preview) this.commit(preview);
		else this.preview = null;
	}

	cancelHandle(): void {
		this.#handle = null;
		this.preview = null;
	}

	/** Drops an in-progress move without changing the document (e.g. the browser took the pointer). */
	cancelMove(): void {
		this.swing.stop();
		this.#move = null;
		this.dragOff = false;
		this.preview = null;
	}

	/**
	 * Commits the previewed move once; a press without movement changes nothing. Released off the
	 * stage (`dragOff`), the dragged items are removed instead, as one undoable step.
	 */
	endMove(): void {
		const m = this.#move;
		const preview = this.preview;
		this.#move = null;
		if (this.dragOff && m?.started) {
			this.dragOff = false;
			this.swing.stop();
			this.preview = null;
			// #show drops the removed ids from the selection.
			this.commit(deleteItems(this.#current, m.ids));
			return;
		}
		this.dragOff = false;
		this.swing.release();
		if (preview) this.commit(preview);
		else this.preview = null;
	}
}
