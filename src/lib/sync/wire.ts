import { z } from 'zod';
import { SKETCH_SCHEMA_VERSION } from '../model/sketch';
import { ShareSchema } from '../model/share';
import { AnySketchDocumentSchema, readSketchDocument } from '../model/upgrade';
import {
	CanvasInputSchema,
	MatchInputSchema,
	type CanvasRecord,
	type MatchRecord,
	type SketchRecord
} from '../store/records';

/**
 * The sync wire format, shared by the client and the server (spec §7.8, §7.9). Records travel
 * as the device stores them, minus `dirty`; the server owns `version` and the owner.
 */

export type SyncTable = 'canvases' | 'matches' | 'sketches';
export const SYNC_TABLES: readonly SyncTable[] = ['canvases', 'matches', 'sketches'];

/** The sketch document schema this app understands. */
export const SUPPORTED_SCHEMA_VERSION = SKETCH_SCHEMA_VERSION;

export const MAX_PUSH_RECORDS = 50;
export const MAX_PULL_RECORDS = 200;

const meta = {
	id: z.uuid(),
	updatedAt: z.iso.datetime(),
	deletedAt: z.iso.datetime().nullable()
};

const canvasFields = { ...meta, ...CanvasInputSchema.shape };
const matchFields = { ...meta, ...MatchInputSchema.shape };
const sketchFields = {
	...meta,
	matchId: z.uuid().nullable(),
	stageOrder: z.int().min(0).nullable(),
	sourceCanvasId: z.uuid().nullable(),
	widthFt: CanvasInputSchema.shape.widthFt,
	depthFt: CanvasInputSchema.shape.depthFt,
	unit: CanvasInputSchema.shape.unit
};

/** An app from before share links pushes no `share`; the server then keeps the stored one. */
const pushedShare = { share: ShareSchema.nullable().optional() };
const storedShare = { share: ShareSchema.nullable() };

export const WireRecordSchema = z.discriminatedUnion('table', [
	z.object({ table: z.literal('canvases'), ...canvasFields }),
	z.object({ table: z.literal('matches'), ...matchFields, ...pushedShare }),
	z.object({
		table: z.literal('sketches'),
		...sketchFields,
		...pushedShare,
		// An app from before schema version 2 (a stale tab) still pushes version 1; the server
		// stores it upgraded.
		schemaVersion: z.literal([1, SUPPORTED_SCHEMA_VERSION]),
		document: AnySketchDocumentSchema
	})
]);
export type WireRecord = z.infer<typeof WireRecordSchema>;

const version = { version: z.int().min(1) };

/**
 * A record as the server has it. Sketches are lenient about the schema version and document, so a
 * sketch saved by a newer app is recognised (and left alone) instead of failing the whole pull.
 */
export const ServerRecordSchema = z.discriminatedUnion('table', [
	z.object({ table: z.literal('canvases'), ...canvasFields, ...version }),
	z.object({ table: z.literal('matches'), ...matchFields, ...version, ...storedShare }),
	z.object({
		table: z.literal('sketches'),
		...sketchFields,
		...version,
		...storedShare,
		schemaVersion: z.int().min(1),
		document: z.unknown()
	})
]);
export type ServerRecord = z.infer<typeof ServerRecordSchema>;

export const PushRequestSchema = z.object({
	records: z
		.array(z.object({ record: WireRecordSchema, baseVersion: z.int().min(0) }))
		.max(MAX_PUSH_RECORDS)
});
export type PushRequest = z.infer<typeof PushRequestSchema>;
export type PushItem = PushRequest['records'][number];

const table = z.enum(['canvases', 'matches', 'sketches']);

export const PushResultSchema = z.discriminatedUnion('status', [
	z.object({ status: z.literal('accepted'), table, id: z.uuid(), version: z.int().min(1) }),
	z.object({ status: z.literal('conflict'), table, id: z.uuid(), server: ServerRecordSchema }),
	z.object({
		status: z.literal('rejected'),
		table,
		id: z.uuid(),
		reason: z.enum(['not-found', 'invalid'])
	})
]);
export type PushResult = z.infer<typeof PushResultSchema>;

export const PushResponseSchema = z.object({ results: z.array(PushResultSchema) });

export const PullResponseSchema = z.object({
	records: z.array(ServerRecordSchema),
	cursor: z.int().min(0),
	more: z.boolean()
});
export type PullResponse = z.infer<typeof PullResponseSchema>;

/** The record as it goes up: without `dirty` or `version`. */
export function toWire(
	table: SyncTable,
	record: CanvasRecord | MatchRecord | SketchRecord
): WireRecord {
	// eslint-disable-next-line @typescript-eslint/no-unused-vars
	const { dirty, version, ...fields } = record;
	// The caller pairs the table with its kind of record; the schemas check it on the server.
	return { table, ...fields } as WireRecord;
}

function withoutTable<R extends { table: SyncTable }>(record: R): Omit<R, 'table'> {
	const { table, ...fields } = record;
	void table;
	return fields;
}

/** The device's copy of a server record (clean). Throws `newer-schema` for a newer sketch. */
export function fromServer(record: ServerRecord): CanvasRecord | MatchRecord | SketchRecord {
	switch (record.table) {
		case 'canvases':
			return { ...withoutTable(record), dirty: 0 };
		case 'matches':
			return { ...withoutTable(record), dirty: 0 };
		case 'sketches': {
			if (record.schemaVersion > SUPPORTED_SCHEMA_VERSION) throw new Error('newer-schema');
			const document = readSketchDocument(record.document);
			return {
				...withoutTable(record),
				schemaVersion: SUPPORTED_SCHEMA_VERSION,
				document,
				dirty: 0
			};
		}
	}
}
