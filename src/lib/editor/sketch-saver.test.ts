import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySketchDocument, type SketchDocument } from '../model/sketch';
import { createDb, type MatchSketchDB } from '../store/db';
import { createSketch, getSketch } from '../store/sketches';
import { getSetting, SYNC_CONFLICTS } from '../store/settings';
import { createSketchSaver } from './sketch-saver';

const bay = { name: 'Bay', widthFt: 90, depthFt: 60, unit: 'yd' as const };
const named = (stageName: string): SketchDocument => {
	const d = emptySketchDocument();
	return { ...d, brief: { ...d.brief, stageName } };
};
let db: MatchSketchDB;

beforeEach(() => {
	db = createDb(`saver-${crypto.randomUUID()}`);
});

describe("the editor's sketch saver", () => {
	it('saves edits and follows its own writes', async () => {
		const sketch = await createSketch(db, { canvas: bay, sourceCanvasId: null });
		const saver = createSketchSaver({
			db,
			sketchId: sketch.id,
			base: sketch.updatedAt,
			onStale: vi.fn()
		});
		await saver.save(named('One'), '2026-11-22T10:00:00.000Z');
		await saver.save(named('Two'), '2026-11-22T10:00:01.000Z');
		expect((await getSketch(db, sketch.id))?.document.brief.stageName).toBe('Two');
		expect(saver.base).toBe('2026-11-22T10:00:01.000Z');
	});

	it('counts a save still in flight as a version the next edit may be based on', async () => {
		const sketch = await createSketch(db, { canvas: bay, sourceCanvasId: null });
		const saver = createSketchSaver({
			db,
			sketchId: sketch.id,
			base: sketch.updatedAt,
			onStale: vi.fn()
		});
		const saving = saver.save(named('One'), '2026-11-22T10:00:00.000Z');
		expect(saver.bases).toEqual([sketch.updatedAt, '2026-11-22T10:00:00.000Z']);
		await saving;
		expect(saver.bases).toEqual(['2026-11-22T10:00:00.000Z']);
	});

	it('saves a share change asked for mid-save after it, with no conflicted copy (Review Focus #5)', async () => {
		const sketch = await createSketch(db, { canvas: bay, sourceCanvasId: null });
		const onStale = vi.fn();
		const saver = createSketchSaver({ db, sketchId: sketch.id, base: sketch.updatedAt, onStale });
		const share = { id: 'AbCdEfGhIjKlMnOpQrStUv', on: true };
		const saving = saver.save(named('Edited'), new Date().toISOString());
		const sharing = saver.setShare(share);
		expect(saver.bases).toHaveLength(3);
		await Promise.all([saving, sharing]);
		expect(await getSketch(db, sketch.id)).toMatchObject({
			share,
			document: { brief: { stageName: 'Edited' } }
		});
		expect(onStale).not.toHaveBeenCalled();
		expect(await db.sketches.count()).toBe(1);
		expect(saver.bases).toEqual([saver.base]);
	});

	it('keeps edits after a share change on a stale sketch as a conflicted copy', async () => {
		const sketch = await createSketch(db, { canvas: bay, sourceCanvasId: null });
		const onStale = vi.fn();
		const saver = createSketchSaver({ db, sketchId: sketch.id, base: sketch.updatedAt, onStale });
		// Another tab or a pull replaced the sketch.
		await db.sketches.update(sketch.id, {
			document: named('Theirs'),
			updatedAt: '2026-11-22T09:00:00.000Z'
		});
		await saver.setShare({ id: 'AbCdEfGhIjKlMnOpQrStUv', on: true });
		await saver.save(named('Mine'), new Date().toISOString());
		expect(onStale).toHaveBeenCalledOnce();
		expect((await getSketch(db, sketch.id))?.document.brief.stageName).toBe('Theirs');
		const names = (await db.sketches.toArray()).map((p) => p.document.brief.stageName);
		expect(names.some((n) => n.startsWith('Mine (conflicted copy'))).toBe(true);
	});

	it("keeps an edit made on a stale sketch as a conflicted copy instead of overwriting the other device's version", async () => {
		const sketch = await createSketch(db, { canvas: bay, sourceCanvasId: null });
		const onStale = vi.fn();
		const saver = createSketchSaver({
			db,
			sketchId: sketch.id,
			base: sketch.updatedAt,
			onStale,
			now: () => new Date('2026-11-22T15:04:00')
		});
		// A pull puts another device's version in place while the editor is open.
		await db.sketches.update(sketch.id, {
			document: named('Theirs'),
			updatedAt: '2026-11-22T09:00:00.000Z',
			version: 2,
			dirty: 0
		});

		await saver.save(named('Mine'), '2026-11-22T10:00:00.000Z');
		await saver.save(named('Mine, more'), '2026-11-22T10:00:01.000Z');

		expect((await getSketch(db, sketch.id))?.document.brief.stageName).toBe('Theirs');
		expect(onStale).toHaveBeenCalledOnce();
		const [copy] = JSON.parse((await getSetting(db, SYNC_CONFLICTS)) ?? '[]') as { id: string }[];
		expect((await getSketch(db, copy.id))?.document.brief.stageName).toBe(
			'Mine, more (conflicted copy, Nov 22 3:04 PM)'
		);
	});
});
