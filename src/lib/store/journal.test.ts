import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { emptySketchDocument, type SketchDocument } from '../model/sketch';
import { createCanvas } from './canvases';
import { createDb, type MatchSketchDB } from './db';
import {
	clearJournal,
	journalKey,
	readNewerJournal,
	recoverUnsavedEdits,
	writeJournal,
	type StorageLike
} from './journal';
import { createSketch, getSketch } from './sketches';

function memoryStorage(): StorageLike & { map: Map<string, string> } {
	const map = new Map<string, string>();
	return {
		map,
		getItem: (k) => map.get(k) ?? null,
		setItem: (k, v) => void map.set(k, v),
		removeItem: (k) => void map.delete(k)
	};
}

const docWith = (stageName: string): SketchDocument => {
	const d = emptySketchDocument();
	return { ...d, brief: { ...d.brief, stageName } };
};

describe('unsaved-edit journal', () => {
	it('reads an entry written before schema version 2 as version 2', () => {
		const s = memoryStorage();
		const { steps, ...brief } = emptySketchDocument().brief;
		void steps;
		const old = { ...emptySketchDocument(), brief: { ...brief, procedure: 'Start\nEngage T1' } };
		s.setItem(journalKey('p1'), JSON.stringify({ at: '2026-11-21T10:00:01.000Z', document: old }));
		const doc = readNewerJournal(s, 'p1', '2026-11-21T10:00:00.000Z');
		expect(doc?.brief.steps.map((step) => step.text)).toEqual(['Start', 'Engage T1']);
	});

	it('returns an entry written after the last save', () => {
		const s = memoryStorage();
		writeJournal(s, 'p1', docWith('Gauntlet'), '2026-11-21T10:00:01.000Z');
		expect(readNewerJournal(s, 'p1', '2026-11-21T10:00:00.000Z')?.brief.stageName).toBe('Gauntlet');
	});

	it('drops an entry the saved sketch already covers', () => {
		const s = memoryStorage();
		writeJournal(s, 'p1', docWith('Old'), '2026-11-21T10:00:00.000Z');
		expect(readNewerJournal(s, 'p1', '2026-11-21T10:00:00.000Z')).toBeNull();
		expect(s.map.has(journalKey('p1'))).toBe(false);
	});

	it('drops entries that are not valid documents', () => {
		const s = memoryStorage();
		s.setItem(journalKey('p1'), '{not json');
		expect(readNewerJournal(s, 'p1', '2000-01-01T00:00:00.000Z')).toBeNull();
		s.setItem(journalKey('p1'), JSON.stringify({ at: '2999-01-01T00:00:00.000Z', document: {} }));
		expect(readNewerJournal(s, 'p1', '2000-01-01T00:00:00.000Z')).toBeNull();
		expect(s.map.has(journalKey('p1'))).toBe(false);
	});

	it('never throws when storage is full or unavailable', () => {
		const full: StorageLike = {
			getItem: () => null,
			setItem: () => {
				throw new Error('QuotaExceededError');
			},
			removeItem: () => {}
		};
		expect(() => writeJournal(full, 'p1', docWith('x'))).not.toThrow();
	});

	it('clears an entry', () => {
		const s = memoryStorage();
		writeJournal(s, 'p1', docWith('x'));
		clearJournal(s, 'p1');
		expect(s.map.size).toBe(0);
	});
});

describe('recoverUnsavedEdits', () => {
	let db: MatchSketchDB;
	beforeEach(() => {
		db = createDb(`test-${crypto.randomUUID()}`);
	});

	it('saves a newer journal entry into the sketch and clears it', async () => {
		const bay = await createCanvas(db, { name: 'Bay A', widthFt: 150, depthFt: 75, unit: 'yd' });
		const sketch = await createSketch(db, { canvas: bay, sourceCanvasId: bay.id });
		const s = memoryStorage();
		writeJournal(s, sketch.id, docWith('Recovered'), '2999-01-01T00:00:00.000Z');
		const recovered = await recoverUnsavedEdits(db, s, sketch);
		expect(recovered.document.brief.stageName).toBe('Recovered');
		expect((await getSketch(db, sketch.id))?.document.brief.stageName).toBe('Recovered');
		expect(s.map.size).toBe(0);
	});

	it('opens with the journaled document if writing it back fails', async () => {
		const bay = await createCanvas(db, { name: 'Bay A', widthFt: 150, depthFt: 75, unit: 'yd' });
		const sketch = await createSketch(db, { canvas: bay, sourceCanvasId: bay.id });
		const gone = { ...sketch, id: crypto.randomUUID() }; // not in the store, so saving throws
		const s = memoryStorage();
		writeJournal(s, gone.id, docWith('Kept'), '2999-01-01T00:00:00.000Z');
		const recovered = await recoverUnsavedEdits(db, s, gone);
		expect(recovered.document.brief.stageName).toBe('Kept');
		expect(s.map.has(journalKey(gone.id))).toBe(true);
	});

	it('leaves the sketch alone when there is nothing newer', async () => {
		const bay = await createCanvas(db, { name: 'Bay A', widthFt: 150, depthFt: 75, unit: 'yd' });
		const sketch = await createSketch(db, { canvas: bay, sourceCanvasId: bay.id });
		const s = memoryStorage();
		expect(await recoverUnsavedEdits(db, s, sketch)).toBe(sketch);
	});
});

describe('recoverUnsavedEdits after a pull', () => {
	let db: MatchSketchDB;
	beforeEach(() => {
		db = createDb(`journal-pull-${crypto.randomUUID()}`);
	});

	it('hands back an unsaved edit made on a sketch that has since changed, without applying it', async () => {
		const bay = await createCanvas(db, { name: 'Bay', widthFt: 90, depthFt: 60, unit: 'yd' });
		const sketch = await createSketch(db, { canvas: bay, sourceCanvasId: bay.id });
		const s = memoryStorage();
		writeJournal(s, sketch.id, docWith('Unsaved mine'), '2026-11-22T10:00:00.000Z', [
			sketch.updatedAt
		]);
		// Another device's version arrived before the edit was saved.
		await db.sketches.update(sketch.id, {
			document: docWith('Theirs'),
			updatedAt: '2026-11-22T09:00:00.000Z'
		});
		const stored = (await getSketch(db, sketch.id))!;
		const stale: SketchDocument[] = [];

		const opened = await recoverUnsavedEdits(db, s, stored, (doc) => {
			stale.push(doc);
			return Promise.resolve();
		});

		expect(opened.document.brief.stageName).toBe('Theirs');
		expect(stale.map((d) => d.brief.stageName)).toEqual(['Unsaved mine']);
		expect(s.map.has(journalKey(sketch.id))).toBe(false);
	});
});

describe('recoverUnsavedEdits with a save that landed', () => {
	it('applies an edit journaled while the save it follows was still in flight', async () => {
		const db = createDb(`journal-flight-${crypto.randomUUID()}`);
		const bay = await createCanvas(db, { name: 'Bay', widthFt: 90, depthFt: 60, unit: 'yd' });
		const sketch = await createSketch(db, { canvas: bay, sourceCanvasId: bay.id });
		const landed = '2026-11-22T10:00:00.000Z';
		await db.sketches.update(sketch.id, { document: docWith('Saved'), updatedAt: landed });
		const s = memoryStorage();
		writeJournal(s, sketch.id, docWith('Next'), '2026-11-22T10:00:01.000Z', [
			sketch.updatedAt,
			landed
		]);
		const opened = await recoverUnsavedEdits(db, s, (await getSketch(db, sketch.id))!);
		expect(opened.document.brief.stageName).toBe('Next');
	});
});
