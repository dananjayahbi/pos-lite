import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import CombinedMetricsView from "@/components/superadmin/CombinedMetrics";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import Link from "next/link";
import { getCombinedBusinessStats } from '@/lib/superadmin/business-stats';

// Live cross-tenant metrics: never prerender at build time.
export const dynamic = 'force-dynamic';

function MetricsSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 3 }).map((_, i) => (
        <div
          key={i}
          className="bg-pearl border-sand h-24 animate-pulse rounded-xl border"
        />
      ))}
    </div>
  );
}

async function DashboardMetrics() {
  const { combined, perTenant } = await getCombinedBusinessStats();

  return (
    <div className="space-y-8">
      <CombinedMetricsView metrics={combined} tenantCount={perTenant.length} />
    </div>
  );
}

async function BusinessOverview() {
  const businesses = await prisma.tenant.findMany({
    where: { deletedAt: null },
    orderBy: { createdAt: "asc" },
    include: {
      _count: {
        select: {
          users: { where: { deletedAt: null } },
          products: { where: { deletedAt: null } },
          sales: true,
        },
      },
    },
  });

  return (
    <div className="mt-8">
      <Card>
        <CardHeader>
          <CardTitle>Business Overview</CardTitle>
          <p className="text-mist-ink text-sm">
            Quick per-business snapshot. Click a business to manage it.
          </p>
        </CardHeader>
        <CardContent>
          {businesses.length === 0 ? (
            <p className="text-mist-ink text-sm">No businesses configured.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Business Name</TableHead>
                  <TableHead>Slug</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Staff</TableHead>
                  <TableHead>Products</TableHead>
                  <TableHead>Sales</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {businesses.map((business) => (
                  <TableRow key={business.id}>
                    <TableCell>
                      <Link
                        href={`/superadmin/tenants/${business.id}`}
                        className="font-medium text-espresso hover:underline"
                      >
                        {business.name}
                      </Link>
                    </TableCell>
                    <TableCell className="font-mono text-sm">{business.slug}</TableCell>
                    <TableCell>
                      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                        business.status === 'ACTIVE'
                          ? 'bg-green-100 text-green-800'
                          : 'bg-red-100 text-red-800'
                      }`}>
                        {business.status}
                      </span>
                    </TableCell>
                    <TableCell>{business._count.users}</TableCell>
                    <TableCell>{business._count.products}</TableCell>
                    <TableCell>{business._count.sales}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function SuperAdminDashboardPage() {
  return (
    <main className="p-8">
      <h1 className="font-display text-espresso mb-6 text-2xl font-bold">
        Dashboard
      </h1>

      <Suspense fallback={<MetricsSkeleton />}>
        <DashboardMetrics />
      </Suspense>

      <Suspense>
        <BusinessOverview />
      </Suspense>
    </main>
  );
}
