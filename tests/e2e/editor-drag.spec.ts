import { type Locator, type Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { bayPoint, createCanvas, createSketchFromCanvas, dragFromPalette } from './helpers';

const cursorOf = (l: Locator) => l.evaluate((el) => getComputedStyle(el).cursor);

/** Presses on an object's center and moves the mouse by (dx, dy) in steps, without releasing. */
async function grab(page: Page, target: Locator, dx: number, dy: number) {
	const o = (await target.boundingBox())!;
	await page.mouse.move(o.x + o.width / 2, o.y + o.height / 2);
	await page.mouse.down();
	await page.mouse.move(o.x + o.width / 2 + dx, o.y + o.height / 2 + dy, { steps: 8 });
}

test.beforeEach(async ({ page }) => {
	await page.goto('/');
	await createCanvas(page, { name: 'Bay A', width: '50', depth: '25', unit: 'Yards' });
	await createSketchFromCanvas(page, 'Bay A');
	await dragFromPalette(page, 'popper', await bayPoint(page, 0.5, 0.5));
	await expect(page.getByTestId('object')).toHaveCount(1);
});

test('objects show an open hand, and a closed hand while dragged', async ({ page }) => {
	const object = page.getByTestId('object');
	expect(await cursorOf(object)).toBe('grab');
	await grab(page, object, 30, -20);
	expect(await cursorOf(page.locator('svg[data-stage]'))).toBe('grabbing');
	expect(await cursorOf(object)).toBe('grabbing');
	await page.mouse.up();
	expect(await cursorOf(object)).toBe('grab');
});

test('panning the view shows a closed hand', async ({ page }) => {
	const empty = await bayPoint(page, 0.1, 0.1);
	await page.mouse.move(empty.x, empty.y);
	await page.mouse.down();
	await page.mouse.move(empty.x + 40, empty.y + 30, { steps: 5 });
	expect(await cursorOf(page.locator('svg[data-stage]'))).toBe('grabbing');
	await page.mouse.up();
	expect(await cursorOf(page.locator('svg[data-stage]'))).not.toBe('grabbing');
});

test('pulling an object off the canvas warns before release, then removes it', async ({ page }) => {
	const object = page.getByTestId('object');
	const stage = page.locator('svg[data-stage]');
	const o = (await object.boundingBox())!;
	const s = (await stage.boundingBox())!;
	await page.mouse.move(o.x + o.width / 2, o.y + o.height / 2);
	await page.mouse.down();
	// Out past the stage's left edge, over the symbol palette.
	await page.mouse.move(s.x - 60, o.y + o.height / 2, { steps: 12 });
	await expect(page.getByTestId('remove-hint')).toHaveText('Release to remove');
	expect(await cursorOf(stage)).toContain('url(');
	await expect(stage).toHaveClass(/removing/);
	await page.mouse.up();
	await expect(object).toHaveCount(0);
	await expect(page.getByTestId('remove-hint')).toHaveCount(0);
	// One undo brings it back.
	await page.getByRole('button', { name: 'Undo' }).click();
	await expect(object).toHaveCount(1);
});

test('dragging back onto the canvas before release keeps the object', async ({ page }) => {
	const object = page.getByTestId('object');
	const stage = page.locator('svg[data-stage]');
	const o = (await object.boundingBox())!;
	const s = (await stage.boundingBox())!;
	await page.mouse.move(o.x + o.width / 2, o.y + o.height / 2);
	await page.mouse.down();
	await page.mouse.move(s.x - 60, o.y + o.height / 2, { steps: 12 });
	await expect(page.getByTestId('remove-hint')).toBeVisible();
	await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2, { steps: 12 });
	await expect(page.getByTestId('remove-hint')).toHaveCount(0);
	await page.mouse.up();
	await expect(object).toHaveCount(1);
});

test('dropping an object on the remove bin removes it, as on a phone', async ({ page }) => {
	const object = page.getByTestId('object');
	const bin = page.getByTestId('remove-bin');
	// The bin only shows while something is dragged.
	await expect(bin).toHaveCSS('opacity', '0');
	await grab(page, object, 30, 30);
	await expect(bin).toHaveCSS('opacity', '1');
	await expect(page.getByTestId('remove-hint')).toHaveCount(0);
	const b = (await bin.boundingBox())!;
	await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
	await expect(page.getByTestId('remove-hint')).toHaveText('Release to remove');
	await expect(bin).toHaveClass(/hot/);
	await page.mouse.up();
	await expect(object).toHaveCount(0);
	await expect(bin).toHaveCSS('opacity', '0');
	await page.getByRole('button', { name: 'Undo' }).click();
	await expect(object).toHaveCount(1);
});
