/**
 * Legal policy documents for the storefront.
 *
 * PayHere (the payment gateway used by the storefront) requires the following
 * policy pages to be published before a merchant account can be activated:
 *
 *   1. Refund Policy
 *   2. Privacy Policy
 *   3. Terms & Conditions
 *
 * The content below is written for an Ayurvedic wellness retailer operating in
 * Sri Lanka. It is intentionally generic enough to be reused by every tenant,
 * while business-specific details (name, contact, address) are injected from
 * the tenant's website configuration at render time.
 *
 * This module is framework-agnostic: it only builds plain data structures so a
 * single component can render any of the three documents.
 */

export type PolicyKind = 'privacy' | 'refund' | 'terms';

/** Business details injected into every policy document. */
export interface PolicyContext {
  siteName: string;
  email: string;
  phone: string;
  address: string;
  websiteUrl: string;
}

export type PolicyBlock =
  { type: 'p'; text: string } | { type: 'h3'; text: string } | { type: 'ul'; items: string[] };

export interface PolicySection {
  /** URL-safe anchor id, e.g. `information-we-collect`. */
  id: string;
  title: string;
  blocks: PolicyBlock[];
}

export interface PolicyContact {
  title: string;
  text: string;
  email: string;
  phone: string;
  address: string;
}

export interface PolicyDocument {
  kind: PolicyKind;
  title: string;
  subtitle: string;
  lastUpdated: string;
  intro: string[];
  sections: PolicySection[];
  contact: PolicyContact;
}

/** Date shown as "Last updated" on all three documents. */
export const POLICY_LAST_UPDATED = '12 December 2026';

/** Human-readable labels for the policy routes. */
export const POLICY_LABELS: Record<PolicyKind, string> = {
  privacy: 'Privacy Policy',
  refund: 'Refund Policy',
  terms: 'Terms & Conditions',
};

const ANCHOR = {
  privacy: 'privacy-policy',
  refund: 'refund-policy',
  terms: 'terms-and-conditions',
} as const;

export const POLICY_PATHS: Record<PolicyKind, string> = {
  privacy: `/${ANCHOR.privacy}`,
  refund: `/${ANCHOR.refund}`,
  terms: `/${ANCHOR.terms}`,
};

function contactBlock(ctx: PolicyContext): PolicyContact {
  return {
    title: 'Contact Us',
    text: `If you have any questions about this policy, your order, or your personal information, please contact ${ctx.siteName} using the details below. We aim to respond within 3 business days.`,
    email: ctx.email,
    phone: ctx.phone,
    address: ctx.address,
  };
}

function introCompany(ctx: PolicyContext): string {
  return `${ctx.siteName} is a Sri Lankan Ayurvedic wellness store offering herbal remedies, oils, supplements and traditional wellness products through our website at ${ctx.websiteUrl}.`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Privacy Policy
// ─────────────────────────────────────────────────────────────────────────────

export function buildPrivacyPolicy(ctx: PolicyContext): PolicyDocument {
  return {
    kind: 'privacy',
    title: 'Privacy Policy',
    subtitle: `How ${ctx.siteName} collects, uses and protects your personal information.`,
    lastUpdated: POLICY_LAST_UPDATED,
    intro: [
      `${ctx.siteName} ("we", "us", "our") respects your privacy and is committed to protecting the personal information you share with us. This Privacy Policy explains what we collect, why we collect it, how we use and protect it, and the choices and rights available to you.`,
      `This policy applies when you visit ${ctx.websiteUrl}, create an account, place an order, contact our customer care team, or book an appointment with us. By using our website, you agree to the practices described in this policy. If you do not agree, please do not use our website or services.`,
    ],
    sections: [
      {
        id: 'who-we-are',
        title: '1. Who We Are',
        blocks: [
          { type: 'p', text: introCompany(ctx) },
          {
            type: 'p',
            text: `For the purposes of applicable data protection law, including the Personal Data Protection Act No. 9 of 2022 of Sri Lanka, ${ctx.siteName} is the controller of the personal data described in this policy.`,
          },
          { type: 'p', text: `Registered business address: ${ctx.address}.` },
        ],
      },
      {
        id: 'information-we-collect',
        title: '2. Information We Collect',
        blocks: [
          { type: 'h3', text: 'Information you provide to us' },
          {
            type: 'ul',
            items: [
              'Identity and contact details such as your name, email address, phone number and delivery address.',
              'Order information such as the products you purchase, order value, delivery preferences and order notes.',
              'Account information such as your username and password if you choose to create an account.',
              'Appointment information such as your name, phone number, preferred date and time, and any health information you voluntarily share when booking a consultation.',
              'Communications you send us, including emails, messages, reviews, enquiries and complaints.',
            ],
          },
          { type: 'h3', text: 'Information collected automatically' },
          {
            type: 'ul',
            items: [
              'Technical information such as your IP address, browser type and version, device type, operating system and screen size.',
              'Usage information such as the pages you visit, the links you click, the products you view and the time and date of your visit.',
              'Approximate location derived from your IP address, used to help us understand our audience and prevent fraud.',
              'Cookie and similar tracking data as described in the Cookies section below.',
            ],
          },
          { type: 'h3', text: 'Payment information' },
          {
            type: 'p',
            text: 'Card and online payment transactions are processed by our payment service provider, PayHere (PayHere (Pvt) Ltd). PayHere supports payments made with Visa, Mastercard, American Express and other methods made available at checkout. We do not receive or store your full card number, CVV or banking credentials. We may receive limited transaction information such as the payment reference, amount, status, card brand and the last four digits of the card, which we use to confirm and reconcile your order.',
          },
        ],
      },
      {
        id: 'how-we-use-information',
        title: '3. How We Use Your Information',
        blocks: [
          { type: 'p', text: 'We use personal information for the following purposes:' },
          {
            type: 'ul',
            items: [
              'To process, pack, ship and deliver your orders, and to keep you informed about their status.',
              'To process payments, issue refunds and prevent payment fraud.',
              'To provide customer support and respond to your enquiries, requests and complaints.',
              'To manage appointments, consultations and related communications.',
              'To operate, maintain and improve our website, products and services.',
              'To personalise your shopping experience and, where permitted, recommend products that may interest you.',
              'To send service messages such as order confirmations, delivery updates and important policy changes.',
              'To send marketing communications where you have opted in, which you can unsubscribe from at any time.',
              'To comply with legal, tax, accounting and regulatory obligations.',
              'To detect, investigate and prevent fraud, abuse, security incidents and other illegal activity.',
            ],
          },
        ],
      },
      {
        id: 'legal-basis',
        title: '4. Legal Basis for Processing',
        blocks: [
          {
            type: 'p',
            text: 'We process personal data only where we have a lawful basis to do so. Depending on the circumstances, that basis may be:',
          },
          {
            type: 'ul',
            items: [
              'Your consent, for example when you opt in to marketing or voluntarily share health information for an appointment.',
              'Performance of a contract, for example processing and delivering an order you placed with us.',
              'Compliance with a legal obligation, for example retaining transaction records for tax and accounting purposes.',
              'Our legitimate interests, for example securing our website, preventing fraud and improving our services, where those interests are not overridden by your rights.',
            ],
          },
        ],
      },
      {
        id: 'sharing-information',
        title: '5. Sharing Your Information',
        blocks: [
          {
            type: 'p',
            text: 'We do not sell or rent your personal information. We share it only where necessary, and only with parties who are required to handle it securely and confidentially:',
          },
          {
            type: 'ul',
            items: [
              'Payment providers, including PayHere, to process card and online payments and issue refunds.',
              'Delivery and courier partners, to deliver your orders and provide tracking updates.',
              'Website hosting, cloud infrastructure and IT support providers who operate our systems on our behalf.',
              'Analytics and communication service providers who help us understand website usage and send transactional or marketing messages.',
              'Professional advisers such as accountants, auditors and lawyers, where required.',
              'Government authorities, regulators, courts or law enforcement, where required by law or to protect our rights, property or safety.',
              'A buyer or successor in the event of a merger, acquisition, restructuring or sale of all or part of our business.',
            ],
          },
        ],
      },
      {
        id: 'international-transfers',
        title: '6. International Transfers',
        blocks: [
          {
            type: 'p',
            text: 'Some of our service providers may store or process personal data outside Sri Lanka. Where this happens, we take reasonable steps to ensure the information receives an adequate level of protection, including through contractual safeguards and by selecting providers with appropriate security practices.',
          },
        ],
      },
      {
        id: 'retention',
        title: '7. How Long We Keep Your Information',
        blocks: [
          {
            type: 'p',
            text: 'We keep personal information only for as long as necessary for the purposes described in this policy. Order, payment and tax records are generally retained for up to seven years to meet accounting and legal requirements. Marketing data is kept until you unsubscribe or ask us to delete it. When information is no longer needed, we securely delete or anonymise it.',
          },
        ],
      },
      {
        id: 'security',
        title: '8. Data Security',
        blocks: [
          {
            type: 'p',
            text: 'We use reasonable technical and organisational measures to protect personal information against unauthorised access, alteration, disclosure or destruction. These measures include encrypted connections (HTTPS), access controls, and the use of PCI-DSS compliant payment processing through PayHere.',
          },
          {
            type: 'p',
            text: 'Please note that no method of transmission over the internet or method of electronic storage is completely secure. While we work hard to protect your information, we cannot guarantee absolute security.',
          },
        ],
      },
      {
        id: 'cookies',
        title: '9. Cookies and Similar Technologies',
        blocks: [
          {
            type: 'p',
            text: 'We use cookies and similar technologies to keep your cart working, remember your preferences, understand how our website is used, and measure the effectiveness of our marketing. Cookies are small text files stored on your device.',
          },
          {
            type: 'p',
            text: 'You can disable or delete cookies through your browser settings. If you disable essential cookies, some parts of the website, such as the shopping cart and checkout, may not work properly.',
          },
        ],
      },
      {
        id: 'your-rights',
        title: '10. Your Rights',
        blocks: [
          {
            type: 'p',
            text: 'Subject to applicable law, including the Personal Data Protection Act No. 9 of 2022, you may have the right to:',
          },
          {
            type: 'ul',
            items: [
              'Access the personal information we hold about you.',
              'Request correction of inaccurate or incomplete information.',
              'Request deletion of your information where there is no lawful reason for us to keep it.',
              'Withdraw consent you previously gave, such as marketing consent.',
              'Object to or request restriction of certain processing.',
              'Request a copy of information you provided to us in a structured format.',
              'Lodge a complaint with the Data Protection Authority of Sri Lanka.',
            ],
          },
          {
            type: 'p',
            text: 'To exercise any of these rights, please contact us using the details at the end of this policy. We may need to verify your identity before responding. We will respond within a reasonable period and in any event within the time required by law.',
          },
        ],
      },
      {
        id: 'children',
        title: "11. Children's Privacy",
        blocks: [
          {
            type: 'p',
            text: 'Our website and products are intended for adults. We do not knowingly collect personal information from children under 18. If you believe a child has provided us with personal information, please contact us and we will take reasonable steps to delete it.',
          },
        ],
      },
      {
        id: 'third-party-links',
        title: '12. Third-Party Links and Services',
        blocks: [
          {
            type: 'p',
            text: 'Our website may contain links to third-party websites or use third-party services, such as PayHere. We are not responsible for the privacy practices of those third parties. We encourage you to read their privacy policies before providing personal information.',
          },
        ],
      },
      {
        id: 'changes',
        title: '13. Changes to This Policy',
        blocks: [
          {
            type: 'p',
            text: 'We may update this Privacy Policy from time to time to reflect changes in our practices or the law. The revised policy will be posted on this page with a new "last updated" date. We encourage you to review it periodically.',
          },
        ],
      },
    ],
    contact: contactBlock(ctx),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Refund Policy
// ─────────────────────────────────────────────────────────────────────────────

export function buildRefundPolicy(ctx: PolicyContext): PolicyDocument {
  return {
    kind: 'refund',
    title: 'Refund & Returns Policy',
    subtitle: 'Fair, transparent returns and refunds for every order.',
    lastUpdated: POLICY_LAST_UPDATED,
    intro: [
      `Thank you for shopping with ${ctx.siteName}. We want you to be completely satisfied with your purchase. If something is not right, this policy explains how to cancel an order, return a product, request a refund or arrange an exchange.`,
      `This policy applies to products purchased through ${ctx.websiteUrl}. It should be read together with our Terms & Conditions. Nothing in this policy limits any right you have under the consumer protection laws of Sri Lanka.`,
    ],
    sections: [
      {
        id: 'cancellations',
        title: '1. Order Cancellations',
        blocks: [
          {
            type: 'p',
            text: 'You may cancel an order before it is dispatched for a full refund. Please contact us as soon as possible after placing the order, ideally within 24 hours, and quote your order number.',
          },
          {
            type: 'p',
            text: 'If your order has already been handed to the courier, it will be treated as a return under the process below. If you refuse delivery without first contacting us, the original delivery charge may be deducted from your refund.',
          },
        ],
      },
      {
        id: 'returns-eligibility',
        title: '2. Return Eligibility',
        blocks: [
          {
            type: 'p',
            text: 'We accept returns within 7 calendar days of delivery, provided that:',
          },
          {
            type: 'ul',
            items: [
              'The item is unused, unopened and in the same condition in which you received it.',
              'All seals, labels, packaging, bottles, jars and any promotional items are intact.',
              'You provide proof of purchase, such as your order number, confirmation email or receipt.',
              'The item is not one of the non-returnable products listed below.',
            ],
          },
          {
            type: 'p',
            text: 'For health, hygiene and safety reasons, opened or used herbal products, oils, supplements and other consumables cannot normally be returned once the seal is broken.',
          },
        ],
      },
      {
        id: 'how-to-return',
        title: '3. How to Start a Return',
        blocks: [
          {
            type: 'p',
            text: 'To start a return, contact our customer care team by email or phone using the details at the end of this policy and include:',
          },
          {
            type: 'ul',
            items: [
              'Your order number and the name used for the order.',
              'The item or items you wish to return and the reason for the return.',
              'Photographs showing the item, its packaging and, for damaged or defective items, the damage.',
            ],
          },
          {
            type: 'p',
            text: 'Please do not send items back before contacting us. We will assess your request and, if it is approved, issue a return authorisation and instructions for returning the item.',
          },
        ],
      },
      {
        id: 'refunds',
        title: '4. Refunds',
        blocks: [
          {
            type: 'p',
            text: 'Once we receive your return and inspect it, we will notify you whether your refund has been approved. If approved, we will initiate a refund to your original payment method.',
          },
          {
            type: 'ul',
            items: [
              'Refunds for card payments are processed through PayHere to the card used for the purchase. They typically appear within 7 to 14 business days, although your bank or card issuer may take additional time.',
              'Refunds for cash-on-delivery orders are made by bank transfer to an account in the name of the customer. We may request the bank details needed to make the transfer.',
              'Unless the return is due to our error, the original delivery charge is not refundable and will be deducted from the refund amount.',
            ],
          },
        ],
      },
      {
        id: 'exchanges',
        title: '5. Exchanges',
        blocks: [
          {
            type: 'p',
            text: 'If you would like to exchange an item for a different product or variant, please contact us within 7 calendar days of delivery. Exchanges are subject to product availability and the eligibility conditions above. If the replacement item costs more, the difference must be paid; if it costs less, the difference will be refunded. Additional delivery charges may apply.',
          },
        ],
      },
      {
        id: 'damaged-defective',
        title: '6. Damaged, Defective or Incorrect Items',
        blocks: [
          {
            type: 'p',
            text: 'If your order arrives damaged, defective, expired or different from what you ordered, please notify us within 48 hours of delivery and include clear photographs or a short video. Do not discard the item or its packaging until we advise you to.',
          },
          {
            type: 'p',
            text: 'If the issue is confirmed to be our fault, we will arrange a replacement or a full refund, including any delivery charge, and we will cover the cost of returning the item. If a replacement is unavailable, you may choose a full refund.',
          },
        ],
      },
      {
        id: 'non-returnable',
        title: '7. Non-Returnable Items',
        blocks: [
          { type: 'p', text: 'The following items cannot be returned or refunded:' },
          {
            type: 'ul',
            items: [
              'Opened, used or consumed herbal products, oils, supplements and other perishable goods.',
              'Products with broken seals or missing protective packaging where required for health and safety reasons.',
              'Personalised, custom-prepared or custom-compounded products.',
              'Gift cards and vouchers.',
              'Items marked as final sale or clearance at the time of purchase.',
              'Products that have been damaged after delivery due to misuse, improper storage or accidental damage.',
            ],
          },
        ],
      },
      {
        id: 'return-shipping',
        title: '8. Return Shipping',
        blocks: [
          {
            type: 'p',
            text: 'Unless the return is due to our error, you are responsible for the cost of shipping the item back to us. We recommend using a tracked delivery service, as we cannot process a refund for items lost or damaged in transit on their way back to us. If the return is due to our error, we will provide instructions and cover the return cost.',
          },
        ],
      },
      {
        id: 'processing-time',
        title: '9. Processing Time',
        blocks: [
          {
            type: 'p',
            text: 'We aim to inspect returned items and notify you of the outcome within 3 to 5 business days of receiving them. Approved refunds are normally initiated within 7 business days. The time it then takes for the money to appear in your account depends on your bank, card issuer or payment provider.',
          },
        ],
      },
      {
        id: 'not-received',
        title: '10. Orders Not Received or Delivered Late',
        blocks: [
          {
            type: 'p',
            text: 'If your order has not arrived within the estimated delivery window, please contact us so that we can investigate with our courier partner. If the parcel is confirmed lost in transit, we will arrange a replacement or a full refund at no additional cost to you.',
          },
        ],
      },
    ],
    contact: contactBlock(ctx),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Terms & Conditions
// ─────────────────────────────────────────────────────────────────────────────

export function buildTermsAndConditions(ctx: PolicyContext): PolicyDocument {
  return {
    kind: 'terms',
    title: 'Terms & Conditions',
    subtitle: `The rules that apply when you use ${ctx.siteName} and place an order.`,
    lastUpdated: POLICY_LAST_UPDATED,
    intro: [
      `Welcome to ${ctx.siteName}. These Terms & Conditions ("Terms") govern your access to and use of ${ctx.websiteUrl}, and the purchase and sale of products through our website.`,
      `By accessing the website or placing an order, you agree to be bound by these Terms. If you do not agree with any part of these Terms, please do not use the website or place an order.`,
    ],
    sections: [
      {
        id: 'about-us',
        title: '1. About Us',
        blocks: [
          { type: 'p', text: introCompany(ctx) },
          {
            type: 'p',
            text: `You can contact us using the details provided at the end of these Terms. Our registered business address is ${ctx.address}.`,
          },
        ],
      },
      {
        id: 'eligibility',
        title: '2. Eligibility',
        blocks: [
          {
            type: 'p',
            text: 'You must be at least 18 years old, and legally capable of entering into a binding contract, to place an order on this website. If you are under 18, you may only use the website with the involvement and consent of a parent or legal guardian.',
          },
        ],
      },
      {
        id: 'your-account',
        title: '3. Your Account',
        blocks: [
          {
            type: 'p',
            text: 'If you create an account, you are responsible for keeping your login details confidential and for all activity that occurs under your account. You agree to provide accurate, current and complete information and to update it when it changes. Please notify us immediately if you suspect unauthorised use of your account.',
          },
        ],
      },
      {
        id: 'products',
        title: '4. Products and Product Information',
        blocks: [
          {
            type: 'p',
            text: 'We aim to describe our products accurately, including ingredients, usage instructions and benefits. However, product images are for illustration only, and natural herbal products may vary slightly in colour, texture and scent between batches. Such natural variation is not a defect.',
          },
          {
            type: 'p',
            text: 'Product availability is subject to change without notice. We reserve the right to discontinue or limit the sale of any product.',
          },
        ],
      },
      {
        id: 'health-disclaimer',
        title: '5. Health and Wellness Disclaimer',
        blocks: [
          {
            type: 'p',
            text: 'Our products are traditional Ayurvedic wellness products intended to support general health and wellbeing. They are not medicines and are not intended to diagnose, treat, cure or prevent any disease.',
          },
          {
            type: 'p',
            text: 'The information on this website is for general information only and is not a substitute for professional medical advice, diagnosis or treatment. Always consult a qualified doctor or Ayurvedic practitioner before starting any new product, especially if you are pregnant, breastfeeding, taking medication, managing a medical condition, or preparing for surgery.',
          },
          {
            type: 'p',
            text: 'Discontinue use and seek medical advice if you experience an adverse reaction. Keep all products out of the reach of children, follow the usage instructions on the label, and perform a patch test before first use where appropriate. Individual results may vary, and we do not guarantee any particular health outcome.',
          },
        ],
      },
      {
        id: 'orders',
        title: '6. Orders and Order Acceptance',
        blocks: [
          {
            type: 'p',
            text: 'Placing an order on our website is an offer to purchase the selected products. Order confirmation emails and messages acknowledge receipt of your order but do not by themselves constitute acceptance.',
          },
          {
            type: 'p',
            text: 'We reserve the right to refuse or cancel any order for reasons including product unavailability, errors in pricing or product information, suspected fraud, or breach of these Terms. If we cancel an order after payment, we will refund the amount paid.',
          },
        ],
      },
      {
        id: 'pricing-payment',
        title: '7. Pricing and Payment',
        blocks: [
          {
            type: 'p',
            text: 'All prices are displayed in Sri Lankan Rupees (LKR) unless stated otherwise, and include applicable taxes unless clearly indicated. Delivery charges are shown at checkout before you confirm your order.',
          },
          {
            type: 'p',
            text: 'We accept payment through PayHere using the payment methods it makes available, which may include Visa, Mastercard, American Express and other supported methods. Where offered, cash on delivery is also available. We do not store your full card details; card data is handled by PayHere and its acquiring banks.',
          },
          {
            type: 'p',
            text: 'You agree to provide valid and current payment information and authorise us to charge the total order amount, including applicable taxes and delivery fees. If a payment is reversed or subject to a chargeback, we may suspend or cancel the related order and recover the products or their value.',
          },
        ],
      },
      {
        id: 'delivery',
        title: '8. Delivery',
        blocks: [
          {
            type: 'p',
            text: 'We currently deliver within Sri Lanka. Orders are normally dispatched within 1 to 2 business days and delivered within 2 to 5 business days after dispatch. Deliveries to remote areas may take up to 7 business days.',
          },
          {
            type: 'p',
            text: 'Delivery estimates are not guaranteed and may be affected by weather, public holidays, courier delays or events outside our reasonable control. Risk in the products passes to you on delivery. Please inspect your order on arrival and report any damage or discrepancy promptly.',
          },
        ],
      },
      {
        id: 'returns',
        title: '9. Returns, Refunds and Exchanges',
        blocks: [
          {
            type: 'p',
            text: 'Returns, refunds and exchanges are governed by our Refund & Returns Policy, which forms part of these Terms. Please review that policy before placing an order.',
          },
        ],
      },
      {
        id: 'promotions',
        title: '10. Promotions and Discounts',
        blocks: [
          {
            type: 'p',
            text: 'Promotional codes, discounts and offers are subject to their own terms, are valid for the stated period, cannot be combined unless expressly stated, and may be withdrawn at any time. Discounts apply to the product price and do not normally apply to delivery charges.',
          },
        ],
      },
      {
        id: 'intellectual-property',
        title: '11. Intellectual Property',
        blocks: [
          {
            type: 'p',
            text: `All content on this website, including text, product descriptions, images, logos, graphics, designs and software, is owned by ${ctx.siteName} or its licensors and is protected by intellectual property laws. You may not reproduce, distribute, modify, publish or use any content without our prior written permission, except for normal personal, non-commercial use in connection with shopping on this website.`,
          },
        ],
      },
      {
        id: 'acceptable-use',
        title: '12. Acceptable Use',
        blocks: [
          { type: 'p', text: 'You agree not to:' },
          {
            type: 'ul',
            items: [
              'Use the website for any unlawful, fraudulent or unauthorised purpose.',
              "Attempt to gain unauthorised access to the website, its systems or other users' accounts.",
              'Introduce viruses, malware or any other harmful material.',
              'Interfere with the operation of the website or place an unreasonable load on our infrastructure.',
              'Scrape, copy or resell content or product data without our written consent.',
              'Misrepresent your identity or provide false information.',
            ],
          },
        ],
      },
      {
        id: 'third-party',
        title: '13. Third-Party Links and Services',
        blocks: [
          {
            type: 'p',
            text: "Our website may link to third-party websites or rely on third-party services such as PayHere and courier partners. We do not control those third parties and are not responsible for their content, products, services or privacy practices. Your use of a third-party service is subject to that party's own terms and policies.",
          },
        ],
      },
      {
        id: 'warranties',
        title: '14. Disclaimer of Warranties',
        blocks: [
          {
            type: 'p',
            text: 'To the fullest extent permitted by law, the website and its content are provided on an "as is" and "as available" basis. We make no warranties or representations, express or implied, regarding the accuracy, completeness, reliability or suitability of the website or its content. Nothing in these Terms excludes or limits any warranty or right that cannot lawfully be excluded.',
          },
        ],
      },
      {
        id: 'liability',
        title: '15. Limitation of Liability',
        blocks: [
          {
            type: 'p',
            text: 'To the fullest extent permitted by law, we will not be liable for any indirect, incidental, special or consequential loss or damage arising from your use of the website or the purchase or use of our products, including loss of profits, data or goodwill.',
          },
          {
            type: 'p',
            text: 'Our total liability for any claim arising out of an order will not exceed the amount you paid for the products giving rise to the claim. Nothing in these Terms limits liability that cannot be limited by law, including liability for death or personal injury caused by our negligence, or for fraud.',
          },
        ],
      },
      {
        id: 'indemnity',
        title: '16. Indemnity',
        blocks: [
          {
            type: 'p',
            text:
              'You agree to indemnify and hold harmless ' +
              ctx.siteName +
              ', its directors, employees and agents from any claims, losses, liabilities, costs or expenses arising from your breach of these Terms or your misuse of the website or products.',
          },
        ],
      },
      {
        id: 'governing-law',
        title: '17. Governing Law and Disputes',
        blocks: [
          {
            type: 'p',
            text: 'These Terms are governed by the laws of Sri Lanka. Any dispute arising out of or in connection with these Terms or your use of the website will be subject to the exclusive jurisdiction of the courts of Colombo, Sri Lanka, after the parties have attempted in good faith to resolve the matter amicably.',
          },
        ],
      },
      {
        id: 'changes',
        title: '18. Changes to These Terms',
        blocks: [
          {
            type: 'p',
            text: 'We may update or amend these Terms at any time. The current version will always be posted on this page with a "last updated" date. Changes apply to orders placed after the updated Terms are published. We encourage you to review this page periodically.',
          },
        ],
      },
      {
        id: 'general',
        title: '19. General',
        blocks: [
          {
            type: 'p',
            text: 'If any provision of these Terms is found to be invalid or unenforceable, the remaining provisions will continue in full force. Our failure to enforce a right does not waive that right. These Terms, together with our Privacy Policy and Refund & Returns Policy, constitute the entire agreement between you and us regarding the website and your purchases.',
          },
        ],
      },
    ],
    contact: contactBlock(ctx),
  };
}

/** Build the requested policy document with tenant-specific details applied. */
export function buildPolicyDocument(kind: PolicyKind, ctx: PolicyContext): PolicyDocument {
  switch (kind) {
    case 'privacy':
      return buildPrivacyPolicy(ctx);
    case 'refund':
      return buildRefundPolicy(ctx);
    case 'terms':
      return buildTermsAndConditions(ctx);
  }
}
