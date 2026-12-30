import { expect, test, type APIRequestContext } from '@playwright/test';
import { MAILPIT, RECOVERY, signIn, unique } from './support.js';

type Summary = { ID: string; Created: string };

// Polls Mailpit's REST API for a reset email sent to the address after `since`.
async function resetLink(
  request: APIRequestContext,
  to: string,
  since: number,
) {
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const search = await request.get(`${MAILPIT}/api/v1/search`, {
          params: { query: `to:"${to}"`, limit: '5' },
        });
        const { messages } = (await search.json()) as { messages: Summary[] };
        const fresh = messages.find((m) => Date.parse(m.Created) >= since);
        if (!fresh) return undefined;
        const message = await request.get(
          `${MAILPIT}/api/v1/message/${fresh.ID}`,
        );
        const { Text, HTML } = (await message.json()) as {
          Text: string;
          HTML: string;
        };
        link = /https?:\/\/[^\s"'<>]+\/reset-password\?token=[^\s"'<>&]+/.exec(
          Text + HTML,
        )?.[0];
        return link;
      },
      { timeout: 20_000 },
    )
    .toBeTruthy();
  return new URL(link!);
}

test('recovers the password from the emailed link', async ({
  page,
  request,
}) => {
  const password = unique('nueva-clave').replace(' ', '-');
  const since = Date.now() - 1_000;

  await page.goto('/login');
  await page.getByRole('link', { name: '¿Olvidó su contraseña?' }).click();
  await page.getByLabel('Correo electrónico').fill(RECOVERY.email);
  await page.getByRole('button', { name: 'Solicitar enlace' }).click();
  await expect(page.getByRole('status')).toContainText('recibirá un enlace');

  const link = await resetLink(request, RECOVERY.email, since);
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
