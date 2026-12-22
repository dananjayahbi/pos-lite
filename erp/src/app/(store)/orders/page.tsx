import { redirect } from 'next/navigation';

/**
 * The Dispatch Orders page was merged into Deliveries & Dispatch. Keep old
 * bookmarks and links working, including search/filter/page query params.
 */
export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      for (const item of value) query.append(key, item);
    } else if (value !== undefined) {
      query.set(key, value);
    }
  }
  const qs = query.toString();
  redirect(qs ? `/delivery?${qs}` : '/delivery');
}
