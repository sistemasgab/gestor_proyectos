import { expect, test } from '@playwright/test';
import { ADMIN, BOARD, MEMBER, signIn, unique } from './support.js';

test('admin runs a task end to end and the member is notified', async ({
  page,
  browser,
}) => {
  const task = unique('Tarea E2E');
  const comment = unique('Comentario E2E');
  const fileName = `${unique('adjunto').replace(' ', '-')}.txt`;

  await signIn(page, ADMIN.email);
  await page.getByRole('link', { name: BOARD }).first().click();
  await expect(page.getByRole('heading', { name: BOARD })).toBeVisible();

  // Create the task in the first group.
  await page.getByLabel('Nueva tarea').first().fill(task);
  await page.getByRole('button', { name: 'Agregar tarea' }).first().click();
  await page.getByRole('link', { name: task, exact: true }).click();

  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('heading', { name: task })).toBeVisible();

  // Set a status: whichever label the board's "Estado" column defines first.
  const status = panel.getByLabel(`Estado de «${task}»`);
  const firstLabel = (await status.locator('option').nth(1).textContent())!;
  await status.selectOption({ label: firstLabel });
  await expect(status).toHaveValue(/.+/);

  // Assign the member.
  const owner = panel.getByRole('group', {
    name: `Responsable de «${task}»`,
  });
  await owner.getByLabel(MEMBER.name).check();
  await owner.getByRole('button', { name: 'Guardar' }).click();
  await expect(panel.getByText(MEMBER.name).first()).toBeVisible();

  // Comment.
  await panel.getByRole('tab', { name: /Comentarios/ }).click();
  await panel.getByLabel('Nuevo comentario').fill(comment);
  await panel.getByRole('button', { name: 'Publicar comentario' }).click();
  await expect(panel.getByText(comment)).toBeVisible();

  // Attach a small file (presigned PUT to SeaweedFS).
  await panel.getByRole('tab', { name: /Archivos/ }).click();
  await panel.getByLabel('Agregar archivo a la tarea').setInputFiles({
    name: fileName,
    mimeType: 'text/plain',
    buffer: Buffer.from('E2E attachment\n'),
  });
  await expect(
    panel.getByRole('button', { name: `Descargar ${fileName}` }),
  ).toBeVisible();

  // The member sees the notification in the bell and lands on the task.
  const memberContext = await browser.newContext();
  try {
    const memberPage = await memberContext.newPage();
    await signIn(memberPage, MEMBER.email);
    await memberPage.getByRole('button', { name: /^Notificaciones, / }).click();
    const bell = memberPage.getByRole('dialog', { name: 'Notificaciones' });
    await bell
      .getByRole('link', { name: new RegExp(task) })
      .first()
      .click();
    await expect(memberPage).toHaveURL(/\/boards\/[^/]+\/items\/[^/?]+/);
    await expect(
      memberPage.getByRole('dialog').getByRole('heading', { name: task }),
    ).toBeVisible();
  } finally {
    await memberContext.close();
  }
});
