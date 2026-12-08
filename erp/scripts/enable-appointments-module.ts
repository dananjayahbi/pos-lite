/* eslint-disable no-console -- maintenance CLI: stdout is the report */
/**
 * Enable the appointments module for tenant(s) that already show the nav item
 * but have the feature flag missing (the classic "click Doctor Appointments,
 * land back on Dashboard" dead link).
 *
 *   node --env-file=.env --import tsx scripts/enable-appointments-module.ts
 *   node --env-file=.env --import tsx scripts/enable-appointments-module.ts --tenant=<id>
 *   node --env-file=.env --import tsx scripts/enable-appointments-module.ts --apply
 *
 * Read-only unless `--apply` is passed. Existing modules are preserved; only
 * `appointments` is appended. Tenants without an `enabledModules` array are
 * left alone (a superadmin must decide the module set first).
 */
import { prisma } from '@/lib/prisma';

const apply = process.argv.includes('--apply');
const tenantId =
  process.argv.find((arg) => arg.startsWith('--tenant='))?.slice('--tenant='.length).trim() ||
  undefined;

async function main(): Promise<void> {
  const tenants = await prisma.tenant.findMany({
    where: {
      deletedAt: null,
      ...(tenantId ? { id: tenantId } : {}),
    },
    select: { id: true, name: true, slug: true, settings: true },
    orderBy: { name: 'asc' },
  });

  let enabled = 0;

  for (const tenant of tenants) {
    const settings = (tenant.settings ?? {}) as Record<string, unknown>;
    const modules = settings.enabledModules;
    if (!Array.isArray(modules)) {
      console.log(`SKIP ${tenant.name} (${tenant.slug}): no enabledModules array`);
      continue;
    }

    const current = modules.filter((value): value is string => typeof value === 'string');
    if (current.includes('appointments')) {
      console.log(`OK   ${tenant.name} (${tenant.slug}): appointments already enabled`);
      continue;
    }

    console.log(
      `ADD  ${tenant.name} (${tenant.slug}): ${current.join(', ') || '(none)'} -> ` +
        `${[...current, 'appointments'].join(', ')}`,
    );
    if (!apply) continue;

    const nextSettings = { ...settings, enabledModules: [...current, 'appointments'] };
    await prisma.$transaction(async (tx) => {
      await tx.tenant.update({
        where: { id: tenant.id },
        data: { settings: nextSettings },
      });
      await tx.auditLog.create({
        data: {
          tenantId: tenant.id,
          actorId: null,
          actorRole: 'SYSTEM',
          entityType: 'Tenant',
          entityId: tenant.id,
          action: 'TENANT_MODULE_ENABLED',
          before: { enabledModules: current },
          after: { enabledModules: nextSettings.enabledModules, module: 'appointments' },
        },
      });
    });
    enabled += 1;
  }

  console.log(
    apply
      ? `Done: enabled appointments for ${enabled} tenant(s).`
      : 'Dry run only - re-run with --apply to write the changes.',
  );
}

main()
  .catch((error) => {
    console.error('enable-appointments-module failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
