import type { AppFile } from './apps.logic.js';

/**
 * Putting an app online: it gets an address like `/<handle>/<project>`. The handle belongs to the
 * person (made from their name the first time they publish) and the project part comes from the
 * app's name. Both are plain lowercase words so the address is easy to read out and type.
 */

/** Words that are already routes on the website, so nobody's handle can shadow them. */
export const RESERVED = new Set([
  'api',
  'apps',
  'app',
  'activity',
  'admin',
  'approvals',
  'assets',
  'browser',
  'captain-jack',
  'chat',
  'connections',
  'dashboard',
  'docs',
  'files',
  'for',
  'help',
  'home',
  'image',
  'images',
  'inbox',
  'jack',
  'landing',
  'login',
  'logout',
  'memory',
  'preview',
  'projects',
  'research',
  'settings',
  's',
  'signin',
  'signup',
  'sites',
  'support',
  'wallet',
  'www',
  'forgot',
  'reset',
  'verify',
  'welcome',
  'healthz',
  'static',
  'public',
  'billing',
  'me',
]);

/** Lowercase letters, digits and single hyphens; accents dropped; at most `max` characters. */
export function slugify(text: string, max = 40): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
}

export const SLUG_RULE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

/** True when `slug` is a usable project name for an address. */
export function validSlug(slug: string): boolean {
  return SLUG_RULE.test(slug) && !slug.includes('--');
}

/** A handle for a person from their name (or the start of their email), e.g. "Ayesha Khan" → "ayesha-khan". */
export function handleBase(name: string, email: string): string {
  const fromName = slugify(name, 30);
  const base = fromName.length >= 3 ? fromName : slugify(email.split('@')[0] ?? '', 30);
  const b = base.length >= 3 ? base : `${base || 'user'}-site`.slice(0, 30);
  return RESERVED.has(b) ? `${b}-1` : b;
}

/** `base`, then `base-2`, `base-3`… the first one `isTaken` doesn't claim. */
export async function firstFree(base: string, isTaken: (s: string) => Promise<boolean>): Promise<string> {
  const stem = base.slice(0, 36);
  if (!(await isTaken(stem))) return stem;
  for (let n = 2; n < 1000; n++) {
    const s = `${stem}-${n}`;
    if (!(await isTaken(s))) return s;
  }
  return `${stem}-${Date.now().toString(36)}`;
}

/** The project part of an address, from the app's name. */
export function slugBase(appName: string): string {
  const s = slugify(appName, 36);
  const b = s.length >= 2 ? s : 'my-site';
  return b.replace(/--+/g, '-');
}

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  webmanifest: 'application/manifest+json; charset=utf-8',
};

/** What a browser should be told this file is. Unknown kinds are plain text, never run as a page. */
export function contentType(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return TYPES[ext] ?? 'text/plain; charset=utf-8';
}

/** The page shown at the bare address: index.html, else the first page the app has. */
export function entryOf(files: AppFile[]): string | null {
  if (files.some((f) => f.path === 'index.html')) return 'index.html';
  return files.find((f) => /\.html?$/i.test(f.path))?.path ?? null;
}

/** Which file a request for `rest` (the part after /handle/project/) means. */
export function resolveFile(files: AppFile[], rest: string): AppFile | null {
  const clean = rest.replace(/^\/+/, '').replace(/\/+$/, '');
  const want = clean || entryOf(files);
  if (!want) return null;
  const hit =
    files.find((f) => f.path === want) ??
    files.find((f) => f.path === `${want}/index.html`) ??
    // `/about` for about.html: friendly addresses without the extension
    files.find((f) => f.path === `${want}.html`);
  return hit ?? null;
}

/**
 * Storage for a page that has no storage of its own. Live sites are sandboxed (no identity, so they
 * can never read a visitor's Jack cookies), and there localStorage throws: a cart saved on the
 * product page was lost on the way to checkout. This keeps localStorage and sessionStorage in
 * window.name, which a tab keeps from page to page. It does nothing where real storage works.
 * The preview has the same code (frontend src/lib/apps/preview.ts): keep the two the same.
 */
export const STORAGE_SHIM = `(function(){try{window.localStorage.getItem('jk');return}catch(e){}
var P='jkstore:',d={l:{},s:{}};try{if(window.name.indexOf(P)===0){var o=JSON.parse(window.name.slice(P.length));if(o&&o.l&&o.s)d=o}}catch(e){}
var save=function(){try{window.name=P+JSON.stringify(d)}catch(e){}};
var make=function(k){var m=d[k],api={getItem:function(n){n=String(n);return Object.prototype.hasOwnProperty.call(m,n)?m[n]:null},setItem:function(n,v){m[String(n)]=String(v);save()},removeItem:function(n){delete m[String(n)];save()},clear:function(){for(var n in m)delete m[n];save()},key:function(i){return Object.keys(m)[i]||null}};
return typeof Proxy==='function'?new Proxy(api,{get:function(t,n){if(n==='length')return Object.keys(m).length;if(n in t)return t[n];return typeof n==='string'?t.getItem(n):undefined},set:function(t,n,v){t.setItem(n,v);return true},deleteProperty:function(t,n){t.removeItem(n);return true},has:function(t,n){return n in t||Object.prototype.hasOwnProperty.call(m,n)},ownKeys:function(){return Object.keys(m)},getOwnPropertyDescriptor:function(t,n){if(Object.prototype.hasOwnProperty.call(m,n))return{value:m[n],enumerable:true,configurable:true,writable:true}}}):api};
try{Object.defineProperty(window,'localStorage',{value:make('l'),configurable:true});Object.defineProperty(window,'sessionStorage',{value:make('s'),configurable:true})}catch(e){}})();`;

/**
 * Makes a page work from its public address. Relative links (style.css, about.html) must resolve
 * under /handle/project/, `#section` links must scroll instead of leaving the page, because the
 * address has no trailing slash, and pages share their saved data (STORAGE_SHIM). Added once,
 * right after <head>.
 */
export function injectBase(html: string, handle: string, slug: string): string {
  if (html.includes('data-jack-site')) return html;
  const tag =
    `<base href="/${handle}/${slug}/" data-jack-site>` +
    `<script data-jack-site>document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href^="#"]');` +
    `if(!a)return;var id=a.getAttribute('href').slice(1);e.preventDefault();` +
    `var t=id?document.getElementById(id)||document.getElementsByName(id)[0]:document.body;if(t&&t.scrollIntoView)t.scrollIntoView({behavior:'smooth'})},true)</script>` +
    `<script data-jack-site>${STORAGE_SHIM}</script>`;
  const head = /<head[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length);
  return tag + html;
}

/** Same files, same content? Used to tell whether the live copy is behind the latest edits. */
export function sameFiles(a: AppFile[], b: AppFile[]): boolean {
  if (a.length !== b.length) return false;
  const m = new Map(b.map((f) => [f.path, f.content]));
  return a.every((f) => m.get(f.path) === f.content);
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * A phone app opened on a computer: shown inside a phone-sized frame instead of stretched across
 * the whole screen. Phones (and narrow windows) go straight to the app itself (`?app=1`).
 */
export function phoneFramePage(name: string, handle: string, slug: string): string {
  const app = `/${handle}/${slug}?app=1`;
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${esc(name)}</title>` +
    `<script>if(!window.matchMedia('(min-width: 700px)').matches)location.replace(${JSON.stringify(app)}+location.hash)</script>` +
    `<style>html,body{margin:0;height:100%}body{display:grid;place-items:center;background:#0e0e10;font:14px/1.5 system-ui,sans-serif;color:#a1a1aa}` +
    `main{display:flex;flex-direction:column;align-items:center;gap:14px;padding:24px}` +
    `iframe{width:390px;height:844px;max-height:calc(100vh - 150px);border:12px solid #1c1c1f;border-radius:52px;background:#fff;box-shadow:0 30px 80px rgba(0,0,0,.5)}` +
    `a{color:#e4e4e7}</style></head><body><main><iframe src="${esc(app)}" title="${esc(name)}"></iframe>` +
    `<p>A phone app. Open this address on your phone to use it, or <a href="${esc(app)}">open it full size</a>.</p></main></body></html>`
  );
}

/** A friendly page for an address nobody is using (or a site its owner took offline). */
export function notFoundPage(what: string): string {
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>Not found</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;` +
    `background:#0e0e10;color:#f4f4f5;text-align:center;padding:24px}h1{font-size:28px;margin:0 0 8px}p{color:#a1a1aa;margin:0}</style></head>` +
    `<body><div><h1>${esc(what)}</h1><p>This address isn’t online right now. If it’s yours, open Jack and put it online again.</p></div></body></html>`
  );
}
