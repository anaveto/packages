// The real way: a Firefox of its own with a fresh profile, headless, and Violentmonkey; the script is installed by the page's own button.
// node test/shops-firefox.mjs FIREFOX_BINARY GECKODRIVER VIOLENTMONKEY.xpi [SHOTS_DIR]     (port 8420 must be free; 8410 is the page's own on a Mac with mac.sh)
// AT=https://… runs it against the page online. LIVE=1 runs the driver on the day of delivery instead: the script asks a stand-in for DPD on this computer.
// DAY=OLD_SCRIPT.user.js takes that older script, updates it by the line's own button, signs in at the stand-in and loads the page again: DPD UK's day stands on the line.
// With AT=… and NUMBER=… it does the same on the page online with a real parcel of DPD UK, up to DPD's sign-in.
// READ=fedex:046829870090,speedy:… reads these companies' real pages in a background tab instead; the server is a stand-in that says the company refused.
// What a page names further on, as YunExpress the last company's number (READ=yunexpress:YT1590410247241672), is asked for real at the page's own server on 8410.
// TURNS=1 READ=fedex:046829870090 is a day of delivery in a background tab, about ten minutes: the page's clock runs 15 times as fast, its timers do not; at the sixth question FedEx has the package.
// TEN=1 READ=fedex:046829870090 is ten o'clock in a background tab, about three minutes: the page's clock starts at 9:58; what is asked at 10:00 finds the package at FedEx.
// FIREFOX_BINARY: a Firefox of its own, never the user's, and of another kind than the default browser (https://www.mozilla.org/firefox/, or its Developer Edition); GECKODRIVER: https://github.com/mozilla/geckodriver/releases; the .xpi: https://addons.mozilla.org/firefox/addon/violentmonkey/.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

const [binary, gecko, xpi, shots] = process.argv.slice(2), PAGE = process.env.AT || 'http://127.0.0.1:8420/';
// A Mac gives a clicked link to a running app with the default browser's identity: a test browser with the same one takes it, unseen.
if (process.platform === 'darwin') {
  const read = (...a) => { try { return String(execFileSync('defaults', ['read', ...a], { stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return ''; } };
  const own = read(binary.replace(/MacOS\/[^/]*$/, 'Info'), 'CFBundleIdentifier').trim(), usual = read('com.apple.LaunchServices/com.apple.launchservices.secure', 'LSHandlers').match(/LSHandlerRoleAll = "?([a-z][\w.-]*)"?;\s*LSHandlerURLScheme = https;/i)?.[1];
  assert.notEqual(own.toLowerCase(), usual?.toLowerCase(), 'this Firefox is of the default browser\'s kind and would take the links that are clicked on this Mac');
}
/** The script runs on the page's own address only: here it gets the test's. */
const mine = s => String(s).replaceAll(':8410/', ':8420/');
const PROFILE = mkdtempSync(tmpdir() + '/parcels-profile-'), FF = mkdtempSync(tmpdir() + '/parcels-ff-');
process.on('exit', () => [PROFILE, FF].forEach(d => rmSync(d, { recursive: true, force: true, maxRetries: 5 })));
const READ = process.env.READ?.split(',').map(r => r.split(':'));
const DAY = process.env.DAY, OWNDPD = DAY || process.env.LIVE;
const server = READ || OWNDPD ? await standIn() : spawn(process.execPath, ['server.mjs'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: '8420' }, stdio: ['ignore', 'pipe', 'inherit'] });
/** DEBUG=1: the script tells the stand-in where it ran on a company's page and which status it saw, no address and no answer. */
const noisy = s => s.replace('// @connect      amazon.fr', '// @connect      127.0.0.1\n// @connect      amazon.fr').replace('function onCompany() {', "const note = (...a) => GM_xmlhttpRequest({ method: 'POST', url: 'http://127.0.0.1:8410/said', data: JSON.stringify(['  note', location.hostname, ...a.map(String)]) });\nfunction onCompany() {\n  note('here', GM_getValue('job')?.company, document.hidden, typeof exportFunction, document.readyState);")
  .replace('const heard = (url, status, body) => { try {', "const heard = (url, status, body) => { try { if (c.answer.test(new URL(url, location.href).href)) note('heard', status, body?.length);").replace("kept.since ??= Date.now();\n  } catch {} };", "kept.since ??= Date.now();\n  } catch (e) { note('error', e); } };");
/** FRONT=1: the company's tab in front. NOHOOK=1: the page's own functions stay untouched; what it shows is noted after 14 s. */
const still = s => (process.env.FRONT ? s = s.replace('{ active: false, insert', '{ active: true, insert') : 0, process.env.NOHOOK) ? s.replace('const proto = page.XMLHttpRequest.prototype, open = proto.open,', 'const proto = {}, open = 0,').replace('page.fetch = out(', '({}).fetch = out(').replace('  // The page\'s own questions go out', "  setTimeout(() => note('shows', (document.body?.innerText ?? '').replace(/\\s+/g, ' ').slice(0, 260)), 14000);\n  // The page's own questions go out") : s;
const TEN = process.env.TEN, TURNS = process.env.TURNS || TEN, FAST = TEN ? 'const REAL = Date, by = new REAL().setHours(9, 58, 0, 0) - REAL.now(); Date = class extends REAL { constructor(...a) { a.length ? super(...a) : super(REAL.now() + by); } static now() { return REAL.now() + by; } };' : 'const REAL = Date, from = REAL.now(); Date = class extends REAL { constructor(...a) { a.length ? super(...a) : super(from + (REAL.now() - from) * 15); } static now() { return from + (REAL.now() - from) * 15; } };', hash = t => `'sha256-${createHash('sha256').update(t).digest('base64')}' `;
const FRONT = `<title>Front</title><p>front<script>const say = w => fetch('/said', { method: 'POST', body: JSON.stringify(['front', w, document.visibilityState, document.hasFocus()]) }); say('loaded'); document.onvisibilitychange = () => say('changed'); setInterval(() => say('still'), 120000);</script>`;
let asks = 0, hours;
/** TURNS: a package due today, by the page's own clock, which it sends with each question. */
function dueToday(q, parcels) {
  const now = Number(q.headers['x-now']), iso = m => new Date(now + m * 60000).toISOString(), last = ++asks >= (TEN ? 2 : 6); hours ??= [iso(-20), iso(200)];
  console.log(new Date().toISOString().slice(11, 19), 'asked', asks, 'page clock', iso(0).slice(11, 16), 'hidden', q.headers['x-hidden'], q.headers['x-title']);
  return parcels.map((p, i) => JSON.stringify({ v: 3, i, stage: 'in_transit', scans: [{ time: iso(-300), text: 'On the way', by: last ? 'FedEx' : 'Example' }], carriers: [last ? { id: 'fedex', name: 'FedEx' } : { id: 'example', name: 'Example' }], ...(last && { silent: ['FedEx'] }), also: [], due: hours[1], dueFrom: hours[0], dueBy: 'example', todo: '', again: 30 }) + '\n').join('');
}
async function standIn() {
  const { find } = await import('../track.mjs'), NAMES = { fedex: 'FedEx', yunexpress: 'YunExpress', speedy: 'Speedy', 'royal-mail': 'Royal Mail', parcelforce: 'Parcelforce Worldwide', inpost: 'InPost', usps: 'USPS', 'sf-express': 'SF Express', 'mondial-relay': 'Mondial Relay' };
  const file = f => readFileSync(new URL('../' + f, import.meta.url)), s = createServer(async (q, a) => {
    let body = ''; for await (const d of q) body += d;
    const real = async () => (await fetch('http://127.0.0.1:8410' + q.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })).text();
    if (q.url === '/front') return a.writeHead(200, { 'Content-Type': 'text/html' }).end(FRONT);
    if (READ && q.url === '/api/note') { console.log('note', body.slice(0, 900)); return a.end(); }
    if (TURNS && q.url === '/api/track') return a.end(dueToday(q, JSON.parse(body).parcels));
    if (READ && q.url === '/api/track' && !JSON.parse(body).parcels.some(p => READ.some(r => r[1] === p.number))) { console.log('asked', JSON.stringify(JSON.parse(body).parcels.map(p => [p.number, p.carrier]))); return a.end(await real()); }
    if (q.url === '/api/find') return a.end(JSON.parse(body).company ? await real() : JSON.stringify({ parcels: find(JSON.parse(body).text) }));
    if (q.url === '/api/track' && OWNDPD) return a.end(JSON.parse(body).parcels.map((p, i) => JSON.stringify({ v: 2, i, stage: DAY ? 'in_transit' : 'out_for_delivery', scans: [{ time: new Date(Date.now() - 36e5).toISOString(), text: DAY ? WAY : 'With the driver', by: 'DPD UK' }], carriers: [{ id: 'dpd-uk', name: 'DPD UK' }], also: [], due: '', url: 'https://track.dpd.co.uk/parcels/' + p.number, again: 30 }) + '\n').join(''));
    if (q.url === '/shops.user.js' && OWNDPD) return a.writeHead(200, { 'Content-Type': 'text/javascript' }).end(mine(LIVE));
    if (q.url === '/api/track') return a.end(JSON.parse(body).parcels.map((p, i) => { const id = READ.find(r => r[1] === p.number)?.[0]; return JSON.stringify({ i, why: 'refused', carriers: [{ id, name: NAMES[id] }], again: 30 }) + '\n'; }).join(''));
    if (q.url === '/said') { console.log(body); if (/^\["END/.test(body)) ended(); return a.end(); }
    if (q.url === '/?read') { if (process.env.DEBUG) console.log('the page is opened'); const page = String(file('index.html')).replace("script-src ", 'script-src ' + hash(HOOK()) + hash(FAST)).replace('<title>', () => TURNS ? `<script>${FAST}</script><title>` : '<title>').replace('</html>', () => `<script>${HOOK()}</script></html>`); return a.writeHead(200, { 'Content-Type': 'text/html' }).end(page); }
    a.writeHead(200, { 'Content-Type': q.url === '/' ? 'text/html' : 'text/javascript' }).end(q.url === '/' ? file('index.html') : mine(process.env.DEBUG ? still(noisy(String(file('shops.user.js')))) : file('shops.user.js')));
  }).listen(8420, '127.0.0.1');
  return { kill: () => { s.close(); s.closeAllConnections(); } };
}
const WAY = 'We have your parcel and it\'s on its way to our depot';
/** The profile with script and Violentmonkey, opened again as an ordinary Firefox that nothing steers: companies turn a steered one away. The page's own copy here pastes the numbers and reports. */
const HOOK = () => `(() => { const took = {}, say = (...a) => fetch('/said', { method: 'POST', body: JSON.stringify(a) }), left = new Set(${JSON.stringify(READ.map(r => r[1]))});
document.addEventListener('parcels-read', e => { const d = JSON.parse(e.detail); took[d.id] = [d.company, d.number, Date.now()]; }, true);
document.addEventListener('parcels-told', e => { const d = JSON.parse(e.detail), t = took[d.id], s = Math.round((Date.now() - t[2]) / 100) / 10; if (!(HOUSE[t[0]] && ['refused', 'slow'].includes(d.error))) left.delete(t[1]); // parcelsapp's page follows say(t[0], t[1], s + ' s since asked', d.error || d.stage, d.scans?.length, d.scans?.[0], d.due, d.dueFrom, d.signature);
  const fin = () => running ? setTimeout(fin, 300) : say('END', navigator.webdriver, document.hidden, document.title, ...[...document.querySelectorAll('summary')].map(s => s.innerText.replace(/\\s*\\n\\s*/g, ' | '))); if (!left.size) setTimeout(fin, 500); });
setTimeout(() => { field.value = ${JSON.stringify(READ.map(r => r[2] ? decodeURIComponent(r[2]) : r[1]).join('\n'))}; document.getElementById('add').requestSubmit(); setTimeout(() => document.getElementById('all').click(), 1500); }, 6000);
${TURNS ? `const real = window.fetch; window.fetch = (u, o = {}) => real(u, /api.track/.test(u) ? { ...o, headers: { ...o.headers, 'x-now': String(Date.now()), 'x-hidden': String(document.hidden), 'x-title': document.title } } : o);` : ''} })()`;
let ended; const end = new Promise(go => { ended = go; });
async function readAll() {
  await call('DELETE', ''); session = ''; await sleep(1500);
  // On a Mac at full load a background tab's process gets no time at all: here it runs like any other. No page can see this.
  if (!process.env.LOW) appendFileSync(PROFILE + '/user.js', '\nuser_pref("threads.lower_mainthread_priority_in_background.enabled", false);\n');
  const own = spawn(binary, ['-headless', '-no-remote', '-profile', PROFILE, ...(TURNS ? [PAGE + 'front'] : []), PAGE + '?read'], { stdio: ['ignore', 'ignore', 'pipe'] }); let over, words = ''; own.stderr.on('data', d => { words = (words + d).slice(-600); }); own.on('exit', code => { if (!over) { console.log('the second Firefox ended by itself,', code, words); ended(); } });
  const late = setTimeout(() => { console.log('no end'); ended(); }, (TURNS ? 1500 : Math.min(READ.length * 47 + 25, 420)) * 1000); await end; clearTimeout(late); await sleep(500); over = true; own.kill();
}
// A stand-in for a shop that is signed in to: sets cookies as shops do and tells which came back.
const PROBE = `// ==UserScript==
// @name probe
// @namespace probe
// @match ${PAGE}*
// @grant GM_xmlhttpRequest
// @connect localhost
// ==/UserScript==
GM_xmlhttpRequest({ url: 'http://localhost:8411/order', onload: r => { document.documentElement.dataset.probe = JSON.stringify([r.responseText, r.responseHeaders]); }, onerror: () => { document.documentElement.dataset.probe = 'error'; } });`;
/** LIVE and DAY: the page's script with DPD's address turned to this computer, and DPD's answers; its map forwards to a picture whose address holds the van. */
const LIVE = OWNDPD && readFileSync(new URL('../shops.user.js', import.meta.url), 'utf8').replace('https://apis.track.${name}.co.uk/v1', 'http://localhost:8411/v1').replace('// ==/UserScript==', '// @connect localhost\n// ==/UserScript=='), dpd = [];
const stand = createServer((q, a) => {
  if (q.url === '/old.user.js') return a.writeHead(200, { 'Content-Type': 'text/javascript' }).end(process.env.AT ? readFileSync(DAY) : mine(readFileSync(DAY)));
  if (q.url === '/live.user.js') return a.writeHead(200, { 'Content-Type': 'text/javascript' }).end(mine(LIVE));
  if (q.url.startsWith('/v1/')) {
    dpd.push(q.url); const json = data => a.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data })), signed = /sessionId=in/.test(q.headers.cookie);
    if (q.url.startsWith('/v1/reference')) return json([{ parcelCode: '15500000000001*20001' }]);
    if (q.url.startsWith('/v1/track')) { a.setHeader('Set-Cookie', 'sessionId=in; HttpOnly; Path=/; Max-Age=9999'); return json({}); }
    if (q.url.startsWith('/v1/routes')) return json({ completedDeliveryStops: 17 });
    if (q.url.startsWith('/v1/map/route')) return a.writeHead(302, { Location: 'http://localhost:8411/static/url-' + encodeURIComponent('https://x/v1/markers/driver.png(-0.02,51.47)') + '/auto/600x400' }).end();
    if (q.url.endsWith('/parcelevents')) return json([{ eventDate: new Date(Date.now() - 36e5).toISOString().slice(0, 19).replace('T', ' '), eventText: DAY ? WAY : 'With the driver', eventLocation: 'DPD' }]);
    if (DAY) return json({ parcelStatusType: 0, trackingStatusCurrent: WAY, ...(signed && { deliveryDetails: {}, estimatedDeliveryDate: new Date(Date.now() + 864e5).toISOString().slice(0, 10), parcelStatusHtml: 'We have your parcel, and it\'s on its way to our <b>Greenwich</b> depot' }) });
    return json(signed ? { deliveryDetails: { address: { addressPoint: { latitude: 51.4779, longitude: 0.0015 } } }, outForDeliveryDetails: { mapAvailable: true }, deliveryDepot: { route: { routeCode: '0001*1*1*3600', stop: { stopNumber: 23, estimatedMinsToStop: 40 } } } } : {});
  }
  if (q.url === '/signin') return a.writeHead(200, { 'Set-Cookie': ['session=in; HttpOnly; Path=/; Max-Age=9999', 'lax=in; SameSite=Lax; Path=/; Max-Age=9999'] }).end('signed in');
  if (q.url === '/probe.user.js') return a.writeHead(200, { 'Content-Type': 'text/javascript' }).end(PROBE);
  a.writeHead(200, { 'Set-Cookie': '_m_h5_tk=abc_1; Path=/' }).end('cookies: ' + (q.headers.cookie ?? 'none'));
}).listen(8411, 'localhost');
const driver = spawn(gecko, ['--port', '4455', '--allow-system-access', '--profile-root', FF], { stdio: 'ignore' });
const sleep = ms => new Promise(go => setTimeout(go, ms));
let session = ''; const call = async (method, path, body) => { const r = await fetch('http://127.0.0.1:4455/session' + session + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }), { value } = await r.json(); if (value?.error) throw Error(`${path}: ${value.error}: ${value.message}`); return value; };
const run = (script, ...args) => call('POST', '/execute/sync', { script, args }), go = url => call('POST', '/url', { url });
const until = async (what, f, times = 32) => { for (let i = 0; i < times; i++) { const v = await f().catch(() => null); if (v) return v; await sleep(250); } throw Error('not seen: ' + what); };
const click = async (css, words) => { const e = await until(words, () => run('return [...document.querySelectorAll(arguments[0])].find(e => e.textContent.includes(arguments[1]) && e.offsetWidth)', css, words)); await call('POST', `/element/${Object.values(e)[0]}/click`, {}); };
/** Pasted, then "Refresh all": nothing is asked before. */
const press = () => click('button', 'Refresh all'), paste = async text => { const n = await run('return document.querySelectorAll("summary").length'); await run('document.getElementById("field").value = arguments[0]; document.getElementById("add").requestSubmit()', text); await until('the lines', () => run('return document.querySelectorAll("summary").length > arguments[0]', n)); await press(); };
const windows = () => call('GET', '/window/handles'), enter = handle => call('POST', '/window', { handle });
const shot = async name => shots && writeFileSync(`${shots}/${name}.png`, Buffer.from(await call('GET', '/screenshot'), 'base64'));
/** Violentmonkey's own install page, in the tab it opens. */
const used = new Set();
async function confirm() {
  await until('the install page', async () => { for (const h of await windows()) if (!used.has(h)) { await enter(h); if (/^moz-extension:.*confirm/.test(await call('GET', '/url'))) { used.add(h); return true; } } });
  // WebDriver may not touch an extension's page: the browser's own side presses its button there.
  await call('POST', '/moz/context', { context: 'chrome' });
  const press = `const done = arguments[arguments.length - 1], m = gBrowser.selectedBrowser.messageManager, heard = r => { m.removeMessageListener('pressed', heard); done(r.data); }; m.addMessageListener('pressed', heard);
    m.loadFrameScript('data:,' + encodeURIComponent('const b = [...content.document.querySelectorAll("button")], x = b.find(b => /^(Confirm|Install|Reinstall|Update)/.test(b.textContent.trim()) && !b.disabled); const said = b.map(b => b.textContent.trim()).join(" / "); sendAsyncMessage("pressed", [!!x, said]); x && x.click();'), false);`;
  let said; try { await until('its button', async () => { const r = await call('POST', '/execute/async', { script: press, args: [] }); said = r[1]; return r[0]; }).catch(e => { throw Error(e.message + ' among ' + said); }); }
  finally { await sleep(1000); await run('gBrowser.selectedTab = gBrowser.tabs[0]'); await call('POST', '/moz/context', { context: 'content' }); }
  return said;
}
/** The scripts Violentmonkey holds, by the names on its own page. */
/** Every tab with its title and address. */
async function tabs() {
  await call('POST', '/moz/context', { context: 'chrome' });
  try { return await run('return gBrowser.tabs.map(t => t.label + " | " + t.linkedBrowser.currentURI.spec.slice(0, 80))'); } finally { await call('POST', '/moz/context', { context: 'content' }); }
}
/** Violentmonkey stops the loading of the script's address: no tab may be left standing empty. */
async function noneEmpty(before) {
  await sleep(4000); const now = await tabs(), empty = all => all.filter(t => / \| about:blank$/.test(t)).length;
  console.log('tabs before', before, 'and after', now); assert.equal(empty(now), empty(before), 'an empty tab is left');
}
async function scripts() {
  await call('POST', '/moz/context', { context: 'chrome' });
  try { return await run(`const at = WebExtensionPolicy.getActiveExtensions().find(e => /violentmonkey/i.test(e.name)).getURL('options/index.html'), tab = gBrowser.addTab(at, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
    return new Promise(go => { setTimeout(() => { const m = tab.linkedBrowser.messageManager; m.addMessageListener('names', r => { gBrowser.removeTab(tab); go(r.data); }); m.loadFrameScript('data:,' + encodeURIComponent('sendAsyncMessage("names", [...content.document.querySelectorAll(".script")].map(e => e.innerText.split(String.fromCharCode(10)).filter(Boolean).slice(0, 4).join(" | ")))'), false); }, 2500); });`); }
  finally { await call('POST', '/moz/context', { context: 'content' }); }
}
try {
  await until('geckodriver', () => fetch('http://127.0.0.1:4455/status').then(r => r.ok));
  const made = await call('POST', '', { capabilities: { alwaysMatch: { 'moz:firefoxOptions': { binary, args: ['-headless', ...(READ ? ['-profile', PROFILE] : [])], prefs: { 'app.update.disabledForTesting': true, ...(LIVE && !process.env.AT && { 'network.dns.localDomains': 'tile.openstreetmap.org,www.amazon.co.uk,apis.track.dpd.co.uk,apis.track.dpdlocal.co.uk,api.mapbox.com' }) } } } } }); session = '/' + made.sessionId;
  console.log('Firefox', made.capabilities.browserVersion, 'headless', made.capabilities['moz:headless']);
  await call('POST', '/moz/addon/install', { path: xpi, temporary: false }); await sleep(1500);
  const main = (await windows())[0]; await enter(main); await go(PAGE);
  if (READ) { await call('POST', '/window/new', { type: 'tab' }).then(w => enter(w.handle)); await run('location.href = arguments[0]', PAGE + 'shops.user.js'); await confirm(); await readAll(); throw 'read'; }
  if (DAY) {
    const line = () => run('return document.querySelector("summary").innerText.replace(/\\s*\\n\\s*/g, " | ")'), version = () => run(`return new Promise(done => { document.addEventListener('parcels-shops', e => done(JSON.parse(e.detail).version), { once: true }); document.dispatchEvent(new Event('parcels-page')); setTimeout(() => done('no script'), 1500); })`), has = words => () => run('return document.body.innerText.includes(arguments[0])', words);
    await run(`localStorage.setItem('parcels-gone', JSON.stringify(['https://www.amazon.co.uk/your-orders/orders?timeFilter=months-3']))`);
    await call('POST', '/window/new', { type: 'tab' }).then(w => enter(w.handle)); await run('location.href = arguments[0]', 'http://localhost:8411/old.user.js'); await confirm(); await enter(main); await go(PAGE); console.log('installed', await version());
    if (process.env.AT) { await run(`localStorage.setItem('parcels', JSON.stringify([{ n: arguments[0], c: { id: 'dpd-uk', name: 'DPD UK' }, name: 'A package', added: Date.now() }]))`, process.env.NUMBER); await go(PAGE); await press(); await sleep(25000); }
    else { await paste('15500000000001'); await until('the line', has('on its way to our depot')); } console.log(await line());
    await run('document.querySelector("summary").click()'); await until('the button', has('Update the script')); await shot('ff-day-old'); await until('the end of the questions', () => run('return !document.querySelector(".again[aria-busy=true]") && !/being/.test(document.getElementById("count").textContent)'), 400); { const had = await tabs(); await click('a', 'Update the script'); console.log('Violentmonkey shows', await confirm()); await noneEmpty(had); } await enter(main); console.log('back on the page', await until('loaded by itself', () => run('return !document.body.innerText.includes("Update the script")'), 240), 'updated to', await version()); console.log('scripts there:', await scripts()); await press();
    await run('document.querySelector("summary").click()'); if (process.env.AT) await sleep(20000); await until('the way to sign in', has('type the postcode there')); console.log(await line()); await shot('ff-day-out');
    if (process.env.AT) { console.log(await run('return document.querySelector(".panel").innerText.replace(/\\s*\\n\\s*/g, " | ")')); throw Object.assign(Error(), { fine: true }); }
    await go('http://localhost:8411/v1/track'); await go(PAGE); await press(); await until('the day', has('due tomorrow')); console.log(await line()); await shot('ff-day-in'); console.log(dpd); throw Object.assign(Error(), { fine: true });
  }
  if (LIVE) {
    await run(`localStorage.setItem('parcels-gone', JSON.stringify(['https://www.amazon.co.uk/your-orders/orders?timeFilter=months-3'])); localStorage.setItem('parcels', JSON.stringify([{ n: '15500000000001', added: Date.now(), t: Date.now(), door: 'AB1 2CD', a: { stage: 'out_for_delivery', scans: [{ text: 'With the driver' }], carriers: [{ id: 'dpd-uk', name: 'DPD UK' }], also: [] } }]))`);
    await call('POST', '/window/new', { type: 'tab' }).then(w => enter(w.handle)); await run('location.href = arguments[0]', 'http://localhost:8411/live.user.js'); await confirm(); await enter(main); await go(PAGE); await press();
    await until('the stops on the line', () => run('return document.querySelector(".news").textContent.includes("5 stops before you")')); await until('the map', () => run('return document.querySelectorAll("details[open] .map i").length === 2'));
    console.log(await run('return [document.querySelector("summary").innerText.replace(/\\s*\\n\\s*/g, " | "), document.querySelector(".ride p").textContent, document.querySelector(".map [role=img]").ariaLabel]'), dpd); await shot('ff-live');
    throw Object.assign(Error(), { fine: true });
  }
  await paste('https://www.amazon.co.uk/progress-tracker/package?itemId=madeup&orderId=203-0000000-0000001\nhttps://www.amazon.co.uk/progress-tracker/package?itemId=madeup&orderId=203-0000000-0000002');
  await until('the button', () => run('return document.body.innerText.includes("Install the script")')); await shot('ff-before');
  { const had = await tabs(); await click('a', 'Install the script'); await confirm(); await noneEmpty(had); } await enter(main);
  await until('the page loaded anew by itself', () => run('return !document.body.innerText.includes("Install the script") && document.body.innerText.includes("Refresh all")')); await sleep(2500);
  assert.ok(await run('return [...document.querySelectorAll("summary")].every(s => !s.querySelector("a")) && !/being/.test(document.getElementById("count").textContent)'), 'nothing is asked before the press'); console.log('back on the page', await run('return [...document.querySelectorAll("summary")].map(s => s.innerText.replace(/\\s*\\n\\s*/g, " | "))')); await press();
  await until('both answers', () => run('return document.querySelectorAll("summary a").length === 2 && !/being/.test(document.getElementById("count").textContent)'));
  console.log(await run('return [...document.querySelectorAll("summary")].map(s => s.innerText.replace(/\\s*\\n\\s*/g, " | "))')); await shot('ff-after');
  assert.equal(await run('return [...document.querySelectorAll("summary a")].filter(a => a.textContent === "Sign in at Amazon").length'), 2);
  await go('http://localhost:8411/signin'); await call('POST', '/window/new', { type: 'tab' }).then(w => enter(w.handle)); await run('location.href = arguments[0]', 'http://localhost:8411/probe.user.js'); await confirm();
  await enter(main); await go(PAGE); const [body, headers] = JSON.parse(await until('the probe', () => run('return document.documentElement.dataset.probe')));
  console.log('stand-in shop got', body, '; set-cookie visible to the script:', /set-cookie/i.test(headers)); assert.match(body, /session=in/); assert.match(body, /lax=in/);
  if (process.env.PASTE) { await paste(process.env.PASTE); await sleep(6000); console.log(await run('return [...document.querySelectorAll("summary")].map(s => s.innerText.replace(/\\s*\\n\\s*/g, " | "))')); }
  console.log('ok');
} catch (e) { if (e === 'read') ; else if (e.fine) console.log('ok'); else { process.exitCode = 1; console.log('FAIL', e.message); console.log(await call('GET', '/url').catch(String)); console.log(await run('return document.body.innerText').then(t => t.replace(/\s*\n\s*/g, ' | ')).catch(String)); await shot('ff-fail').catch(() => {}); } }
finally { if (session) await call('DELETE', '').catch(() => {}); driver.kill(); server.kill(); stand.close(); stand.closeAllConnections(); }
