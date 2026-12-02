import { getDb } from '#lib/store/index.js';
import { getMatch, listMatchSketches } from '#lib/store/matches.js';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ params }) => {
	const db = getDb();
	const match = (await getMatch(db, params.id)) ?? null;
	return { match, sketches: match ? await listMatchSketches(db, match.id) : [] };
};
