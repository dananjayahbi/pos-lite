import { describe, expect, it } from 'vitest';

import { splitPrintPageRules } from '@/lib/print-overlay-core';

describe('splitPrintPageRules', () => {
  it('lifts @page out of print styles so Chrome applies paper size and margins', () => {
    const result = splitPrintPageRules(`
      @page { size: 60mm 40mm; margin: 0; }
      .barcode-thermal-label { width: 60mm; }
    `);

    expect(result.pageRules).toBe('@page { size: 60mm 40mm; margin: 0; }');
    expect(result.mediaRules).toContain('.barcode-thermal-label');
    expect(result.mediaRules).not.toContain('@page');
  });

  it('handles no print styles', () => {
    expect(splitPrintPageRules(undefined)).toEqual({ pageRules: '', mediaRules: '' });
  });
});
