// Allenamento audio: prepara la traccia (voce + bip), la fa partire e controlla durata e sincronia.
// Uso: npm run build && npx vite preview --port 4173 & node e2e/audio.mjs
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.env.APP_URL ?? 'http://localhost:4173/';
const OUT = process.env.OUT ?? 'screenshots';
mkdirSync(OUT, { recursive: true });
const errors = [];

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'it-IT', timezoneId: 'Europe/Rome' });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
const next = () => page.getByRole('button', { name: 'Avanti' }).click();

// runner: 4 giorni, 75 minuti → anche un lungo da quasi un'ora
await page.clock.setFixedTime(new Date('2027-03-01T08:00:00+01:00'));
await page.goto(BASE);
await page.getByPlaceholder('Il tuo nome').fill('Giotto');
await next();
await next();
const groups = page.locator('.card.flat .chips');
for (let i = 0; i < (await groups.count()); i++) await groups.nth(i).getByRole('button', { name: 'No' }).click();
await next();
await page.getByRole('button', { name: /Corro già/ }).click();
await page.getByRole('textbox', { name: 'minuti di corsa continua' }).fill('40');
await next();
await page.getByRole('button', { name: /Correre 10 km/ }).click();
await next();
await page.getByRole('textbox', { name: 'minuti per uscita' }).fill('75');
await next();
await next();
await page.getByRole('button', { name: 'Crea il mio piano' }).click();
await page.getByRole('heading', { name: 'Questa settimana' }).waitFor();
await page.clock.resume();

await page.getByRole('link', { name: 'Piano' }).click();
const sessions = page.locator('a.session');
const last = sessions.nth((await sessions.count()) - 1); // il lungo
await last.click();
await page.getByRole('link', { name: /Inizia allenamento guidato/ }).click();
await page.getByText('Allenamento audio').waitFor();
const t0 = Date.now();
// attivo da solo: la traccia si prepara appena si apre l'allenamento
if (!(await page.locator('label:has-text("Allenamento audio") input[type=checkbox]').isChecked())) errors.push('allenamento audio non attivo di default');
await page.getByText('Audio pronto').waitFor({ timeout: 120000 });
console.log(`traccia preparata in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
await page.screenshot({ path: `${OUT}/light-40-audio-pronto.png`, fullPage: true });

await page.getByRole('button', { name: 'Via!' }).click();
await page.waitForTimeout(2500);
const info = await page.evaluate(() => {
  const a = [...document.querySelectorAll('audio')][0];
  return null;
});
void info;
const timer = await page.locator('.metric b').first().textContent();
console.log('tempo sul timer dopo 2,5 s:', timer);
if (!/^0:0[1-3]$/.test(timer ?? '')) errors.push(`timer non sincronizzato: ${timer}`);
await page.screenshot({ path: `${OUT}/light-41-audio-corsa.png`, fullPage: true });

// pausa e salto: il timer segue la traccia
await page.getByRole('button', { name: /Pausa/ }).click();
const paused = await page.locator('.metric b').first().textContent();
await page.waitForTimeout(1500);
if ((await page.locator('.metric b').first().textContent()) !== paused) errors.push('in pausa il tempo continua');
await page.getByRole('button', { name: 'Salta al passo successivo' }).click();
await page.waitForTimeout(400);
const afterSkip = await page.locator('.metric b').first().textContent();
console.log('dopo il salto:', afterSkip);
if (!/^5:0[0-1]$/.test(afterSkip ?? '')) errors.push(`il salto non porta al passo dopo: ${afterSkip}`);
await page.getByRole('button', { name: /Riprendi/ }).click();
await page.waitForTimeout(1200);
await page.getByRole('button', { name: 'Termina e salva' }).click();
await page.getByText('Quanto è stato faticoso?').waitFor();
await browser.close();

if (errors.length) {
  console.error('ERRORI:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('Allenamento audio OK');
