import { afterEach, describe, expect, it, vi } from 'vitest';
import { handle } from './hooks.server';

// The real module checks every variable, server-only ones included, which unit tests don't set.
vi.mock('$app/env/public', () => ({
	SUPABASE_URL: 'https://unit.supabase.co',
	SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_unit_tests'
}));

type Event = Parameters<typeof handle>[0]['event'];

/** The cookie @supabase/ssr keeps the session in: `sb-<project ref>-auth-token`. */
const COOKIE = 'sb-unit-auth-token';
const now = () => Math.floor(Date.now() / 1000);
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (exp: number) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u1', exp })}.sig`;
const session = (expiresAt: number, refreshToken: string) => ({
	access_token: jwt(expiresAt),
	refresh_token: refreshToken,
	expires_at: expiresAt,
	expires_in: 3600,
	token_type: 'bearer',
	user: { id: 'u1' }
});

/** A request carrying `cookie`, whose cookie jar refuses writes once the response exists. */
function request(cookie: object) {
	let responded = false;
	const written: string[] = [];
	const lateWrites: string[] = [];
	const event = {
		cookies: {
			getAll: () => [{ name: COOKIE, value: 'base64-' + b64(cookie) }],
			set: (name: string) => {
				if (responded) {
					lateWrites.push(name);
					// What SvelteKit throws, which crashed the Node server when it went unhandled.
					throw new Error('cookies_set_after_response');
				}
				written.push(name);
			}
		},
		setHeaders: () => {},
		locals: {}
	} as unknown as Event;
	const resolve = () => {
		responded = true;
		return Promise.resolve(new Response('ok'));
	};
	return { event, resolve, written, lateWrites };
}

/** Supabase Auth answering a refresh with a new session after a little network latency. */
function stubAuth() {
	const fetch = vi.fn(async () => {
		await new Promise((r) => setTimeout(r, 20));
		return Response.json(session(now() + 3600, 'new-refresh-token'));
	});
	vi.stubGlobal('fetch', fetch);
	return fetch;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('handle', () => {
	it('writes a refreshed session to the cookies before the response is generated', async () => {
		const fetch = stubAuth();
		const { event, resolve, written, lateWrites } = request(
			session(now() - 60, 'old-refresh-token')
		);

		await handle({ event, resolve });
		// Give a refresh that the hook didn't wait for time to land.
		await new Promise((r) => setTimeout(r, 100));

		expect(fetch).toHaveBeenCalledOnce();
		expect(written).toContain(COOKIE);
		expect(lateWrites).toEqual([]);
	});

	it('does not call Supabase when the access token is still fresh', async () => {
		const fetch = stubAuth();
		const { event, resolve, written } = request(session(now() + 3600, 'refresh-token'));

		const response = await handle({ event, resolve });

		expect(response.status).toBe(200);
		expect(fetch).not.toHaveBeenCalled();
		expect(written).toEqual([]);
	});
});
