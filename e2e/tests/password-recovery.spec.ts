import { expect, test, type APIRequestContext } from '@playwright/test';
import { MAILPIT, RECOVERY, signIn, unique } from './support.js';

type Summary = { ID: string; To: { Address: string }[] };

// IDs of the Mailpit messages currently addressed to `to`.
async function messagesTo(request: APIRequestContext, to: string) {
  const search = await request.get(`${MAILPIT}/api/v1/search`, {
    params: { query: `to:"${to}"`, limit: '50' },
  });
  expect(search.ok()).toBe(true);
  const { messages } = (await search.json()) as { messages: Summary[] };
  return messages
    .filter((m) =>
      m.To.some((r) => r.Address.toLowerCase() === to.toLowerCase()),
    )
    .map((m) => m.ID);
}

// Waits for a message to `to` whose ID was not there before and returns the
// reset link it carries.
async function resetLink(
  request: APIRequestContext,
  to: string,
  known: Set<string>,
) {
  let id: string | undefined;
  await expect
    .poll(
      async () =>
        (id = (await messagesTo(request, to)).find((m) => !known.has(m))),
      { timeout: 20_000 },
    )
    .toBeTruthy();
  const message = await request.get(`${MAILPIT}/api/v1/message/${id}`);
  const { Text, HTML } = (await message.json()) as {
    Text: string;
    HTML: string;
  };
  const link = /https?:\/\/[^\s"'<>]+\/reset-password\?token=[^\s"'<>&]+/.exec(
    Text + HTML,
  )?.[0];
  expect(link).toBeTruthy();
  return new URL(link!);
}

test('recovers the password from the emailed link', async ({
  page,
  request,
}) => {
  const password = unique('nueva-clave').replace(' ', '-');
  const known = new Set(await messagesTo(request, RECOVERY.email));

  await page.goto('/login');
  await page.getByRole('link', { name: '¿Olvidó su contraseña?' }).click();
  await page.getByLabel('Correo electrónico').fill(RECOVERY.email);
  await page.getByRole('button', { name: 'Solicitar enlace' }).click();
  await expect(page.getByRole('status')).toContainText('recibirá un enlace');

  const link = await resetLink(request, RECOVERY.email, known);
  await page.goto(link.pathname + link.search);
  await page.getByLabel('Nueva contraseña').fill(password);
  await page.getByLabel('Confirmar contraseña').fill(password);
  await page.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Contraseña actualizada',
  );

  await signIn(page, RECOVERY.email, password);
  await expect(
    page.getByRole('heading', { name: `Hola, ${RECOVERY.name}` }),
  ).toBeVisible();
});
