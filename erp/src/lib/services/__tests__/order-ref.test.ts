import { describe, expect, it, vi } from 'vitest';

import { allocateOrderRef, type OrderRefTx } from '@/lib/services/order-ref.service';

function makeTx(seqs: number[], taken: string[]) {
  let call = 0;
  const tx: OrderRefTx = {
    orderRefCounter: {
      upsert: vi.fn(async () => ({ lastSeq: seqs[call++] })),
    } as unknown as OrderRefTx['orderRefCounter'],
    delivery: {
      findFirst: vi.fn(async (args: { where: { orderRef: string } }) =>
        taken.includes(args.where.orderRef) ? { id: 'existing' } : null,
      ),
    } as unknown as OrderRefTx['delivery'],
  };
  return tx;
}

describe('allocateOrderRef', () => {
  it('returns the composed ref when the number is free', async () => {
    const tx = makeTx([42], []);
    await expect(allocateOrderRef(tx, 'tenant-1', 'ORD', 2026)).resolves.toBe('ORD-2026-000042');
  });

  it('keeps incrementing past refs already used by the other prefix', async () => {
    // ORD-2026-000026..28 exist historically; the counter starts at 25.
    const tx = makeTx([26, 27, 28, 29], [
      'ORD-2026-000026',
      'ORD-2026-000027',
      'ORD-2026-000028',
    ]);
    await expect(allocateOrderRef(tx, 'tenant-1', 'ORD', 2026)).resolves.toBe('ORD-2026-000029');
  });

  it('formats manual delivery refs with the DEL prefix', async () => {
    const tx = makeTx([7], []);
    await expect(allocateOrderRef(tx, 'tenant-1', 'DEL', 2026)).resolves.toBe('DEL-2026-000007');
  });

  it('gives up instead of looping forever when every number is taken', async () => {
    const seqs = Array.from({ length: 100 }, (_, i) => i + 1);
    const taken = seqs.map((n) => `ORD-2026-${String(n).padStart(6, '0')}`);
    const tx = makeTx(seqs, taken);
    await expect(allocateOrderRef(tx, 'tenant-1', 'ORD', 2026)).rejects.toThrow(
      'ORDER_REF_ALLOCATION_FAILED',
    );
  });
});
