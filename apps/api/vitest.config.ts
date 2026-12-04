import { defineConfig } from 'vitest/config';

// The integration suites deploy and truncate the same dedicated test database.
export default defineConfig({ test: { fileParallelism: false } });
