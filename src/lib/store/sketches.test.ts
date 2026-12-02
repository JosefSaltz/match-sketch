import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { createDb, type MatchSketchDB } from './db';
import { createCanvas, updateCanvas } from './canvases';
import {
	createSketch,
	getSketch,
	saveSketchDocument,
	duplicateSketch,
	listSketches,
	deleteSketch,
	StaleSketchError
} from './sketches';
import { sketchTitle } from './records';
import { emptySketchDocument } from '../model/sketch';

let db: MatchSketchDB;
beforeEach(() => {
	db = createDb(`test-${crypto.randomUUID()}`);
});

describe('sketch repository', () => {
	it('stamps a saved document with the edit time when one is given', async () => {
		const bay = await createCanvas(db, { name: 'Bay A', widthFt: 150, depthFt: 75, unit: 'yd' });
		const p = await createSketch(db, { canvas: bay, sourceCanvasId: bay.id });
		const at = '2026-11-21T12:34:56.789Z';
		const saved = await saveSketchDocument(db, p.id, emptySketchDocument(), at);
		expect(saved.updatedAt).toBe(at);
	});

	it('copies canvas dimensions into a new sketch', async () => {
		const bay = await createCanvas(db, { name: 'Bay A', widthFt: 150, depthFt: 75, unit: 'yd' });
		const p = await createSketch(db, { canvas: bay, sourceCanvasId: bay.id });
		expect(p).toMatchObject({
			widthFt: 150,
			depthFt: 75,
			unit: 'yd',
			sourceCanvasId: bay.id,
			schemaVersion: 2
		});
		expect(p.document).toEqual(emptySketchDocument());
		await updateCanvas(db, bay.id, { name: 'Bay A', widthFt: 300, depthFt: 75, unit: 'yd' });
		expect((await getSketch(db, p.id))?.widthFt).toBe(150); // copy, not link
	});

	it('validates documents before saving', async () => {
		const bay = await createCanvas(db, { name: 'Bay A', widthFt: 150, depthFt: 75, unit: 'yd' });
		const p = await createSketch(db, { canvas: bay, sourceCanvasId: bay.id });
		const bad = {
			...p.document,
			objects: [
				{ id: crypto.randomUUID(), symbolId: 'popper', x: 1, y: 1, rotation: 0, z: 0, count: 0 }
			]
		};
		await expect(saveSketchDocument(db, p.id, bad)).rejects.toThrow();
		const good = {
			...p.document,
			brief: { ...p.document.brief, stageNumber: '3', stageName: 'Bunker' }
		};
		await saveSketchDocument(db, p.id, good);
		expect((await getSketch(db, p.id))?.document).toEqual(good);
		expect(sketchTitle((await getSketch(db, p.id))!)).toBe('Stage 3 — Bunker');
	});

	it('starts sketches unshared and never copies a share link (Review Focus #1)', async () => {
		const bay = await createCanvas(db, { name: 'Bay A', widthFt: 150, depthFt: 75, unit: 'yd' });
		const p = await createSketch(db, { canvas: bay, sourceCanvasId: bay.id });
		expect(p.share).toBeNull();
		await db.sketches.update(p.id, { share: { id: 'AbCdEfGhIjKlMnOpQrStUv', on: true } });
		expect((await duplicateSketch(db, p.id)).share).toBeNull();
	});

	it('duplicates, lists newest first, and soft-deletes', async () => {
		const bay = await createCanvas(db, { name: 'Bay A', widthFt: 150, depthFt: 75, unit: 'yd' });
		const p = await createSketch(db, { canvas: bay, sourceCanvasId: bay.id });
		await saveSketchDocument(db, p.id, {
			...p.document,
			brief: { ...p.document.brief, stageName: 'Bunker' }
		});
		const dup = await duplicateSketch(db, p.id);
		expect(dup.document.brief.stageName).toBe('Bunker (copy)');
		expect((await listSketches(db))[0].id).toBe(dup.id);
		await deleteSketch(db, p.id);
		expect(await getSketch(db, p.id)).toBeUndefined();
	});
});

describe('saveSketchDocument with an expected base', () => {
	it('saves when the stored sketch is the one the edit was made on', async () => {
		const bay = await createCanvas(db, { name: 'Bay', widthFt: 90, depthFt: 60, unit: 'yd' });
		const p = await createSketch(db, { canvas: bay, sourceCanvasId: bay.id });
		const doc = emptySketchDocument();
		doc.brief.stageName = 'Mine';
		const saved = await saveSketchDocument(db, p.id, doc, '2026-11-22T10:00:00.000Z', p.updatedAt);
		expect(saved.document.brief.stageName).toBe('Mine');
	});

	it('refuses to overwrite a sketch that changed underneath (a pull or a conflict)', async () => {
		const bay = await createCanvas(db, { name: 'Bay', widthFt: 90, depthFt: 60, unit: 'yd' });
		const p = await createSketch(db, { canvas: bay, sourceCanvasId: bay.id });
		const theirs = emptySketchDocument();
		theirs.brief.stageName = 'Theirs';
		await db.sketches.update(p.id, { document: theirs, updatedAt: '2026-11-22T09:00:00.000Z' });
		const mine = emptySketchDocument();
		mine.brief.stageName = 'Mine';
		await expect(
			saveSketchDocument(db, p.id, mine, '2026-11-22T10:00:00.000Z', p.updatedAt)
		).rejects.toBeInstanceOf(StaleSketchError);
		expect((await getSketch(db, p.id))?.document.brief.stageName).toBe('Theirs');
	});
});
