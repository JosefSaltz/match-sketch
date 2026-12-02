import type { MatchSketchDB } from './db';
import {
	MatchInputSchema,
	newSyncMeta,
	now,
	type MatchInput,
	type MatchRecord,
	type SketchRecord
} from './records';

/** Matches that aren't deleted: newest date first, undated last, then by name. */
export async function listMatches(db: MatchSketchDB): Promise<MatchRecord[]> {
	const all = await db.matches.toArray();
	return all
		.filter((m) => m.deletedAt === null)
		.sort((a, b) => {
			if (a.date !== b.date) {
				if (!a.date) return 1;
				if (!b.date) return -1;
				return a.date < b.date ? 1 : -1;
			}
			return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
		});
}

export async function createMatch(db: MatchSketchDB, input: MatchInput): Promise<MatchRecord> {
	const record: MatchRecord = {
		...newSyncMeta(),
		...MatchInputSchema.parse(input),
		share: null
	};
	await db.matches.add(record);
	return record;
}

export async function getMatch(db: MatchSketchDB, id: string): Promise<MatchRecord | undefined> {
	const m = await db.matches.get(id);
	return m && m.deletedAt === null ? m : undefined;
}

export async function updateMatch(
	db: MatchSketchDB,
	id: string,
	input: MatchInput
): Promise<MatchRecord> {
	const changes = MatchInputSchema.parse(input);
	const existing = await getMatch(db, id);
	if (!existing) throw new Error(`Match ${id} not found`);
	const record: MatchRecord = { ...existing, ...changes, updatedAt: now(), dirty: 1 };
	await db.matches.put(record);
	return record;
}

/** Deletes a match; its sketches are kept and become unassigned. */
export async function deleteMatch(db: MatchSketchDB, id: string): Promise<void> {
	await db.transaction('rw', db.matches, db.sketches, async () => {
		const stamp = now();
		await db.matches.update(id, { deletedAt: stamp, updatedAt: stamp, dirty: 1 });
		await db.sketches
			.where('matchId')
			.equals(id)
			.modify({ matchId: null, stageOrder: null, updatedAt: stamp, dirty: 1 });
	});
}

/** The match's stages (sketches not deleted), in stage order. */
export async function listMatchSketches(
	db: MatchSketchDB,
	matchId: string
): Promise<SketchRecord[]> {
	const sketches = await db.sketches.where('matchId').equals(matchId).toArray();
	return sketches
		.filter((p) => p.deletedAt === null)
		.sort((a, b) => (a.stageOrder ?? 0) - (b.stageOrder ?? 0));
}

/** The `stageOrder` that puts a sketch after the match's last stage. */
export async function nextStageOrder(db: MatchSketchDB, matchId: string): Promise<number> {
	const sketches = await listMatchSketches(db, matchId);
	return sketches.reduce((max, p) => Math.max(max, (p.stageOrder ?? -1) + 1), 0);
}

/** Puts a sketch into a match as its last stage, or takes it out (`null`). */
export async function assignSketch(
	db: MatchSketchDB,
	sketchId: string,
	matchId: string | null
): Promise<void> {
	const stageOrder = matchId ? await nextStageOrder(db, matchId) : null;
	await db.sketches.update(sketchId, { matchId, stageOrder, updatedAt: now(), dirty: 1 });
}

/** Sets the match's stage order to `orderedSketchIds`. */
export async function reorderMatchSketches(
	db: MatchSketchDB,
	matchId: string,
	orderedSketchIds: string[]
): Promise<void> {
	await db.transaction('rw', db.sketches, async () => {
		const stamp = now();
		for (const [i, id] of orderedSketchIds.entries()) {
			const sketch = await db.sketches.get(id);
			if (sketch?.matchId !== matchId) continue;
			await db.sketches.update(id, { stageOrder: i, updatedAt: stamp, dirty: 1 });
		}
	});
}

/**
 * Sketches in no live match: unassigned ones, and ones whose match was deleted (on another device,
 * or by a conflict), which would otherwise be in no list at all.
 */
export function unassignedSketches(
	sketches: SketchRecord[],
	matches: MatchRecord[]
): SketchRecord[] {
	const live = new Set(matches.filter((m) => m.deletedAt === null).map((m) => m.id));
	return sketches.filter((p) => p.matchId === null || !live.has(p.matchId));
}
