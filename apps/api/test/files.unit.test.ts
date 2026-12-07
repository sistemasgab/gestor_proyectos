import pino from 'pino';
import { expect, it } from 'vitest';
import { discardObjects } from '../src/files/routes.js';
import { MemoryFileStorage } from '../src/files/storage.js';

class SlowStorage extends MemoryFileStorage {
  inFlight = 0;
  peak = 0;
  override async remove(key: string) {
    this.inFlight++;
    this.peak = Math.max(this.peak, this.inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    this.inFlight--;
    if (key.endsWith('fail')) throw new Error('Removal refused');
    await super.remove(key);
  }
}

it('removes objects at most five at a time and logs each failure', async () => {
  const storage = new SlowStorage('bucket');
  const keys = Array.from({ length: 12 }, (_, i) =>
    i === 7 ? 'k7-fail' : 'k' + i,
  );
  for (const key of keys) storage.put(key, 1, 'application/pdf');
  let output = '';
  const logger = pino({ level: 'warn' }, { write: (line) => (output += line) });
  await discardObjects(storage, logger)(keys);
  expect(storage.peak).toBe(5);
  expect([...storage.objects.keys()]).toEqual(['k7-fail']);
  expect(output.match(/File object removal failed/g)).toHaveLength(1);
  expect(output).toContain('k7-fail');
});
