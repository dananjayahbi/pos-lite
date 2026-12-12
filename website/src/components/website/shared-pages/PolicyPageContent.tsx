import { notFound } from 'next/navigation';
import { getTenantInfo, getPublicWebsiteConfig } from '@/lib/api/website';
import { SITE } from '@/config/site';
import { buildPolicyDocument, type PolicyKind } from '@/lib/policies';
import { StaticPageShell } from '../static-pages/StaticPageShell';
import { PolicyDocumentView } from '../static-pages/PolicyDocumentView';

interface PolicyPageContentProps {
  tenantSlug: string;
  kind: PolicyKind;
}

/** Fallback contact details used when the tenant has not configured any. */
const DEFAULT_CONTACT = {
  email: 'care@ruhunuwedagedara.lk',
  phone: '+94 (0) 11 234 5678',
  address: 'No. 42, Horton Place, Colombo 07, Western Province, Sri Lanka',
};

/** Strip the port/query from the configured site URL for display in prose. */
function displayWebsiteUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    return `${url.protocol}//${url.hostname}`;
  } catch {
    return rawUrl;
  }
}

/**
 * Shared server component that renders one of the three PayHere-required
 * policy pages (Privacy, Refund, Terms) for any tenant.
 */
export async function PolicyPageContent({ tenantSlug, kind }: PolicyPageContentProps) {
  let tenant = null;
  let configResponse = null;

  try {
    [tenant, configResponse] = await Promise.all([
      getTenantInfo(tenantSlug),
      getPublicWebsiteConfig(tenantSlug),
    ]);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[policy] tenant/config fetch failed', err);
  }

  if (!tenant) notFound();

  const config = configResponse?.config;
  const siteName = config?.siteName || tenant.name;

  const email = config?.contactEmailDisplay || config?.socialLinks?.email || DEFAULT_CONTACT.email;
  const phone = config?.contactPhoneDisplay || config?.socialLinks?.phone || DEFAULT_CONTACT.phone;
  const address = config?.contactAddress || DEFAULT_CONTACT.address;

  const document = buildPolicyDocument(kind, {
    siteName,
    email,
    phone,
    address,
    websiteUrl: displayWebsiteUrl(SITE.siteUrl),
  });

  return (
    <StaticPageShell
      tenantName={tenant.name}
      tenantSlug={tenantSlug}
      config={config}
      title={document.title}
      subtitle={document.subtitle}
    >
      <PolicyDocumentView document={document} />
    </StaticPageShell>
  );
}
