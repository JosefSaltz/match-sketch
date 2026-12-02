import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { emptySketchDocument } from '../model/sketch';
import { createCanvas, updateCanvas } from '../store/canvases';
import { createDb, type MatchSketchDB } from '../store/db';
import { createMatch, updateMatch } from '../store/matches';
import { MatchInputSchema } from '../store/records';
import { createSketch, deleteSketch, getSketch, saveSketchDocument } from '../store/sketches';
import {
	getSetting,
	setSetting,
	SYNC_CONFLICTS,
	SYNC_CURSOR,
	SYNC_CURSOR_SCHEMA
} from '../store/settings';
import { conflictName, syncOnce, type Transport } from './engine';
import type { PullResponse, PushItem, PushResult, ServerRecord, WireRecord } from './wire';

/** An in-memory server with the push/pull rules of src/lib/server/sync.ts. */
/** A pushed record as the server stores it: a push without `share` keeps none. */
function stored(record: WireRecord, version: number): ServerRecord {
	return record.table === 'canvases'
		? { ...record, version }
		: { ...record, share: record.share ?? null, version };
}

class FakeServer implements Transport {
	rows = new Map<string, { record: ServerRecord; seq: number }>();
	seq = 0;
	/** Runs before a push answers, e.g. to edit the device's record while the push is in flight. */
	beforeAnswer: (() => Promise<void>) | null = null;

	async push(items: PushItem[]): Promise<PushResult[]> {
		const results: PushResult[] = items.map(({ record, baseVersion }) => {
			const ref = { table: record.table, id: record.id };
			const row = this.rows.get(record.id);
			if (row && row.record.version !== baseVersion) {
				return { status: 'conflict', ...ref, server: row.record };
			}
			const version = row ? row.record.version + 1 : 1;
			this.rows.set(record.id, { record: stored(record, version), seq: ++this.seq });
			return { status: 'accepted', ...ref, version };
		});
		if (this.beforeAnswer) await this.beforeAnswer();
		return results;
	}

	pull(cursor: number): Promise<PullResponse> {
		const after = [...this.rows.values()]
			.filter((r) => r.seq > cursor)
			.sort((a, b) => a.seq - b.seq);
		return Promise.resolve({
			records: after.map((r) => r.record),
			cursor: after.at(-1)?.seq ?? cursor,
			more: false
		});
	}

	/** Another device's edit, straight into the server. */
	edit(record: WireRecord) {
		const row = this.rows.get(record.id);
		this.rows.set(record.id, {
			record: stored(record, (row?.record.version ?? 0) + 1),
			seq: ++this.seq
		});
	}
}

const bay = { name: 'Bay 4', widthFt: 90, depthFt: 60, unit: 'yd' as const };
const at = new Date('2026-11-22T15:04:00');
let db: MatchSketchDB;
let server: FakeServer;

beforeEach(() => {
	db = createDb(`sync-${crypto.randomUUID()}`);
	server = new FakeServer();
});

async function namedSketch(name: string) {
	const sketch = await createSketch(db, { canvas: bay, sourceCanvasId: null });
	const document = emptySketchDocument();
	document.brief.stageName = name;
	return saveSketchDocument(db, sketch.id, document);
}

describe('syncOnce: push', () => {
	it('pushes a new sketch and marks it clean at version 1', async () => {
		const sketch = await namedSketch('Bay drill');
		const outcome = await syncOnce(db, server, () => at);
		expect(outcome.pushed).toBe(1);
		expect(await getSketch(db, sketch.id)).toMatchObject({ version: 1, dirty: 0 });
		expect(server.rows.get(sketch.id)?.record).toMatchObject({ table: 'sketches', version: 1 });
	});

	it('keeps an edit made while its push is in flight (Review Focus #2)', async () => {
		const sketch = await namedSketch('First');
		server.beforeAnswer = async () => {
			server.beforeAnswer = null;
			const edited = emptySketchDocument();
			edited.brief.stageName = 'Second';
			await saveSketchDocument(db, sketch.id, edited);
		};
		await syncOnce(db, server, () => at);
		expect(await getSketch(db, sketch.id)).toMatchObject({ version: 1, dirty: 1 });
		await syncOnce(db, server, () => at);
		expect(await getSketch(db, sketch.id)).toMatchObject({ version: 2, dirty: 0 });
		const record = server.rows.get(sketch.id)?.record;
		expect(record?.table === 'sketches' && record.document).toMatchObject({
			brief: { stageName: 'Second' }
		});
	});
});

describe('syncOnce: batches', () => {
	it('splits a push by size as well as count, to stay under the server body limit', async () => {
		const pushes: number[] = [];
		const counting: Transport = {
			push: (items) => (pushes.push(items.length), server.push(items)),
			pull: (cursor) => server.pull(cursor)
		};
		for (const name of ['Big 1', 'Big 2', 'Big 3']) {
			const sketch = await createSketch(db, { canvas: bay, sourceCanvasId: null });
			const document = emptySketchDocument();
			document.brief.stageName = name;
			document.brief.notes = [
				{ id: crypto.randomUUID(), title: 'Notes', body: 'x'.repeat(150_000) }
			];
			await saveSketchDocument(db, sketch.id, document);
		}
		const outcome = await syncOnce(db, counting, () => at);
		expect(outcome.pushed).toBe(3);
		expect(pushes.length).toBeGreaterThan(1);
	});
});

describe('syncOnce: conflicts', () => {
	it("keeps the server's sketch and saves this device's version as a conflicted copy", async () => {
		const sketch = await namedSketch('Bay drill');
		await syncOnce(db, server, () => at);
		const theirs = server.rows.get(sketch.id)!.record as Extract<
			ServerRecord,
			{ table: 'sketches' }
		>;
		server.edit({
			...theirs,
			document: {
				...emptySketchDocument(),
				brief: { ...emptySketchDocument().brief, stageName: 'B' }
			}
		} as WireRecord);
		const mine = emptySketchDocument();
		mine.brief.stageName = 'A';
		await saveSketchDocument(db, sketch.id, mine);

		const outcome = await syncOnce(db, server, () => at);

		expect(await getSketch(db, sketch.id)).toMatchObject({
			version: 2,
			dirty: 0,
			document: { brief: { stageName: 'B' } }
		});
		expect(outcome.conflicts).toHaveLength(1);
		const copy = await getSketch(db, outcome.conflicts[0].id);
		expect(copy?.document.brief.stageName).toBe('A (conflicted copy, Nov 22 3:04 PM)');
		// The copy is a new record; it goes up on the next sync.
		expect(copy).toMatchObject({ version: 0, dirty: 1 });
		expect(JSON.parse((await getSetting(db, SYNC_CONFLICTS)) ?? '[]')).toEqual(outcome.conflicts);
	});

	it('reports the record a conflict replaced, so an open editor shows the new version', async () => {
		const sketch = await namedSketch('Open in the editor');
		await syncOnce(db, server, () => at);
		server.edit(server.rows.get(sketch.id)!.record as WireRecord);
		await saveSketchDocument(db, sketch.id, emptySketchDocument());
		const outcome = await syncOnce(db, server, () => at);
		expect(outcome.changed).toContainEqual({ table: 'sketches', id: sketch.id });
	});

	it('gives conflicted sketch and match copies no share link (Review Focus #1)', async () => {
		const share = { id: 'AbCdEfGhIjKlMnOpQrStUv', on: true };
		const sketch = await namedSketch('Shared stage');
		const match = await createMatch(db, { name: 'SOF', date: '2026-05-02' });
		await db.sketches.update(sketch.id, { share });
		await db.matches.update(match.id, { share: { ...share, id: 'BbCdEfGhIjKlMnOpQrStUv' } });
		await syncOnce(db, server, () => at);
		for (const id of [sketch.id, match.id]) server.edit(server.rows.get(id)!.record as WireRecord);
		await saveSketchDocument(db, sketch.id, emptySketchDocument());
		await updateMatch(db, match.id, { name: 'SOF Day 2', date: '2026-05-02' });

		const outcome = await syncOnce(db, server, () => at);

		expect(outcome.conflicts).toHaveLength(2);
		const copies = await Promise.all(
			outcome.conflicts.map((c) =>
				c.table === 'sketches' ? db.sketches.get(c.id) : db.matches.get(c.id)
			)
		);
		expect(copies.map((c) => c?.share)).toEqual([null, null]);
		expect((await db.sketches.get(sketch.id))?.share).toEqual(share);
	});

	it('names conflicted canvas and match copies the same way', async () => {
		const canvas = await createCanvas(db, bay);
		const match = await createMatch(db, { name: 'SOF', date: '2026-05-02' });
		await syncOnce(db, server, () => at);
		for (const id of [canvas.id, match.id]) server.edit(server.rows.get(id)!.record as WireRecord);
		await updateCanvas(db, canvas.id, { ...bay, name: 'Bay 5' });
		await updateMatch(db, match.id, { name: 'SOF Day 2', date: '2026-05-02' });

		const outcome = await syncOnce(db, server, () => at);

		expect(outcome.conflicts.map((c) => c.name).sort()).toEqual([
			'Bay 5 (conflicted copy, Nov 22 3:04 PM)',
			'SOF Day 2 (conflicted copy, Nov 22 3:04 PM)'
		]);
	});

	it('shortens a long name so the copy still fits the 80-character limit', () => {
		const long = 'DRRC SOF Multigun Championship 2026 — Day 2, Bays 1 to 7 (rifle)';
		const name = conflictName(long, new Date('2026-11-22T15:04:00'));
		expect(name.length).toBeLessThanOrEqual(80);
		expect(name).toMatch(/^DRRC SOF Multigun.*… \(conflicted copy, Nov 22 3:04 PM\)$/);
		expect(MatchInputSchema.safeParse({ name, date: '' }).success).toBe(true);
	});

	it('formats the conflicted name in a readable local time', () => {
		expect(conflictName('Stage 3', new Date('2026-01-05T09:07:00'))).toBe(
			'Stage 3 (conflicted copy, Jan 5 9:07 AM)'
		);
	});
});

describe('syncOnce: pull', () => {
	it('applies records from other devices, keeps deletions, and stores the cursor', async () => {
		const sketch = await namedSketch('Shared');
		await syncOnce(db, server, () => at);
		const record = server.rows.get(sketch.id)!.record as WireRecord;
		server.edit({ ...record, deletedAt: '2026-11-22T16:00:00.000Z' });
		const outcome = await syncOnce(db, server, () => at);
		expect(outcome.pulled).toBeGreaterThan(0);
		expect(await getSketch(db, sketch.id)).toBeUndefined(); // deleted
		expect(Number(await getSetting(db, SYNC_CURSOR))).toBe(server.seq);
	});

	it("does not report this device's own pushes as changes", async () => {
		await namedSketch('Mine');
		const outcome = await syncOnce(db, server, () => at);
		expect(outcome.pushed).toBe(1);
		expect(outcome.changed).toEqual([]);
	});

	it('does not overwrite a record with local changes', async () => {
		const sketch = await namedSketch('Local');
		await syncOnce(db, server, () => at);
		const local = emptySketchDocument();
		local.brief.stageName = 'Still local';
		await saveSketchDocument(db, sketch.id, local);
		// A pull on its own (no push) must leave the dirty record alone.
		server.edit(server.rows.get(sketch.id)!.record as WireRecord);
		const page = await server.pull(0);
		const { applyPulled } = await import('./engine');
		for (const record of page.records) await applyPulled(db, record);
		expect((await getSketch(db, sketch.id))?.document.brief.stageName).toBe('Still local');
	});

	it('leaves a sketch from a newer app alone and asks for a reload', async () => {
		const sketch = await namedSketch('Future');
		await syncOnce(db, server, () => at);
		const record = server.rows.get(sketch.id)!.record;
		server.rows.set(sketch.id, {
			record: {
				...record,
				version: 2,
				schemaVersion: 3,
				document: { future: true }
			} as ServerRecord,
			seq: ++server.seq
		});
		const outcome = await syncOnce(db, server, () => at);
		expect(outcome.needsReload).toBe(true);
		expect((await getSketch(db, sketch.id))?.version).toBe(1);
		expect(Number(await getSetting(db, SYNC_CURSOR))).toBe(server.seq);
	});

	it('makes no conflicted copy against a sketch from a newer app, and keeps the local edit', async () => {
		const sketch = await namedSketch('Mine');
		await syncOnce(db, server, () => at);
		const record = server.rows.get(sketch.id)!.record;
		server.rows.set(sketch.id, {
			record: {
				...record,
				version: 2,
				schemaVersion: 3,
				document: { future: true }
			} as ServerRecord,
			seq: ++server.seq
		});
		const edit = emptySketchDocument();
		edit.brief.stageName = 'Mine, edited';
		await saveSketchDocument(db, sketch.id, edit);
		const outcome = await syncOnce(db, server, () => at);
		expect(outcome.needsReload).toBe(true);
		expect(outcome.conflicts).toEqual([]);
		expect(await db.sketches.count()).toBe(1);
		expect(await getSketch(db, sketch.id)).toMatchObject({
			dirty: 1,
			document: { brief: { stageName: 'Mine, edited' } }
		});
	});

	it('pulls everything again after the app learns a newer sketch schema', async () => {
		const sketch = await namedSketch('Old app skipped me');
		await syncOnce(db, server, () => at);
		expect(Number(await getSetting(db, SYNC_CURSOR))).toBe(server.seq);
		// The cursor was stored by an app that understood an older schema.
		await setSetting(db, SYNC_CURSOR_SCHEMA, '0');
		await db.sketches.delete(sketch.id);
		await syncOnce(db, server, () => at);
		expect(await getSketch(db, sketch.id)).toBeDefined();
	});

	it('pushes a deletion', async () => {
		const sketch = await namedSketch('Gone');
		await syncOnce(db, server, () => at);
		await deleteSketch(db, sketch.id);
		await syncOnce(db, server, () => at);
		expect(server.rows.get(sketch.id)?.record.deletedAt).not.toBeNull();
	});
});
