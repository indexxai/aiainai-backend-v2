import { Binary } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { assetPath, assetsText, bytesOf, isAssetPath, sniffImage } from './apps.assets.js';

describe('uploaded pictures', () => {
  it('knows a picture by its first bytes, not its name', () => {
    expect(sniffImage(Buffer.from('89504e470d0a1a0a0000', 'hex'))).toBe('image/png');
    expect(sniffImage(Buffer.from('ffd8ffe000104a464946', 'hex'))).toBe('image/jpeg');
    expect(sniffImage(Buffer.from('52494646000000005745425056503820', 'hex'))).toBe('image/webp');
    expect(sniffImage(Buffer.from('GIF89a'))).toBe('image/gif');
    expect(sniffImage(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
  });

  it('gives each upload its own tidy path under images/', () => {
    const p = assetPath('My Shop Front!.JPEG', 'image/jpeg');
    expect(p).toMatch(/^images\/my-shop-front-[a-f0-9]{4}\.jpg$/);
    expect(isAssetPath(p)).toBe(true);
    expect(assetPath('...', 'image/png')).toMatch(/^images\/image-[a-f0-9]{4}\.png$/);
    expect(isAssetPath('images/../index.html')).toBe(false);
  });

  it('lists the pictures for the builder and says which came with this request', () => {
    const pics = [
      {
        path: 'images/logo-aa11.png',
        name: 'logo.png',
        type: 'image/png' as const,
        size: 9,
        width: 200,
        height: 80,
      },
      {
        path: 'images/shop-bb22.webp',
        name: 'shop.jpg',
        type: 'image/webp' as const,
        size: 9,
        width: 0,
        height: 0,
      },
    ];
    const t = assetsText(pics, ['images/shop-bb22.webp']);
    expect(t).toContain('- images/logo-aa11.png: "logo.png", 200×80');
    expect(t).toContain('- images/shop-bb22.webp: "shop.jpg"\n');
    expect(t).toContain('Attached to this request (shown below): images/shop-bb22.webp. Use it');
    expect(assetsText([], [])).toBe('');
  });

  it('reads stored bytes from a Buffer, a database Binary, or a JSON copy', () => {
    const b = Buffer.from([1, 2, 3]);
    expect(bytesOf(b)).toEqual(b);
    expect(bytesOf(new Binary(b))).toEqual(b);
    expect(bytesOf(JSON.parse(JSON.stringify(b)))).toEqual(b);
  });
});
