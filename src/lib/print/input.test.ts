import { describe, expect, it } from 'vitest';
import { emptySketchDocument } from '../model/sketch';
import type { SketchRecord } from '../store/records';
import { printInput, stageLink } from './input';

const base: SketchRecord = {
	id: 'p1',
	version: 0,
	updatedAt: '2026-11-22T00:00:00.000Z',
	deletedAt: null,
	dirty: 1,
	matchId: null,
	stageOrder: null,
	sourceCanvasId: null,
	widthFt: 120,
	depthFt: 900,
	unit: 'yd',
	schemaVersion: 2,
	document: emptySketchDocument(),
	share: null
};

describe('printInput', () => {
	it('names an untitled stage and leaves match fields empty without a match', () => {
		const i = printInput(base, null, { orientation: 'portrait', mode: 'fit' });
		expect(i).toMatchObject({ title: 'Untitled stage', stageNumber: '', matchName: '', date: '' });
		expect(i.depth).toBeNull();
	});

	it('takes the stage number, match name and date from the match', () => {
		const i = printInput(
			base,
			{ name: 'DRRC November', date: '2026-11-29', order: ['x', 'p1'] },
			{
				orientation: 'portrait',
				mode: 'fit'
			}
		);
		expect(i.stageNumber).toBe('2');
		expect(i.matchName).toBe('DRRC November');
		expect(i.date).toContain('2026');
	});

	it('carries the scale break and the targets text', () => {
		const doc = {
			...emptySketchDocument(),
			scaleBreaks: [{ fromFt: 90, toFt: 900 }],
			brief: { ...emptySketchDocument().brief, targetsOverride: '6 paper' }
		};
		const i = printInput({ ...base, document: doc }, null, {
			orientation: 'landscape',
			mode: 'fit'
		});
		expect(i.depth).toEqual({ fromFt: 90, toFt: 900, drawnFt: 75 });
		expect(i.targets).toBe('6 paper');
		expect(i.orientation).toBe('landscape');
	});
});

describe('stageLink', () => {
	const origin = 'https://ms.example';
	const on = { id: 'AbCdEfGhIjKlMnOpQrStUv', on: true };
	const matchOn = { id: 'BbCdEfGhIjKlMnOpQrStUv', on: true };

	it("uses the stage's own link first, then its match's at that stage", () => {
		expect(stageLink(origin, { id: 'p1', share: on }, { share: matchOn })).toBe(
			`${origin}/s/${on.id}`
		);
		expect(stageLink(origin, { id: 'p1', share: null }, { share: matchOn })).toBe(
			`${origin}/s/${matchOn.id}?stage=p1`
		);
	});

	it('gives no link when nothing is shared, or sharing is off', () => {
		expect(stageLink(origin, { id: 'p1', share: null }, null)).toBeNull();
		expect(
			stageLink(
				origin,
				{ id: 'p1', share: { ...on, on: false } },
				{ share: { ...matchOn, on: false } }
			)
		).toBeNull();
	});
});
