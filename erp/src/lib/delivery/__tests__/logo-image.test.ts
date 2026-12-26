import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { prepareWaybillLogo } from '@/lib/delivery/logo-image';

async function labelledSquare(): Promise<Buffer> {
  // An oval mark leaves the near-white paper visible in the corners of its
  // trimmed bounding box, just like a real logo exported with padding.
  const mark = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><ellipse cx="200" cy="250" rx="200" ry="250" fill="#1b7f4b"/></svg>',
  );
  return sharp({ create: { width: 1000, height: 1000, channels: 3, background: '#f8f8f8' } })
    .composite([{ input: mark, left: 300, top: 250 }])
    .jpeg({ quality: 95 })
    .toBuffer();
}

describe('prepareWaybillLogo', () => {
  it('trims a large blank canvas to the printed mark and fits it compactly', async () => {
    const output = await prepareWaybillLogo(await labelledSquare());
    const metadata = await sharp(output).metadata();
    expect(metadata.format).toBe('png');
    expect(metadata.height).toBe(256);
    expect(metadata.width).toBeGreaterThanOrEqual(204);
    expect(metadata.width).toBeLessThanOrEqual(206);
  });

  it('clamps the near-white JPEG-style paper to pure white for clean blending', async () => {
    const output = await prepareWaybillLogo(await labelledSquare());
    const { data, info } = await sharp(output).raw().toBuffer({ resolveWithObject: true });
    // The trimmed canvas corner is the source logo's #f8f8f8 background.
    expect([data[0], data[1], data[2]]).toEqual([255, 255, 255]);
    // The coloured mark itself is preserved.
    const middle =
      (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels;
    expect((data[middle + 1] ?? 0) > (data[middle] ?? 0)).toBe(true);
    expect((data[middle + 2] ?? 0) > (data[middle] ?? 0)).toBe(true);
  });

  it('still returns a bounded PNG when the source has no background to trim', async () => {
    const solid = await sharp({
      create: { width: 1000, height: 1000, channels: 3, background: '#1b7f4b' },
    })
      .png()
      .toBuffer();
    const output = await prepareWaybillLogo(solid);
    const metadata = await sharp(output).metadata();
    expect(metadata.format).toBe('png');
    expect(metadata.width).toBeLessThanOrEqual(512);
    expect(metadata.height).toBeLessThanOrEqual(256);
    expect(metadata.width).toBeGreaterThan(0);
  });
});
