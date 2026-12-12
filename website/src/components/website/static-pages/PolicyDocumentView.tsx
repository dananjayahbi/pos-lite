import React from 'react';
import type { PolicyDocument } from '@/lib/policies';

interface PolicyDocumentViewProps {
  document: PolicyDocument;
}

/** Remove the leading "1. " numbering for the sidebar table of contents. */
function anchorLabel(title: string): string {
  return title.replace(/^\d+\.\s*/, '');
}

/**
 * Renders a legal policy document (Privacy, Refund or Terms) inside the shared
 * static-page shell. Layout: a sticky table of contents on desktop and a
 * readable, sectioned article with a contact card at the end.
 */
export function PolicyDocumentView({ document }: PolicyDocumentViewProps) {
  const { lastUpdated, intro, sections, contact } = document;

  return (
    <div className="mx-auto max-w-6xl">
      <div className="grid gap-10 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-14">
        {/* Table of contents */}
        <aside className="hidden lg:block">
          <nav
            aria-label="On this page"
            className="sticky top-28 rounded-2xl border border-white/10 bg-[#082017]/70 p-5 backdrop-blur-sm"
          >
            <p className="mb-3 text-[0.6875rem] font-semibold tracking-[0.16em] text-[#97c93e] uppercase">
              On this page
            </p>
            <ul className="space-y-2.5">
              {sections.map((section) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="block text-sm leading-snug text-[#94a3b8] transition-colors hover:text-[#97c93e]"
                  >
                    {anchorLabel(section.title)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </aside>

        {/* Article */}
        <article className="min-w-0">
          <div className="rounded-3xl border border-white/10 bg-[#082017]/70 p-6 sm:p-8">
            <p className="text-xs font-semibold tracking-[0.14em] text-[#97c93e] uppercase">
              Last updated: {lastUpdated}
            </p>
            <div className="mt-4 space-y-4">
              {intro.map((paragraph, index) => (
                <p key={index} className="text-[0.9375rem] leading-7 font-light text-[#cbd5e1]">
                  {paragraph}
                </p>
              ))}
            </div>
          </div>

          {sections.map((section) => (
            <section key={section.id} id={section.id} className="mt-12 scroll-mt-28">
              <h2
                className="mb-4 text-xl font-bold text-white sm:text-2xl"
                style={{ fontFamily: 'var(--font-serif), serif' }}
              >
                {section.title}
              </h2>

              <div className="space-y-4">
                {section.blocks.map((block, index) => {
                  if (block.type === 'h3') {
                    return (
                      <h3 key={index} className="pt-2 text-base font-semibold text-white">
                        {block.text}
                      </h3>
                    );
                  }

                  if (block.type === 'ul') {
                    return (
                      <ul
                        key={index}
                        className="list-disc space-y-2 pl-5 text-[0.9375rem] leading-7 font-light text-[#cbd5e1] marker:text-[#97c93e]"
                      >
                        {block.items.map((item, itemIndex) => (
                          <li key={itemIndex}>{item}</li>
                        ))}
                      </ul>
                    );
                  }

                  return (
                    <p key={index} className="text-[0.9375rem] leading-7 font-light text-[#cbd5e1]">
                      {block.text}
                    </p>
                  );
                })}
              </div>
            </section>
          ))}

          {/* Contact card */}
          <section className="mt-14 rounded-3xl border border-[#97c93e]/25 bg-[#0d2e22]/70 p-6 sm:p-8">
            <h2
              className="mb-3 text-xl font-bold text-white sm:text-2xl"
              style={{ fontFamily: 'var(--font-serif), serif' }}
            >
              {contact.title}
            </h2>
            <p className="text-[0.9375rem] leading-7 font-light text-[#cbd5e1]">{contact.text}</p>
            <dl className="mt-6 grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-[0.6875rem] font-semibold tracking-[0.14em] text-[#97c93e] uppercase">
                  Email
                </dt>
                <dd className="mt-1 text-sm text-[#e2e8f0]">
                  <a
                    href={`mailto:${contact.email}`}
                    className="transition-colors hover:text-[#97c93e]"
                  >
                    {contact.email}
                  </a>
                </dd>
              </div>
              <div>
                <dt className="text-[0.6875rem] font-semibold tracking-[0.14em] text-[#97c93e] uppercase">
                  Phone
                </dt>
                <dd className="mt-1 text-sm text-[#e2e8f0]">
                  <a
                    href={`tel:${contact.phone.replace(/\s+/g, '')}`}
                    className="transition-colors hover:text-[#97c93e]"
                  >
                    {contact.phone}
                  </a>
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-[0.6875rem] font-semibold tracking-[0.14em] text-[#97c93e] uppercase">
                  Address
                </dt>
                <dd className="mt-1 text-sm text-[#e2e8f0]">{contact.address}</dd>
              </div>
            </dl>
          </section>
        </article>
      </div>
    </div>
  );
}
