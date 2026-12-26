'use client';

import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { ReactNode } from 'react';
import { splitPrintPageRules } from '@/lib/print-overlay-core';

const PRINT_ROOT_CLASS = 'shipping-label-print-root';

/** Class applied to the print overlay root; exported for page-specific CSS. */
export const PRINT_OVERLAY_CLASS = PRINT_ROOT_CLASS;

export interface PrintOverlayOptions {
  /** Extra CSS appended to the `@media print` block (page size, sheet grid…). */
  printStyles?: string;
}

/**
 * Renders arbitrary printable content into a full-screen overlay and triggers
 * the browser print dialog. Only the overlay content is printed; the rest of the
 * app is hidden via injected `@media print` CSS. Background colors and images are
 * forced to print regardless of the browser's "Background graphics" setting.
 *
 * Shared by the shipping label and the order/shipping invoice so all printable
 * documents use the same overlay + print pipeline.
 *
 * Shared by the shipping label and the order/shipping invoice so all printable
 * documents use the same overlay + print pipeline.
 */
export function renderPrintOverlay(content: ReactNode, options: PrintOverlayOptions = {}): void {
  const overlay = document.createElement('div');
  overlay.className = PRINT_ROOT_CLASS;
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '9999',
    background: '#ffffff',
    overflow: 'auto',
    padding: '16px',
  });
  document.body.appendChild(overlay);

  const root: Root = createRoot(overlay);
  // flushSync commits the content BEFORE the print dialog opens, otherwise the
  // browser may snapshot an empty overlay (createRoot.render is async).
  flushSync(() => {
    root.render(content);
  });

  const { pageRules, mediaRules } = splitPrintPageRules(options.printStyles);
  const style = document.createElement('style');
  style.textContent = `${pageRules}
  @media print {
    body > *:not(.${PRINT_ROOT_CLASS}) { display: none !important; }
    .${PRINT_ROOT_CLASS} { display: block !important; position: static !important; overflow: visible !important; padding: 8px !important; }
    ${mediaRules}
  }
  /* Force background colors and images to print regardless of the browser's
     "Background graphics" print setting. */
  * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }`;
  document.head.appendChild(style);

  let fallback: number | undefined;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    root.unmount();
    overlay.remove();
    style.remove();
    window.removeEventListener('afterprint', cleanup);
    if (fallback !== undefined) window.clearTimeout(fallback);
  };
  window.addEventListener('afterprint', cleanup);

  // Wait for images (e.g. the logo) to finish loading so they appear in the
  // print snapshot, then trigger the dialog. A remote Store Profile logo can
  // take a few seconds on first load, so the safety cleanup must only start
  // after the dialog was triggered - never while the logo is still loading.
  const images = Array.from(overlay.querySelectorAll('img'));
  const imagePromises = images.map(
    (img) =>
      new Promise<void>((resolve) => {
        if (img.complete) return resolve();
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(imageWait);
          resolve();
        };
        const imageWait = window.setTimeout(finish, 15_000);
        img.addEventListener('load', finish, { once: true });
        img.addEventListener('error', finish, { once: true });
      }),
  );

  Promise.all(imagePromises).then(() => {
    if (cleaned) return;
    window.print();
    // Browsers normally fire `afterprint`; this fallback covers environments
    // where it does not. It starts only once the blocking print call returns.
    if (!cleaned) fallback = window.setTimeout(cleanup, 5_000);
  });
}
