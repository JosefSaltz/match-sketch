import { expect, test } from './fixtures';

const menuButton = (page: import('@playwright/test').Page) =>
	page.getByRole('banner').getByRole('button', { name: 'Menu', exact: true });

test('on a laptop the actions sit in one row, even with a long email', async ({ page }) => {
	// Test accounts have long addresses (a UUID each); the email is held to the wordmark's width.
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.goto('/');
	const bar = page.getByRole('banner');
	const newSketch = bar.getByRole('link', { name: 'New sketch' });
	const signOut = bar.getByRole('button', { name: 'Sign out' });
	await expect(newSketch).toBeVisible();
	await expect(menuButton(page)).toHaveCount(0);
	expect((await signOut.boundingBox())!.y).toBeCloseTo((await newSketch.boundingBox())!.y, 0);
});

test.describe('phone', () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test('the actions fold into a menu and the page does not scroll sideways', async ({ page }) => {
		await page.goto('/');
		await expect(menuButton(page)).toBeVisible();
		await expect(page.getByRole('link', { name: 'New sketch' })).toBeHidden();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
		).toBe(true);

		await menuButton(page).click();
		const menu = page.getByRole('dialog', { name: 'Menu' });
		await expect(menu.getByRole('link', { name: 'New sketch' })).toBeVisible();
		await expect(menu.getByRole('button', { name: 'Sign out' })).toBeVisible();
		await expect(menu.getByRole('button', { name: 'Close menu' })).toBeFocused();
		await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');

		await page.keyboard.press('Escape');
		await expect(menu).toBeHidden();
		await expect(menuButton(page)).toBeFocused();
		await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
	});

	test('an action in the menu closes it before its dialog opens', async ({ page }) => {
		await page.goto('/');
		await menuButton(page).click();
		await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Theme' }).click();
		await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
		await expect(page.getByRole('dialog', { name: 'Theme' })).toBeVisible();
	});

	test('the menu closes from its close button', async ({ page }) => {
		await page.goto('/');
		await menuButton(page).click();
		await page.getByRole('button', { name: 'Close menu' }).click();
		await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
	});

	test('widening the window brings the actions back into the bar', async ({ page }) => {
		await page.goto('/');
		await expect(menuButton(page)).toBeVisible();
		await page.setViewportSize({ width: 1280, height: 800 });
		await expect(page.getByRole('banner').getByRole('link', { name: 'New sketch' })).toBeVisible();
		await expect(menuButton(page)).toHaveCount(0);
	});
});
