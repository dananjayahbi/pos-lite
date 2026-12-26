import 'server-only';

import sharp from 'sharp';

/** Upper bound for an uploaded Store Profile logo; keeps print rendering bounded. */
const MAX_INPUT_PIXELS = 24_000_000;

/**
 * Trim the empty canvas around an uploaded logo before placing it on a
 * waybill. Store logos are commonly exported on a large square canvas (the
 * default Ruhunu Wedagedara artwork is 1000×1000 with the mark in the centre);
 * using that raw canvas in the sticker header makes the mark print tiny.
 *
 * The trimmed artwork is normalised to a compact PNG. Transparent logos keep
 * their alpha channel; opaque logos stay opaque and are blended by the label.
 */
export async function prepareWaybillLogo(input: Buffer): Promise<Buffer> {
  const source = () => sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).rotate();
  const fit = (instance: sharp.Sharp) =>
    instance
      .resize({ width: 512, height: 256, fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer();

  try {
    const trimmed = await source().trim({ threshold: 20 }).png().toBuffer();
    const metadata = await sharp(trimmed, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
    const fitted = await fit(sharp(trimmed, { limitInputPixels: MAX_INPUT_PIXELS }));
    if (metadata.hasAlpha) return fitted;

    // JPEG logos have an almost-white paper background (#f8f8f8). Clamp those
    // neutral highlights to pure white so the label's multiply blend leaves no
    // faint grey rectangle behind the artwork.
    const { data, info } = await sharp(fitted)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    for (let i = 0; i < data.length; i += 3) {
      const red = data[i];
      const green = data[i + 1];
      const blue = data[i + 2];
      if (
        red !== undefined &&
        green !== undefined &&
        blue !== undefined &&
        red >= 245 &&
        green >= 245 &&
        blue >= 245
      ) {
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
      }
    }
    return await sharp(data, {
      raw: { width: info.width, height: info.height, channels: 3 },
      limitInputPixels: MAX_INPUT_PIXELS,
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
  } catch {
    // A logo whose background is not uniform (or an already tight image whose
    // trim would remove everything) still needs to print. Fit the whole image.
    return fit(source());
  }
}
