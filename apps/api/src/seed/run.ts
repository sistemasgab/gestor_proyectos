import { getPrismaClient } from '@gab/db';
import { DEMO_BOARD, seedDemo } from './demo.js';
import { seedConfig } from './guard.js';

const config = seedConfig(process.env);
const user = (email: string, name: string) => ({
  email,
  name,
  password: config.password,
});
const db = getPrismaClient();
try {
  await seedDemo(db, {
    admin: user(config.adminEmail, 'Laura Méndez'),
    member: user(config.memberEmail, 'Carlos Ruiz'),
    recovery: user(config.recoveryEmail, 'Mesa de ayuda'),
  });
  console.info(`Reference board "${DEMO_BOARD}" is provisioned.`);
} finally {
  await db.$disconnect();
}
