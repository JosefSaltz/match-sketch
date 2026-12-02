import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

/**
 * Sketches lived under /plans before the rename. Bookmarks and links from then still open
 * them. This runs in the browser too, so it also works offline, when the cached shell answers.
 */
export const load: PageLoad = ({ params, url }) => {
	redirect(308, `/sketches/${params.path}${url.search}`);
};
