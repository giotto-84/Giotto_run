// Passi in comune tra le prove: crea un piano da zero passando dal questionario.
export async function onboard(page, base, { runner = false } = {}) {
  const next = () => page.getByRole('button', { name: 'Avanti' }).click();
  await page.goto(base);
  await page.getByPlaceholder('Il tuo nome').fill('Giotto');
  await next();
  await next();
  const groups = page.locator('.card.flat .chips');
  for (let i = 0; i < (await groups.count()); i++) await groups.nth(i).getByRole('button', { name: 'No' }).click();
  await next();
  await page.getByRole('button', { name: runner ? /Corro già/ : /Non faccio attività/ }).click();
  if (runner) await page.getByRole('textbox', { name: 'minuti di corsa continua' }).fill('40');
  await next();
  await next();
  await next();
  await next();
  await page.getByRole('button', { name: 'Crea il mio piano' }).click();
  await page.getByRole('heading', { name: 'Questa settimana' }).waitFor();
}
