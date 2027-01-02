// The page and its handlers on one's own computer: npm start. mac.sh has it there after each start of a Mac.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { Worker } from 'node:worker_threads';
import { shared } from './shared.mjs';

// With LIST, a folder, this computer keeps the list for all of one's devices, and the same network reaches the page: by the link with its key alone.
const home = process.env.LIST ? shared(process.env.LIST) : null, near = address => /^(?:::1|(?:::ffff:)?127(?:\.\d+){3})$/.test(address);
const host = process.env.HOST ?? (home ? '::' : '127.0.0.1'), idle = Number(process.env.IDLE_MINUTES ?? 0) * 60_000;
// Past MOST_MB of memory the program ends, whatever the cause; launchd starts it anew. 194 parcels at once take about 1000. The look is a
// thread's of its own, because the main one can be what runs in a circle.
const most = Number(process.env.MOST_MB ?? 2000);
new Worker(`setInterval(() => { const mb = process.memoryUsage.rss() / 1e6; if (mb > ${most}) { require('fs').writeSync(2, new Date().toISOString() + ' ended at ' + Math.round(mb) + ' MB of memory\\n'); process.kill(process.pid, 'SIGKILL'); } }, 500)`, { eval: true, resourceLimits: { maxOldGenerationSizeMb: 16 } }).unref();
// The engine takes some 250 MB of memory: it is read when the page is opened, and after the list has gone out, since nothing is
// answered meanwhile (up to 25 s on a full Mac). With IDLE_MINUTES the program ends that long after
// the last question; launchd starts it again at once, without the engine and with the newest files.
let handlers, opened = false, open = 0, rest; const told = new Set();
const engine = () => handlers ??= Promise.all(['find', 'track', 'live', 'note', 'read'].map(async name => ['/api/' + name, (await import(`./api/${name}.mjs`)).default])).then(Object.fromEntries);
const files = { '/': ['index.html', 'text/html'], '/shops.user.js': ['shops.user.js', 'text/javascript'] };

const server = createServer(async (request, response) => {
  const answer = code => { response.statusCode = code; response.end(); }, away = !!home && request.url.startsWith(`/${home.key}/`);
  if (away) request.url = request.url.slice(home.key.length + 1); else if (home && !near(request.socket.remoteAddress)) return answer(404);
  const path = request.url.split('?')[0];
  // A name on the web that leads to this computer is another site's page: it gets nothing.
  if (!away && (home || host === '127.0.0.1') && !/^(localhost|127\.0\.0\.1):\d+$/.test(request.headers.host)) return answer(403);
  // Each open tab asks this once a minute: it is no use of the page and does not keep the program from its rest. The log names each version, and each change of its counts, once.
  if (path === '/version') {
    const newest = /<meta name="version" content="(\w+)">/.exec(readFileSync(new URL('index.html', import.meta.url), 'utf8'))?.[1] ?? '', asks = new URL(request.url, 'http://x').searchParams, has = /^\w{12}$/.exec(asks.get('has'))?.[0], counts = /^(\d{1,3}),(\d{1,3}),(\d{1,3})$/.exec(asks.get('counts')), line = `${has} ${newest} ${counts}`;
    if (has && !told.has(line)) { told.add(line); console.error(`${new Date().toISOString()} a tab holds ${has === newest ? 'the newest page' : `an older page than ${newest}`}, ${has}${counts ? `, and its name counts ${counts[1]} delivered; ${counts[2]} out for delivery, ${counts[3]} lines` : ''}`); }
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); return response.end(newest);
  }
  // Neither is the list's stream, which each open page holds.
  if (path === '/api/list') { if (!home) return answer(204); home.handle(request, response, away); if (opened) { opened = false; setImmediate(() => engine().catch(() => {})); } return; }
  if (path === '/api/link') { if (!home || away) return answer(404); response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return response.end(JSON.stringify(home.link(server.address().port))); }
  request.secret = home?.secret();
  open++; clearTimeout(rest);
  response.on('close', () => { if (!--open && idle && (handlers || opened)) rest = setTimeout(() => process.exit(), idle); });
  if (path.startsWith('/api/')) return engine().then(all => Object.hasOwn(all, path) ? all[path](request, response) : answer(404)).catch(() => answer(500));
  if (!Object.hasOwn(files, path)) return answer(404);
  if (path === '/') { if (home) opened = true; else engine().catch(() => {}); }
  response.writeHead(200, {
    'Content-Type': files[path][1] + '; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  });
  const file = readFileSync(new URL(files[path][0], import.meta.url), 'utf8');
  // The script runs on the page's own address only: it names the one this server has.
  response.end(path === '/' ? file : file.replaceAll(':8410/', `:${server.address().port}/`));
}).listen(Number(process.env.PORT ?? 8410), host || undefined, () => console.log(`http://${home ? 'localhost' : host}:${server.address().port}`));
