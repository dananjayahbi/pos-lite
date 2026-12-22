import 'server-only';

import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api/errors';
import { HEALTH_CONCERNS, HEALTH_CONCERN_LABELS } from '@/lib/constants/health-concerns';

export interface HealthConcernDto {
  id: string;
  name: string;
  slug: string;
  sortOrder: number;
  productCount: number;
}

function slugifyConcernName(name: string): string {
  const slug = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return slug || 'CONCERN';
}

async function ensureDefaultConcerns(tenantId: string): Promise<void> {
  const count = await prisma.healthConcernOption.count({ where: { tenantId } });
  if (count > 0) return;
  await prisma.healthConcernOption.createMany({
    data: HEALTH_CONCERNS.map((slug, index) => ({
      tenantId,
      name: HEALTH_CONCERN_LABELS[slug],
      slug,
      sortOrder: index,
    })),
    skipDuplicates: true,
  });
}

export async function listHealthConcerns(tenantId: string): Promise<HealthConcernDto[]> {
  await ensureDefaultConcerns(tenantId);
  const concerns = await prisma.healthConcernOption.findMany({
    where: { tenantId },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { products: true } } },
  });
  return concerns.map((concern) => ({
    id: concern.id,
    name: concern.name,
    slug: concern.slug,
    sortOrder: concern.sortOrder,
    productCount: concern._count.products,
  }));
}

/**
 * Resolve incoming product form values to concern ids. Accepts ids, slugs
 * (legacy enum values like JOINT_PAIN) and names so existing API callers keep
 * working while the UI uses ids.
 */
export async function resolveHealthConcernIds(
  tenantId: string,
  values: readonly string[],
): Promise<string[]> {
  await ensureDefaultConcerns(tenantId);
  if (values.length === 0) return [];
  const concerns = await prisma.healthConcernOption.findMany({
    where: { tenantId },
    select: { id: true, name: true, slug: true },
  });
  const lookup = new Map<string, string>();
  for (const concern of concerns) {
    lookup.set(concern.id, concern.id);
    lookup.set(concern.slug.toLowerCase(), concern.id);
    lookup.set(concern.name.trim().toLowerCase(), concern.id);
  }
  const ids: string[] = [];
  for (const raw of values) {
    const key = raw.trim();
    if (!key) continue;
    const id = lookup.get(key) ?? lookup.get(key.toLowerCase());
    if (!id) throw new ApiError(400, 'VALIDATION_ERROR', `Unknown health concern: ${key}`);
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

export async function createHealthConcern(
  tenantId: string,
  input: { name: string },
): Promise<HealthConcernDto> {
  await ensureDefaultConcerns(tenantId);
  const name = input.name.trim();
  const existing = await prisma.healthConcernOption.findMany({
    where: { tenantId },
    select: { name: true, slug: true },
  });
  if (existing.some((concern) => concern.name.toLowerCase() === name.toLowerCase())) {
    throw new ApiError(400, 'CONFLICT', 'A health concern with this name already exists');
  }

  const baseSlug = slugifyConcernName(name);
  const usedSlugs = new Set(existing.map((concern) => concern.slug));
  let slug = baseSlug;
  let suffix = 2;
  while (usedSlugs.has(slug)) {
    slug = `${baseSlug}_${suffix++}`;
  }

  const maxSort = await prisma.healthConcernOption.aggregate({
    where: { tenantId },
    _max: { sortOrder: true },
  });
  const created = await prisma.healthConcernOption.create({
    data: {
      tenantId,
      name,
      slug,
      sortOrder: (maxSort._max.sortOrder ?? -1) + 1,
    },
  });
  return {
    id: created.id,
    name: created.name,
    slug: created.slug,
    sortOrder: created.sortOrder,
    productCount: 0,
  };
}

export async function updateHealthConcern(
  tenantId: string,
  concernId: string,
  input: { name: string },
): Promise<HealthConcernDto> {
  const current = await prisma.healthConcernOption.findFirst({
    where: { id: concernId, tenantId },
  });
  if (!current) throw new ApiError(404, 'NOT_FOUND', 'Health concern not found');

  const name = input.name.trim();
  const duplicate = await prisma.healthConcernOption.findFirst({
    where: {
      tenantId,
      id: { not: concernId },
      name: { equals: name, mode: 'insensitive' },
    },
    select: { id: true },
  });
  if (duplicate) {
    throw new ApiError(400, 'CONFLICT', 'A health concern with this name already exists');
  }

  const updated = await prisma.healthConcernOption.update({
    where: { id: concernId },
    data: { name },
    include: { _count: { select: { products: true } } },
  });
  return {
    id: updated.id,
    name: updated.name,
    slug: updated.slug,
    sortOrder: updated.sortOrder,
    productCount: updated._count.products,
  };
}

export async function deleteHealthConcern(tenantId: string, concernId: string): Promise<void> {
  const current = await prisma.healthConcernOption.findFirst({
    where: { id: concernId, tenantId },
    include: { _count: { select: { products: true } } },
  });
  if (!current) throw new ApiError(404, 'NOT_FOUND', 'Health concern not found');
  if (current._count.products > 0) {
    throw new ApiError(
      400,
      'CONCERN_IN_USE',
      `This health concern is used by ${current._count.products} product(s). Remove it from those products first.`,
    );
  }
  await prisma.healthConcernOption.delete({ where: { id: concernId } });
}

export async function getHealthConcernNamesByProductIds(
  productIds: readonly string[],
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (productIds.length === 0) return result;
  const links = await prisma.productHealthConcern.findMany({
    where: { productId: { in: [...productIds] } },
    select: {
      productId: true,
      concern: { select: { name: true, sortOrder: true } },
    },
    orderBy: { concern: { sortOrder: 'asc' } },
  });
  for (const link of links) {
    const list = result.get(link.productId) ?? [];
    list.push(link.concern.name);
    result.set(link.productId, list);
  }
  return result;
}
