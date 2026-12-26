-- PayrollRun periodStart/periodEnd are @db.Date columns. Older rows were
-- written from local-midnight Date objects, which in UTC+ zones stored the
-- previous calendar day (e.g. 2026-12 payroll got periodStart 2026-11-30),
-- making payslips and exports print the previous month.
-- Correct every existing row from its canonical periodMonth key.

UPDATE "payroll_runs"
SET
  "periodStart" = date_trunc('month', to_date("periodMonth" || '-01', 'YYYY-MM-DD'))::date,
  "periodEnd" = (
    date_trunc('month', to_date("periodMonth" || '-01', 'YYYY-MM-DD'))
    + interval '1 month - 1 day'
  )::date
WHERE "periodMonth" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$';
