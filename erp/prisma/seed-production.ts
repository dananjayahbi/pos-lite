/**
 * Production seed for RuhunuWedagedara.
 *
 * Creates ONLY the data a live install needs:
 *   - super admin (from PROD_SUPER_ADMIN_* env)
 *   - subscription plan catalogue
 *   - the tenant + its OWNER login
 *
 * It deliberately does NOT create demo products, demo sales, QA users or the
 * sample tenants that `prisma/seed.ts` creates. Run `prisma/seed.ts` only on
 * dev/QA databases.
 *
 * Usage (from erp/):
 *   DATABASE_URL=... PROD_SUPER_ADMIN_EMAIL=... PROD_SUPER_ADMIN_PASSWORD=... \
 *   PROD_OWNER_EMAIL=... PROD_OWNER_PASSWORD=... npx tsx prisma/seed-production.ts
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';
import bcrypt from 'bcryptjs';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter });

const SUPER_ADMIN_EMAIL = process.env.PROD_SUPER_ADMIN_EMAIL!;
const SUPER_ADMIN_PASSWORD = process.env.PROD_SUPER_ADMIN_PASSWORD!;
const OWNER_EMAIL = process.env.PROD_OWNER_EMAIL ?? 'owner@ruhunuwedagedara.lk';
const OWNER_PASSWORD = process.env.PROD_OWNER_PASSWORD!;
const TENANT_SLUG = process.env.PROD_TENANT_SLUG ?? 'ruhunuwedagedara';
const TENANT_NAME = process.env.PROD_TENANT_NAME ?? 'Ruhunu Wedagedara';

async function main() {
  if (!SUPER_ADMIN_EMAIL || !SUPER_ADMIN_PASSWORD || !OWNER_PASSWORD) {
    throw new Error('PROD_SUPER_ADMIN_EMAIL, PROD_SUPER_ADMIN_PASSWORD and PROD_OWNER_PASSWORD are required');
  }

  await prisma.$connect();

  // 1. Super admin (global, no tenant)
  const existingSuperAdmin = await prisma.user.findUnique({ where: { email: SUPER_ADMIN_EMAIL } });
  if (existingSuperAdmin) {
    console.log(`Super admin already exists: ${SUPER_ADMIN_EMAIL}`);
  } else {
    await prisma.user.create({
      data: {
        email: SUPER_ADMIN_EMAIL,
        passwordHash: await bcrypt.hash(SUPER_ADMIN_PASSWORD, 12),
        role: 'SUPER_ADMIN',
        permissions: [],
        isActive: true,
        tenantId: null,
        sessionVersion: 1,
      },
    });
    console.log(`Created super admin: ${SUPER_ADMIN_EMAIL}`);
  }

  // 2. Subscription plans
  const plans = [
    {
      name: 'STARTER',
      monthlyPrice: '4999.00',
      annualPrice: '49990.00',
      maxUsers: 3,
      maxProductVariants: 500,
      features: ['POS billing', 'Inventory', 'Single store', 'Email support'],
    },
    {
      name: 'GROWTH',
      monthlyPrice: '9999.00',
      annualPrice: '99990.00',
      maxUsers: 10,
      maxProductVariants: 5000,
      features: [
        'Everything in STARTER',
        'Appointments',
        'Delivery + courier rate cards',
        'Website checkout',
        'Priority support',
      ],
    },
    {
      name: 'ENTERPRISE',
      monthlyPrice: '19999.00',
      annualPrice: '199990.00',
      maxUsers: 50,
      maxProductVariants: 100000,
      features: ['Everything in GROWTH', 'Factory / raw materials / BOM', 'Multi-store', 'Dedicated support'],
    },
  ];

  for (const plan of plans) {
    const data = { ...plan, isActive: true };
    await prisma.subscriptionPlan.upsert({
      where: { name: plan.name },
      create: data,
      update: {
        monthlyPrice: data.monthlyPrice,
        annualPrice: data.annualPrice,
        maxUsers: data.maxUsers,
        maxProductVariants: data.maxProductVariants,
        features: data.features,
        isActive: true,
      },
    });
  }
  console.log(`Subscription plans seeded: ${plans.length}`);

  // 3. Tenant
  const settings = {
    currency: 'LKR',
    timezone: 'Asia/Colombo',
    vatRate: 18,
    ssclRate: 2.5,
    receiptFooter: 'Thank you for shopping with Ruhunu Wedagedara!',
    enabledModules: ['website', 'delivery'],
  };

  const tenant = await prisma.tenant.upsert({
    where: { slug: TENANT_SLUG },
    create: {
      name: TENANT_NAME,
      slug: TENANT_SLUG,
      status: 'ACTIVE',
      subscriptionStatus: 'ACTIVE',
      settings,
    },
    update: {
      name: TENANT_NAME,
      status: 'ACTIVE',
      settings,
    },
  });
  console.log(`Tenant ready: ${tenant.name} (${tenant.slug})`);

  // 4. Tenant OWNER login
  const existingOwner = await prisma.user.findUnique({ where: { email: OWNER_EMAIL } });
  if (existingOwner) {
    console.log(`Owner already exists: ${OWNER_EMAIL}`);
  } else {
    await prisma.user.create({
      data: {
        email: OWNER_EMAIL,
        passwordHash: await bcrypt.hash(OWNER_PASSWORD, 12),
        role: 'OWNER',
        tenantId: tenant.id,
        permissions: [],
        isActive: true,
        sessionVersion: 1,
      },
    });
    console.log(`Created owner: ${OWNER_EMAIL}`);
  }

  await prisma.$disconnect();
  console.log('PRODUCTION_SEED_OK');
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
