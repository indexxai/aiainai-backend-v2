import { zipSync, strToU8 } from 'fflate';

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
  | { type: 'delete'; path: string };

// Models sometimes drop the word FILE (`<<<index.html>>>`), so it is optional; the path must look
// like a file (a dot or a slash), which keeps `<<<END>>>` and `<<<DELETE x>>>` out.
const OPEN = /<<<(?:FILE\s+)?(?!DELETE\s)(?!END\b)([^>\n<]*[./][^>\n<]*?)\s*>>>[ \t]*\r?\n/;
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

  /** Feed streamed text; returns the events that are now certain. */
  push(chunk: string): BuildEvent[] {
    this.buf += chunk;
    return this.drain(false);
  }

  /** Call when the stream ends: an unfinished file is dropped (never half-saved). */
  finish(): BuildEvent[] {
    const out = this.drain(true);
    this.current = null;
    return out;
  }

  /** Path of the file being written right now, if any. */
  get open(): string | null {
    return this.current?.path ?? null;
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
      const open = OPEN.exec(this.buf);
      const del = DELETE.exec(this.buf);
      const hit = [open, del].filter((m): m is RegExpExecArray => !!m).sort((a, b) => a.index - b.index)[0];
      if (!hit) {
        // Narration: hold back a possible start of a marker.
        const lt = this.buf.lastIndexOf('<<<');
        const partial = /<{1,2}$/.exec(this.buf)?.index ?? -1;
        const hold = lt >= 0 ? lt : partial;
        const safe = final || hold < 0 ? this.buf.length : hold;
        const text = this.buf.slice(0, safe);
        if (text.trim()) out.push({ type: 'note', text });
        this.buf = this.buf.slice(safe);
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

export const BUILD_SYSTEM = `You are Jack's app builder. You build small, complete, working web apps from a description.

Front end (shown to the person as a live preview):
- Plain HTML, CSS and JavaScript: the app runs by opening index.html. No build step, no npm packages, no CDN links.
- index.html is the entry. Link other files with relative paths (style.css, app.js, ...).
- Make it look polished: clean layout, readable type, responsive, accessible labels.
- Write real working code, never placeholders or "TODO".

Back end (only when the app needs to store shared data, accounts or server logic; not shown in the preview, delivered in the zip):
- Put every back-end file under backend/. Use Node.js with Express and a real database: SQLite via better-sqlite3 by default, with real tables created on start. Include backend/package.json (with a "start" script), backend/server.js, backend/README.md (install, run, endpoints), and backend/env.example (never real secrets; the file name has no leading dot).
- Serve the front end from the same server (static files from the folder above backend/) so one command runs everything.
- The front end must keep working inside the preview, where there is no server: put all data access in api.js, which calls the back end's /api routes and, when the server is unreachable, falls back to localStorage with the same function names.
- Skip the back end for apps that do not need one.

Reply format (exactly):
1. One or two plain sentences saying what you are building or changing.
2. For every file you create or change, the WHOLE file, using these markers exactly (the word FILE is required, each marker on its own line):
<<<FILE path/name.ext>>>
file contents
<<<END>>>
3. To remove a file: <<<DELETE path/name.ext>>>
Only output files that change. Paths are relative, with no leading slash and no hidden (dot) files. Add a top-level README.md (what it is, how to run it) when starting a new app. Never write a marker without the word FILE (not <<<index.html>>>), never wrap files in code fences, and write nothing after the last file.`;

/** The user's turn: the current files (so edits build on them) plus the request. */
export function buildPrompt(files: AppFile[], request: string): string {
  const current = files.length
    ? `Current files:\n\n${files.map((f) => `<<<FILE ${f.path}>>>\n${f.content}\n<<<END>>>`).join('\n')}\n\n`
    : 'There are no files yet.\n\n';
  return `${current}Request: ${request}`;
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
export function zipApp(name: string, files: AppFile[]): Uint8Array {
  const dir = slug(name);
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) entries[`${dir}/${f.path}`] = strToU8(f.content);
  return zipSync(entries, { level: 6 });
}
