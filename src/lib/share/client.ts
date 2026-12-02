import { SKETCH_SCHEMA_VERSION } from '../model/sketch';
import type { SketchRecord } from '../store/records';
import { SharedViewSchema, type SharedSketch, type SharedView } from './view';

/** What a share link shows, or null when it isn't shared (or the reply isn't one we understand). */
export async function fetchSharedView(
	token: string,
	fetcher: typeof fetch = fetch
): Promise<SharedView | null> {
	const response = await fetcher(`/api/shared/${encodeURIComponent(token)}`, {
		headers: { accept: 'application/json' }
	});
	if (response.status === 404) return null;
	if (!response.ok) throw new Error(`Shared view failed: ${response.status}`);
	const parsed = SharedViewSchema.safeParse(await response.json());
	return parsed.success ? parsed.data : null;
}

/**
 * A shared sketch in the shape the drawing and print components take. It isn't stored anywhere:
 * the sync fields are placeholders.
 */
export function asSketchRecord(sketch: SharedSketch): SketchRecord {
	return {
		id: sketch.id,
		version: 0,
		updatedAt: '',
		deletedAt: null,
		dirty: 0,
		matchId: null,
		stageOrder: null,
		sourceCanvasId: null,
		widthFt: sketch.widthFt,
		depthFt: sketch.depthFt,
		unit: sketch.unit,
		schemaVersion: SKETCH_SCHEMA_VERSION,
		document: sketch.document,
		share: null
	};
}

/** The stage a link shows: the sketch, or the match's stage `stageId`; null when there is none. */
export function sharedStage(
	view: SharedView,
	stageId: string | null
): { sketch: SharedSketch; matchName: string; date: string; index: number; count: number } | null {
	if (view.kind === 'sketch') {
		return { sketch: view.sketch, matchName: view.matchName, date: view.date, index: 0, count: 1 };
	}
	if (!stageId) return null;
	const index = view.sketches.findIndex((p) => p.id === stageId);
	if (index < 0) return null;
	return {
		sketch: view.sketches[index],
		matchName: view.match.name,
		date: view.match.date,
		index,
		count: view.sketches.length
	};
}
