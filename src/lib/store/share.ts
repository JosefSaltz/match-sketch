import { newShareId, type Share } from '../model/share';
import type { MatchSketchDB } from './db';
import { now, type MatchRecord, type SketchRecord } from './records';

export type ShareAction = 'on' | 'off' | 'reset';

/**
 * The share after an action (spec §7.11): turning it on keeps the link if there is one, turning
 * it off keeps the link for later, and a reset makes a new link that stays on.
 */
export function nextShare(current: Share | null, action: ShareAction): Share {
	switch (action) {
		case 'on':
			return { id: current?.id ?? newShareId(), on: true };
		case 'off':
			return { id: current?.id ?? newShareId(), on: false };
		case 'reset':
			return { id: newShareId(), on: current?.on ?? true };
	}
}

/**
 * Saves a sketch's share on whatever version is stored (the share is its own field, so this never
 * writes over another device's document); `at` is when the change was made. Returns the saved
 * sketch and the `updatedAt` it replaced, or null when the sketch is gone.
 */
export async function saveSketchShare(
	db: MatchSketchDB,
	id: string,
	share: Share,
	at: string = now()
): Promise<{ saved: SketchRecord; replaced: string } | null> {
	return db.transaction('rw', db.sketches, async () => {
		const current = await db.sketches.get(id);
		if (!current || current.deletedAt !== null) return null;
		const saved: SketchRecord = { ...current, share, updatedAt: at, dirty: 1 };
		await db.sketches.put(saved);
		return { saved, replaced: current.updatedAt };
	});
}

export async function saveMatchShare(
	db: MatchSketchDB,
	id: string,
	share: Share
): Promise<MatchRecord> {
	return db.transaction('rw', db.matches, async () => {
		const current = await db.matches.get(id);
		if (!current || current.deletedAt !== null) throw new Error(`Match ${id} not found`);
		const saved: MatchRecord = { ...current, share, updatedAt: now(), dirty: 1 };
		await db.matches.put(saved);
		return saved;
	});
}
