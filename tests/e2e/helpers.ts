import { expect, type Page } from '@playwright/test';

/**
 * Clicks one of the home page's header actions. When the bar is too narrow for them they fold
 * into the Menu drawer, so this opens it first.
 */
export async function homeAction(page: Page, role: 'button' | 'link', name: string): Promise<void> {
	const action = page.getByRole(role, { name, exact: true });
	const menu = page.getByRole('banner').getByRole('button', { name: 'Menu', exact: true });
	await action.or(menu).first().waitFor();
	if (await menu.isVisible()) await menu.click();
	await action.click();
}

export type CanvasFields = { name: string; width: string; depth: string; unit: 'Feet' | 'Yards' };

/** Creates a canvas from the home page's "New canvas" dialog. */
export async function createCanvas(page: Page, c: CanvasFields): Promise<void> {
	await homeAction(page, 'button', 'New canvas');
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Name').fill(c.name);
	await dialog.getByLabel('Unit').selectOption({ label: c.unit });
	await dialog.getByLabel('Width').fill(c.width);
	await dialog.getByLabel('Depth').fill(c.depth);
	await dialog.getByRole('button', { name: 'Save canvas' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** From the home page: new sketch on a saved canvas; returns the new sketch's id. */
export async function createSketchFromCanvas(page: Page, canvasName: string): Promise<string> {
	await homeAction(page, 'link', 'New sketch');
	await page.getByLabel('Use a saved canvas').check();
	await page.getByRole('combobox', { name: 'Canvas' }).selectOption({ label: canvasName });
	await page.getByRole('button', { name: 'Create sketch' }).click();
	await expect(page).toHaveURL(/\/sketches\/[0-9a-f-]{36}$/);
	await expect(page.getByTestId('bay')).toBeVisible();
	return page.url().split('/').at(-1)!;
}

export type Point = { x: number; y: number };

/** A page point inside the bay: `fx` across from the left, `fyFromTop` down from the top edge. */
export async function bayPoint(page: Page, fx: number, fyFromTop: number): Promise<Point> {
	const box = (await page.getByTestId('bay').boundingBox())!;
	return { x: box.x + box.width * fx, y: box.y + box.height * fyFromTop };
}

/** Drags a palette item to a page point with the mouse. */
export async function dragFromPalette(page: Page, symbolId: string, to: Point): Promise<void> {
	const item = page.getByTestId(`palette-item-${symbolId}`);
	await item.scrollIntoViewIfNeeded();
	const box = (await item.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(to.x, to.y, { steps: 10 });
	await page.mouse.up();
}

/** The current theme's base color as computed CSS reports it, e.g. "rgb(129, 97, 60)". */
export async function themeBaseRgb(page: Page): Promise<string> {
	// The app applies the saved theme once it starts; read after that, not the CSS fallback.
	await page.locator('html[data-theme]').waitFor({ state: 'attached' });
	const hex = (
		await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--theme-base')
		)
	).trim();
	const channel = (i: number) => parseInt(hex.slice(i, i + 2), 16);
	return `rgb(${channel(1)}, ${channel(3)}, ${channel(5)})`;
}

/** From the home page: "New match" with a name (and date, YYYY-MM-DD); lands on the match. */
export async function createMatch(page: Page, name: string, date?: string): Promise<string> {
	await homeAction(page, 'button', 'New match');
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Name').fill(name);
	if (date) await dialog.getByLabel('Date').fill(date);
	await dialog.getByRole('button', { name: 'Create match' }).click();
	await expect(page).toHaveURL(/\/matches\/[0-9a-f-]{36}$/);
	return page.url().split('/').at(-1)!;
}
