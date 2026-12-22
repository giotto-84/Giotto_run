// Allenamento audio: durata, ora di inizio, GPS in pausa e ripresa dopo la chiusura dell'app.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { onboard } from './helpers.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const OUT = process.env.OUT ?? 'screenshots';
mkdirSync(OUT, { recursive: true });
const errors = [];
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'it-IT', timezoneId: 'Europe/Rome', permissions: ['geolocation'], geolocation: { latitude: 45, longitude: 9, accuracy: 5 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
const metric = (i) => page.locator('.metric b').nth(i).textContent();
const go = async (lat) => { await ctx.setGeolocation({ latitude: lat, longitude: 9, accuracy: 5 }); };
const openPlayer = async () => {
  await page.locator('a.session').first().click();
  await page.getByRole('link', { name: /Inizia allenamento guidato/ }).click();
  await page.getByText('Audio pronto').waitFor({ timeout: 60000 });
};
await onboard(page, process.env.APP_URL ?? 'http://localhost:4173/');
await page.getByRole('link', { name: 'Piano' }).click();
await openPlayer();

// GPS + pausa + salto
await page.locator('label:has-text("Usa il GPS") input').check();
const started = Date.now();
await page.getByRole('button', { name: 'Via!' }).click();
await page.waitForTimeout(1500);
await go(45.0001); // ~11 m correndo
await page.waitForTimeout(1500);
await page.getByRole('button', { name: /Pausa/ }).click();
await go(45.0002);
await page.waitForTimeout(1500);
await go(45.0004); // spostamento in pausa: non conta
await page.waitForTimeout(1500);
await page.getByRole('button', { name: /Riprendi/ }).click();
await page.waitForTimeout(500);
await page.getByRole('button', { name: 'Salta al passo successivo' }).click();
await page.waitForTimeout(1500);
const km = Number((await metric(1)).replace(',', '.'));
console.log('km:', km);
if (!(km >= 0.01 && km <= 0.02)) errors.push(`distanza con pausa sbagliata: ${km}`);
await page.getByRole('button', { name: 'Termina e salva' }).click();
await page.getByText('Quanto è stato faticoso?').waitFor();
const d = await page.evaluate(() => JSON.parse(sessionStorage.getItem('giotto-run-draft')));
const lag = (new Date(d.startedAt).getTime() - started) / 1000;
console.log('durata:', d.durationSec, 's · scarto ora di inizio:', lag.toFixed(1), 's');
if (d.durationSec < 3 || d.durationSec > 12) errors.push(`durata sbagliata: ${d.durationSec}`);
if (Math.abs(lag) > 2) errors.push(`ora di inizio sbagliata: ${lag}`);
if (await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('giotto-run-audio')))) errors.push('salvataggio non cancellato alla fine');

// ripresa: l'app viene chiusa a metà
await page.getByRole('link', { name: 'Piano' }).click();
await openPlayer();
await page.getByRole('button', { name: 'Via!' }).click();
await page.waitForTimeout(500);
await page.getByRole('button', { name: 'Salta al passo successivo' }).click();
await page.waitForTimeout(4000);
await page.reload();
await page.getByText('Hai un allenamento in corso').waitFor();
await page.getByText('Audio pronto').waitFor({ timeout: 60000 });
await page.screenshot({ path: `${OUT}/light-42-riprendi.png`, fullPage: true });
await page.getByRole('button', { name: 'Riprendi' }).click();
await page.waitForTimeout(1000);
const t = await metric(0);
console.log('ripreso a:', t);
if (!/^5:0[2-9]$/.test(t)) errors.push(`ripresa dal punto sbagliato: ${t}`);
await page.getByRole('button', { name: 'Termina e salva' }).click();
await page.getByText('Quanto è stato faticoso?').waitFor();
const d2 = await page.evaluate(() => JSON.parse(sessionStorage.getItem('giotto-run-draft')));
console.log('durata dopo la ripresa:', d2.durationSec);
if (d2.durationSec > 12) errors.push(`durata dopo la ripresa: ${d2.durationSec}`);
await browser.close();
if (errors.length) { console.error('ERRORI:\n' + errors.join('\n')); process.exit(1); }
console.log('Conti dell’allenamento audio OK');
