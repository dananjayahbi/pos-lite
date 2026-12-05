# Stock ledger audit and repair (ARGUS #198)

## The invariant

`StockMovement` is append-only. Each row records the stock level before and after
its own change, so a variant's history must be one unbroken chain:

```
movement[0].quantityBefore            === 0            (opening balance)
movement[i].quantityBefore            === movement[i-1].quantityAfter
lastMovement.quantityAfter            === ProductVariant.stockQuantity
movement.quantityBefore + quantityDelta === movement.quantityAfter
```

The ledger is the audit trail for every stock change, so any of these failing
means stock was moved by something other than the inventory service.

## Findings (production tenant, 2026-12-05)

Read-only audit run: `node --env-file=.env --import tsx scripts/audit-stock-ledger.ts`

| Metric | Result |
| --- | --- |
| Live variants scanned | 18 |
| Movements scanned | 115 |
| Chain breaks | 0 |
| Current mismatches (`stockQuantity` ≠ last `quantityAfter`) | 0 |
| Arithmetic errors (`before + delta ≠ after`) | 0 |
| Unexplained openings (first row starts above 0) | 1 |
| Units a repair would append | +0 / -0 |

Earlier snapshots showed the same defect at different points in time (for
example 5 chain breaks / 12 mismatches, and later 15 breaks after the first
repair pass). The counts moved as sales, voids and seed runs landed; the chain
bridges recorded in the audit log are what closed the gap.

The ticket snapshot (250 movements, 7 chain breaks, 12/23 variants mismatched) is
the same defect observed at a different point in time; the counts move as new
sales, voids and seed runs land.

Representative rows:

- `BAI-08-OIL-100ML` — `INITIAL_STOCK 0 → 29` on 19 Aug, then the next row is a
  `SALE 50 → 49` on 15 Nov. The chain break is **+21 units** that appeared with
  no movement row; the current stock (46) still matches the tail, so a repair
  movement cannot fix this one.
- `HIM-00-POW-500G` — one `INITIAL_STOCK 0 → 2` row while the current stock is
  50. The final 48 units have no provenance; a repair appends `+48`.

Root cause: the rows are arithmetically correct, so this is a **missing
movement** problem. Seed/test resets (and older code paths) wrote
`stockQuantity` directly instead of going through `adjustStockInTx`. The
opening-stock path now logs an `INITIAL_STOCK` movement, so new occurrences are
prevented; the historical gaps remain.

Movement coverage in the scanned tenant is `SALE=50`, `VOID_REVERSAL=37`,
`INITIAL_STOCK=17` — there are no `SALE_RETURN` or `STOCK_TAKE_ADJUSTMENT` rows
at all, and every sale-triggered write it does have is present. The gaps
therefore sit in manual/seed stock writes, not in the sale path.

## Audit CLI — `scripts/audit-stock-ledger.ts`

Read only; never writes.

```bash
node --env-file=.env --import tsx scripts/audit-stock-ledger.ts
node --env-file=.env --import tsx scripts/audit-stock-ledger.ts --tenant=<tenantId>
node --env-file=.env --import tsx scripts/audit-stock-ledger.ts --strict        # non-zero exit on findings
node --env-file=.env --import tsx scripts/audit-stock-ledger.ts --json          # machine output
node --env-file=.env --import tsx scripts/audit-stock-ledger.ts --all           # list consistent variants too
```

Per tenant it prints totals, movement-reason coverage, and one compact line per
inconsistent variant (`qty`, `ledger`, `gap`, `moves`, `breaks`, `reasons`)
followed by each chain break and current mismatch. Soft-deleted variants are
excluded (they are not "live" stock).

Comparisons live in `src/lib/services/stockLedgerAudit.core.ts` and are unit
tested in `src/lib/services/__tests__/stockLedgerAudit.core.test.ts`, so the
report and the repair share one definition of "inconsistent".

## Repair CLI — `scripts/repair-stock-ledger.ts`

Dry run by default; `--apply` required to write.

```bash
node --env-file=.env --import tsx scripts/repair-stock-ledger.ts
node --env-file=.env --import tsx scripts/repair-stock-ledger.ts --tenant=<tenantId>
node --env-file=.env --import tsx scripts/repair-stock-ledger.ts --apply
node --env-file=.env --import tsx scripts/repair-stock-ledger.ts --bridge-chain-breaks --apply
```

For each variant whose current stock differs from the ledger tail it records
**one** `DATA_ERROR` movement with `quantityBefore = ledger tail` and
`quantityAfter = current stock`:

- the row explains the current quantity; the product quantity is **not** changed
  (the earlier implementation re-applied the delta through `adjustStockInTx`,
  which doubled the discrepancy);
- the ledger tail and current stock are re-read inside the write transaction, so
  a concurrent sale or adjustment is respected and a now-reconciled variant is
  skipped;
- `actorId` is `null` (SYSTEM);
- a `STOCK_LEDGER_REPAIRED` audit row (actorRole `SYSTEM`) records the ledger
  tail, the current stock, the recorded delta and the script for every write;
- the movement note states it is a **synthetic correction**, not a record of
  what actually happened.

`--bridge-chain-breaks` additionally inserts one synthetic `DATA_ERROR` row
immediately before each break (`expectedBefore → actualBefore`). That restores a
continuous chain without rewriting the break row. The insert needs a timestamp
strictly between the previous row and the break; same-millisecond pairs are
reported for manual review instead of being reordered. Every bridge is paired
with a `STOCK_LEDGER_CHAIN_REPAIRED` audit row.

Variants already consistent are skipped. Arithmetic errors still need manual
review, because a chain bridge cannot make an impossible
`before + delta = after` row arithmetically valid.

### Why existing rows are never rewritten

The ledger is evidence. Updating `quantityBefore`/`quantityAfter` on an old row
would make the audit trail claim a history that never happened, hide the defect
from future audits, and destroy the only record of when the unexplained stock
appeared. Appending an explicit `DATA_ERROR` correction is honest: the ledger
still shows the gap, and additionally now explains the current quantity. Nothing
in either script updates or deletes an existing movement.

## Legacy data

The production tenant was reconciled with `--bridge-chain-breaks --apply`; a
fresh audit reports 0 chain breaks and 0 current mismatches. One unexplained
opening remains (the first movement for a variant starts above zero) and is
informational, not a chain break. Re-running the audit is the source of truth
after any repair.

The live stock screens also hide movements for soft-deleted/archived products
and stock-take sessions whose whole scope is deleted. The old QA fixtures are
still retained in the database for audit, but no longer appear operationally.
`scripts/cleanup-stock-fixtures.ts` lists the legacy seed notes and stale
sessions, replaces the internal seed wording with "Opening stock balance.", and
removes an explicitly named session only when it is not approved and has no
ledger rows.
