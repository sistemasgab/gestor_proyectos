import { expect, type Page } from '@playwright/test';

// Same defaults as `pnpm --filter @gab/api seed:demo`.
const env = process.env;
export const PASSWORD = env.SEED_PASSWORD ?? 'gab-local-demo-password';
export const ADMIN = {
  email: env.SEED_ADMIN_EMAIL ?? 'laura.mendez@example.test',
  name: 'Laura Méndez',
};
export const MEMBER = {
  email: env.SEED_MEMBER_EMAIL ?? 'carlos.ruiz@example.test',
  name: 'Carlos Ruiz',
};
export const RECOVERY = {
  email: env.SEED_RECOVERY_EMAIL ?? 'soporte@example.test',
  name: 'Mesa de ayuda',
};
export const BOARD = 'Departamento de sistemas';
export const MAILPIT = 'http://127.0.0.1:8025';

export const unique = (prefix: string) =>
  `${prefix} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page.getByRole('heading', { name: /^Hola, / })).toBeVisible();
}
