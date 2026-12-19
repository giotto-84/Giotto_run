// Scenario "ieri non ho potuto, lo faccio oggi": il piano slitta in avanti.
// Uso: npm run build && npx vite preview --port 4173 & node e2e/shift.mjs
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.env.APP_URL ?? 'http://localhost:4173/';
const OUT = process.env.OUT ?? 'screenshots';
mkdirSync(OUT, { recursive: true });
const errors = [];

async function run(scheme) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], colorScheme: scheme, locale: 'it-IT', timezoneId: 'Europe/Rome' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`[${scheme}] ${e.message}`));
  page.on('dialog', (d) => d.accept());
  const shot = (name) => page.screenshot({ path: `${OUT}/${scheme}-${name}.png`, fullPage: true });
  const next = () => page.getByRole('button', { name: 'Avanti' }).click();
  const strip = async () => (await page.locator('.weekstrip .day').evaluateAll((els) => els.map((e) => (e.querySelector('.pip')?.className ?? '') + '|' + e.textContent))).filter((x) => /todo|hard|done/.test(x)).map((x) => x.split('|')[1]);

  // lunedì 1 febbraio 2027: piano mar 2, gio 4, sab 6
  await page.clock.setFixedTime(new Date('2027-02-01T09:00:00+01:00'));
  await page.goto(BASE);
  await page.getByPlaceholder('Il tuo nome').fill('Giotto');
  await next();
  await next();
  const groups = page.locator('.card.flat .chips');
  for (let i = 0; i < (await groups.count()); i++) await groups.nth(i).getByRole('button', { name: 'No' }).click();
  await next();
  await page.getByRole('button', { name: /Non faccio attività/ }).click();
  await next();
  await next();
  await next();
  await next();
  await page.getByRole('button', { name: 'Crea il mio piano' }).click();
  await page.getByRole('heading', { name: 'Questa settimana' }).waitFor();
  console.log(scheme, 'prima:', await strip());

  // mercoledì: martedì saltato
  await page.clock.setFixedTime(new Date('2027-02-03T09:00:00+01:00'));
  await page.reload();
  await page.getByText('Hai saltato un allenamento').waitFor();
  await shot('30-saltato');
  await page.getByRole('button', { name: 'Lo faccio oggi, scala il resto' }).click();
  await page.getByText(/slitta di 1 giorno/).waitFor();
  const after = await strip();
  console.log(scheme, 'dopo:', after);
  if (after.join(',') !== 'Mer3,Ven5,Dom7') errors.push(`[${scheme}] slittamento inatteso: ${after}`);
  await shot('31-scalato');

  // oggi non posso: rimanda a domani
  await page.getByRole('button', { name: /Oggi non posso/ }).click();
  await page.getByText(/si allunga/).waitFor();
  const after2 = await strip();
  console.log(scheme, 'rimandato:', after2);
  if (after2.join(',') !== 'Gio4,Sab6,Lun8') errors.push(`[${scheme}] rimando inatteso: ${after2}`);
  await shot('32-rimandato');

  // dalla seduta: Sposta → scala
  await page.getByRole('link', { name: /giovedì 4/ }).click();
  await page.getByRole('button', { name: 'Sposta' }).click();
  await shot('33-sposta-scala');
  await browser.close();
}

await run('light');
await run('dark');
if (errors.length) {
  console.error('ERRORI:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('Scenario slittamento OK');
