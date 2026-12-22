// Promemoria del backup: compare dopo 2 settimane, si rimanda, sparisce dopo il salvataggio.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { onboard } from './helpers.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const OUT = process.env.OUT ?? 'screenshots';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
async function run(scheme) {
  const page = await (await browser.newContext({ ...devices['iPhone 13'], colorScheme: scheme, locale: 'it-IT', timezoneId: 'Europe/Rome' })).newPage();
  const card = page.getByText('Salva un backup');
  const at = async (iso) => {
    await page.clock.setFixedTime(new Date(iso));
    await page.reload();
    await page.getByRole('heading', { name: 'Questa settimana' }).waitFor();
    await page.waitForTimeout(400);
  };
  const expect = async (n, when) => { if ((await card.count()) !== n) throw new Error(`[${scheme}] promemoria ${n ? 'assente' : 'presente'}: ${when}`); };
  await page.clock.setFixedTime(new Date('2027-03-01T08:00:00+01:00'));
  await onboard(page, process.env.APP_URL ?? 'http://localhost:4173/');
  await page.getByRole('link', { name: 'Registra corsa' }).click();
  await page.getByPlaceholder('30:00').fill('30:00');
  await page.getByRole('button', { name: 'Salva' }).click();
  await page.getByText('Corsa salvata!').waitFor();
  await at('2027-03-10T08:00:00+01:00'); await expect(0, 'dopo 9 giorni');
  await at('2027-03-16T08:00:00+01:00'); await expect(1, 'dopo 15 giorni');
  await page.screenshot({ path: `${OUT}/${scheme}-50-backup.png`, fullPage: true });
  await page.getByRole('button', { name: 'Più tardi' }).click();
  await card.waitFor({ state: 'detached' });
  await at('2027-03-24T08:00:00+01:00'); await expect(1, 'una settimana dopo “Più tardi”');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Salva backup' }).click();
  await dl;
  await card.waitFor({ state: 'detached' });
  await page.getByRole('link', { name: 'Profilo' }).click();
  await page.getByText('24 marzo 2027').waitFor();
}
await Promise.all([run('light'), run('dark')]);
await browser.close();
console.log('Promemoria backup OK');
