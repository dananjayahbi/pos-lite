/* eslint-disable no-console -- cleanup CLI: stdout is the review report */
/**
 * Clean the legacy QA fixtures that still leak into the live stock screens.
 *
 * Two kinds of leftovers are handled here:
 *
 *  1. The seed wrote `Initial stock seeded for development environment.` onto
 *     every opening-balance movement. That internal wording is replaced with
 *     the customer-safe `Opening stock balance.` (notes only; quantities and
 *     dates are untouched).
 *  2. QA runs left abandoned stock-take sessions behind. Sessions are listed
 *     for review; an explicit `--session=<id>` is required before anything is
 *     removed, and approved sessions are never touched.
 *
 *   node --env-file=.env --import tsx scripts/cleanup-stock-fixtures.ts
 *   node --env-file=.env --import tsx scripts/cleanup-stock-fixtures.ts --tenant=<id>
 *   node --env-file=.env --import tsx scripts/cleanup-stock-fixtures.ts --apply
 *   node --env-file=.env --import tsx scripts/cleanup-stock-fixtures.ts \
 *     --tenant=<id> --session=<sessionId> --apply
 *
 * The append-only stock ledger is never rewritten: note text is metadata, and
 * a session is only deleted when it is not approved and has no ledger rows.
 */
import { prisma } from '@/lib/prisma';

const LEGACY_SEED_NOTE = 'Initial stock seeded for development environment.';
const CLEAN_SEED_NOTE = 'Opening stock balance.';

const argv = process.argv.slice(2);
const apply = argv.includes('--apply');
const tenantId =
  argv.find((arg) => arg.startsWith('--tenant='))?.slice('--tenant='.length).trim() || undefined;
const sessionIds = argv
  .filter((arg) => arg.startsWith('--session='))
  .map((arg) => arg.slice('--session='.length).trim())
  .filter(Boolean);

async function cleanSeedNotes(): Promise<void> {
  const movements = await prisma.stockMovement.findMany({
    where: {
      note: LEGACY_SEED_NOTE,
      ...(tenantId ? { tenantId } : {}),
    },
    select: {
      id: true,
      tenantId: true,
      variant: { select: { sku: true, product: { select: { name: true } } } },
    },
    orderBy: { createdAt: 'asc' },
  });

  console.log(
    `Legacy opening-stock notes: ${movements.length} movement(s)` +
      `${tenantId ? ` for tenant ${tenantId}` : ''}.`,
  );
  for (const movement of movements.slice(0, 20)) {
    console.log(`  ${movement.id}  ${movement.variant.sku}  ${movement.variant.product.name}`);
  }
  if (movements.length > 20) console.log(`  ... ${movements.length - 20} more`);

  if (!apply) {
    console.log('  (dry run) pass --apply to replace the note with "Opening stock balance."');
    return;
  }

  for (const movement of movements) {
    await prisma.$transaction(async (tx) => {
      await tx.stockMovement.update({
        where: { id: movement.id },
        data: { note: CLEAN_SEED_NOTE },
      });
      await tx.auditLog.create({
        data: {
          tenantId: movement.tenantId,
          actorId: null,
          actorRole: 'SYSTEM',
          entityType: 'Stock',
          entityId: movement.id,
          action: 'STOCK_MOVEMENT_NOTE_CLEANED',
          before: { note: LEGACY_SEED_NOTE },
          after: { note: CLEAN_SEED_NOTE },
        },
      });
    });
  }
  console.log(`  updated ${movements.length} note(s).`);
}

async function listStockTakes(): Promise<void> {
  const sessions = await prisma.stockTakeSession.findMany({
    where: tenantId ? { tenantId } : {},
    include: {
      initiatedBy: { select: { email: true } },
      items: {
        include: {
          variant: {
            select: {
              deletedAt: true,
              product: { select: { deletedAt: true, isArchived: true } },
            },
          },
        },
      },
    },
    orderBy: { startedAt: 'desc' },
  });

  console.log(`\nStock-take sessions: ${sessions.length}`);
  for (const session of sessions) {
    const liveItems = session.items.filter(
      (item) =>
        item.variant.deletedAt === null &&
        item.variant.product.deletedAt === null &&
        item.variant.product.isArchived === false,
    ).length;
    const counted = session.items.filter((item) => item.countedQuantity !== null).length;
    const ageDays = Math.floor((Date.now() - session.startedAt.getTime()) / 86_400_000);
    console.log(
      `  ${session.id}  ${session.status}  started=${session.startedAt.toISOString().slice(0, 10)}` +
        ` age=${ageDays}d items=${session.items.length} live=${liveItems} counted=${counted}` +
        ` by=${session.initiatedBy.email}`,
    );
  }
  console.log(
    '  Review a row and remove it explicitly with --session=<id> --apply (approved sessions are refused).',
  );
}

async function removeSessions(): Promise<void> {
  if (!apply) {
    console.log(
      `\nSessions requested for removal: ${sessionIds.join(', ')}. Dry run - pass --apply to delete.`,
    );
    return;
  }

  for (const sessionId of sessionIds) {
    const session = await prisma.stockTakeSession.findUnique({
      where: { id: sessionId },
      include: { items: { select: { id: true } } },
    });
    if (!session) {
      console.log(`  SKIP ${sessionId}: not found`);
      continue;
    }
    if (tenantId && session.tenantId !== tenantId) {
      console.log(`  SKIP ${sessionId}: belongs to a different tenant`);
      continue;
    }
    if (session.status === 'APPROVED') {
      console.log(`  SKIP ${sessionId}: approved sessions are never deleted`);
      continue;
    }

    const ledgerRows = await prisma.stockMovement.count({
      where: { stockTakeSessionId: session.id },
    });
    if (ledgerRows > 0) {
      console.log(
        `  SKIP ${sessionId}: ${ledgerRows} stock movement(s) reference this session`,
      );
      continue;
    }

    await prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          tenantId: session.tenantId,
          actorId: null,
          actorRole: 'SYSTEM',
          entityType: 'StockTakeSession',
          entityId: session.id,
          action: 'STOCK_TAKE_FIXTURE_REMOVED',
          before: {
            status: session.status,
            startedAt: session.startedAt.toISOString(),
            initiatedById: session.initiatedById,
            itemCount: session.items.length,
          },
          after: { removedAt: new Date().toISOString() },
        },
      });
      await tx.stockTakeItem.deleteMany({ where: { sessionId: session.id } });
      await tx.stockTakeSession.delete({ where: { id: session.id } });
    });
    console.log(`  DELETED ${sessionId} (${session.status})`);
  }
}

async function main(): Promise<void> {
  await cleanSeedNotes();
  if (sessionIds.length > 0) await removeSessions();
  else await listStockTakes();
}

main()
  .catch((error) => {
    console.error('cleanup-stock-fixtures failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
