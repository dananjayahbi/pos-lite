/* eslint-disable no-console -- repair CLI: prints exactly what it would/did write */
/**
 * Stock ledger repair (ARGUS #198) — DRY RUN BY DEFAULT.
 *
 * The audit (`scripts/audit-stock-ledger.ts`) separates two failure classes:
 *
 *   1. chain breaks — a row starts where the previous row did not end. The
 *      missing stock has no historical row at that point. `--bridge-chain-breaks`
 *      inserts ONE synthetic `DATA_ERROR` row immediately before each break so
 *      the chain becomes continuous again. The synthetic row is explicit and
 *      never claims to be the real historical cause.
 *   2. current mismatches — `ProductVariant.stockQuantity` differs from the last
 *      movement's `quantityAfter`. This script appends ONE explicit
 *      `DATA_ERROR` movement with `quantityBefore = ledger tail` and
 *      `quantityAfter = current stock`. It does NOT apply the delta to the
 *      product again (doing so would change the stock instead of explaining it).
 *
 * Existing rows are NEVER updated or deleted. Every write is paired with a
 * SYSTEM audit-log entry in the same transaction.
 *
 *   node --env-file=.env --import tsx scripts/repair-stock-ledger.ts
 *   node --env-file=.env --import tsx scripts/repair-stock-ledger.ts --tenant=<tenantId>
 *   node --env-file=.env --import tsx scripts/repair-stock-ledger.ts --apply
 *   node --env-file=.env --import tsx scripts/repair-stock-ledger.ts --bridge-chain-breaks --apply
 *
 * Variants whose current stock already equals the ledger tail are skipped.
 * The ledger tail and current quantity are re-read inside the write
 * transaction, so a concurrent stock change (sale, adjustment) is respected
 * rather than overwritten.
 */
import { prisma } from '@/lib/prisma';
import {
  auditStockLedgerVariant,
  type LedgerMovementInput,
  type StockLedgerVariantAudit,
} from '@/lib/services/stockLedgerAudit.core';
import { planChainBridges } from '@/lib/services/stockLedgerRepair.core';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const bridgeChainBreaks = argv.includes('--bridge-chain-breaks');
const tenantId =
  argv.find((arg) => arg.startsWith('--tenant='))?.slice('--tenant='.length).trim() || undefined;

const SCRIPT = 'scripts/repair-stock-ledger.ts';
const REPAIR_REASON = 'DATA_ERROR' as const;

interface Candidate {
  tenantId: string;
  tenantName: string;
  variantId: string;
  sku: string;
  productName: string | null;
  currentQuantity: number;
  ledgerTail: number | null;
  /** currentQuantity - ledgerTail, from the audit snapshot. */
  delta: number;
  chainBreaks: number;
  arithmeticErrors: number;
  /** Row snapshot the audit was built from, used to plan chain bridges. */
  movements: LedgerMovementInput[];
  audit: StockLedgerVariantAudit;
}

type RepairOutcome =
  | { status: 'repaired'; delta: number; ledgerTail: number }
  | { status: 'reconciled' }
  | { status: 'manual'; reason: string }
  | { status: 'failed'; reason: string };

type ChainBridgeOutcome =
  | { status: 'bridged'; inserted: number; remaining: number }
  | { status: 'reconciled' }
  | { status: 'manual'; reason: string }
  | { status: 'failed'; reason: string };

function formatDelta(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

async function collectCandidates(): Promise<Candidate[]> {
  const tenants = tenantId
    ? await prisma.tenant.findMany({ where: { id: tenantId }, select: { id: true, name: true } })
    : await prisma.tenant.findMany({
        where: { deletedAt: null },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      });

  const candidates: Candidate[] = [];

  for (const tenant of tenants) {
    const variants = await prisma.productVariant.findMany({
      where: { tenantId: tenant.id, deletedAt: null },
      select: {
        id: true,
        sku: true,
        stockQuantity: true,
        product: { select: { name: true } },
      },
      orderBy: { sku: 'asc' },
    });
    if (variants.length === 0) continue;

    const movements = await prisma.stockMovement.findMany({
      where: { tenantId: tenant.id, variantId: { in: variants.map((variant) => variant.id) } },
      select: {
        id: true,
        variantId: true,
        reason: true,
        quantityDelta: true,
        quantityBefore: true,
        quantityAfter: true,
        createdAt: true,
        note: true,
      },
      orderBy: [{ variantId: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });

    const byVariant = new Map<string, LedgerMovementInput[]>();
    for (const movement of movements) {
      const rows = byVariant.get(movement.variantId);
      if (rows) rows.push(movement);
      else byVariant.set(movement.variantId, [movement]);
    }

    for (const variant of variants) {
      const audit = auditStockLedgerVariant({
        variantId: variant.id,
        sku: variant.sku,
        productName: variant.product?.name ?? null,
        currentQuantity: variant.stockQuantity,
        movements: byVariant.get(variant.id) ?? [],
      });

      if (
        audit.repairDelta === null &&
        audit.chainBreaks.length === 0 &&
        audit.arithmeticErrors.length === 0
      ) {
        continue;
      }

      candidates.push({
        tenantId: tenant.id,
        tenantName: tenant.name,
        variantId: variant.id,
        sku: variant.sku,
        productName: variant.product?.name ?? null,
        currentQuantity: variant.stockQuantity,
        ledgerTail: audit.lastQuantityAfter,
        delta: audit.repairDelta ?? 0,
        chainBreaks: audit.chainBreaks.length,
        arithmeticErrors: audit.arithmeticErrors.length,
        movements: byVariant.get(variant.id) ?? [],
        audit,
      });
    }
  }

  return candidates;
}

async function repairCandidate(candidate: Candidate): Promise<RepairOutcome> {
  try {
    return await prisma.$transaction(async (tx) => {
      const variant = await tx.productVariant.findUnique({
        where: { id: candidate.variantId },
        select: { stockQuantity: true, tenantId: true },
      });
      if (!variant || variant.tenantId !== candidate.tenantId) {
        return { status: 'manual' as const, reason: 'variant no longer exists for this tenant' };
      }

      const last = await tx.stockMovement.findFirst({
        where: { variantId: candidate.variantId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { quantityAfter: true },
      });
      const ledgerTail = last?.quantityAfter ?? 0;
      const delta = variant.stockQuantity - ledgerTail;

      if (delta === 0) return { status: 'reconciled' as const };
      // A negative tail means the ledger itself is corrupt; appending cannot fix it.
      if (ledgerTail < 0) {
        return { status: 'manual' as const, reason: `ledger tail is negative (${ledgerTail})` };
      }

      const note =
        `Stock ledger reconciliation (ARGUS #198, ${SCRIPT}): ledger ended at ${ledgerTail}, ` +
        `current stock ${variant.stockQuantity}; recorded a synthetic correction ` +
        `${ledgerTail} -> ${variant.stockQuantity} (${formatDelta(delta)}). ` +
        `The product quantity was not changed.`;

      // Write the explanatory row directly instead of re-applying the delta to
      // the product: the stock already holds the current quantity. Applying
      // `delta` through adjustStockInTx would double the discrepancy (this was
      // the bug in the first repair pass).
      await tx.stockMovement.create({
        data: {
          tenantId: candidate.tenantId,
          variantId: candidate.variantId,
          reason: REPAIR_REASON,
          quantityBefore: ledgerTail,
          quantityDelta: delta,
          quantityAfter: variant.stockQuantity,
          actorId: null,
          note,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId: candidate.tenantId,
          actorId: null,
          actorRole: 'SYSTEM',
          entityType: 'Stock',
          entityId: candidate.variantId,
          action: 'STOCK_LEDGER_REPAIRED',
          before: {
            ledgerTail,
            currentStock: variant.stockQuantity,
            lastMovementAfter: last?.quantityAfter ?? null,
          },
          after: {
            appendedDelta: delta,
            reason: REPAIR_REASON,
            script: SCRIPT,
            note,
          },
        },
      });

      return { status: 'repaired' as const, delta, ledgerTail };
    });
  } catch (error) {
    return {
      status: 'failed',
      reason: error instanceof Error ? error.message : 'unknown error',
    };
  }
}

async function bridgeCandidate(candidate: Candidate): Promise<ChainBridgeOutcome> {
  try {
    return await prisma.$transaction(async (tx) => {
      const variant = await tx.productVariant.findUnique({
        where: { id: candidate.variantId },
        select: { stockQuantity: true, tenantId: true },
      });
      if (!variant || variant.tenantId !== candidate.tenantId) {
        return { status: 'manual' as const, reason: 'variant no longer exists for this tenant' };
      }

      const readMovements = () =>
        tx.stockMovement.findMany({
          where: { tenantId: candidate.tenantId, variantId: candidate.variantId },
          select: {
            id: true,
            variantId: true,
            reason: true,
            quantityDelta: true,
            quantityBefore: true,
            quantityAfter: true,
            createdAt: true,
            note: true,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });

      const movements = await readMovements();
      const audit = auditStockLedgerVariant({
        variantId: candidate.variantId,
        sku: candidate.sku,
        productName: candidate.productName,
        currentQuantity: variant.stockQuantity,
        movements,
      });
      if (audit.chainBreaks.length === 0) return { status: 'reconciled' as const };

      const plans = planChainBridges(audit, movements);
      if (plans.length === 0) {
        return {
          status: 'manual' as const,
          reason: 'no timestamp room between the previous row and the break',
        };
      }

      for (const plan of plans) {
        const note =
          `Stock ledger chain bridge (ARGUS #198, ${SCRIPT}): filled ` +
          `${formatDelta(plan.gap)} gap before movement ${plan.breakMovementId} ` +
          `(${plan.quantityBefore} -> ${plan.quantityAfter}). Synthetic correction - ` +
          `not a historical provenance record.`;
        await tx.stockMovement.create({
          data: {
            tenantId: candidate.tenantId,
            variantId: candidate.variantId,
            reason: REPAIR_REASON,
            quantityBefore: plan.quantityBefore,
            quantityDelta: plan.quantityDelta,
            quantityAfter: plan.quantityAfter,
            actorId: null,
            note,
            createdAt: new Date(plan.createdAt),
          },
        });
      }

      await tx.auditLog.create({
        data: {
          tenantId: candidate.tenantId,
          actorId: null,
          actorRole: 'SYSTEM',
          entityType: 'Stock',
          entityId: candidate.variantId,
          action: 'STOCK_LEDGER_CHAIN_REPAIRED',
          before: {
            chainBreaks: audit.chainBreaks.map((chainBreak) => ({
              movementId: chainBreak.movementId,
              expectedBefore: chainBreak.expectedBefore,
              actualBefore: chainBreak.actualBefore,
              gap: chainBreak.gap,
            })),
          },
          after: {
            inserted: plans.map((plan) => ({
              breakMovementId: plan.breakMovementId,
              quantityBefore: plan.quantityBefore,
              quantityDelta: plan.quantityDelta,
              quantityAfter: plan.quantityAfter,
              createdAt: plan.createdAt,
            })),
            reason: REPAIR_REASON,
            script: SCRIPT,
          },
        },
      });

      const remaining = auditStockLedgerVariant({
        variantId: candidate.variantId,
        sku: candidate.sku,
        productName: candidate.productName,
        currentQuantity: variant.stockQuantity,
        movements: await readMovements(),
      }).chainBreaks.length;

      return { status: 'bridged' as const, inserted: plans.length, remaining };
    });
  } catch (error) {
    return {
      status: 'failed',
      reason: error instanceof Error ? error.message : 'unknown error',
    };
  }
}

async function main(): Promise<void> {
  const candidates = await collectCandidates();

  console.log(
    `${apply ? 'APPLY' : 'DRY RUN'}: ${candidates.length} variant(s) with a current mismatch, ` +
      `chain break or arithmetic error${tenantId ? ` (tenant ${tenantId})` : ''}.`,
  );
  console.log(
    'Existing movements are never rewritten. Current mismatches get one tail correction; ' +
      'chain breaks get one synthetic bridge row before the break when --bridge-chain-breaks is set.',
  );
  console.log('');

  if (candidates.length === 0) {
    console.log('Nothing to repair. No rows were written.');
    return;
  }

  for (const candidate of candidates) {
    console.log(
      [
        candidate.sku,
        candidate.productName ?? '-',
        `current=${candidate.currentQuantity}`,
        `ledger=${candidate.ledgerTail ?? 'none'}`,
        candidate.delta !== 0 ? `delta=${formatDelta(candidate.delta)}` : null,
        candidate.chainBreaks > 0 ? `chainBreaks=${candidate.chainBreaks}` : null,
        candidate.arithmeticErrors > 0 ? `arithmeticErrors=${candidate.arithmeticErrors}` : null,
      ]
        .filter(Boolean)
        .join('  '),
    );
    if (bridgeChainBreaks && candidate.chainBreaks > 0) {
      const plans = planChainBridges(candidate.audit, candidate.movements);
      for (const plan of plans) {
        console.log(
          `    bridge ${plan.breakMovementId}: insert ${plan.quantityBefore} -> ` +
            `${plan.quantityAfter} (${formatDelta(plan.quantityDelta)}) at ${plan.createdAt}`,
        );
      }
      if (plans.length < candidate.chainBreaks) {
        console.log(
          `    ${candidate.chainBreaks - plans.length} break(s) have no room for a synthetic row - manual review.`,
        );
      }
    }
  }
  console.log('');

  if (!apply) {
    console.log('Dry run only - no rows were changed. Re-run with --apply to append the corrections.');
    return;
  }

  let repaired = 0;
  let bridged = 0;
  let reconciled = 0;
  let manual = 0;
  let failed = 0;

  for (const candidate of candidates) {
    if (!bridgeChainBreaks && candidate.chainBreaks > 0) {
      manual += 1;
      console.log(
        `MANUAL ${candidate.sku} - ${candidate.chainBreaks} chain break(s) left in place ` +
          '(re-run with --bridge-chain-breaks to insert synthetic bridges).',
      );
    }
    if (candidate.arithmeticErrors > 0) {
      manual += 1;
      console.log(
        `MANUAL ${candidate.sku} - ${candidate.arithmeticErrors} arithmetic error(s) ` +
          'cannot be fixed by appending a row; review the original movement.',
      );
    }

    if (bridgeChainBreaks && candidate.chainBreaks > 0) {
      const outcome = await bridgeCandidate(candidate);
      switch (outcome.status) {
        case 'bridged':
          bridged += outcome.inserted;
          console.log(
            `BRIDGED ${outcome.inserted} chain gap(s)  ${candidate.sku}` +
              (outcome.remaining > 0 ? `  (${outcome.remaining} still need manual review)` : ''),
          );
          if (outcome.remaining > 0) manual += 1;
          break;
        case 'reconciled':
          reconciled += 1;
          console.log(`SKIPPED ${candidate.sku} - chain already reconciled.`);
          break;
        case 'manual':
          manual += 1;
          console.log(`MANUAL ${candidate.sku} - ${outcome.reason}`);
          break;
        case 'failed':
          failed += 1;
          console.log(`FAILED ${candidate.sku} - ${outcome.reason}`);
          break;
      }
    }

    if (candidate.delta === 0) continue;

    const outcome = await repairCandidate(candidate);
    switch (outcome.status) {
      case 'repaired':
        repaired += 1;
        console.log(
          `RECORDED DATA_ERROR ${formatDelta(outcome.delta)}  ${candidate.sku}  ` +
            `(${outcome.ledgerTail} -> ${candidate.currentQuantity})`,
        );
        break;
      case 'reconciled':
        reconciled += 1;
        console.log(`SKIPPED ${candidate.sku} - already reconciled by a concurrent change.`);
        break;
      case 'manual':
        manual += 1;
        console.log(`MANUAL ${candidate.sku} - ${outcome.reason}`);
        break;
      case 'failed':
        failed += 1;
        console.log(`FAILED ${candidate.sku} - ${outcome.reason}`);
        break;
    }
  }

  console.log('');
  console.log(
    `Done: ${bridged} chain bridge(s) inserted, ${repaired} mismatch correction(s) recorded, ` +
      `${reconciled} already reconciled, ${manual} manual, ${failed} failed.`,
  );

  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error('Stock ledger repair failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
