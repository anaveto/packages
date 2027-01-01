// One list on all of one's devices: this computer keeps it in a folder of its own (LIST), gives it to each open page and passes each change on.
// Another device gets in by the link alone: its key is the first part of the address. This computer's own browser needs none.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { encode } from 'uqr';
import { posted } from './http.mjs';

const stamp = () => new Date().toISOString();
/** The name by which the same network finds this computer, whatever its address is that day. */
const name = () => { try { return execFileSync('/usr/sbin/scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim() + '.local'; } catch { return hostname(); } };

export function shared(folder) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const read = file => { try { return readFileSync(`${folder}/${file}`, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
  const keep = (file, text) => { writeFileSync(`${folder}/${file}.new`, text, { mode: 0o600 }); renameSync(`${folder}/${file}.new`, `${folder}/${file}`); };
  let key = read('key')?.trim(); if (!/^[\w-]{22}$/.test(key)) keep('key', key = randomBytes(16).toString('base64url'));
  // null: no page has given its list yet. A package stands under its number or link, '*' holds what belongs to the whole list.
  let items = null; const had = read('list.json');
  if (had) try { items = Object.assign(Object.create(null), JSON.parse(had)); } catch { renameSync(`${folder}/list.json`, `${folder}/list.unreadable`); console.error(`${stamp()} the list could not be read: put aside as list.unreadable, the next page on this computer gives its own`); }

  /** The open pages by their own name: away, send, now (what a page on this computer is doing). */
  const pages = new Map(), seen = new Set();
  /** The page that asks for the others: one on this computer, with the script where there is one. */
  const helper = () => { const all = [...pages.values()].filter(p => !p.away && p.now); return all.findLast(p => p.now.script) ?? all.at(-1); };
  const doing = () => helper()?.now ?? null;
  const toOthers = now => { for (const p of pages.values()) if (p.away) p.send({ now }); };
  /** The key of Ship24 stays on this computer: the server adds it to what another device asks. */
  const given = (some, away) => away && some?.['*']?.key ? { ...some, '*': { ...some['*'], key: true } } : some;

  function listen(request, response, away) {
    const id = new URL(request.url, 'http://x').searchParams.get('id') ?? '', page = { away, now: null, send: o => response.write(JSON.stringify(o) + '\n') };
    const kind = /iPhone|iPad|Android|Macintosh|Windows/.exec(request.headers['user-agent'])?.[0] ?? 'unknown';
    if (away && !seen.has(kind)) { seen.add(kind); console.error(`${stamp()} another device has the page open by the link: ${kind}`); }
    response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    pages.set(id, page); page.send({ all: given(items, away), ...(away && { now: doing() }) });
    const beat = setInterval(() => response.write('\n'), 10_000); // A page that hears nothing knows that this computer sleeps or is gone.
    response.on('close', () => { clearInterval(beat); if (pages.get(id) !== page) return; const was = helper(); pages.delete(id); if (was === page) toOthers(doing()); });
  }

  async function take(request, response, away) {
    const body = await posted(request, response, 50_000_000); if (!body) return;
    if (body.items && typeof body.items === 'object') {
      const next = Object.assign(Object.create(null), items), changed = {};
      for (const [k, v] of Object.entries(body.items)) {
        // A change to a package that another device has just removed does not bring it back: a new one comes with its number or link.
        if (!v || typeof v !== 'object' || !(k in next || k === '*' || v.n || v.link)) { delete next[k]; changed[k] = null; continue; }
        const one = { ...next[k] }; for (const [f, x] of Object.entries(v)) if (x === null) delete one[f]; else one[f] = x;
        changed[k] = next[k] = one;
      }
      keep('list.json', JSON.stringify(next)); items = next;
      for (const p of pages.values()) p.send({ items: given(changed, p.away), by: body.id });
    }
    const page = pages.get(body.id);
    if (!away && page && body.now) { const was = helper(); page.now = body.now; if (helper() === page || helper() !== was) toOthers(doing()); }
    const by = Array.isArray(body.press) && body.press.length ? helper() : undefined; by?.send({ press: body.press });
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ helped: !!by }));
  }

  return {
    key, secret: () => items?.['*']?.key,
    handle: (request, response, away) => request.method === 'GET' ? listen(request, response, away) : take(request, response, away),
    link(port) { const url = `http://${name()}:${port}/${key}/`; return { url, rows: encode(url).data.map(row => row.map(Number).join('')) }; },
  };
}
