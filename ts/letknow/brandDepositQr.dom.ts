// SPDX-License-Identifier: AGPL-3.0-only
import jsQR from 'jsqr';

async function loadImage(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

export async function brandDepositQr(src: string): Promise<string> {
  const [original, bird] = await Promise.all([
    loadImage(src),
    loadImage('images/letknow/letknow_bird.svg'),
  ]);
  const size = 416;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return src;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, size, size);
  const scale = size / Math.max(original.naturalWidth, original.naturalHeight);
  const width = original.naturalWidth * scale;
  const height = original.naturalHeight * scale;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(
    original,
    (size - width) / 2,
    (size - height) / 2,
    width,
    height
  );
  const pixels = ctx.getImageData(0, 0, size, size);
  const decode = (data: ImageData) =>
    jsQR(data.data, size, size, { inversionAttempts: 'dontInvert' })
      ?.binaryData;
  const payload = decode(pixels);
  if (!payload) return src;
  for (const fraction of [0.16, 0.12]) {
    ctx.putImageData(pixels, 0, 0);
    const center = size / 2;
    const radius = center * fraction;
    for (const [r, color] of [
      [radius, 'white'],
      [radius * 0.88, '#662985'],
    ] as const) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(center, center, r, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.drawImage(
      bird,
      center - radius,
      center - radius,
      radius * 2,
      radius * 2
    );
    const marked = decode(ctx.getImageData(0, 0, size, size));
    if (
      marked?.length === payload.length &&
      marked.every((b, i) => b === payload[i])
    ) {
      return canvas.toDataURL('image/png');
    }
  }
  return src;
}
