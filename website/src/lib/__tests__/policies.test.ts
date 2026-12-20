import { describe, expect, it } from 'vitest';
import {
  POLICY_PATHS,
  buildPrivacyPolicy,
  buildRefundPolicy,
  buildTermsAndConditions,
  type PolicyContext,
  type PolicyDocument,
} from '@/lib/policies';

const context: PolicyContext = {
  siteName: 'Ruhunuwedagedara',
  email: 'care@ruhunuwedagedara.lk',
  phone: '+94 11 234 5678',
  address: '42 Horton Place, Colombo 07, Sri Lanka',
  websiteUrl: 'https://ruhunuwedagedara.lk',
};

function textOf(document: PolicyDocument): string {
  return [
    document.title,
    document.subtitle,
    ...document.intro,
    ...document.sections.flatMap((section) => [
      section.title,
      ...section.blocks.flatMap((block) => (block.type === 'ul' ? block.items : [block.text])),
    ]),
    document.contact.text,
    document.contact.email,
    document.contact.phone,
    document.contact.address,
  ].join('\n');
}

describe('policy documents', () => {
  const documents = [
    buildPrivacyPolicy(context),
    buildRefundPolicy(context),
    buildTermsAndConditions(context),
  ];

  it('builds all three PayHere-required documents with unique anchors', () => {
    expect(documents).toHaveLength(3);
    for (const document of documents) {
      expect(document.sections.length).toBeGreaterThanOrEqual(10);
      const ids = document.sections.map((section) => section.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) {
        expect(id).toMatch(/^[a-z0-9-]+$/);
      }
    }
  });

  it('injects the tenant name and contact details everywhere', () => {
    for (const document of documents) {
      const text = textOf(document);
      expect(text).toContain(context.siteName);
      expect(text).toContain(context.email);
      expect(text).toContain(context.phone);
      expect(text).toContain(context.address);
    }
  });

  it('contains no unresolved template placeholders', () => {
    for (const document of documents) {
      const text = textOf(document);
      expect(text).not.toMatch(/\[(your|site|website|x)\b/i);
      expect(text).not.toContain('[X]');
    }
  });

  it('names the payment gateway and payment methods in privacy and terms', () => {
    const privacy = textOf(buildPrivacyPolicy(context));
    const terms = textOf(buildTermsAndConditions(context));

    for (const text of [privacy, terms]) {
      expect(text).toContain('PayHere');
      expect(text).toContain('Visa');
      expect(text).toContain('Mastercard');
    }
    expect(privacy).toContain('Personal Data Protection Act');
  });

  it('states concrete refund windows and payment reversal paths', () => {
    const refund = buildRefundPolicy(context);
    const text = textOf(refund);

    expect(text).toContain('7 calendar days');
    expect(text).toContain('original payment method');
    expect(text).toContain('Non-Returnable Items');
    expect(text).toContain('7 to 14 business days');
  });

  it('includes the Ayurvedic health disclaimer and Sri Lankan governing law', () => {
    const terms = textOf(buildTermsAndConditions(context));

    expect(terms).toContain('not medicines');
    expect(terms).toContain('consult a qualified doctor');
    expect(terms).toContain('laws of Sri Lanka');
    expect(terms).toContain('courts of Colombo');
  });

  it('exposes stable root paths for the footer links', () => {
    expect(POLICY_PATHS).toEqual({
      privacy: '/privacy-policy',
      refund: '/refund-policy',
      terms: '/terms-and-conditions',
    });
  });
});
