import type { PrintMatch } from '#lib/print/input.js';
import { getDb } from '#lib/store/index.js';
import { recoverUnsavedEdits } from '#lib/store/journal.js';
import { getMatch, listMatchSketches } from '#lib/store/matches.js';
import { getSketch } from '#lib/store/sketches.js';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params }) => {
	const db = getDb();
	const found = await getSketch(db, params.id);
	// Print what the editor last showed, including an edit that only reached the journal.
	const sketch = found ? await recoverUnsavedEdits(db, localStorage, found) : null;
	const m = sketch?.matchId ? await getMatch(db, sketch.matchId) : undefined;
	const match: PrintMatch | null = m
		? {
				name: m.name,
				date: m.date,
				order: (await listMatchSketches(db, m.id)).map((p) => p.id),
				share: m.share
			}
		: null;
	return { sketch, match };
};
