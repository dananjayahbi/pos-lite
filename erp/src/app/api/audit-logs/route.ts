import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@/generated/prisma/client';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { requirePermissionResponse } from '@/lib/api/permission-guard';
import { PERMISSIONS } from '@/lib/constants/permissions';
import { getAuditLogs, getAuditLogsForExport, attachAuditActorNames } from '@/lib/services/audit.service';
import { parseQueryInt } from '@/lib/api/query-params';
import { auditDayBoundary } from '@/lib/audit/auditDayRange.core';
import { toErrorResponse } from '@/lib/api/error-envelope';
import { toCsvLines } from '@/lib/export';

/**
 * M35-01 (BUG-79): the audit CSV column order, named so the export, the spec
 * pin and any future email/attachment path all reference one definition.
 */
const AUDIT_CSV_HEADERS = [
  'createdAt',
  'entityType',
  'entityId',
  'action',
  'actorName',
  'actorId',
  'actorRole',
  'ipAddress',
  'userAgent',
  'before',
  'after',
] as const;

export async function GET(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } },
        { status: 401 },
      );
    }

    // M08-03 (BUG-37): SUPER_ADMIN is tenantless by design — serve the
    // cross-tenant system ledger instead of 401ing before the permission
    // check. An optional ?tenantId= narrows the view to one business.
    const isSuperAdmin = session.user.role === 'SUPER_ADMIN';
    const tenantId = session.user.tenantId;
    if (!isSuperAdmin && !tenantId) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'No tenant associated' } },
        { status: 401 },
      );
    }

    const forbidden = requirePermissionResponse(session.user, PERMISSIONS.SETTINGS.viewAuditLog);
    if (forbidden) return forbidden;

    const { searchParams } = new URL(request.url);

    const entityType = searchParams.get('entityType') ?? undefined;
    const action = searchParams.get('action') ?? undefined;
    const userId = searchParams.get('userId') ?? undefined;
    // ARGUS #457 - free-text/entity-id search for forensic investigations.
    const searchRaw = searchParams.get('search')?.trim() ?? '';
    if (searchRaw.length > 200) {
      return NextResponse.json(
        {
          success: false,
          error: { code: 'BAD_REQUEST', message: 'Query parameter "search" is too long (max 200)' },
        },
        { status: 400 },
      );
    }
    const search = searchRaw === '' ? undefined : searchRaw;
    // XC-01 + XC-02: dates validated (garbage → 400, not Invalid Date in a
    // Prisma filter); pagination clamped. ARGUS #1278: a date-only filter is
    // the Asia/Colombo calendar day the table displays, not a UTC day.
    const startDate = auditDayBoundary(searchParams.get('startDate'), 'start', 'startDate');
    const endDate = auditDayBoundary(searchParams.get('endDate'), 'end', 'endDate');
    const page = parseQueryInt(searchParams, 'page', { default: 1, min: 1, max: 1_000_000 }) ?? 1;
    const pageSize = parseQueryInt(searchParams, 'pageSize', { default: 50, min: 1, max: 200 }) ?? 50;
    const format = searchParams.get('format') ?? 'json';

    const result = isSuperAdmin
      ? await getCrossTenantAuditLogs(searchParams.get('tenantId') ?? undefined, {
          entityType,
          action,
          startDate,
          endDate,
          userId,
          search,
          page,
          pageSize,
        })
      : await getAuditLogs(tenantId as string, {
          entityType,
          action,
          startDate,
          endDate,
          userId,
          search,
          page,
          pageSize,
        });

    const actorTenantScope = isSuperAdmin ? null : tenantId;
    const entries = await attachAuditActorNames(result.data, actorTenantScope);

    if (format === 'csv') {
      // ARGUS #453: export the complete filtered set (not the current page) and
      // include the change evidence the detail modal shows.
      const exportRows = await getAuditLogsForExport(
        isSuperAdmin ? (searchParams.get('tenantId') ?? undefined) : (tenantId as string),
        { entityType, action, startDate, endDate, userId, search },
      );
      const exportEntries = await attachAuditActorNames(exportRows, actorTenantScope);

      // M35-01 (BUG-79): the header row is emitted UNQUOTED and data cells are
      // quoted only when they need it, via the shared `toCsvLines` writer. The
      // old inline mapper quoted every cell — including the header — producing
      // `"createdAt","entityType",...`, which Excel/Sheets render with literal
      // quotes in some locales and which makes diffs noisy (RULE: RULE-EXPORT-CSV).
      const csv = toCsvLines(
        AUDIT_CSV_HEADERS,
        exportEntries.map((entry) => [
          entry.createdAt.toISOString(),
          entry.entityType,
          entry.entityId,
          entry.action,
          entry.actorName,
          entry.actorId ?? '',
          entry.actorRole,
          entry.ipAddress ?? '',
          entry.userAgent ?? '',
          entry.before === null || entry.before === undefined
            ? ''
            : JSON.stringify(entry.before),
          entry.after === null || entry.after === undefined ? '' : JSON.stringify(entry.after),
        ]),
      );

      return new NextResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="audit-log-export.csv"',
          'X-Total-Rows': String(exportEntries.length),
        },
      });
    }

    return NextResponse.json({
      success: true,
      // XC-02: canonical list envelope — `data` is the array, pagination lives
      // in `meta` (was the nested `data.data` object that broke integrators,
      // BUG-59).
      data: entries,
      meta: {
        page: result.page,
        limit: result.pageSize,
        total: result.total,
        hasMore: result.page * result.pageSize < result.total,
      },
    });
  } catch (error) {
    // XC-01/INF-02: parser ApiErrors surface as their 400; unknown
    // errors are logged and returned as a generic, leak-free 500.
    return toErrorResponse(error, 'GET /api/audit-logs');
  }
}

interface CrossTenantFilters {
  entityType?: string | undefined;
  action?: string | undefined;
  startDate?: Date | undefined;
  endDate?: Date | undefined;
  userId?: string | undefined;
  search?: string | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

/**
 * M08-03 (BUG-37) — SUPER_ADMIN system-wide ledger. Mirrors the pagination
 * and where-clause shape of `getAuditLogs` but omits `tenantId` entirely
 * (or filters to one business when `?tenantId=` is given), so tenantless
 * bridge rows (`tenantId:null` auth events, OBS-72) are visible here.
 */
async function getCrossTenantAuditLogs(
  tenantId: string | undefined,
  filters: CrossTenantFilters,
) {
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(Math.max(1, filters.pageSize ?? 50), 100);
  const skip = (page - 1) * pageSize;

  const where: Prisma.AuditLogWhereInput = {};
  if (tenantId !== undefined) where.tenantId = tenantId;
  if (filters.entityType !== undefined) where.entityType = filters.entityType;
  if (filters.action !== undefined) where.action = filters.action;
  if (filters.userId !== undefined) where.actorId = filters.userId;
  if (filters.search !== undefined && filters.search.trim() !== '') {
    const term = filters.search.trim();
    where.OR = [
      { entityId: { contains: term, mode: 'insensitive' } },
      { entityType: { contains: term, mode: 'insensitive' } },
      { action: { contains: term, mode: 'insensitive' } },
      { ipAddress: { contains: term, mode: 'insensitive' } },
      { userAgent: { contains: term, mode: 'insensitive' } },
    ];
  }
  if (filters.startDate !== undefined || filters.endDate !== undefined) {
    where.createdAt = {
      ...(filters.startDate !== undefined ? { gte: filters.startDate } : {}),
      ...(filters.endDate !== undefined ? { lte: filters.endDate } : {}),
    };
  }

  const [data, total] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: pageSize }),
    prisma.auditLog.count({ where }),
  ]);

  return { data, total, page, pageSize };
}
