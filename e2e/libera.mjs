// Corsa libera: deve partire anche con l'allenamento audio attivo (che non la riguarda).
import { createRequire } from 'node:module';
import { onboard } from './helpers.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices['iPhone 13'], locale: 'it-IT', timezoneId: 'Europe/Rome' })).newPage();
await onboard(page, process.env.APP_URL ?? 'http://localhost:4173/');
await page.getByRole('link', { name: 'Corsa libera' }).click();
await page.getByRole('button', { name: 'Via!' }).click({ timeout: 5000 });
await page.waitForTimeout(1500);
const t = await page.locator('.metric b').first().textContent();
await browser.close();
if (!/^0:0[1-3]$/.test(t ?? '')) throw new Error(`il tempo non parte: ${t}`);
console.log('Corsa libera OK');
