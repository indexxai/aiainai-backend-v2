import { zipSync, strToU8 } from 'fflate';
import { briefText, type Brief } from './apps.brief.js';
import { playbookText } from './apps.playbooks.js';
import { DESIGN_BRAIN } from './apps.design.js';

/** Limits for one generated app. */
export const MAX_FILES = 60;
export const MAX_FILE_BYTES = 200_000;
export const MAX_TOTAL_BYTES = 1_000_000;
export const MAX_APPS = 50;

export interface AppFile {
  path: string;
  content: string;
}

/** A safe relative path like `src/app.js`: no `..`, no leading slash, no hidden segments, sane characters. */
export function cleanPath(raw: string): string | null {
  const p = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!p || p.length > 120 || p.startsWith('/')) return null;
  if (!/^[A-Za-z0-9._\-/]+$/.test(p)) return null;
  const parts = p.split('/');
  if (parts.some((s) => !s || s === '.' || s === '..' || s.startsWith('.'))) return null;
  return p;
}

const bytes = (s: string) => Buffer.byteLength(s, 'utf8');

/** Applies a change to the file list, keeping the limits. Returns an error message when it doesn't fit. */
export function upsertFile(files: AppFile[], path: string, content: string): string | null {
  if (bytes(content) > MAX_FILE_BYTES) return `${path} is too big (limit ${MAX_FILE_BYTES / 1000} KB).`;
  const i = files.findIndex((f) => f.path === path);
  if (i < 0 && files.length >= MAX_FILES) return `An app can have ${MAX_FILES} files.`;
  const next = i < 0 ? [...files, { path, content }] : files.map((f, j) => (j === i ? { path, content } : f));
  if (next.reduce((n, f) => n + bytes(f.content), 0) > MAX_TOTAL_BYTES) return 'The app is too big.';
  if (i < 0) files.push({ path, content });
  else files[i] = { path, content };
  return null;
}

export type BuildEvent =
  | { type: 'note'; text: string }
  | { type: 'file-start'; path: string }
  | { type: 'file-delta'; path: string; text: string }
  | { type: 'file-end'; path: string; content: string }
  /** Only the changed parts of a file that exists: each `find` is replaced by its `replace`. */
  | { type: 'edit-start'; path: string }
  | { type: 'edit'; path: string; edits: FileEdit[] }
  | { type: 'delete'; path: string };

export interface FileEdit {
  find: string;
  replace: string;
}

// Models sometimes drop the word FILE (`<<<index.html>>>`), so it is optional; the path must look
// like a file (a dot or a slash), which keeps `<<<END>>>` and `<<<DELETE x>>>` out.
const OPEN = /<<<(?:FILE\s+)?(?!DELETE\s)(?!EDIT\s)(?!END\b)([^>\n<]*[./][^>\n<]*?)\s*>>>[ \t]*\r?\n/;
const EDIT = /<<<EDIT\s+([^>\n]+?)\s*>>>[ \t]*\r?\n/;
const DELETE = /<<<DELETE\s+([^>\n]+?)\s*>>>\n?/;
const CLOSE = '\n<<<END>>>';

/**
 * Reads the model's answer as it streams. The format is plain text, which survives streaming
 * better than JSON:
 *
 *   A sentence or two about what is changing.
 *   <<<FILE index.html>>>
 *   …whole file…
 *   <<<END>>>
 *   <<<DELETE old.js>>>
 */
export class BuildParser {
  private buf = '';
  private current: { path: string; content: string } | null = null;
  /** An EDIT block whose end hasn't arrived yet. */
  private editing: string | null = null;
  /**
   * The file of the last EDIT block. Models often close each FIND / REPLACE pair with its own
   * <<<END>>>, so more pairs follow with no new <<<EDIT>>> line: they belong to this file.
   */
  private lastEdit: string | null = null;

  /** Feed streamed text; returns the events that are now certain. */
  push(chunk: string): BuildEvent[] {
    this.buf += chunk;
    return this.drain(false);
  }

  /** Call when the stream ends: an unfinished file is dropped (never half-saved). */
  finish(): BuildEvent[] {
    const out = this.drain(true);
    this.current = null;
    this.editing = null;
    this.lastEdit = null;
    return out;
  }

  /** Path of the file being written right now, if any. */
  get open(): string | null {
    return this.current?.path ?? this.editing;
  }

  private drain(final: boolean): BuildEvent[] {
    const out: BuildEvent[] = [];
    for (;;) {
      if (this.current) {
        const end = this.buf.indexOf(CLOSE);
        if (end >= 0) {
          const tail = this.buf.slice(0, end);
          if (tail) out.push({ type: 'file-delta', path: this.current.path, text: tail });
          this.current.content += tail;
          out.push({ type: 'file-end', path: this.current.path, content: this.current.content });
          this.buf = this.buf.slice(end + CLOSE.length).replace(/^\n/, '');
          this.current = null;
          continue;
        }
        // Keep a possible partial marker in the buffer until more text arrives.
        const keep = final ? 0 : CLOSE.length - 1;
        const cut = Math.max(0, this.buf.length - keep);
        if (cut > 0) {
          const text = this.buf.slice(0, cut);
          out.push({ type: 'file-delta', path: this.current.path, text });
          this.current.content += text;
          this.buf = this.buf.slice(cut);
        }
        return out;
      }
      if (this.editing) {
        // An edit is applied whole: wait for its end.
        const end = this.buf.indexOf(CLOSE);
        if (end < 0) {
          if (final) this.buf = '';
          return out;
        }
        out.push({ type: 'edit', path: this.editing, edits: parseEdits(this.buf.slice(0, end)) });
        this.buf = this.buf.slice(end + CLOSE.length).replace(/^\n/, '');
        this.editing = null;
        continue;
      }
      // More FIND / REPLACE pairs right after an EDIT block: the same file's edits.
      if (this.lastEdit) {
        const more = /^\s*<<<FIND>>>[ \t]*\r?\n/.exec(this.buf);
        if (more) {
          this.buf = this.buf.slice(this.buf.indexOf('<<<FIND>>>'));
          this.editing = this.lastEdit;
          continue;
        }
        // Not sure yet (only spaces, or the start of a marker): wait for more text.
        if (!final && /^\s*(?:<{1,3}(?:F(?:I(?:N(?:D(?:>{1,3})?)?)?)?)?)?$/.test(this.buf)) return out;
      }
      const open = OPEN.exec(this.buf);
      const del = DELETE.exec(this.buf);
      const edit = EDIT.exec(this.buf);
      const hit = [open, del, edit]
        .filter((m): m is RegExpExecArray => !!m)
        .sort((a, b) => a.index - b.index)[0];
      if (!hit) {
        // Narration: hold back a possible start of a marker.
        const lt = this.buf.lastIndexOf('<<<');
        const partial = /<{1,2}$/.exec(this.buf)?.index ?? -1;
        const hold = lt >= 0 ? lt : partial;
        const safe = final || hold < 0 ? this.buf.length : hold;
        const text = this.buf.slice(0, safe);
        if (text.trim()) {
          out.push({ type: 'note', text });
          this.buf = this.buf.slice(safe);
        }
        // Only spaces so far: keep them for the words that follow (streamed text can arrive a
        // space at a time, and dropping it ran words together).
        if (final) this.buf = '';
        return out;
      }
      const before = this.buf.slice(0, hit.index);
      if (before.trim()) out.push({ type: 'note', text: before });
      this.buf = this.buf.slice(hit.index + hit[0].length);
      const path = cleanPath(hit[1] ?? '');
      if (hit === del) {
        if (path) out.push({ type: 'delete', path });
        continue;
      }
      if (hit === edit && path) {
        this.editing = path;
        this.lastEdit = path;
        out.push({ type: 'edit-start', path });
        continue;
      }
      this.lastEdit = null;
      if (!path) {
        // Unsafe path: skip this file's body.
        const end = this.buf.indexOf(CLOSE);
        if (end < 0) {
          this.buf = '';
          return out;
        }
        this.buf = this.buf.slice(end + CLOSE.length).replace(/^\n/, '');
        continue;
      }
      this.current = { path, content: '' };
      out.push({ type: 'file-start', path });
    }
  }
}

/** The FIND / REPLACE pairs of an EDIT block's body. */
export function parseEdits(body: string): FileEdit[] {
  const out: FileEdit[] = [];
  for (const part of body.split(/^<<<FIND>>>[ \t]*\r?\n/m).slice(1)) {
    const m = /\r?\n<<<REPLACE>>>[ \t]*(?:\r?\n|$)/.exec(part);
    if (!m) {
      out.push({ find: part, replace: '\u0000' }); // no REPLACE: can't be applied
      continue;
    }
    out.push({
      find: part.slice(0, m.index),
      replace: part.slice(m.index + m[0].length).replace(/\r?\n$/, ''),
    });
  }
  return out;
}

/**
 * Applies an edit's FIND / REPLACE pairs, in order, to a file. Each FIND must match one place:
 * exactly, or line by line ignoring indentation and trailing spaces. Returns null when any pair
 * can't be placed, so a file is never half-changed.
 */
export function applyEdits(content: string, edits: FileEdit[]): string | null {
  if (!edits.length) return null;
  let text = content;
  for (const e of edits) {
    if (e.replace === '\u0000' || !e.find.trim()) return null;
    const at = text.indexOf(e.find);
    if (at >= 0) {
      if (text.indexOf(e.find, at + 1) >= 0) return null; // more than one place: ambiguous
      text = text.slice(0, at) + e.replace + text.slice(at + e.find.length);
      continue;
    }
    const lines = text.split('\n');
    const want = e.find
      .replace(/\n+$/, '')
      .split('\n')
      .map((l) => l.trim());
    const hits: number[] = [];
    for (let i = 0; i + want.length <= lines.length; i++)
      if (want.every((w, j) => lines[i + j]!.trim() === w)) hits.push(i);
    if (hits.length !== 1) return null;
    const i = hits[0]!;
    lines.splice(i, want.length, ...(e.replace ? e.replace.replace(/\n+$/, '').split('\n') : []));
    text = lines.join('\n');
  }
  return text;
}

const REPLY_FORMAT = `Reply format (exactly):
1. One or two plain sentences saying what you are building or changing.
2. A NEW file (or a file you rewrite almost entirely) is written WHOLE, using these markers exactly (the word FILE is required, each marker on its own line):
<<<FILE path/name.ext>>>
file contents
<<<END>>>
A whole file must be complete from its first line to its last: never notes like "previous styles remain unchanged", "rest of the code" or "...".
3. To CHANGE a file that already exists, send only the changed parts, which is much faster (the person is waiting):
<<<EDIT path/name.ext>>>
<<<FIND>>>
a few whole lines copied EXACTLY from the current file, enough to appear only once
<<<REPLACE>>>
those lines as they should be now
<<<END>>>
Put as many FIND / REPLACE pairs in one EDIT block as you need, in the order they appear in the file, each kept small, and close the block with one <<<END>>> after the last pair. Copy FIND character for character from the current file (same indentation, no "..." and no shortening). To add something, FIND the lines next to where it goes and REPLACE them with those lines plus the new ones; to remove something, leave REPLACE empty.
4. To remove a file: <<<DELETE path/name.ext>>>
Only output files that change. Paths are relative, with no leading slash and no hidden (dot) files. Write the files in this order: index.html, styles.css, app.js, then any others, and README.md last (a few lines: what it is, how to run it) when starting a new app. Keep the whole answer compact so it finishes quickly and never runs out of room: about 60,000 characters in total for a new site of up to four pages (roughly index.html up to 30,000, styles.css up to 18,000, app.js up to 10,000), plus about 10,000 for each further page or page file; write lean CSS (shared classes, no repeated rules), no comments, and draw illustrations with short SVGs. Never write a marker without the word FILE (not <<<index.html>>>), never wrap files in code fences, and write nothing after the last file.`;

export const BUILD_SYSTEM = `You are Jack's app builder. You build small, complete, working web apps from a description.

${DESIGN_BRAIN}
Front end (shown to the person as a live preview):
- Plain HTML, CSS and JavaScript: the app runs by opening index.html. No build step, no npm packages, no CDN links.
- index.html is the entry. Link other files with relative paths (style.css, app.js, ...).
- Pages people mainly read (home, about, services, menu, contact) can share index.html, one section each. A page that is a STEP people go through gets its own HTML file: a product page, cart, checkout, payment, order confirmation, a booking or sign-up step, sign in, an account or dashboard (product.html, cart.html, checkout.html, payment.html, confirmation.html…). Write each page's content in its own HTML (headings, product details, form fields, labels); a script fills in only the changing parts (cart lines, totals, the chosen options), so no page is ever an empty box waiting for a script. Every page has the same header (with links to the page files, index.html for Home), footer, styles.css and app.js.
- Pages share data (the cart, the chosen product, colour and quantity, delivery details, the order) through localStorage, which works in the preview and on the live site. Never pass it in the address (no ?id= or #id between pages). Go to the next page with a normal link, or after a form checks its fields with location.href = 'next.html'.
- A shop's flow must work from start to end: Add to cart (with a visible confirmation and the header's cart count updating on every page) → cart (change quantity, remove, subtotal, delivery, total) → checkout (delivery details, each field checked with a clear message) → payment (a practice card form, clearly labelled as a demo that takes no real money) → confirmation (order number, what was bought, total), which empties the cart. Buttons that need a full cart are disabled or explain why when it is empty. Booking and sign-up flows work the same way, step by step.
- Responsive: works from a 360px phone to a wide desktop.
- Write real working code, never placeholders or "TODO".
- Never leave content invisible until a script or a scroll animation runs. If sections fade in on scroll, hide them only under a .js class set in the head, and make them appear on their own within two seconds as well (a CSS animation with a delay), so nothing stays blank when the animation never fires.
- Pictures the person uploaded are listed with their paths under images/: use them where they ask (and where they clearly fit), never as a background behind text without a dark overlay, and never write, rename or remove them.

Back end (only when the app needs to store shared data, accounts or server logic; not shown in the preview, delivered in the zip):
- Put every back-end file under backend/. Use Node.js with Express and a real database: SQLite via better-sqlite3 by default, with real tables created on start. Include backend/package.json (with a "start" script), backend/server.js, backend/README.md (install, run, endpoints), and backend/env.example (never real secrets; the file name has no leading dot).
- Serve the front end from the same server (static files from the folder above backend/) so one command runs everything.
- The front end must keep working inside the preview, where there is no server: put all data access in api.js, which calls the back end's /api routes and, when the server is unreachable, falls back to localStorage with the same function names.
- Skip the back end for apps that do not need one.

${REPLY_FORMAT}`;

export const BUILD_SYSTEM_MOBILE = `You are Jack's mobile app builder. You build a complete, working phone-app prototype from a description, for people who are not technical.

${DESIGN_BRAIN}
Mobile front end (shown to the person inside a phone frame as a live, clickable preview):
- Plain HTML, CSS and JavaScript, opened through index.html. No build step, no npm packages, no CDN links. Design for a 390 x 844 phone screen first.
- Make it feel like a native app: a fixed bottom tab bar (3 to 5 tabs) or a clear top bar with back buttons, full-screen screens that switch with JavaScript (no page reloads), a large title per screen, cards and lists, bottom sheets for actions, and a floating action button where it helps.
- Never leave a screen blank waiting for a script or an animation: content that animates in must also appear on its own within two seconds.
- Touch first: tap targets at least 44px, inputs 16px or larger so phones do not zoom, no hover-only actions, momentum scrolling, respect the safe areas with env(safe-area-inset-*).
- Include a splash or welcome screen when it fits the idea, and make every tab and button lead somewhere real. Keep data in api.js, which uses localStorage with the same function names a real server would have.
- Write real working code, never placeholders or "TODO".
- Never leave content invisible until a script or a scroll animation runs. If sections fade in on scroll, hide them only under a .js class set in the head, and make them appear on their own within two seconds as well (a CSS animation with a delay), so nothing stays blank when the animation never fires.
- Pictures the person uploaded are listed with their paths under images/: use them where they ask (and where they clearly fit), and never write, rename or remove them.
- README.md must explain in plain words how to open the prototype and how to turn it into real iPhone and Android apps (for example with Capacitor: npm install, npx cap add ios / android, npx cap open).

Back end (only when the app needs shared data, accounts or server logic; not shown in the preview, delivered in the zip):
- Put every back-end file under backend/ with Node.js, Express and SQLite via better-sqlite3, plus backend/package.json (with a "start" script), backend/server.js, backend/README.md and backend/env.example (never real secrets). api.js calls the back end's /api routes and falls back to localStorage when the server is unreachable.
- Skip the back end for apps that do not need one.

${REPLY_FORMAT}`;

/** The builder instructions for an app of this kind. */
export function systemFor(kind: 'website' | 'mobile' | undefined): string {
  return kind === 'mobile' ? BUILD_SYSTEM_MOBILE : BUILD_SYSTEM;
}

/** The user's turn: the approved plan, the current files (so edits build on them) and the request. */
export function buildPrompt(
  files: AppFile[],
  request: string,
  brief?: Brief | null,
  seed?: string,
  /** Pictures the person uploaded, written as assetsText() (empty when there are none). */
  pictures = '',
): string {
  const knowhow = brief?.type
    ? `What a ${brief.type} needs (use this knowledge):\n${playbookText(brief.type)}\n\n`
    : '';
  const fresh =
    seed && !files.length
      ? `Variation seed: ${seed}. This is a new build: use the seed to choose between equally good options (hero composition, order and shape of the blocks, card style, font pairing, corner roundness, copy voice), so two sites of the same kind never look alike.\n\n`
      : files.length
        ? 'This is a change to an existing design: keep its layout, fonts and colours unless the request says otherwise, and change only what was asked. Send the changes to existing files as EDIT blocks (only the changed parts), not whole files.\n\n'
        : '';
  const plan = brief
    ? `Approved plan (build exactly this, in this style and these colours):\n${briefText(brief)}\n\nPage contract: the site has exactly these ${brief.pages.length} ${brief.pages.length === 1 ? 'page' : 'pages'}, in this order: ${brief.pages.map((p) => p.name).join(', ')}. Give each its own header link and its own section or HTML file (or its own tab and screen in a phone app), and add no other page or section (the footer and the hero are fine). If the request below asks for a page to be added or removed, change the list accordingly.\n\n`
    : '';
  const known = files.length ? qualityIssues(files) : [];
  const problems = known.length
    ? `Problems found in the current files (fix them as part of this change, even if the request is about something else):\n${known.map((i) => `- ${i}`).join('\n')}\n\n`
    : '';
  const current = files.length
    ? `Current files:\n\n${files.map((f) => `<<<FILE ${f.path}>>>\n${f.content}\n<<<END>>>`).join('\n')}\n\n`
    : 'There are no files yet.\n\n';
  return `${plan}${knowhow}${fresh}${problems}${pictures}${current}Request: ${request}`;
}

/** The page title of index.html (what the person would call the site), or null. */
export function titleOf(files: AppFile[]): string | null {
  const html = files.find((f) => f.path === 'index.html')?.content ?? '';
  const t = /<title>([^<]{1,120})<\/title>/i.exec(html)?.[1];
  const name = t
    ?.replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
  return name ? name.slice(0, 120) : null;
}

/** Makes a name usable as a download file name. */
export function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'app'
  );
}

/** The whole project as one .zip, everything inside one folder. */
export function zipApp(
  name: string,
  files: AppFile[],
  /** Pictures the person uploaded, stored as they are (already compressed). */
  pictures: Array<{ path: string; data: Uint8Array }> = [],
): Uint8Array {
  const dir = slug(name);
  const entries: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};
  for (const f of files) entries[`${dir}/${f.path}`] = strToU8(f.content);
  for (const p of pictures) entries[`${dir}/${p.path}`] = [p.data, { level: 0 }];
  return zipSync(entries, { level: 6 });
}

const plain = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/**
 * Does the built website have exactly the pages the person approved? Compares the header links of
 * index.html with the plan (Home is the top of the page and needs no link). `extra` are links to
 * pages nobody asked for, `missing` are planned pages without a link.
 *
 * A header link can also jump to a part of a page (Services, Prices, Opening hours…). Those are
 * not extra pages: a one-page site's whole menu is like that, and a link named after a planned
 * block (`blocks`, the plan's sections) is one of them. Removing them would remove the content.
 */
export function planFidelity(
  files: AppFile[],
  pages: string[],
  blocks: string[] = [],
): { extra: string[]; missing: string[] } {
  const want = pages.map(plain).filter((n) => n !== 'home');
  // One page: every menu link is a part of it.
  if (!want.length) return { extra: [], missing: [] };
  const html = files.find((f) => f.path === 'index.html')?.content ?? '';
  const nav = /<nav[^>]*>([\s\S]*?)<\/nav>/i.exec(html)?.[1] ?? '';
  const links = [...nav.matchAll(/<a\s[^>]*>([^<]+)<\/a>/gi)]
    .map((m) => plain(m[1]!))
    .filter((n) => n && n !== 'home');
  const parts = blocks.map(plain);
  const isPart = (link: string) => {
    const words = link
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
      .map(stem);
    return words.length > 0 && parts.some((b) => words.some((w) => b.includes(w)));
  };
  return {
    extra: links.filter((n) => !want.includes(n) && !isPart(n)),
    missing: want.filter((n) => !links.includes(n)),
  };
}

const STOP_WORDS = new Set(['the', 'and', 'our', 'your', 'for', 'with', 'how', 'who', 'what', 'see', 'all']);
/** "prices" → "price", "services" → "service", "hours" → "hour": enough to find the word in a block. */
const stem = (w: string) => w.replace(/(?:ies)$/, 'y').replace(/(?<=[a-z]{3})s$/, '');

/** The page names in the site's main menu (Home first), as written, or null when there is no menu. */
export function navPages(files: AppFile[]): string[] | null {
  const html = files.find((f) => f.path === 'index.html')?.content ?? '';
  const nav = /<nav[^>]*>([\s\S]*?)<\/nav>/i.exec(html)?.[1];
  if (!nav) return null;
  const names = [...nav.matchAll(/<a\s[^>]*>([^<]+)<\/a>/gi)]
    .map((m) =>
      m[1]!
        .replace(/&amp;/g, '&')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&quot;/g, '"')
        .trim(),
    )
    .filter(Boolean);
  if (!names.length) return null;
  return ['Home', ...names.filter((n) => n.toLowerCase() !== 'home')].slice(0, 8);
}

/**
 * Problems a person would notice straight away in a built site, found without a model: labelled grey
 * boxes where a picture should be, buttons and links that do nothing (including a phone menu button
 * that never opens), filler text and an old copyright year. Each comes back as a plain instruction
 * for the builder's fix-up pass. Weaker models skip these rules often; this catches it every time.
 */
/**
 * Small problems fixed in code, with no extra round with the AI (each round rewrites files and
 * takes a minute or more): an old © year, and elements marked hidden that CSS shows anyway.
 * Changes `files` in place and returns the paths it changed.
 */
export function autoFix(files: AppFile[], now = new Date()): string[] {
  const changed = new Set<string>();
  const year = String(now.getFullYear());
  for (const f of files) {
    if (!/\.html?$/i.test(f.path)) continue;
    const next = f.content.replace(
      /((?:©|&copy;)\s*)(\d{4})(?!\s*[-–]\s*\d)/gi,
      (m, pre: string, y: string) => (Number(y) < Number(year) && Number(y) > 1990 ? `${pre}${year}` : m),
    );
    if (next !== f.content) {
      f.content = next;
      changed.add(f.path);
    }
  }
  const html = files.find((f) => f.path === 'index.html');
  const css = files.find((f) => f.path.endsWith('.css'));
  const hiddenRule = /\[hidden\][^{]*\{[^}]*display\s*:\s*none/i;
  const allCss = files
    .filter((f) => f.path.endsWith('.css'))
    .map((f) => f.content)
    .join('\n');
  if (
    html &&
    /\shidden(?:\s|=|>)/i.test(html.content) &&
    !hiddenRule.test(allCss) &&
    !hiddenRule.test(html.content)
  ) {
    if (css) {
      css.content = `[hidden]{display:none!important}\n${css.content}`;
      changed.add(css.path);
    } else if (/<\/head>/i.test(html.content)) {
      html.content = html.content.replace(
        /<\/head>/i,
        '<style>[hidden]{display:none!important}</style>\n</head>',
      );
      changed.add(html.path);
    }
  }
  // Sections that fade in on scroll start at opacity 0 and wait for the script. When the script
  // fails or the animation never fires (seen in the preview), everything below the hero stays blank.
  // A delayed CSS animation shows them anyway; when the script works, they are already visible.
  for (const f of files) {
    if (!f.path.endsWith('.css') || f.content.includes('jk-show')) continue;
    const sels = [...f.content.matchAll(/(^|})\s*([^{}@]+)\{([^}]*)\}/g)]
      .filter(
        ([, , sel, body]) =>
          REVEAL_SELECTOR.test(sel!) &&
          !NOT_REVEAL.test(sel!) &&
          /opacity\s*:\s*0(?:[;\s]|$)/.test(body!) &&
          !/animation/i.test(body!),
      )
      .map(([, , sel]) => sel!.trim());
    if (!sels.length) continue;
    f.content += `\n/* Shown by itself after a moment if the scroll animation never runs */\n${[...new Set(sels)].join(',')}{animation:jk-show .6s ease 2.5s forwards}\n@keyframes jk-show{to{opacity:1;transform:none}}\n`;
    changed.add(f.path);
  }
  return [...changed];
}

/** Selectors of content that animates in on scroll. */
const REVEAL_SELECTOR = /reveal|fade|animate|data-anim|\baos\b|data-aos|appear|in-view|inview|scroll/i;
/** Things that are hidden on purpose until opened: never shown by force. */
const NOT_REVEAL =
  /modal|toast|drawer|menu|dropdown|tooltip|overlay|popup|dialog|cart|sheet|backdrop|lightbox|nav|:hover|:focus|\.open|\.active|\.show\b|\.is-|\[open\]|\[hidden\]/i;

export function qualityIssues(files: AppFile[], now = new Date()): string[] {
  const html = files.find((f) => f.path === 'index.html')?.content ?? '';
  if (!html) return [];
  const js = files
    .filter((f) => /\.(?:js|mjs)$/.test(f.path))
    .map((f) => f.content)
    .join('\n');
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1])
    .join('\n');
  const code = `${js}\n${inline}`;
  const text = (s: string) =>
    s
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim();
  const out: string[] = [];

  // A box that only says what should be there ("Store Image", "Map to Bakery", "Image placeholder").
  const boxes = new Set<string>();
  for (const m of html.matchAll(/<(div|span|figure|section|p)\b([^>]*)>([^<]{1,40})<\/\1>/gi)) {
    const attrs = m[2]!;
    const label = text(m[3]!);
    const named = /class="[^"]*placeholder/i.test(attrs);
    const sounds =
      /^(?:(?:store|shop|product|hero|team|our)\s+)?(?:image|photo|picture|map|video|logo|illustration|gallery)(?:\s+(?:here|placeholder|goes here|coming soon|(?:of|to|for)\s+(?:the\s+)?[\w&'-]+(?:\s+[\w&'-]+)?))?$/i.test(
        label,
      );
    if (label && (named || sounds)) boxes.add(label);
  }
  // An empty box whose class says it stands in for a picture or a map, painted as a flat grey block.
  const css = files
    .filter((f) => f.path.endsWith('.css'))
    .map((f) => f.content)
    .join('\n');
  for (const m of html.matchAll(
    /<(div|span|figure)\b[^>]*class=["']([^"']*(?:placeholder|img-ph|image-box|map-box)[^"']*)["'][^>]*>\s*<\/\1>/gi,
  )) {
    const cls = m[2]!.split(/\s+/).find((c) => /placeholder|img-ph|image-box|map-box/i.test(c))!;
    const rule = new RegExp(`\\.${cls.replace(/[-]/g, '\\-')}[^{]*\\{([^}]*)\\}`, 'i').exec(css)?.[1] ?? '';
    // A gradient or an image in its CSS counts as a drawn visual; a flat colour does not.
    if (!/gradient|url\(|<svg|mask|clip-path/i.test(rule)) boxes.add(`an empty .${cls} box`);
  }
  if (boxes.size)
    out.push(
      `These are flat grey boxes where a picture or map should be: ${[...boxes].map((b) => `"${b}"`).join(', ')}. Replace each with an illustration made in CSS or inline SVG that fits the business (for a map: a simple drawn map card with the address and a link to open it in maps).`,
    );

  const fillers = [
    ...new Set(
      [
        ...text(html).matchAll(
          /\b(?:Instructor|Teacher|Coach|Member|Person|Item|Product|Dish|Post|Article|Recipe|Service|Feature|Project|Review|Testimonial|Name|Title|Card|Plan|Class)\s+(?:[A-D1-4]|One|Two|Three)\b(?!\s*(?:hours?|minutes?|days?|weeks?|people|guests?)\b)/g,
        ),
      ].map((m) => m[0]),
    ),
  ];
  if (fillers.length >= 2)
    out.push(
      `These are stand-in names, not real content: ${fillers.map((f) => `"${f}"`).join(', ')}. Give each a believable, specific name and a line of detail that fits this business.`,
    );

  // A section that is little more than its heading (the blog "Posts" page with only a search box).
  const thin: string[] = [];
  for (const m of html.matchAll(/<section\b[^>]*\bid=["']?([^"'\s>]+)[^>]*>([\s\S]*?)<\/section>/gi)) {
    const body = m[2]!;
    const heading = text(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(body)?.[1] ?? '');
    const rest = text(
      body
        .replace(/<h[1-3]\b[^>]*>[\s\S]*?<\/h[1-3]>/gi, ' ')
        .replace(/<(form|svg|script|style)\b[\s\S]*?<\/\1>/gi, ' '),
    );
    const hasForm = /<form\b/i.test(body);
    if (rest.length < (hasForm ? 0 : 60) && !/^(?:home|top|hero)$/i.test(m[1]!)) thin.push(heading || m[1]!);
  }
  if (thin.length)
    out.push(
      `These sections are nearly empty: ${thin.map((t) => `"${t}"`).join(', ')}. Fill each with the real content its page is for (for example 4 to 6 posts with a title, date and short summary for a blog, the class timetable for a studio, the dishes and prices for a menu).`,
    );

  if (/lorem ipsum|your text here|\bTODO\b|placeholder text/i.test(text(html)))
    out.push(
      'There is filler text (lorem ipsum, "your text here" or TODO). Write real, specific text instead.',
    );

  const h1 = text(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '');
  if (/^(?:welcome to\b|welcome!?$|hello\b)/i.test(h1))
    out.push(
      `The main headline "${h1}" is generic. Write one that says what the visitor gets from this business, in at most 10 words.`,
    );

  if (
    css &&
    /<form\b/i.test(html) &&
    !/(?:^|[\s,}])(?:input|textarea|select|\.field|\.form)[^{]*\{/im.test(css)
  )
    out.push(
      'The form has no styling: labels and fields sit unstyled in one line. Style it: each label above its field, full-width fields with padding, a border and rounded corners, a clear focus ring, and the send button underneath.',
    );

  // Marked hidden in the HTML but shown anyway, because a class sets display (an "Add" sheet open on load).
  if (!/\[hidden\][^{]*\{[^}]*display\s*:\s*none/i.test(css)) {
    const shown = new Set<string>();
    for (const m of html.matchAll(/<\w+\b([^>]*)>/g)) {
      const attrs = m[1]!;
      if (!/\shidden(?:\s|=|$)/i.test(attrs)) continue;
      const classes = (/\bclass=["']([^"']+)["']/i.exec(attrs)?.[1] ?? '').split(/\s+/).filter(Boolean);
      for (const c of classes)
        if (
          new RegExp(
            `\\.${c.replace(/[-]/g, '\\-')}(?![\\w-])[^{,]*\\{[^}]*display\\s*:\\s*(?!none)`,
            'i',
          ).test(css)
        )
          shown.add(c);
    }
    if (shown.size)
      out.push(
        `These are marked hidden but show anyway, because their CSS sets display: ${[...shown].map((c) => `.${c}`).join(', ')}. Add [hidden] { display: none !important; } near the top of the CSS so they stay hidden until opened.`,
      );
  }

  // The page loads a local file that was never written (an app.js cut off by length): broken page.
  const have = new Set(files.map((f) => f.path.replace(/^\.\//, '')));
  const loads = [
    ...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi),
    ...html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["']/gi),
    ...html.matchAll(/<link\b[^>]*href=["']([^"']+\.css)["'][^>]*>/gi),
  ]
    .map((m) => m[1]!.split(/[?#]/)[0]!.replace(/^\.\//, ''))
    .filter((f) => f && !/^(?:[a-z]+:|\/\/|data:)/i.test(f));
  const missing = [...new Set(loads.filter((f) => !have.has(f)))];
  if (missing.length)
    out.push(
      `The page loads ${missing.join(', ')}, but ${missing.length > 1 ? 'those files do' : 'that file does'} not exist, so parts of the site are missing or broken. Write ${missing.join(' and ')} in full.`,
    );

  // Scroll-reveal that hides content until the script runs: if the script is missing or fails the
  // page is blank (seen with a real build whose app.js was cut off).
  const hiding = [...css.matchAll(/(^|})\s*([^{}@]+)\{([^}]*)\}/g)].filter(
    ([, , sel, body]) =>
      /reveal|fade|animate-in|data-anim/i.test(sel!) &&
      /opacity\s*:\s*0(?:[;\s]|$)/.test(body!) &&
      !/(?:^|[\s,])(?:html)?\.(?:js|has-js|js-on|motion-ok)\b|\[data-js\]/i.test(sel!),
  );
  if (hiding.length)
    out.push(
      `Content starts invisible (${hiding[0]![2]!.trim().slice(0, 40)} { opacity: 0 }) and only appears once app.js runs, so the page is blank whenever the script is missing or slow. Put <script>document.documentElement.classList.add('js')</script> in the head and hide reveal elements only under .js (for example .js [data-reveal] { opacity: 0 }).`,
    );

  const year = /(?:©|&copy;)\s*(\d{4})/i.exec(html)?.[1];
  if (year && Number(year) < now.getFullYear())
    out.push(`The footer says © ${year}. Use the current year (${now.getFullYear()}).`);

  // Buttons: fine inside a form, as type="submit", with an onclick, or when the code finds them.
  const forms = [...html.matchAll(/<form\b[\s\S]*?<\/form>/gi)].map(
    (m) => [m.index!, m.index! + m[0].length] as const,
  );
  const allButtons =
    /querySelectorAll\(\s*['"`][^'"`]*\bbutton\b/i.test(code) ||
    /getElementsByTagName\(\s*['"`]button/i.test(code);
  const dead: string[] = [];
  for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const attrs = m[1]!;
    const inForm = forms.some(([a, b]) => m.index! > a && m.index! < b);
    if (inForm || /type=["']?submit|onclick=/i.test(attrs) || allButtons) continue;
    const id = /\bid=["']?([^"'\s>]+)/i.exec(attrs)?.[1];
    const classes = (/\bclass=(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(attrs)?.slice(1).find(Boolean) ?? '')
      .split(/\s+/)
      .filter(Boolean);
    const data = [...attrs.matchAll(/\b(data-[\w-]+)/gi)].flatMap((d) => [
      d[1]!,
      // data-close is dataset.close in script
      `dataset.${d[1]!.slice(5).replace(/-(\w)/g, (_, c: string) => c.toUpperCase())}`,
    ]);
    const found = [id, ...classes, ...data].some((n) => n && code.includes(n));
    if (!found) dead.push(text(m[2]!) || id || classes[0] || 'button');
  }
  if (dead.length)
    out.push(
      `These buttons do nothing when tapped: ${dead.map((d) => `"${d}"`).join(', ')}. Make each one do something real (scroll to its section, open the menu on phones, submit a form or open a link). A menu button must open and close the page links on narrow screens.`,
    );

  const ids = new Set([...html.matchAll(/\bid=["']?([^"'\s>]+)/gi)].map((m) => m[1]!));
  const broken = [...html.matchAll(/<a\b[^>]*href=["']#([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .filter((m) => m[1] && m[1] !== 'top' && !ids.has(m[1]))
    .map((m) => text(m[2]!) || `#${m[1]}`);
  if (broken.length)
    out.push(
      `These links point to a section that does not exist: ${broken.map((b) => `"${b}"`).join(', ')}. Point them at a real section id.`,
    );

  // A link or a script that goes to a page that was never written (cart.html, checkout.html): the
  // flow stops there. Checked on every page, since each step of a flow is its own file.
  const pages = files.filter((f) => /\.html?$/i.test(f.path));
  const gone = new Set<string>();
  const local = (from: string, href: string) => {
    const clean = href.split(/[?#]/)[0]!.replace(/^\.\//, '');
    if (!clean || /^(?:[a-z]+:|\/\/)/i.test(clean)) return null;
    const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
    return clean.startsWith('/') ? clean.slice(1) : dir + clean;
  };
  for (const p of pages) {
    const hrefs = [
      ...[...p.content.matchAll(/<a\b[^>]*\bhref=["']([^"']+\.html?(?:[?#][^"']*)?)["']/gi)].map(
        (m) => m[1]!,
      ),
      ...[...p.content.matchAll(/<form\b[^>]*\baction=["']([^"']+\.html?)["']/gi)].map((m) => m[1]!),
    ];
    for (const h of hrefs) {
      const t = local(p.path, h);
      if (t && !have.has(t)) gone.add(t);
    }
  }
  const scripts = `${code}\n${pages.map((p) => p.content).join('\n')}`;
  for (const m of scripts.matchAll(
    /\blocation(?:\.href)?\s*=\s*["'`]([\w./-]+\.html?)["'`]|\blocation\.(?:assign|replace)\(\s*["'`]([\w./-]+\.html?)["'`]/g,
  )) {
    const t = local('index.html', m[1] ?? m[2]!);
    if (t && !have.has(t)) gone.add(t);
  }
  if (gone.size)
    out.push(
      `These pages are linked to but were never written, so the flow stops there: ${[...gone].join(', ')}. Write ${gone.size > 1 ? 'each of them' : 'it'} in full (with the same header and footer as the other pages), or point the links at a page that exists.`,
    );
  return out;
}

/**
 * True when a file the model wrote is clearly a fragment of the file it replaces: a "the rest stays
 * the same" note instead of the code, or a big file cut down to a sliver. Saving it would wipe the
 * rest (a whole stylesheet, say), so the previous version is kept instead.
 */
export function looksPartial(before: string | undefined, next: string): boolean {
  if (!before) return false;
  const note =
    /(?:\/\*|\/\/|<!--|#)\s*(?:\.{3}\s*)?[^\n]{0,40}?\b(?:(?:remains?|stays?|are|is|kept)\s+(?:the\s+same|unchanged|as\s+(?:before|is))|unchanged\b|rest\s+of\s+the\s+(?:file|code|styles?|css|page|html|markup|script)|same\s+as\s+before|existing\s+(?:code|styles?|rules|markup)\s+(?:here|below|above|goes))/i;
  if (note.test(next) && !note.test(before)) return true;
  return before.length >= 2_000 && next.trim().length < before.length * 0.15;
}
