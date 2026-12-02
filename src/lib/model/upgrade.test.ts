import { describe, expect, it } from 'vitest';
import { emptySketchDocument } from './sketch';
import { readSketchDocument, type SketchDocumentV1 } from './upgrade';

function v1(procedure: string): SketchDocumentV1 {
	const { steps, ...brief } = emptySketchDocument().brief;
	void steps;
	return { ...emptySketchDocument(), brief: { ...brief, stageName: 'Bay drill', procedure } };
}

describe('readSketchDocument', () => {
	it('splits a version 1 procedure into steps, one per line', () => {
		const doc = readSketchDocument(v1('Start in box A\nEngage T1–T4\nMove to B'));
		expect(doc.brief.steps.map((s) => s.text)).toEqual([
			'Start in box A',
			'Engage T1–T4',
			'Move to B'
		]);
		expect(doc.brief.steps.every((s) => s.marks.length === 0 && s.arrows.length === 0)).toBe(true);
		expect(doc.brief.stageName).toBe('Bay drill');
		expect('procedure' in doc.brief).toBe(false);
	});

	it('gives no steps for an empty version 1 procedure', () => {
		expect(readSketchDocument(v1('')).brief.steps).toEqual([]);
	});

	it('passes a version 2 document through unchanged', () => {
		const doc = emptySketchDocument();
		expect(readSketchDocument(doc)).toEqual(doc);
	});

	it('throws on anything else', () => {
		expect(() => readSketchDocument({ brief: 'nope' })).toThrow();
		expect(() => readSketchDocument(null)).toThrow();
	});
});

describe('long procedures', () => {
	it('upgrades a version 1 procedure with a very long line', () => {
		const { steps, ...brief } = emptySketchDocument().brief;
		void steps;
		const long = 'Engage every target. '.repeat(400);
		const doc = readSketchDocument({
			...emptySketchDocument(),
			brief: { ...brief, procedure: long }
		});
		expect(doc.brief.steps[0].text).toBe(long);
	});
});
