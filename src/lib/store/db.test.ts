import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { emptySketchDocument } from '../model/sketch';
import { createDb } from './db';

/** A sketch as an app before schema version 2 stored it. */
function v1Sketch(id: string) {
	const { steps, ...brief } = emptySketchDocument().brief;
	void steps;
	return {
		id,
		version: 3,
		updatedAt: '2026-11-22T10:00:00.000Z',
		deletedAt: null,
		dirty: 0,
		matchId: null,
		stageOrder: null,
		sourceCanvasId: null,
		widthFt: 90,
		depthFt: 60,
		unit: 'yd',
		schemaVersion: 1,
		document: {
			...emptySketchDocument(),
			brief: { ...brief, stageName: 'Old', procedure: 'Start in box A\nEngage T1' }
		}
	};
}

describe('local database upgrade', () => {
	it('upgrades sketches stored at schema version 1 without marking them dirty', async () => {
		const name = `test-${crypto.randomUUID()}`;
		const old = new Dexie(name);
		old.version(3).stores({
			canvases: 'id, name, updatedAt, dirty',
			plans: 'id, updatedAt, matchId, dirty',
			settings: 'key',
			matches: 'id, updatedAt, dirty'
		});
		const id = crypto.randomUUID();
		await old.table('plans').add(v1Sketch(id));
		old.close();

		const db = createDb(name);
		const sketch = await db.sketches.get(id);
		expect(sketch?.schemaVersion).toBe(2);
		expect(sketch?.dirty).toBe(0);
		expect(sketch?.document.brief.stageName).toBe('Old');
		expect(sketch?.document.brief.steps.map((s) => s.text)).toEqual([
			'Start in box A',
			'Engage T1'
		]);
		expect(sketch?.document.brief).not.toHaveProperty('procedure');
	});

	it('moves plans into the sketches table, unsynced edits included', async () => {
		const name = `test-${crypto.randomUUID()}`;
		const old = new Dexie(name);
		old.version(4).stores({
			canvases: 'id, name, updatedAt, dirty',
			plans: 'id, updatedAt, matchId, dirty',
			settings: 'key',
			matches: 'id, updatedAt, dirty'
		});
		const synced = {
			...v1Sketch(crypto.randomUUID()),
			schemaVersion: 2,
			share: null,
			document: emptySketchDocument()
		};
		const unsynced = { ...synced, id: crypto.randomUUID(), version: 0, dirty: 1 };
		await old.table('plans').bulkAdd([synced, unsynced]);
		old.close();

		const db = createDb(name);
		await db.open();
		expect(db.tables.map((t) => t.name)).not.toContain('plans');
		expect(await db.sketches.get(synced.id)).toEqual(synced);
		expect(await db.sketches.get(unsynced.id)).toEqual(unsynced);
		expect(await db.sketches.where('dirty').equals(1).primaryKeys()).toEqual([unsynced.id]);
	});
});
