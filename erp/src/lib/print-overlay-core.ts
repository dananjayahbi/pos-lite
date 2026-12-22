export interface SplitPrintStyles {
  /** Top-level `@page` rules; browsers ignore these when nested in `@media print`. */
  pageRules: string;
  /** Remaining print rules that belong inside the `@media print` block. */
  mediaRules: string;
}

/**
 * Lift `@page` rules out of caller-supplied print CSS. Chrome ignores
 * `@page { size; margin }` when it is nested inside `@media print`, which left
 * barcode labels printing on the browser's default paper size with headers and
 * footers instead of one sticker per page.
 */
export function splitPrintPageRules(css: string | undefined): SplitPrintStyles {
  if (!css) return { pageRules: '', mediaRules: '' };

  const pageRules: string[] = [];
  const mediaRules = css.replace(/@page\b[^{]*\{[^}]*\}/g, (match) => {
    pageRules.push(match.trim());
    return '';
  });

  return {
    pageRules: pageRules.join('\n'),
    mediaRules: mediaRules.trim(),
  };
}
