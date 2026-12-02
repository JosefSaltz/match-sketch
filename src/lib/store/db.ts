import Dexie, { type Table } from 'dexie';
import { SKETCH_SCHEMA_VERSION } from '../model/sketch';
import { readSketchDocument } from '../model/upgrade';
import type { CanvasRecord, MatchRecord, SketchRecord } from './records';

/** A per-device preference, e.g. the chosen theme. */
export type SettingRecord = { key: string; value: string; updatedAt: string };

export class MatchSketchDB extends Dexie {
	declare canvases: Table<CanvasRecord, string>;
	declare sketches: Table<SketchRecord, string>;
	declare settings: Table<SettingRecord, string>;
	declare matches: Table<MatchRecord, string>;

	constructor(name: string) {
		super(name);
		this.version(1).stores({
			canvases: 'id, name, updatedAt, dirty',
			plans: 'id, updatedAt, matchId, dirty'
		});
		this.version(2).stores({
			canvases: 'id, name, updatedAt, dirty',
			plans: 'id, updatedAt, matchId, dirty',
			settings: 'key'
		});
		this.version(3).stores({
			canvases: 'id, name, updatedAt, dirty',
			plans: 'id, updatedAt, matchId, dirty',
			settings: 'key',
			matches: 'id, updatedAt, dirty'
		});
		// Sketch schema version 2: the procedure became steps. Not marked dirty: the server upgrades
		// its copy the same way when it reads it. Sketches and matches also gain a share link.
		this.version(4)
			.stores({
				canvases: 'id, name, updatedAt, dirty',
				plans: 'id, updatedAt, matchId, dirty',
				settings: 'key',
				matches: 'id, updatedAt, dirty'
			})
			.upgrade(async (tx) => {
				await tx
					.table('plans')
					.toCollection()
					.modify((sketch: { schemaVersion: number; document: unknown; share?: unknown }) => {
						sketch.share ??= null;
						if (sketch.schemaVersion !== 1) return;
						try {
							sketch.document = readSketchDocument(sketch.document);
							sketch.schemaVersion = SKETCH_SCHEMA_VERSION;
						} catch {
							// A sketch this app can't read stays as it was rather than keep the store closed.
						}
					});
				await tx
					.table('matches')
					.toCollection()
					.modify((match: { share?: unknown }) => {
						match.share ??= null;
					});
			});
		// Plans are now called sketches. Dexie can't rename a table, so this version copies the
		// rows as they are (unsynced ones stay dirty) and the next one drops the old table.
		this.version(5)
			.stores({
				canvases: 'id, name, updatedAt, dirty',
				plans: 'id, updatedAt, matchId, dirty',
				sketches: 'id, updatedAt, matchId, dirty',
				settings: 'key',
				matches: 'id, updatedAt, dirty'
			})
			.upgrade(async (tx) => {
				await tx.table('sketches').bulkAdd(await tx.table('plans').toArray());
			});
		this.version(6).stores({
			canvases: 'id, name, updatedAt, dirty',
			plans: null,
			sketches: 'id, updatedAt, matchId, dirty',
			settings: 'key',
			matches: 'id, updatedAt, dirty'
		});
	}
}

export function createDb(name = 'match-sketch'): MatchSketchDB {
	return new MatchSketchDB(name);
}
