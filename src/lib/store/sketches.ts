import {
	emptySketchDocument,
	SKETCH_SCHEMA_VERSION,
	SketchDocumentSchema,
	type SketchDocument
} from '../model/sketch';
import type { MatchSketchDB } from './db';
import { nextStageOrder } from './matches';
import {
	CanvasInputSchema,
	newSyncMeta,
	now,
	type CanvasInput,
	type SketchRecord
} from './records';

export async function listSketches(db: MatchSketchDB): Promise<SketchRecord[]> {
	const all = await db.sketches.toArray();
	return all
		.filter((p) => p.deletedAt === null)
		.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

/**
 * Creates a sketch with its own copy of the canvas dimensions (not a live link). With `matchId`,
 * the sketch joins that match as its last stage.
 */
export async function createSketch(
	db: MatchSketchDB,
	input: { canvas: CanvasInput; sourceCanvasId: string | null; matchId?: string | null }
): Promise<SketchRecord> {
	const { widthFt, depthFt, unit } = CanvasInputSchema.parse(input.canvas);
	const matchId = input.matchId ?? null;
	const record: SketchRecord = {
		...newSyncMeta(),
		matchId,
		stageOrder: matchId ? await nextStageOrder(db, matchId) : null,
		sourceCanvasId: input.sourceCanvasId,
		widthFt,
		depthFt,
		unit,
		schemaVersion: SKETCH_SCHEMA_VERSION,
		document: emptySketchDocument(),
		share: null
	};
	await db.sketches.add(record);
	return record;
}

export async function getSketch(db: MatchSketchDB, id: string): Promise<SketchRecord | undefined> {
	const sketch = await db.sketches.get(id);
	return sketch && sketch.deletedAt === null ? sketch : undefined;
}

/** The stored sketch changed after the edit's base (a pull or a conflict put another version in). */
export class StaleSketchError extends Error {
	constructor(readonly sketchId: string) {
		super(`Sketch ${sketchId} changed on another device`);
	}
}

/**
 * Validates and saves a sketch's document; `at` is when the edit was made (defaults to now).
 * With `expectedUpdatedAt`, it saves only if the stored sketch is still the version the edit was
 * made on, and otherwise throws `StaleSketchError` without writing, so an open editor can never
 * save over another device's version.
 */
export async function saveSketchDocument(
	db: MatchSketchDB,
	id: string,
	document: SketchDocument,
	at: string = now(),
	expectedUpdatedAt?: string
): Promise<SketchRecord> {
	const parsed = SketchDocumentSchema.parse(document);
	return db.transaction('rw', db.sketches, async () => {
		const current = await db.sketches.get(id);
		if (!current || current.deletedAt !== null) {
			if (current && expectedUpdatedAt !== undefined) throw new StaleSketchError(id);
			throw new Error(`Sketch ${id} not found`);
		}
		if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) {
			throw new StaleSketchError(id);
		}
		const saved: SketchRecord = { ...current, document: parsed, updatedAt: at, dirty: 1 };
		await db.sketches.put(saved);
		return saved;
	});
}

export async function duplicateSketch(db: MatchSketchDB, id: string): Promise<SketchRecord> {
	const source = await getSketch(db, id);
	if (!source) throw new Error(`Sketch ${id} not found`);
	const stageName = `${source.document.brief.stageName.trim() || 'Untitled stage'} (copy)`;
	const record: SketchRecord = {
		...source,
		...newSyncMeta(),
		// A copy of a stage joins the same match, after its last stage.
		stageOrder: source.matchId ? await nextStageOrder(db, source.matchId) : null,
		share: null,
		document: { ...source.document, brief: { ...source.document.brief, stageName } }
	};
	await db.sketches.add(record);
	return record;
}

export async function deleteSketch(db: MatchSketchDB, id: string): Promise<void> {
	const stamp = now();
	await db.sketches.update(id, { deletedAt: stamp, updatedAt: stamp, dirty: 1 });
}
