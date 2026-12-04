import { expect, it, vi } from 'vitest';
import { createMembership, mutate } from '../src/access/index.js';

const conflicts = [
  { code: 'P2034' },
  {
    code: 'P2028',
    meta: {
      driverAdapterError: { cause: { kind: 'TransactionWriteConflict' } },
    },
  },
  { meta: { driverAdapterError: { cause: { originalCode: '40001' } } } },
  { name: 'DriverAdapterError', cause: { kind: 'TransactionWriteConflict' } },
  { name: 'DriverAdapterError', cause: { originalCode: '40001' } },
];
it.each(conflicts)('retries a serialization failure: %j', async (error) => {
  const run = vi.fn().mockRejectedValueOnce(error).mockResolvedValue('ok');
  await expect(mutate(async () => 'ok', run)).resolves.toBe('ok');
  expect(run).toHaveBeenCalledTimes(2);
});
it('does not retry other errors', async () => {
  const error = new Error('unrelated');
  const run = vi.fn().mockRejectedValue(error);
  await expect(mutate(async () => null, run)).rejects.toBe(error);
  expect(run).toHaveBeenCalledTimes(1);
});
it('returns a conflict when serialization retries are exhausted', async () => {
  const run = vi.fn().mockRejectedValue({ code: 'P2034' });
  await expect(mutate(async () => null, run)).rejects.toMatchObject({
    status: 409,
    code: 'CONFLICT',
  });
  expect(run).toHaveBeenCalledTimes(3);
});
it('only describes unique conflicts as duplicate membership at member creation', async () => {
  const duplicate = { code: 'P2002' };
  await expect(
    mutate(
      async () => null,
      async () => {
        throw duplicate;
      },
    ),
  ).rejects.toMatchObject({
    status: 409,
    message: 'Unique constraint conflict',
  });
  await expect(
    createMembership(Promise.reject(duplicate)),
  ).rejects.toMatchObject({
    status: 409,
    message: 'Membership already exists',
  });
});
