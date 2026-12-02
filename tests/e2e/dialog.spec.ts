import { expect, test } from './fixtures';
import { homeAction } from './helpers';

test('every dialog closes from the button in its title bar', async ({ page }) => {
	await page.goto('/');
	for (const title of ['Theme', 'New match']) {
		await homeAction(page, 'button', title);
		const dialog = page.getByRole('dialog', { name: title });
		await dialog.getByRole('button', { name: 'Close', exact: true }).click();
		await expect(dialog).toHaveCount(0);
	}
});
