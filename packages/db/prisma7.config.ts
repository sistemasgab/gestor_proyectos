import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  // Generation and validation need no credentials. Migrate requires this URL.
  datasource: { url: process.env.DIRECT_URL },
});
