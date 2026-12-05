/**
 * Order-tracking page at `/[tenantSlug]/track`. Server-rendered shell that
 * resolves the tenant for the header and renders the client-side lookup form.
 */

import type { Metadata } from 'next';
import { getTenantInfo } from '@/lib/api/website';
import { TrackingLookupForm } from '@/components/website/tracking/TrackingLookupForm';
import { StoreHeader } from '@/components/website/common/StoreHeader';

interface TrackPageProps {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<{ ref?: string | string[] }>;
}

export const dynamic = 'force-dynamic';

export default async function TrackPage({ params, searchParams }: TrackPageProps) {
  const { tenantSlug } = await params;
  const { ref } = await searchParams;
  const prefill = (Array.isArray(ref) ? ref[0] : ref) ?? '';
  const tenant = await getTenantInfo(tenantSlug).catch(() => null);

  return (
    <div className="min-h-screen bg-[#051610] text-[#cbd5e1]">
      <StoreHeader tenantSlug={tenantSlug} storeName={tenant?.name} />

      <main className="mx-auto max-w-3xl px-4 py-10">
        <h1
          className="mb-1 text-2xl font-medium text-white"
          style={{ fontFamily: 'var(--font-serif), serif' }}
        >
          Track your order
        </h1>
        <p className="mb-6 text-sm text-[#94a3b8]">
          Enter your order reference or phone number to see the latest delivery
          status and timeline.
        </p>
        <TrackingLookupForm tenantSlug={tenantSlug} initialQuery={prefill} />
      </main>
    </div>
  );
}

export async function generateMetadata({ params }: TrackPageProps): Promise<Metadata> {
  const { tenantSlug } = await params;
  const tenant = await getTenantInfo(tenantSlug).catch(() => null);
  return {
    title: `${tenant?.name ?? 'Store'} - Track Order`,
    description: 'Track your order and see the latest delivery status.',
  };
}
