import { z } from 'zod';

import {
  isHexColorOrEmpty,
  isSafeWebsiteHrefOrEmpty,
} from '@/lib/website/link-validation.core';

/**
 * ARGUS #503: link fields were length-only, so `javascript:` and a bare `#`
 * passed and the storefront rendered them directly. One schema covers every
 * navigation/footer/CTA/ad-target field; empty stays valid for optional links.
 */
function websiteHref(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .refine(isSafeWebsiteHrefOrEmpty, {
      message:
        'Use a /path, #section, mailto:, tel: or http(s) URL (a bare # is not a destination)',
    });
}

/** ARGUS #503: the colour text inputs accept only `#rgb` / `#rrggbb`. */
const HexColor = z
  .string()
  .trim()
  .max(7)
  .refine(isHexColorOrEmpty, { message: 'Use a hex colour such as #0a0a0a' })
  .nullable()
  .optional();

// ── Social Links ─────────────────────────────────────────────────────────────

export const WebsiteSocialLinksSchema = z.object({
  facebook: z.string().url().nullable().optional().or(z.literal('')),
  instagram: z.string().url().nullable().optional().or(z.literal('')),
  email: z.string().email().nullable().optional().or(z.literal('')),
  phone: z.string().nullable().optional().or(z.literal('')),
  whatsapp: z.string().nullable().optional().or(z.literal('')),
  tiktok: z.string().url().nullable().optional().or(z.literal('')),
  youtube: z.string().url().nullable().optional().or(z.literal('')),
});

// ── Navigation ───────────────────────────────────────────────────────────────

export const WebsiteNavItemSchema: z.ZodType<{
  label: string;
  href: string;
  children?: { label: string; href: string }[] | undefined;
}> = z.object({
  label: z.string().min(1).max(50),
  href: websiteHref(200),
  children: z
    .array(
      z.object({
        label: z.string().min(1).max(50),
        href: websiteHref(200),
      })
    )
    .optional(),
});

// ── Hero Slides ──────────────────────────────────────────────────────────────

export const WebsiteHeroSlideSchema = z.object({
  mediaType: z.enum(['image', 'video']),
  mediaUrl: z.string().min(1, 'Media URL is required'),
  mobileMediaUrl: z.string().nullable().optional().or(z.literal('')),
  title: z.string().max(200).nullable().optional().or(z.literal('')),
  subtitle: z.string().max(300).nullable().optional().or(z.literal('')),
  description: z.string().max(500).nullable().optional().or(z.literal('')),
  ctaText: z.string().max(50).nullable().optional().or(z.literal('')),
  ctaLink: websiteHref(200).nullable().optional(),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().nonnegative().default(0),
});

export const UpdateWebsiteHeroSlideSchema = WebsiteHeroSlideSchema.partial();

// ── Ads ──────────────────────────────────────────────────────────────────────

/**
 * OBS-44 — one date contract shared by the ad POST and PATCH paths.
 *
 * `z.coerce.date()` resolves the payload to a real `Date` (null-safe: an
 * explicit `null` stays `null`, an absent key stays absent), and the refine
 * rejects anything un-parseable. Previously the field was
 * `z.string().datetime()` — a *string* that the service layer re-parsed with
 * `new Date(...)`, so a path that skipped the schema could hand `Invalid Date`
 * to Prisma. Because `UpdateWebsiteAdSchema` is `WebsiteAdSchema.partial()`,
 * both verbs carry identical enforcement from this single definition.
 */
export const WebsiteDateSchema = z
  .coerce.date()
  .refine((date) => !Number.isNaN(date.getTime()), 'Invalid date')
  .nullable()
  .optional();

export const WebsiteAdSchema = z.object({
  name: z.string().min(1, 'Ad name is required').max(100),
  mediaType: z.enum(['image', 'video']),
  mediaUrl: z.string().min(1, 'Media URL is required'),
  mobileMediaUrl: z.string().nullable().optional().or(z.literal('')),
  targetUrl: websiteHref(500).nullable().optional(),
  position: z.enum(['header', 'between_sections', 'sidebar', 'popup']),
  displayAfterSection: z.string().nullable().optional().or(z.literal('')),
  startsAt: WebsiteDateSchema,
  endsAt: WebsiteDateSchema,
  isActive: z.boolean().default(true),
});

export const UpdateWebsiteAdSchema = WebsiteAdSchema.partial();

// ── Announcement Bar (req 3.4) ───────────────────────────────────────────────
// Dedicated editor for the site-wide top-bar announcement, so a merchant can
// change the text/link without touching code. Optional end-to-end so configs
// stored before this field existed keep working.

export const WebsiteAnnouncementBarSchema = z.object({
  text: z.string().max(200).nullable().optional().or(z.literal('')),
  link: websiteHref(500).nullable().optional(),
  isActive: z.boolean().default(false),
});

export const UpdateWebsiteAnnouncementBarSchema =
  WebsiteAnnouncementBarSchema.partial();

// ── Section Configs ──────────────────────────────────────────────────────────

export const ShopByConcernItemSchema = z.object({
  name: z.string().min(1).max(100),
  imageUrl: z.string().min(1),
  link: websiteHref(200).optional(),
  sortOrder: z.number().int().nonnegative().default(0),
});

export const TestimonialItemSchema = z.object({
  id: z.string().optional(),
  customerName: z.string().min(1).max(100),
  customerTitle: z.string().max(100).optional().or(z.literal('')),
  quote: z.string().min(1).max(500),
  rating: z.number().int().min(1).max(5),
  sortOrder: z.number().int().nonnegative().default(0),
  isActive: z.boolean().default(true),
});

export const FooterColumnLinkSchema = z.object({
  label: z.string().min(1).max(50),
  href: websiteHref(200),
});

export const FooterColumnSchema = z.object({
  title: z.string().min(1).max(50),
  links: z.array(FooterColumnLinkSchema).default([]),
});

// ── Appointments (Channelling) ───────────────────────────────────────────────

export const WebsiteAppointmentsConfigSchema = z.object({
  enabled: z.boolean().default(false),
  navLabel: z.string().max(50).default('Appointments'),
  title: z.string().max(200).default('Book an Appointment'),
  subtitle: z.string().max(500).default(''),
  heroImageUrl: z.string().max(500).nullable().optional().or(z.literal('')),
  serviceIds: z.array(z.string()).default([]),
  intro: z.string().max(1000).nullable().optional().or(z.literal('')),
});

// ── Section Configs (validated) ─────────────────────────────────────────────
// Each section schema uses `.partial().passthrough()` so optional/unknown
// fields are preserved, while the shape of known fields is validated at save
// time — preventing malformed or misspelled section values from being stored.

export const HeroSectionSchema = z.object({
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  // Common hero editorial controls (shared across all slides)
  showConsultDoctor: z.boolean().optional(),
  consultDoctorLabel: z.string().max(50).optional().or(z.literal('')),
  consultDoctorLink: websiteHref(200).optional(),
  showCraftedBy: z.boolean().optional(),
  craftedByText: z.string().max(300).optional().or(z.literal('')),
  showSocialLinks: z.boolean().optional(),
  socialLinks: z
    .object({
      twitter: z.string().url().nullable().optional().or(z.literal('')),
      facebook: z.string().url().nullable().optional().or(z.literal('')),
      instagram: z.string().url().nullable().optional().or(z.literal('')),
      youtube: z.string().url().nullable().optional().or(z.literal('')),
      whatsapp: z.string().nullable().optional().or(z.literal('')),
    })
    .optional(),
}).partial().passthrough();

export const ImageSliderItemSchema = z.object({
  imageUrl: z.string().min(1).optional(),
  alt: z.string().optional(),
  linkUrl: websiteHref(200).optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  isActive: z.boolean().optional(),
}).partial().passthrough();

export const ImageSliderSectionSchema = z.object({
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  label: z.string().max(120).optional().or(z.literal('')),
  title: z.string().max(200).optional().or(z.literal('')),
  subtitle: z.string().max(500).optional().or(z.literal('')),
  productCount: z.number().int().min(1).max(7).optional(),
  productIds: z.array(z.string()).default([]),
  images: z.array(ImageSliderItemSchema).default([]).optional(),
}).partial().passthrough();

export const BestSellingSectionSchema = z.object({
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  label: z.string().max(120).optional().or(z.literal('')),
  title: z.string().optional(),
  productCount: z.number().int().min(1).max(7).optional(),
  productIds: z.array(z.string()).default([]),
}).partial().passthrough();

export const InfoAdSectionSchema = z.object({
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  desktopImageUrl: z.string().optional(),
  mobileImageUrl: z.string().optional(),
  title: z.string().optional(),
  subtitle: z.string().optional(),
  buttonText: z.string().optional(),
  buttonLink: websiteHref(200).optional(),
}).partial().passthrough();

export const CategoriesSectionSchema = z.object({
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  label: z.string().max(120).optional().or(z.literal('')),
  title: z.string().optional(),
  categoryIds: z.array(z.string()).default([]),
  categoryImages: z.record(z.string(), z.string()).optional(),
}).partial().passthrough();

export const LatestProductsSectionSchema = z.object({
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  label: z.string().max(120).optional().or(z.literal('')),
  title: z.string().optional(),
  productCount: z.number().int().min(1).max(7).optional(),
  productIds: z.array(z.string()).default([]),
}).partial().passthrough();

export const TestimonialsSectionSchema = z.object({
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  label: z.string().max(120).optional().or(z.literal('')),
  title: z.string().optional(),
  subtitle: z.string().optional(),
  items: z.array(TestimonialItemSchema).default([]),
}).partial().passthrough();

export const StoreReferenceSectionSchema = z.object({
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  desktopImageUrl: z.string().optional(),
  mobileImageUrl: z.string().optional(),
  title: z.string().optional(),
  subtitle: z.string().optional(),
  addressLine1: z.string().optional(),
  addressLine2: z.string().optional(),
  mapEmbedUrl: z.string().optional(),
}).partial().passthrough();

export const FooterSectionSchema = z.object({
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
}).partial().passthrough();

export const WebsiteProductTrustItemSchema = z.object({
  icon: z.string().trim().min(1).max(40),
  label: z.string().trim().min(1).max(80),
  sub: z.string().trim().max(160),
  isActive: z.boolean().default(true),
});

const WebsiteProductPageSectionSchema = z
  .object({
    isActive: z.boolean().optional(),
    sortOrder: z.number().optional(),
    trustItems: z.array(WebsiteProductTrustItemSchema).max(12).optional(),
  })
  .passthrough();

const WebsiteSectionsSchema = z
  .object({
    hero: HeroSectionSchema,
    imageSlider: ImageSliderSectionSchema,
    bestSelling: BestSellingSectionSchema,
    infoAd: InfoAdSectionSchema,
    categories: CategoriesSectionSchema,
    latestProducts: LatestProductsSectionSchema,
    testimonials: TestimonialsSectionSchema,
    storeReference: StoreReferenceSectionSchema,
    footer: FooterSectionSchema,
    productPage: WebsiteProductPageSectionSchema,
  })
  .partial()
  .passthrough();

// ── Full Website Config ──────────────────────────────────────────────────────

export const WebsiteConfigSchema = z.object({
  // Branding
  siteName: z.string().max(100).nullable().optional().or(z.literal('')),
  tagline: z.string().max(200).nullable().optional().or(z.literal('')),
  logoUrl: z.string().max(500).nullable().optional().or(z.literal('')),
  faviconUrl: z.string().max(500).nullable().optional().or(z.literal('')),

  // Colors (ARGUS #503: hex only)
  primaryColor: HexColor,
  accentColor: HexColor,
  bgColor: HexColor,

  // Typography
  headingFontFamily: z.string().max(200).nullable().optional().or(z.literal('')),
  bodyFontFamily: z.string().max(200).nullable().optional().or(z.literal('')),
  headingColor: HexColor,
  bodyColor: HexColor,

  // SEO
  metaTitle: z.string().max(120).nullable().optional().or(z.literal('')),
  metaDescription: z.string().max(300).nullable().optional().or(z.literal('')),

  // Social Links
  socialLinks: WebsiteSocialLinksSchema.default({}),

  // Navigation
  navItems: z.array(WebsiteNavItemSchema).default([]),

  // Sections
  sections: WebsiteSectionsSchema.default({}),

  // Site-wide announcement top-bar (req 3.4). Optional: when the caller omits
  // it the stored value is left untouched (Prisma ignores absent keys), so a
  // partial save like `{ tagline }` never clears a configured announcement.
  announcementBar: WebsiteAnnouncementBarSchema.optional(),

  // Footer
  footerAbout: z.string().max(1000).nullable().optional().or(z.literal('')),
  footerColumns: z.array(FooterColumnSchema).default([]),

  // Appointments (customer-facing booking page)
  appointments: WebsiteAppointmentsConfigSchema.nullable().optional(),

  // About Page
  aboutPageTitle: z.string().max(200).nullable().optional().or(z.literal('')),
  aboutPageSubtitle: z.string().max(500).nullable().optional().or(z.literal('')),
  aboutHeroImageUrl: z.string().max(500).nullable().optional().or(z.literal('')),
  aboutStoryTitle: z.string().max(200).nullable().optional().or(z.literal('')),
  aboutStoryContent: z.string().max(5000).nullable().optional().or(z.literal('')),
  aboutStoryImageUrl: z.string().max(500).nullable().optional().or(z.literal('')),
  aboutMissionTitle: z.string().max(200).nullable().optional().or(z.literal('')),
  aboutMissionContent: z.string().max(5000).nullable().optional().or(z.literal('')),
  aboutValuesSectionTitle: z.string().max(200).nullable().optional().or(z.literal('')),
  aboutValues: z
    .array(
      z.object({
        title: z.string().min(1).max(200),
        description: z.string().min(1).max(500),
      })
    )
    .nullable()
    .optional()
    .default([]),
  aboutPhoneLabel: z.string().max(100).nullable().optional().or(z.literal('')),
  aboutPhoneNumber: z.string().max(100).nullable().optional().or(z.literal('')),

  // Contact Page
  contactPageTitle: z.string().max(200).nullable().optional().or(z.literal('')),
  contactPageSubtitle: z.string().max(500).nullable().optional().or(z.literal('')),
  contactHeroImageUrl: z.string().max(500).nullable().optional().or(z.literal('')),
  contactInfoTitle: z.string().max(200).nullable().optional().or(z.literal('')),
  contactAddress: z.string().max(500).nullable().optional().or(z.literal('')),
  contactPhoneDisplay: z.string().max(200).nullable().optional().or(z.literal('')),
  contactEmailDisplay: z.string().max(200).nullable().optional().or(z.literal('')),
  contactBusinessHours: z.string().max(1000).nullable().optional().or(z.literal('')),
  contactMapEmbedUrl: z.string().max(1000).nullable().optional().or(z.literal('')),

  // Shop Page
  shopPageTitle: z.string().max(200).nullable().optional().or(z.literal('')),
  shopPageSubtitle: z.string().max(500).nullable().optional().or(z.literal('')),
  shopHeroImageUrl: z.string().max(500).nullable().optional().or(z.literal('')),
  shopPageDescription: z.string().max(1000).nullable().optional().or(z.literal('')),
  shopProductsPerPage: z.number().int().min(1).max(100).nullable().optional(),
});

export type WebsiteConfigInput = z.infer<typeof WebsiteConfigSchema>;
export type WebsiteHeroSlideInput = z.infer<typeof WebsiteHeroSlideSchema>;
export type WebsiteAdInput = z.infer<typeof WebsiteAdSchema>;
export type WebsiteAnnouncementBarInput = z.infer<
  typeof WebsiteAnnouncementBarSchema
>;
