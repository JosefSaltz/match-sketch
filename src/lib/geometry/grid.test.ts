import { describe, it, expect } from 'vitest';
import { gridChoice, gridSpacing, guideOptions, scaleBar, visibleGridLines } from './grid';

describe('gridSpacing', () => {
	it('keeps the base spacing when lines are far enough apart', () => {
		expect(gridSpacing(1, 20)).toBe(1);
	});

	it('coarsens the grid when lines would be closer than 8 px', () => {
		expect(gridSpacing(1, 2)).toBe(5);
		expect(gridSpacing(3, 0.5)).toBe(30);
	});

	it('does not draw a line per foot on a very long bay', () => {
		// Review Focus #2: a 3000 ft bay at ~0.4 px/ft
		expect(gridSpacing(1, 0.4)).toBe(50);
	});
});

describe('scaleBar', () => {
	it('picks the largest round length that fits', () => {
		expect(scaleBar(10, 'ft')).toEqual({ lengthFt: 10, label: '10 ft', px: 100 });
		expect(scaleBar(10, 'yd')).toEqual({ lengthFt: 6, label: '2 yd', px: 60 });
	});

	it('is not fooled by floating point at the limit', () => {
		expect(scaleBar(0.4, 'yd')).toEqual({ lengthFt: 300, label: '100 yd', px: 120 });
	});
});

describe('visibleGridLines', () => {
	it('returns interior lines of a fitted bay', () => {
		const lines = visibleGridLines(
			{ widthFt: 150, depthFt: 75 },
			{ scale: 6, offsetX: 50, offsetY: 525 },
			{ width: 1000, height: 600 },
			15
		);
		expect(lines.xs).toEqual([15, 30, 45, 60, 75, 90, 105, 120, 135]);
		expect(lines.ys).toEqual([15, 30, 45, 60]);
	});

	it('only returns lines on screen when zoomed far into a huge bay', () => {
		// Review Focus #2: never one line per foot across a 3000 ft bay
		const lines = visibleGridLines(
			{ widthFt: 3000, depthFt: 3000 },
			{ scale: 200, offsetX: 0, offsetY: 600 },
			{ width: 1000, height: 600 },
			1
		);
		expect(lines.xs.length).toBeLessThanOrEqual(6);
		expect(lines.ys.length).toBeLessThanOrEqual(4);
	});
});

describe('scaleBar on tiny bays (Review Focus #2)', () => {
	it('uses lengths below one unit when a whole unit is too long', () => {
		const bar = scaleBar(430, 'yd');
		expect(bar.px).toBeLessThanOrEqual(120);
		expect(bar.label).toBe('0.05 yd');
	});
});

describe('grid choice', () => {
	it('reads off, fine and guide spacings from the display settings', () => {
		expect(gridChoice({ showGrid: false })).toBe('off');
		expect(gridChoice({ showGrid: true })).toBe('fine');
		expect(gridChoice({ showGrid: true, gridFt: 75 })).toBe(75);
	});

	it('offers guides every 5, 10, 25 and 50 of the sketch unit', () => {
		expect(guideOptions('yd')).toEqual([
			{ ft: 15, label: 'Every 5 yd' },
			{ ft: 30, label: 'Every 10 yd' },
			{ ft: 75, label: 'Every 25 yd' },
			{ ft: 150, label: 'Every 50 yd' }
		]);
		expect(guideOptions('ft').map((o) => o.ft)).toEqual([5, 10, 25, 50]);
	});
});
