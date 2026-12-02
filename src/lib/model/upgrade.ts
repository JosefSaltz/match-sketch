import { z } from 'zod';
import { SketchDocumentSchema, StageBriefSchema, type SketchDocument } from './sketch';
import { stepsFromText } from './procedure';

/** Schema version 1: the procedure was one string (spec §7.2 before Plan 7). */
export const SketchDocumentV1Schema = SketchDocumentSchema.extend({
	brief: StageBriefSchema.omit({ steps: true }).extend({ procedure: z.string() })
});
export type SketchDocumentV1 = z.infer<typeof SketchDocumentV1Schema>;

/** A version 1 document as version 2: the procedure split into steps, one per line. */
export function upgradeV1(doc: SketchDocumentV1): SketchDocument {
	const { procedure, ...brief } = doc.brief;
	return { ...doc, brief: { ...brief, steps: stepsFromText([], procedure) } };
}

/** Either version of a sketch document, parsed as version 2. */
export const AnySketchDocumentSchema = z.union([
	SketchDocumentSchema,
	SketchDocumentV1Schema.transform(upgradeV1).pipe(SketchDocumentSchema)
]);

/**
 * A sketch document from storage, the network or an older app: version 2 as it is, version 1
 * upgraded. Throws a ZodError when it is neither.
 */
export function readSketchDocument(document: unknown): SketchDocument {
	const v2 = SketchDocumentSchema.safeParse(document);
	if (v2.success) return v2.data;
	const v1 = SketchDocumentV1Schema.safeParse(document);
	if (v1.success) return SketchDocumentSchema.parse(upgradeV1(v1.data));
	throw v2.error;
}
