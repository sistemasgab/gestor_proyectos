import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

const cache: { client?: PrismaClient } =
  process.env.NODE_ENV === 'production'
    ? {}
    : ((
        globalThis as typeof globalThis & { gabDb?: { client?: PrismaClient } }
      ).gabDb ??= {});

export function getPrismaClient(): PrismaClient {
  if (cache.client) return cache.client;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');
  // Supavisor transaction mode cannot retain session state: do not use named
  // prepared statements. PrismaPg sends unnamed parameterized queries via pg.
  return (cache.client = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  }));
}
