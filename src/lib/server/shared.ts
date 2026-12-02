import { and, asc, eq, isNull } from 'drizzle-orm';
import { SHARE_TOKEN } from '../model/share';
import { readSketchDocument } from '../model/upgrade';
import type { SharedSketch, SharedView } from '../share/view';
import { effectiveStageNumber } from '../store/records';
import type { Database } from './db/client';
import { matches, sketches } from './db/schema';

type SketchRow = typeof sketches.$inferSelect;
type MatchRow = typeof matches.$inferSelect;

/** A match's live stages, in stage order (as the device lists them). */
async function stagesOf(db: Database, match: MatchRow): Promise<SketchRow[]> {
	return db
		.select()
		.from(sketches)
		.where(
			and(
				eq(sketches.matchId, match.id),
				eq(sketches.ownerId, match.ownerId),
				isNull(sketches.deletedAt)
			)
		)
		.orderBy(asc(sketches.stageOrder), asc(sketches.id));
}

function sharedSketch(row: SketchRow, order: string[] | null): SharedSketch | null {
	let document;
	try {
		document = readSketchDocument(row.document);
	} catch {
		return null; // Saved by a newer app; this server can't show it.
	}
	return {
		id: row.id,
		widthFt: row.widthFt,
		depthFt: row.depthFt,
		unit: row.unit,
		stageNumber: effectiveStageNumber({ id: row.id, document }, order),
		document
	};
}

/**
 * What the share link `token` shows, or null when it isn't a link that is on (spec §7.11). Off,
 * reset, deleted and unknown links all look the same, so a link tells nothing about whether it
 * ever existed.
 */
export async function getSharedView(db: Database, token: string): Promise<SharedView | null> {
	if (!SHARE_TOKEN.test(token)) return null;
	const live = <T extends typeof sketches | typeof matches>(t: T) =>
		and(eq(t.shareId, token), eq(t.shareOn, true), isNull(t.deletedAt));

	const [sketchRow] = await db.select().from(sketches).where(live(sketches)).limit(1);
	if (sketchRow) {
		const [match] = sketchRow.matchId
			? await db
					.select()
					.from(matches)
					.where(
						and(
							eq(matches.id, sketchRow.matchId),
							eq(matches.ownerId, sketchRow.ownerId),
							isNull(matches.deletedAt)
						)
					)
					.limit(1)
			: [];
		const order = match ? (await stagesOf(db, match)).map((p) => p.id) : null;
		const sketch = sharedSketch(sketchRow, order);
		if (!sketch) return null;
		return {
			kind: 'sketch',
			sketch,
			matchName: match?.name ?? sketch.document.brief.matchName.trim(),
			date: match?.date ?? ''
		};
	}

	const [matchRow] = await db.select().from(matches).where(live(matches)).limit(1);
	if (!matchRow) return null;
	const rows = await stagesOf(db, matchRow);
	const order = rows.map((p) => p.id);
	return {
		kind: 'match',
		match: { name: matchRow.name, date: matchRow.date },
		sketches: rows.flatMap((row) => sharedSketch(row, order) ?? [])
	};
}
