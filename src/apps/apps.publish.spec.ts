import { describe, expect, it } from 'vitest';
import {
  contentType,
  entryOf,
  firstFree,
  handleBase,
  injectBase,
  resolveFile,
  sameFiles,
  slugBase,
  slugify,
  validSlug,
} from './apps.publish.js';

describe('addresses', () => {
  it('makes plain lowercase words', () => {
    expect(slugify('Sunrise Bakery!')).toBe('sunrise-bakery');
    expect(slugify('Café Ünïcode & Co')).toBe('cafe-unicode-and-co');
    expect(slugify('   ---   ')).toBe('');
    expect(slugify('a'.repeat(80), 40)).toHaveLength(40);
  });
  it('handles come from the name, then the email, and never shadow a website page', () => {
    expect(handleBase('Ayesha Khan', 'a@x.com')).toBe('ayesha-khan');
    expect(handleBase('--', 'sara.ali@x.com')).toBe('sara-ali');
    expect(handleBase('Apps', 'a@x.com')).toBe('apps-1');
    expect(handleBase('', 'a@x.com')).toBe('a-site');
  });
  it('picks the first free name', async () => {
    const taken = new Set(['bakery', 'bakery-2']);
    expect(await firstFree('bakery', async (s) => taken.has(s))).toBe('bakery-3');
    expect(await firstFree('cakes', async (s) => taken.has(s))).toBe('cakes');
  });
  it('checks a chosen project name', () => {
    expect(validSlug('my-bakery')).toBe(true);
    for (const bad of ['a', 'My-Bakery', '-bakery', 'bakery-', 'my--bakery', 'my bakery', 'x'.repeat(41)])
      expect(validSlug(bad)).toBe(false);
    expect(slugBase('???')).toBe('my-site');
  });
});

describe('serving files', () => {
  const files = [
    { path: 'index.html', content: '<html><head><title>x</title></head><body>hi</body></html>' },
    { path: 'about.html', content: '<p>about</p>' },
    { path: 'css/style.css', content: 'body{}' },
  ];
  it('finds the page for an address', () => {
    expect(entryOf(files)).toBe('index.html');
    expect(entryOf([{ path: 'home.html', content: '' }])).toBe('home.html');
    expect(entryOf([{ path: 'a.js', content: '' }])).toBeNull();
    expect(resolveFile(files, '')?.path).toBe('index.html');
    expect(resolveFile(files, '/css/style.css')?.path).toBe('css/style.css');
    expect(resolveFile(files, 'about')?.path).toBe('about.html');
    expect(resolveFile(files, 'nope')).toBeNull();
  });
  it('labels files and never runs unknown ones as a page', () => {
    expect(contentType('a.html')).toContain('text/html');
    expect(contentType('a.js')).toContain('javascript');
    expect(contentType('a.exe')).toContain('text/plain');
    expect(contentType('noext')).toContain('text/plain');
  });
  it('adds the base tag once, right after <head>', () => {
    const out = injectBase(files[0]!.content, 'sam', 'shop');
    expect(out).toContain('<head><base href="/sam/shop/"');
    expect(injectBase(out, 'sam', 'shop')).toBe(out);
    expect(injectBase('<p>x</p>', 'sam', 'shop').startsWith('<base href="/sam/shop/"')).toBe(true);
  });
  it('the injected script is valid JavaScript', () => {
    const script = /<script data-jack-site>([\s\S]*?)<\/script>/.exec(
      injectBase('<head></head>', 'a', 'b'),
    )![1]!;
    expect(() => new Function(script)).not.toThrow();
  });
  it('gives pages storage that carries over to the next page when the sandbox has none', () => {
    const scripts = [
      ...injectBase('<head></head>', 'a', 'b').matchAll(/<script data-jack-site>([\s\S]*?)<\/script>/g),
    ];
    const shim = scripts.find((m) => m[1]!.includes('jkstore:'))![1]!;
    // A sandboxed page: reading localStorage throws. window.name is what the tab keeps.
    const page = (name: string) => {
      const w = { name } as Record<string, unknown> & { name: string };
      Object.defineProperty(w, 'localStorage', {
        configurable: true,
        get() {
          throw new Error('SecurityError');
        },
      });
      new Function('window', 'Proxy', 'Object', 'JSON', shim)(w, Proxy, Object, JSON);
      return w as unknown as { name: string; localStorage: Storage; sessionStorage: Storage };
    };
    const product = page('');
    product.localStorage.setItem('cart', '[{"id":"pro","qty":2}]');
    product.sessionStorage.setItem('step', 'checkout');
    const checkout = page(product.name);
    expect(checkout.localStorage.getItem('cart')).toBe('[{"id":"pro","qty":2}]');
    expect(checkout.sessionStorage.getItem('step')).toBe('checkout');
    expect(checkout.localStorage.length).toBe(1);
    checkout.localStorage.removeItem('cart');
    expect(page(checkout.name).localStorage.getItem('cart')).toBeNull();
    // Real storage that works is left alone.
    const ok = { name: '', localStorage: { getItem: () => null } };
    new Function('window', shim)(ok);
    expect(ok.name).toBe('');
  });
  it('knows when the live copy is behind', () => {
    expect(sameFiles(files, [...files].reverse())).toBe(true);
    expect(sameFiles(files, files.slice(1))).toBe(false);
    expect(sameFiles(files, [{ ...files[0]!, content: 'x' }, ...files.slice(1)])).toBe(false);
  });
});
