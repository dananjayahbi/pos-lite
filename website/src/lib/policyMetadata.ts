import type { Metadata } from 'next';
import { getTenantInfo, getPublicWebsiteConfig } from '@/lib/api/website';
import { POLICY_LABELS, POLICY_PATHS, type PolicyKind } from '@/lib/policies';
import { SITE } from '@/config/site';

/**
 * Build SEO metadata for a tenant-scoped policy page. Kept in one place so the
 * three policy routes describe themselves consistently.
 */
export async function buildPolicyMetadata(kind: PolicyKind, tenantSlug: string): Promise<Metadata> {
  const label = POLICY_LABELS[kind];
  const canonical =
    tenantSlug === SITE.defaultTenantSlug
      ? POLICY_PATHS[kind]
      : `/${tenantSlug}${POLICY_PATHS[kind]}`;

  try {
    const [tenant, configResponse] = await Promise.all([
      getTenantInfo(tenantSlug),
      getPublicWebsiteConfig(tenantSlug),
    ]);

    if (!tenant) return { title: 'Not Found' };

    const siteName = configResponse?.config?.siteName || tenant.name;
    const description =
      kind === 'privacy'
        ? `How ${siteName} collects, uses, shares and protects your personal information.`
        : kind === 'refund'
          ? `Returns, refunds, exchanges and damaged-item policy for orders placed with ${siteName}.`
          : `The terms that govern your use of ${siteName}, including orders, payments, delivery and returns.`;

    return {
      title: label,
      description,
      openGraph: {
        title: `${label} - ${siteName}`,
        description,
        type: 'website',
        locale: 'en_LK',
        siteName,
        url: `${SITE.siteUrl}${canonical}`,
      },
      alternates: { canonical },
    };
  } catch {
    return { title: label };
  }
}
