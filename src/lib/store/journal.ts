import { z } from 'zod';
import type { SketchDocument } from '../model/sketch';
import { AnySketchDocumentSchema } from '../model/upgrade';
import type { MatchSketchDB } from './db';
import { saveSketchDocument } from './sketches';
import type { SketchRecord } from './records';

/**
 * A synchronous safety net for the newest edit of each sketch. IndexedDB writes are async, and
 * a reload right after an edit can abort them; localStorage writes finish before the call
 * returns. On load, an entry newer than the stored sketch is written back into IndexedDB.
 */
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * `bases`: the stored sketch's `updatedAt` values the edit may follow, the editor's last saved
 * version and any save still in flight (absent in older entries).
 */
const EntrySchema = z.object({
	at: z.string(),
	bases: z.array(z.string()).optional(),
	/** Entries written before schema version 2 hold a version 1 document. */
	document: AnySketchDocumentSchema
});

export function journalKey(sketchId: string): string {
	return `match-sketch:unsaved:${sketchId}`;
}

export function writeJournal(
	storage: StorageLike,
	sketchId: string,
	document: SketchDocument,
	at = new Date().toISOString(),
	bases?: string[]
): void {
	try {
		storage.setItem(journalKey(sketchId), JSON.stringify({ at, bases, document }));
	} catch {
		// Storage full or unavailable: the IndexedDB save still runs; only the safety net is lost.
	}
}

export function clearJournal(storage: StorageLike, sketchId: string): void {
	try {
		storage.removeItem(journalKey(sketchId));
	} catch {
		// Nothing to clean up if storage is unavailable.
	}
}

/** The journaled document if it is valid and newer than `savedAt`; stale or bad entries are dropped. */
export function readNewerJournal(
	storage: StorageLike,
	sketchId: string,
	savedAt: string
): SketchDocument | null {
	const entry = readEntry(storage, sketchId);
	if (entry && entry.at > savedAt) return entry.document;
	if (entry) clearJournal(storage, sketchId);
	return null;
}

/** The valid journal entry for the sketch, or null (an invalid one is dropped). */
function readEntry(storage: StorageLike, sketchId: string): z.infer<typeof EntrySchema> | null {
	let raw: string | null;
	try {
		raw = storage.getItem(journalKey(sketchId));
	} catch {
		return null;
	}
	if (raw === null) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		parsed = null;
	}
	const entry = EntrySchema.safeParse(parsed);
	if (entry.success) return entry.data;
	clearJournal(storage, sketchId);
	return null;
}

/**
 * Applies a newer journal entry to the stored sketch (then clears it); otherwise returns `sketch`.
 * If writing it back fails, the sketch still opens with the recovered document and the entry is
 * kept, so the editor's next save (or the next load) can store it.
 *
 * An entry made on a version the device no longer has (a pull replaced it meanwhile) is not
 * applied over the other device's version: it goes to `onStale`, which keeps it as a copy.
 */
export async function recoverUnsavedEdits(
	db: MatchSketchDB,
	storage: StorageLike,
	sketch: SketchRecord,
	onStale?: (document: SketchDocument) => Promise<void>
): Promise<SketchRecord> {
	const entry = readEntry(storage, sketch.id);
	if (!entry) return sketch;
	// Made on a version this device no longer has, whatever the clocks say: keep, don't apply.
	if (entry.bases !== undefined && !entry.bases.includes(sketch.updatedAt)) {
		try {
			await onStale?.(entry.document);
			clearJournal(storage, sketch.id);
		} catch {
			// Keep the entry for the next load.
		}
		return sketch;
	}
	if (entry.at <= sketch.updatedAt) {
		clearJournal(storage, sketch.id);
		return sketch;
	}
	try {
		const saved = await saveSketchDocument(db, sketch.id, entry.document);
		clearJournal(storage, sketch.id);
		return saved;
	} catch {
		return { ...sketch, document: entry.document };
	}
}
