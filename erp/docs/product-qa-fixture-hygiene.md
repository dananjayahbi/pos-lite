# QA inventory fixture hygiene (ARGUS #155)

Live/demo data contained `QA Replacement Fixture …` products (5 of 12 live
products), plus fixture stock movements, both stock takes and the only batch.
Nothing is removed automatically.

## Read-only audit (default)

```bash
npx tsx scripts/purge-inventory-fixtures.ts [--tenant=<id>]
```

Prints fixture counts (live vs already soft-deleted), related variants,
movements, stock-take items, batches and units on hand. It modifies nothing.

## Deliberate removal (opt-in)

```bash
npx tsx scripts/purge-inventory-fixtures.ts --tenant=<id> --actor=<userId> --apply
```

`--apply` requires both flags and calls the normal `softDeleteProduct` service,
so the audit log is written and the "no stock on hand" guard still applies
(zero the stock first if a row is skipped). Only names with the documented
prefix match. The append-only stock ledger, stock takes and batches are never
deleted or rewritten; already-deleted fixtures are listed for manual review.
Detection: `src/lib/products/qaFixtureHygiene.core.ts` (unit-tested).

## Live-screen filtering

The operational stock screens no longer render movements or stock-take
sessions whose products/variants are soft-deleted, archived or still match the
QA fixture prefix. The append-only rows remain in the database for audit; only
the live views hide them. `scripts/cleanup-stock-fixtures.ts` lists the legacy
opening-stock notes and stale sessions, replaces the internal seed wording with
"Opening stock balance.", and removes an explicitly named session only when it
is not approved and has no ledger rows.
