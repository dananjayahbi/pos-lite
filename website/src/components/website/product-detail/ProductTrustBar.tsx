'use client';

import React from 'react';
import {
  Award,
  Clock,
  Droplets,
  Heart,
  Leaf,
  Package,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Truck,
  type LucideIcon,
} from 'lucide-react';
import type { WebsiteProductTrustItem } from '@/types/website.types';

interface ProductTrustBarProps {
  tenantName?: string | undefined;
  items?: WebsiteProductTrustItem[] | undefined;
}

const DEFAULT_TRUST_ITEMS: WebsiteProductTrustItem[] = [
  { icon: 'Leaf', label: 'Authentic Ayurveda', sub: 'Sourced by {tenantName}', isActive: true },
  { icon: 'Truck', label: 'Fast Delivery', sub: 'Nationwide shipping', isActive: true },
  { icon: 'ShieldCheck', label: 'Quality Assured', sub: 'Lab-tested ingredients', isActive: true },
  { icon: 'RotateCcw', label: 'Easy Returns', sub: 'Satisfaction guaranteed', isActive: true },
];

const TRUST_ICONS: Record<string, LucideIcon> = {
  Leaf,
  Truck,
  ShieldCheck,
  RotateCcw,
  Heart,
  Package,
  Sparkles,
  Award,
  Clock,
  Droplets,
  Star,
};

/**
 * Horizontal trust highlights shown under the product info — reinforces
 * authenticity, delivery, and safety with iconized quick facts.
 *
 * Items come from Website CMS → Product Page. When the CMS has no saved
 * value yet, the four defaults are shown; an explicitly empty list hides
 * the bar completely.
 */
export function ProductTrustBar({ tenantName, items }: ProductTrustBarProps) {
  const source = items ?? DEFAULT_TRUST_ITEMS;
  const visible = source.filter(
    (item) => item.isActive !== false && item.label?.trim().length > 0,
  );

  if (visible.length === 0) return null;

  const storeName = tenantName?.trim() || 'us';
  const resolveText = (text: string) => (text ?? '').replaceAll('{tenantName}', storeName);
  const gridClass =
    visible.length <= 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : visible.length === 3
        ? 'grid-cols-2 sm:grid-cols-3'
        : 'grid-cols-2 sm:grid-cols-4';

  return (
    <div className={`grid gap-3 ${gridClass}`}>
      {visible.map((item, index) => {
        const Icon = TRUST_ICONS[item.icon] ?? Leaf;
        return (
          <div
            key={`${item.label}-${index}`}
            className="flex flex-col items-center gap-2 rounded-xl border border-white/10 bg-[#082017] p-3 text-center"
          >
            <Icon size={20} className="text-[#97c93e]" />
            <p className="text-xs font-medium text-white">{resolveText(item.label)}</p>
            <p className="text-[11px] text-[#94a3b8]">{resolveText(item.sub)}</p>
          </div>
        );
      })}
    </div>
  );
}
