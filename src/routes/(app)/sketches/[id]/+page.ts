import type { MatchContext } from '#lib/editor/editor-state.svelte.js';
import { getDb } from '#lib/store/index.js';
import { recoverUnsavedEdits } from '#lib/store/journal.js';
import { keepAsConflictedCopy } from '#lib/sync/engine.js';
import { getMatch, listMatchSketches } from '#lib/store/matches.js';
import { getSketch } from '#lib/store/sketches.js';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params }) => {
	const db = getDb();
	const sketch = await getSketch(db, params.id);
	const match = sketch?.matchId ? await getMatch(db, sketch.matchId) : undefined;
	const matchContext: MatchContext | null = match
		? {
				id: match.id,
				name: match.name,
				order: (await listMatchSketches(db, match.id)).map((p) => p.id)
			}
		: null;
	// An edit made just before a reload may only have reached the journal; apply it first.
	return {
		sketch: sketch
			? await recoverUnsavedEdits(db, localStorage, sketch, async (document) => {
					// An unsaved edit made on a version a pull has since replaced: keep it as a copy.
					await keepAsConflictedCopy(db, sketch.id, document, new Date());
				})
			: null,
		match: matchContext
	};
};
