// The driver on the day of delivery. Headless Firefox, the page's own server, answers in the shape of the companies'; places are made up
// (Greenwich) and the test answers the map's tiles itself: no request leaves this computer. SHOTS=folder saves pictures.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { firefox } from 'playwright-core';
import { live } from '../live.mjs';
import * as pages from './shops/pages.mjs';

const SCRIPT = readFileSync(new URL('../shops.user.js', import.meta.url), 'utf8'), NOW = new Date('2026-12-28T12:00:00Z'), UK = 'https://www.amazon.co.uk', DPD = 'https://apis.track.dpd.co.uk/v1';
const ORDER = '203-0000000-0000001', LINK = `${UK}/progress-tracker/package?itemId=abc&orderId=${ORDER}`, NUMBER = '15500000000001', HOME = [51.4779, 0.0015];
const TILE = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><path fill="#f2efe9" stroke="#bbb" d="M0 0h256v256H0z"/><path stroke="#fff" stroke-width="9" d="M0 90h256M120 0v256"/><text x="20" y="140" font-size="16">Tile road</text></svg>';
const sleep = ms => new Promise(go => setTimeout(go, ms));
/** The page draws the same numbers in each run (mulberry32); DRAW=NUMBER gives others. Until 31 December 2026 a turn fell now and then into the moment in which a test loaded the page anew. */
const DRAWS = `{ let s = ${Number(process.env.DRAW ?? 1)}; Math.random = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }`;
let app, server, address;
before(async () => {
  server = spawn(process.execPath, ['server.mjs'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  [app, address] = await Promise.all([firefox.launch(), new Promise(go => server.stdout.once('data', d => go(String(d).trim())))]);
});
after(async () => { await app?.close(); server?.kill(); });

/** `world` is what the companies know now; the test changes it, moves the clock on and presses "Refresh all". */
async function open(world, { width = 1280, scheme = 'light', script = SCRIPT, turns = true } = {}) {
  const context = await app.newContext({ viewport: { width, height: 844 }, colorScheme: scheme, timezoneId: 'Europe/London' }), page = await context.newPage(), w = { page, context, world, tiles: [], sent: [], asked: [], fed: [], every: [], errors: [] };
  page.setDefaultTimeout(20000); page.on('pageerror', e => w.errors.push(String(e))); page.on('console', m => m.type() === 'error' && w.errors.push(m.text()));
  page.on('request', r => { w.every.push(r.url().replace(new URL(address).origin, '')); if (r.method() === 'POST' && !r.url().endsWith('/api/note')) w.sent.push(r.url() + ' ' + r.postData()); if (!r.url().startsWith(address) && !/^data:|^https:\/\/tile\.openstreetmap\.org\//.test(r.url())) w.errors.push('request to ' + r.url()); });
  await page.route('https://tile.openstreetmap.org/**', async route => { w.tiles.push([route.request().url(), (await route.request().allHeaders()).referer]); await route.fulfill({ contentType: 'image/svg+xml', body: TILE }); });
  await page.route('**/api/track', route => { const { parcels } = route.request().postDataJSON(); route.fulfill({ body: parcels.map((p, i) => JSON.stringify({ i, again: 30, ...world.track(p) })).join('\n') + '\n' }); });
  await page.route('**/api/live', route => route.fulfill({ json: world.live(route.request().postDataJSON()) }));
  await page.exposeFunction('companyAnswers', async (url, request) => {
    if (/your-orders\/orders/.test(url)) { w.fed.push(url); return { status: 200, url, text: await (world.feed?.(url) ?? pages.orders([])) }; }
    w.asked.push(url.replace(/^https:\/\/[^/]+/, '') + (request.data ? ' ' + request.data : '')); await sleep(5);
    const a = await (url.startsWith(UK) ? world.amazon(url, request) : world.dpd(url)); return typeof a === 'string' ? { status: 200, url, text: a } : { status: 200, url, text: '', ...a };
  });
  await page.addInitScript(`window.GM_addValueChangeListener = () => {}; window.GM_xmlhttpRequest = o => companyAnswers(o.url, { method: o.method, data: o.data }).then(a => o.onload({ status: a.status, finalUrl: a.url, responseText: a.text, response: o.responseType ? new Uint8Array(a.bytes || []).buffer : a.text, responseHeaders: a.headers || '' }), o.onerror);\n${script}`);
  // Their packages are on the road today, and these tests ask what a press alone does: without a network no package gets its turn.
  if (!turns) await page.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
  await page.addInitScript(DRAWS); await page.clock.install({ time: NOW }); await page.goto(address);
  w.add = async text => { const before = await page.evaluate(t => { const n = list.length; document.getElementById('field').value = t; document.getElementById('add').requestSubmit(); return n; }, text); for (let i = 0; i < 100 && await page.evaluate(() => list.length) === before; i++) await sleep(50); };
  w.paste = async text => { await w.add(text); await page.waitForFunction(() => !running); };
  w.load = async () => { await page.reload(); await page.locator('#all').click(); };
  w.lines = () => page.locator('summary').allInnerTexts().then(all => all.map(t => t.replace(/\s*\n\s*/g, ' | ').replace(/ \| (?:Refresh|Asking)(?= \||$)/, '')).sort());
  w.see = async (pattern, not) => { let l; for (let i = 0; i < 100; i++) { l = (await w.lines()).join('\n'); if (pattern.test(l) !== !!not) return l; await sleep(100); } throw Error(`${pattern} ${not ? 'still' : 'not'} in\n${l}`); };
  /** Until `is()` holds, 20 seconds at most; the assertion after it tells what was there instead. */
  w.until = async is => { for (let i = 0; i < 400 && !await is(); i++) await sleep(50); };
  /** Every request that the page has made until now is heard: one more, made after them, has come. */
  w.heard = (on = page) => Promise.all([on.waitForRequest(/heard=/), on.evaluate(() => { fetch('version?heard=1').catch(() => {}); })]);
  w.idle = (on = page) => on.waitForFunction(() => !running);
  w.pass = async minutes => { await page.clock.runFor(minutes * 60000 + 11000); await sleep(150); }; // fixed wait: what is asked by itself after that time, if anything is, comes meanwhile
  w.ask = async (minutes = 2) => { await w.pass(minutes); await page.locator('#all').click(); await w.idle(); await w.heard(); };
  w.dot = name => page.evaluate(n => [...document.querySelectorAll('.map i')].filter(i => i.dataset.name === n).map(i => { const r = i.getBoundingClientRect(), m = i.closest('.map').getBoundingClientRect(); return [r.x + 8 - m.x, r.y + 8 - m.y, m.width, m.height].map(Math.round); }), name);
  w.shot = async name => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}-${scheme}.png` });
  w.end = async () => { assert.deepEqual(w.errors, []); await context.close(); };
  return w;
}
const json = data => ({ text: JSON.stringify(data) });
/** Amazon: v { stops, at, state, time, delivered }; refuse: how many tokens in a row are refused. */
const amazon = v => (url, r) => {
  if (r.method !== 'POST') return pages.track({ order: ORDER, code: v.delivered ? 'DELIVERED' : 'OUT_FOR_DELIVERY', promise: v.delivered ? 'Delivered today' : 'Now arriving today 2 PM - 3 PM', company: 'Amazon', number: 'UK0000000001', state: { trackingId: 'UK0000000001' } });
  if (v.refuse-- > 0) return json({ value: { stops: 0 }, responseCode: 'INVALID_TOKEN', success: false });
  const at = v.at && { latitude: v.at[0], longitude: v.at[1], locationTime: v.time ?? Math.floor(Date.now() / 1000) };
  return json({ packageLocationDetails: v.stops === undefined && !v.at && !v.delivered ? null : { transporterDetails: { geoLocation: at ?? null }, destinationAddress: { geoLocation: { latitude: HOME[0], longitude: HOME[1] } }, trackingObjectState: v.delivered ? 'DELIVERED' : v.state ?? 'PICKED_UP', stopsRemaining: v.stops ?? null }, responseCode: 'SUCCESS', success: true });
};
/** DPD: v { own, done, at, window, minutes, signed, after: postcode that signs in, limit } */
const dpd = v => url => {
  const u = new URL(url), path = u.pathname.replace('/v1', '');
  if (v.limit) return { status: 429 };
  if (path === '/reference') return json({ data: [{ parcelCode: NUMBER + '*20001' }] });
  if (path === '/track') { if (u.searchParams.get('postcode') === v.after) v.signed = true; return json({ data: {} }); }
  if (path === '/routes/0001*1*1*3600') return json({ data: { completedDeliveryStops: v.done } });
  if (path === '/map/route') return v.bytes ? { bytes: v.bytes, headers: 'Content-Type: image/png\r\n', url: 'https://api.mapbox.com/other' } : { url: `https://api.mapbox.com/styles/v1/x/static/url-${encodeURIComponent(`https://apis.track.dpd.co.uk/v1/markers/driver.png(${v.at[1]},${v.at[0]})`)}/auto/600x400` };
  if (path === `/parcels/${NUMBER}*20001/parcelevents`) return json({ data: v.events ?? [{ eventDate: '2026-12-28 08:00:00', eventText: v.delivered ? 'Left with a neighbour' : 'With the driver', eventLocation: 'DPD' }] });
  assert.equal(path, `/parcels/${NUMBER}*20001`);
  if (v.way) return json({ data: { parcelStatusType: 0, trackingStatusCurrent: v.way, ...(v.signed && { deliveryDetails: {}, ...v.signed }) } });
  return json({ data: { trackingStatusCurrent: v.delivered ? 'Left with a neighbour' : 'With the driver', parcelStatusType: v.delivered ? 2 : 6, ...(v.signed && { deliveryDetails: { address: { addressPoint: { latitude: HOME[0], longitude: HOME[1] } } }, outForDeliveryDetails: { mapAvailable: !!v.at || !!v.bytes }, deliveryDepot: { route: { routeCode: '0001*1*1*3600', stop: { ...(v.window && { deliveryWindowFrom: `2026-12-28 ${v.window[0]}:00`, deliveryWindowTo: `2026-12-28 ${v.window[1]}:00` }), stopNumber: v.own, estimatedMinsToStop: v.minutes } } } }) } });
};
const brought = (id, name) => v => () => ({ stage: v.delivered ? 'delivered' : 'out_for_delivery', scans: [{ time: '2026-12-28T08:00:00Z', text: v.delivered ? 'Left with a neighbour' : 'With the driver' }], carriers: [{ id, name }], url: 'https://track.dpd.co.uk/parcels/' + NUMBER, also: [] });
const byDpd = brought('dpd-uk', 'DPD UK'), nobody = () => { throw Error('nobody is to be asked'); };

describe('the driver on the day of delivery', { concurrency: 2 }, () => {
for (const [width, scheme] of [[1280, 'light'], [390, 'dark'], [390, 'light'], [1280, 'dark']]) test(`a day with two drivers, ${width} px, ${scheme}`, async () => {
  const a = {}, d = { signed: true, own: 23 }, w = await open({ amazon: amazon(a), dpd: dpd(d), track: byDpd(d), live: nobody }, { width, scheme });
  // No van on the road: the lines are as every day, no map, no tile.
  await w.paste(`${LINK}\n${NUMBER}`); await w.see(/due today, 14:00–15:00/); await w.ask(); assert.equal((await w.lines()).filter(l => /With the driver|Now arriving/.test(l)).length, 2);
  // DPD names the hour, still no van.
  d.window = ['13:20', '14:20']; await w.ask(); await w.see(/due today, 13:20–14:20/); assert.equal(await w.page.locator('.map, details[open]').count(), 0); assert.deepEqual(w.tiles, []);
  // Both are on the road: seen on the line, open with the map.
  Object.assign(a, { stops: '12', at: [51.5, 0.03] }); Object.assign(d, { done: 10, minutes: 96, at: [51.45, -0.05] }); await w.ask();
  let l = await w.see(/12 stops before you · 14:00–15:00[^]*12 stops before you · 13:20–14:20|12 stops before you · 13:20–14:20[^]*12 stops before you · 14:00–15:00/); assert.ok(!/due today/.test(l), l);
  await w.page.locator('.map').nth(1).waitFor(); assert.equal(await w.page.locator('details[open]').count(), 2); assert.match(await w.page.locator('.ride').allInnerTexts().then(t => t.join('\n')), /12 stops before you · Driver \d\.\d km away · about 13:\d\d · 13:20–14:20 · position as of 12:\d\d/);
  assert.match((await w.page.locator('.map [role=img]').evaluateAll(all => all.map(e => e.ariaLabel))).join(), /Driver 3\.2 km away, 12 stops before you/);
  for (const map of await w.page.locator('.map').all()) { const n = await map.locator('img').count(); assert.ok(n >= 1 && n <= 6, n + ' tiles'); assert.ok(await map.locator('img').evaluateAll(async all => { await Promise.all(all.map(i => i.decode())); return true; })); }
  for (const name of ['Driver', 'Home']) for (const [x, y, wide, high] of await w.dot(name)) assert.ok(x > 20 && y > 20 && x < wide - 20 && y < high - 20, `${name} at ${x}, ${y} of ${wide} × ${high}`);
  assert.ok(w.tiles.every(([url, from]) => from === new URL(address).origin + '/' && +url.split('/')[3] <= 14), JSON.stringify(w.tiles[0])); await w.shot('day-12');
  // Five stops: count, place and time move on.
  const before = [await w.dot('Driver'), await w.dot('Home')]; Object.assign(a, { stops: '5', at: [51.487, 0.012] }); Object.assign(d, { done: 17, minutes: 40, at: [51.47, -0.02], window: ['13:00', '14:00'] }); await w.ask();
  l = await w.see(/5 stops before you · 13:00–14:00/); assert.match(l, /5 stops before you · 14:00–15:00/); assert.notDeepEqual([await w.dot('Driver'), await w.dot('Home')], before); await w.shot('day-5');
  assert.ok(await w.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // Closed by hand one stays closed.
  await w.page.locator('summary', { hasText: NUMBER }).locator('.name').click(); Object.assign(a, { stops: null, state: 'YOU_ARE_NEXT', at: [51.4785, 0.002] }); d.done = 22; await w.ask();
  l = await w.see(/You are next[^]*You are next/); assert.equal(await w.page.locator('details[open]').count(), 1); await w.shot('day-next');
  // What was seen stands in no store, no link and no request to the page's server.
  const kept = JSON.stringify(w.sent) + await w.page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + (handOver.toString() && JSON.stringify(list))); assert.ok(!/51\.4|51\.5|0\.0015|"driver"|"home"|"stops"|api\/live/.test(kept), kept);
  a.delivered = d.delivered = true; d.at = undefined; await w.ask(); await w.see(/Delivered[^]*Delivered/); assert.equal(await w.page.locator('.map, .ride').count(), 0); assert.ok(!/before you|next/.test((await w.lines()).join()));
  const asked = w.asked.length, tiles = w.tiles.length; await w.pass(5); assert.deepEqual([w.asked.length, w.tiles.length], [asked, tiles], 'nothing is asked after the delivery'); await w.end();
});
test('Amazon: the driver is asked once with each refresh; a refused token once and twice; no count; no place; an old place', async () => {
  const v = { stops: '5', at: [51.487, 0.012], refuse: 1 }, w = await open({ amazon: amazon(v), track: nobody, dpd: nobody }), posts = () => w.asked.filter(a => / trackingId=/.test(a)).length, loads = () => w.asked.length - posts();
  await w.paste(LINK); await w.see(/5 stops before you · 14:00–15:00 · as of 12:00/); assert.deepEqual([loads(), posts()], [3, 2]); assert.match(w.asked.find(a => /trackingId/.test(a)), /map-tracking-deans-proxy trackingId=UK0000000001&csrfToken=tok%2Fen%2B1234567%3D%3D$/);
  await w.ask(3); assert.equal(posts(), 3); assert.ok(loads() <= 5, loads() + ' pages');
  v.stops = null; await w.ask(1); await w.see(/Driver 1\.\d km away · 14:00–15:00/); v.time = +NOW - 14 * 60000; await w.ask(1); await w.page.getByText('position as of 11:46').waitFor(); await w.see(/km away · 14:00–15:00 · as of 11:46/);
  const tiles = w.tiles.length; Object.assign(v, { stops: '1', at: undefined }); await w.ask(1); await w.see(/1 stop before you/); assert.equal(await w.page.locator('.map').count(), 0, 'no empty map'); assert.equal(w.tiles.length, tiles);
  v.refuse = 2; await w.ask(1); await w.page.getByText('Amazon gave no live position.').waitFor(); assert.match((await w.lines())[0], /Out for delivery.*due today, 14:00–15:00/); const n = posts(); await w.pass(60); assert.equal(posts(), n); await w.ask(1); await w.see(/1 stop before you/); assert.equal(posts(), n + 1); await w.end();
});
test('but on its day of delivery nothing is asked by itself: three hours in view, coming back to the tab; one press asks for all, once each', async () => {
  const d = { signed: true, own: 23, done: 10, at: [51.45, -0.05] }, w = await open({ amazon: amazon({ stops: '5', at: [51.487, 0.012] }), dpd: dpd(d), track: byDpd(d), live: nobody }, { turns: false }), asked = () => [w.asked.length, w.sent.length];
  await w.paste(`${LINK}\n${NUMBER}`); await w.see(/5 stops[^]*12 stops|12 stops[^]*5 stops/); await sleep(400); const n = asked(); await w.pass(180);
  for (const hidden of [true, false]) await w.page.evaluate(y => { Object.defineProperty(document, 'hidden', { value: y, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); for (const e of ['blur', 'focus', 'pageshow', 'online']) dispatchEvent(new Event(e)); }, hidden);
  await w.pass(2); assert.deepEqual(asked(), n); assert.ok((await w.lines()).every(l => /as of 12:00/.test(l)), (await w.lines()).join());
  await w.page.locator('#all').click(); await w.see(/as of 15:0\d[^]*as of 15:0\d/); await sleep(300); assert.equal(w.sent.length, n[1] + 1); assert.equal(w.asked.filter(a => /map\/route/.test(a)).length, 2); assert.equal(w.asked.filter(a => /parcelevents/.test(a)).length, 2); await w.end();
});
test('a shop not reached is asked no more by itself; the state stays, the next press asks once', async () => {
  let down = false; const w = await open({ amazon: () => { if (down) throw Error('no network'); return pages.track({ order: ORDER, code: 'SHIPPED', promise: 'Arriving tomorrow', company: 'Amazon' }); }, track: nobody, dpd: nobody });
  await w.paste(LINK); await w.see(/Dispatched/); assert.equal(w.asked.length, 1); down = true; await w.ask(1); assert.equal(w.asked.length, 2); await w.pass(120); assert.equal(w.asked.length, 2);
  assert.match((await w.lines())[0], /^Dispatched/); down = false; await w.ask(1); assert.equal(w.asked.length, 3); assert.equal(await w.page.evaluate(() => list.find(p => !p.feed).f), null); await w.end();
});
test('a new package is asked at once, for itself alone; loading, saving, coming back, hours and the script ask nothing', async () => {
  const d = { own: 23, done: 10, at: [51.45, -0.05], after: 'AB1 2CD' }, w = await open({ amazon: amazon({ stops: '5', at: [51.487, 0.012] }), dpd: dpd(d), track: byDpd(d), live: nobody }, { turns: false });
  const outside = () => w.every.filter(u => !/^\/(?:$|favicon|icon|version|api\/find$|api\/list\?)|^data:/.test(u)), count = () => [w.asked, w.fed, w.tiles, outside()].map(l => l.length), text = () => w.page.locator('#count').innerText();
  const back = async () => { for (const hidden of [true, false]) await w.page.evaluate(y => { Object.defineProperty(document, 'hidden', { value: y, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); for (const e of ['blur', 'focus', 'pageshow', 'online']) dispatchEvent(new Event(e)); }, hidden); };
  const idle = async want => { const same = async step => { await w.pass(1); assert.deepEqual(count(), want, `${step}: ${outside().join()}`); };
    await same('left alone'); await back(); await same('back in the tab'); await w.pass(300); await same('five hours'); await w.page.reload(); await same('loaded again'); await w.page.evaluate(() => { document.dispatchEvent(new CustomEvent('parcels-page')); }); await same('the script says hello'); };
  await idle([0, 0, 0, 0]);
  await w.add(`${LINK}\n${NUMBER}`); await w.page.waitForFunction(() => !running);
  assert.ok(w.sent.length >= 1); assert.ok(!w.sent.join(' ').includes(ORDER)); assert.match((await w.lines()).join('\n'), /5 stops before you/); assert.match((await w.lines()).join('\n'), /With the driver/); assert.match(await text(), /^2 packages, 2 out for delivery · refreshes itself daily at 10:00$/);
  await w.page.getByRole('button', { name: 'Refresh all' }).click(); await w.page.waitForFunction(() => !running); assert.match(await text(), /^2 packages, 2 out for delivery · as of \d\d:\d\d · refreshes itself daily at 10:00$/);
  // Saved for DPD: it waits for the press, too. What was known stands, with its time.
  await w.page.locator('summary', { hasText: NUMBER }).locator('.name').click(); let n = count(); await w.page.locator('.ride input').fill('AB1 2CD'); await w.page.locator('.ride input').press('Enter'); await w.page.getByText('Saved. It is used with the next "Refresh".').waitFor(); await w.pass(1); assert.deepEqual(count(), n);
  await w.add('15500000000002'); await w.page.waitForFunction(() => !running); assert.equal((await w.lines()).filter(l => /^Not asked yet/.test(l)).length, 0); assert.match(await text(), /^3 packages, 3 out for delivery · as of \d\d:\d\d · refreshes itself daily at 10:00$/);
  await w.page.getByRole('button', { name: 'Refresh all' }).click(); await w.page.waitForFunction(() => !running); await sleep(500); n = count(); await back(); await w.pass(300); assert.deepEqual(count().map((c, i) => i === 3 ? c - n[3] : c - n[i]), [0, 0, 0, 0]); await w.end();
});
test('an open tab takes a newer page by itself: unseen or in view, never while somebody is asked, types or has a driver on the map; text, opened lines and the tab\'s name stay', async () => {
  const n = i => 'JJD00000000000000000' + i, scans = [{ time: '2026-12-28T08:00:00Z', text: 'On the way' }]; let go; const w = await open({ amazon: nobody, dpd: nobody, live: nobody, track: p => p.number === n(3) ? { need: 'postcode', label: 'Delivery postcode', carriers: [{ name: 'DHL' }] } : { stage: p.number === n(1) ? 'delivered' : 'in_transit', scans, carriers: [{ name: 'DHL' }], also: [], due: '' } });
  let version, loads = 0; w.page.on('domcontentloaded', () => { loads++; }); await w.page.route('**/version*', async r => { if (version === 'down') return r.abort(); const v = version ?? new URL(r.request().url()).searchParams.get('has'); await r.fulfill({ body: v }); });
  const minute = async (m = 1) => { await w.page.clock.runFor(m * 60000); await sleep(400); }, // fixed wait: a page that is not to be taken would come meanwhile
    hide = y => w.page.evaluate(y => { Object.defineProperty(document, 'hidden', { value: y, configurable: true }); }, y), taken = async (want, step) => { await w.until(() => loads >= want); await w.page.waitForFunction(() => settled !== undefined || document.readyState === 'complete'); assert.equal(loads, want, step); loads = 0; }, open_ = () => w.page.locator('details[open]').count(), field = w.page.locator('#field');
  await w.paste(`${n(1)}\n${n(2)}\n${n(3)}`); await w.page.waitForFunction(() => !running); assert.equal(await w.page.title(), '1 NEW DELIVERY');
  await minute(3); await taken(0, 'the same version'); version = 'down'; await minute(3); await taken(0, 'no server'); version = '<html>'; await minute(3); await taken(0, 'no version');
  // Unseen, with a text left in the field and a line open: all of it is there again, at once and once.
  await w.page.locator('summary', { hasText: n(3) }).locator('.name').click(); await field.fill('half a num'); await hide(true); version = 'aaaaaaaaaaa1'; const asked = w.sent.length; await minute(); await taken(1, 'unseen'); assert.deepEqual([await field.inputValue(), await open_(), await w.page.title(), w.sent.length], ['half a num', 1, '1 NEW DELIVERY', asked]);
  await hide(true); await minute(5); await taken(0, 'the same newer version is not taken again at once'); await minute(8); await taken(1, 'but after ten minutes');
  // In view: not under somebody's typing.
  version = 'aaaaaaaaaaa2'; await field.focus(); await minute(2); await taken(0, 'typing'); await field.fill(''); await minute(); await taken(1, 'the field is empty');
  // A field of a line, typed and not saved, stays as typed, also when the lines are drawn anew.
  version = 'aaaaaaaaaaa3'; const code = w.page.getByPlaceholder('Delivery postcode'); await code.fill('Exam'); await w.page.evaluate(() => document.activeElement.blur()); await minute(3); await taken(0, 'typed in a line'); assert.equal(await code.inputValue(), 'Exam');
  await code.fill(''); await w.page.evaluate(() => document.activeElement.blur());
  // Somebody is asked: after the answer.
  await w.page.unroute('**/api/track'); await w.page.route('**/api/track', async r => { const { parcels } = r.request().postDataJSON(); await new Promise(done => { go = done; }); await r.fulfill({ body: parcels.map((p, i) => JSON.stringify({ i, again: 30, ...w.world.track(p) })).join('\n') + '\n' }); });
  await w.page.locator('#all').click(); await minute(2); await taken(0, 'asked'); go(); await w.page.waitForFunction(() => !running); await minute(); await taken(1, 'answered'); assert.equal(await w.page.title(), '1 NEW DELIVERY'); w.errors.splice(0, 9, ...w.errors.filter(e => !/version|NetworkError/.test(e))); await w.end();
  const a = { stops: '5', at: [51.487, 0.012] }, d = await open({ amazon: amazon(a), track: nobody, dpd: nobody }, { turns: false }); await d.paste(LINK); await d.see(/5 stops before you/); await d.page.waitForFunction(() => !running); let again = 0; d.page.on('domcontentloaded', () => { again++; }); await d.page.route('**/version*', r => r.fulfill({ body: 'aaaaaaaaaaa1' })); await d.pass(3); assert.equal(again, 0, 'a driver on the map');
  a.delivered = true; await d.ask(); await d.see(/Delivered/); await d.page.waitForFunction(() => !running); await d.pass(1); await d.until(() => again); assert.equal(again, 1); await d.end();
});
test('on its day of delivery a package gets its turn every 60 to 120 minutes, within its hours every 15 to 30; no other one, two tabs, a sleep, midnight; the tab\'s name counts the delivered', async () => {
  const at = t => `2026-12-${t}`, scan = (time, text = 'On the way') => [{ time, text }], n = i => 'JJD00000000000000000' + i, road = { stage: 'in_transit', scans: scan(at('27T08:00:00Z')) };
  const is = { [n(1)]: { ...road, due: at('28T16:00:00Z'), dueFrom: at('28T14:00:00Z') }, [n(2)]: { ...road, due: at('28') }, [n(3)]: { stage: 'out_for_delivery', scans: scan(at('28T07:00:00Z')) }, [n(4)]: { ...road, due: at('29') }, [n(5)]: { ...road, due: at('27') }, [n(6)]: { ...road, due: at('28'), dueEst: true }, [n(7)]: { stage: 'delivered', scans: scan(at('28T09:00:00Z'), 'Delivered') } };
  const world = { track: p => ({ carriers: [{ name: 'DHL' }], also: [], ...is[p.number] }), amazon: nobody, dpd: nobody, live: nobody }, w = await open(world); let gone = 0; const log = {}, all = Object.keys(is), took = [];
  const hears = page => page.on('request', r => { if (/api\/track$/.test(r.url())) for (const p of r.postDataJSON().parcels) took.push(p.number); }), clear = () => { took.length = 0; for (const k of all) log[k] = []; }; hears(w.page);
  const on = async (minutes, step = 1) => { for (let i = 0; i < minutes; i += step) { await w.page.clock.runFor(step * 60000); await w.heard(); const busy = () => w.page.evaluate(() => running || list.some(asking)); if (await busy()) { for (let i = 0; i < 400 && await busy(); i++) { await sleep(5); await w.page.clock.runFor(50); } await w.heard(); } gone += step; for (const k of took.splice(0)) log[k].push(gone); } }, waits = k => log[k].map((t, i) => t - (log[k][i - 1] ?? 0)), title = () => w.page.title(), idle = () => w.page.waitForFunction(() => !running);
  // Added at 12:00, each is asked at once; those whose day is today get their waits from there.
  await w.add(all.join('\n')); await idle(); await w.see(/due today, 14:00–16:00/); clear(); gone = 0; assert.equal(await title(), '1 NEW DELIVERY');
  await w.page.clock.pauseAt(await w.page.evaluate(() => Date.now() + 1000)); // from here on the page's time goes on by `on` alone
  await on(430); const [a, b, c, ...rest] = all.map(waits), told = JSON.stringify([a, b, c]); assert.deepEqual(rest, [[], [], [], []], 'tomorrow, yesterday, an estimate, delivered');
  for (const wait of [...b, ...c]) assert.ok(wait >= 60 && wait <= 122, told); assert.ok(b.length >= 3 && c.length >= 3 && new Set([...b, ...c]).size > 2, told);
  const hours = log[n(1)].filter(t => t >= 120 && t <= 240), inside = hours.slice(1).map((t, i) => t - hours[i]); assert.ok(log[n(1)][0] >= 60 && hours[0] <= 152 && inside.length >= 2 && inside.every(x => x >= 15 && x <= 32), told);
  // A wait that begins in the last two minutes of the hours can be of either kind.
  const after = log[n(1)].flatMap((t, i, l) => l[i - 1] >= 240 ? [[l[i - 1], t - l[i - 1]]] : []); assert.ok(after.length && after.every(([from, x]) => x >= (from > 242 ? 60 : 15) && x <= 122), told);
  // The waits themselves, at their ends: before the hours, close to them, within, at the end, after; "by 18:00"; hours that moved.
  assert.deepEqual(await w.page.evaluate(() => { const real = Math.random, of = (due, dueFrom) => t => [0, 1].map(r => { Math.random = () => r; const now = +new Date('2026-12-28T' + t), end = turn({ n: 'x', a: { stage: 'in_transit', scans: [], carriers: [], due, dueFrom } }, now); return Math.round((end - now) / 60000); }); const h = of('2026-12-28T16:00', '2026-12-28T14:00'); const got = [['08:00', '13:10', '13:59', '14:00', '16:00', '16:01'].map(h), of('2026-12-28T18:00')('17:30'), of('2026-12-28')('13:40')]; Math.random = real; return got; }),
    [[[60, 120], [60, 80], [16, 31], [15, 30], [15, 30], [60, 120]], [60, 120], [60, 120]]);
  // Loading asks nobody and keeps the waits; two tabs ask once.
  const plan = () => w.page.evaluate(() => JSON.parse(localStorage.getItem('parcels-next'))), had = await plan(); assert.deepEqual(Object.keys(had).sort(), all.slice(0, 3)); await w.page.reload(); await w.heard(); assert.deepEqual([took.length, await plan()], [0, had]);
  const two = await w.context.newPage(); two.on('pageerror', e => w.errors.push(String(e))); hears(two); await two.route('**/api/track', route => { const { parcels } = route.request().postDataJSON(); route.fulfill({ body: parcels.map((p, i) => JSON.stringify({ i, again: 30, ...world.track(p) })).join('\n') + '\n' }); }); await two.goto(address); await w.heard(two); assert.deepEqual([took.length, await plan()], [0, had]);
  clear(); gone = 0; await on(125); for (const k of all.slice(0, 3)) assert.ok(waits(k).slice(1).every(x => x >= 60 && x <= 122) && log[k].length >= 1 && log[k].length <= 4, JSON.stringify(log));
  // Delivered, its last turn before midnight: the turn ends and both tabs count it, unseen; "Remove" takes it out of the name.
  is[n(2)] = { stage: 'delivered', scans: scan(at('28T21:00:00Z'), 'Delivered') }; clear(); gone = 0; await on(125); assert.equal(log[n(2)].length, 1); assert.deepEqual([await title(), await two.title()], ['2 NEW DELIVERIES', '2 NEW DELIVERIES']); await on(125); assert.equal(log[n(2)].length, 1, 'delivered, no more');
  // Past midnight: tomorrow's is today's, the others' day is over. A computer that slept asks once.
  clear(); gone = 0; await on(130); assert.ok(log[n(4)].length >= 1); await on(130); clear(); await w.page.clock.fastForward(3 * 36e5); for (let i = 0; i < 40 && !log[n(4)].length; i++) await on(1); await on(3); assert.deepEqual(all.map(k => log[k].length), [0, 0, 0, 1, 0, 0, 0]);
  for (const left of ['1 NEW DELIVERY', 'Packages']) { const line = w.page.locator('li', { has: w.page.locator('summary', { hasText: /^Delivered/ }) }).first(); await line.locator('.name').click(); await line.getByRole('button', { name: 'Remove' }).click(); await w.page.clock.runFor(1000); await sleep(200); assert.deepEqual([await title(), await two.title()], [left, left]); }
  await w.end();
});
test('every day at 10:00 an open page does what "Refresh all" does, once: one package or many, two tabs, two devices, a sleep, a newer page, a press just then, both changes of the clock; opened later it asks nobody', async () => {
  const n = i => 'JJD0000000000000000' + String(i).padStart(2, '0'), stage = i => i % 5 === 4 ? 'delivered' : 'in_transit', world = { track: p => ({ stage: stage(+p.number.slice(-2)), scans: [{ time: '2026-10-20T08:00:00Z', text: 'On the way' }], carriers: [{ name: 'DHL' }], also: [], due: '' }), amazon: nobody, dpd: nobody, live: nobody };
  const minute = async (w, m = 1) => { for (let i = 0; i < m; i++) { await w.page.clock.runFor(60000); await sleep(150); } }, // fixed wait: whoever is asked too early or twice is asked meanwhile
    idle = page => page.waitForFunction(() => !running), at = (w, t) => w.page.clock.setSystemTime(new Date(t)), many = [...Array(12).keys()], under = many.filter(i => stage(i) !== 'delivered').map(n);
  const start = async (t, count) => { const w = await open(world); w.took = []; w.notes = []; w.hears = page => page.on('request', r => { if (/api\/track$/.test(r.url())) w.took.push(...r.postDataJSON().parcels.map(p => p.number)); if (/api\/note$/.test(r.url())) w.notes.push(r.postDataJSON()); }); w.hears(w.page); await at(w, t); await w.page.reload(); await w.add(many.slice(0, count).map(n).join('\n')); await idle(w.page); await w.page.locator('#all').click(); await idle(w.page); w.none = async (m, why) => { await minute(w, m); assert.deepEqual(w.took, [], why); }; w.all = async (want, why) => { await minute(w, 2); await w.until(() => w.took.length >= want.length); await idle(w.page); await w.heard(); assert.deepEqual(w.took.splice(0).sort(), want, why); }; await w.heard(); w.took.length = w.notes.length = 0; return w; };
  // One package, the day before a change of the clock: each day at ten here, 24 hours apart or not. London: 25 October 2026 and 28 March 2027.
  for (const [day, utc] of [['2026-10-24', ['09', '10', '10']], ['2027-03-27', ['10', '09', '09']]]) {
    const w = await start(`${day}T06:00:00Z`, 1), on = i => new Date(+new Date(`${day}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10);
    for (const [i, h] of utc.entries()) { await at(w, `${on(i)}T${String(h - 1).padStart(2, '0')}:56:00Z`); await w.none(3, 'before ten'); await w.all([n(0)], `ten on ${on(i)}`); assert.match(await w.page.locator('#count').innerText(), /as of 10:0\d · refreshes itself daily at 10:00$/); await w.none(4, 'once'); await at(w, `${on(i)}T21:00:00Z`); await w.none(2, 'the evening'); }
    assert.deepEqual(w.notes.filter(x => x.line).map(x => x.turn), [true, true, true]); assert.equal(w.fed.length, 4, 'the shops for new orders, too'); await w.end();
  }
  // A list: those under way, as with a press. Unseen, in two tabs once, and both show the time.
  const w = await start('2026-11-10T09:00:00Z', 12), text = page => page.locator('#count').innerText(), two = await w.context.newPage(); two.on('pageerror', e => w.errors.push(String(e))); w.hears(two); let held = null; const free = () => { const all = held; held = null; all.forEach(go => go()); };
  const answer = async r => { const { parcels } = r.request().postDataJSON(); if (held) await new Promise(go => held.push(go)); await r.fulfill({ body: parcels.map((p, i) => JSON.stringify({ i, again: 30, ...world.track(p) })).join('\n') + '\n' }); }; await two.route('**/api/track', answer); await w.page.unroute('**/api/track'); await w.page.route('**/api/track', answer);
  await two.goto(address); await w.page.evaluate(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true })); await at(w, '2026-11-10T09:57:30Z'); await w.none(2); await w.all(under, 'two tabs, once'); assert.match(await text(w.page), /as of 10:00 ·/); assert.match(await text(two), /as of 10:00 ·/); await w.none(5);
  // Opened after ten, or loaded by hand after a sleep: nobody, until the next day.
  await two.close(); await at(w, '2026-11-11T10:20:00Z'); await w.page.reload(); await w.none(20, 'opened later'); await at(w, '2026-11-12T09:59:30Z'); await w.all(under, 'the next day');
  // Asleep over ten: once when awake, only with a network; also when the page takes a newer one of itself first.
  await at(w, '2026-11-13T09:00:00Z'); await w.none(1); await w.page.evaluate(() => Object.defineProperty(navigator, 'onLine', { get: () => window.up, configurable: true })); await at(w, '2026-11-13T12:34:00Z'); await w.none(2, 'no network yet'); await w.page.evaluate(() => { window.up = true; }); await w.all(under, 'awake'); await w.none(3);
  await at(w, '2026-11-14T09:00:00Z'); await w.none(1); await at(w, '2026-11-14T10:30:00Z'); await Promise.all([w.page.waitForEvent('load'), w.page.evaluate(() => anew())]); await w.heard(); assert.deepEqual(w.took, []); await w.all(under, 'a newer page');
  // Several days asleep are one.
  await at(w, '2026-11-18T15:00:00Z'); await w.all(under, 'four days'); await w.none(3);
  // A press that still runs at ten, and one after a sleep before the page looks, are the day's; a press that ended before ten is not.
  await at(w, '2026-11-19T09:59:20Z'); held = []; await w.page.locator('#all').click(); await minute(w, 2); free(); await idle(w.page); assert.deepEqual(w.took.splice(0).sort(), under, 'pressed at 9:59'); await w.none(3);
  await at(w, '2026-11-20T10:15:00Z'); await w.page.locator('#all').click(); await idle(w.page); assert.deepEqual(w.took.splice(0).sort(), under); await w.none(3, 'pressed since');
  await at(w, '2026-11-21T09:50:00Z'); await w.page.locator('#all').click(); await idle(w.page); w.took.length = 0; await at(w, '2026-11-21T09:59:30Z'); await w.all(under, 'pressed at 9:50');
  // One line's turn running at ten: the others are asked beside it, that one not twice.
  await at(w, '2026-11-22T09:59:20Z'); held = []; await w.page.evaluate(() => { refresh(list[0]); }); await minute(w, 1); await w.until(async () => await w.page.evaluate(() => list.filter(p => p.busy).length) >= under.length); assert.equal(await w.page.evaluate(() => list.filter(p => p.busy).length), under.length); free(); await minute(w, 1); await idle(w.page); assert.deepEqual(w.took.splice(0).sort(), under, 'one line at ten'); await w.end();
  // Another device has its own list and its own ten o'clock.
  const [a, b] = await Promise.all([start('2026-11-10T09:58:30Z', 1), start('2026-11-10T09:58:30Z', 2)]); await Promise.all([a.all([n(0)]), b.all([n(0), n(1)])]); await a.end(); await b.end();
});
test('ten o\'clock and a press come to their end whatever a shop answers: a list of three pages, a sign-in, a refusal, a company that never answers; a turn of the day of delivery falls into it', async () => {
  const next = n => `/your-orders/orders?timeFilter=months-3&amp;page=${n}&amp;ref_=ppx_yo2ov_dt_b_pagination_${n}_${n + 1}`, id = n => `203-0000000-${String(n).padStart(7, '0')}`, at = url => +(new URL(url).searchParams.get('page') || 0), DHL = 'JJD000000000000000001';
  const list3 = url => pages.orders([[id(10 + at(url)), [['Arriving Friday', 'S' + at(url), 'Cup']]]], at(url) < 2 ? next(at(url) + 1) : '');
  const world = { feed: list3, live: nobody, track: () => ({ stage: 'in_transit', scans: [{ time: '2026-12-28T08:00:00Z', text: 'On the way' }], carriers: [{ name: 'DHL' }], also: [], due: '' }),
    amazon: url => { const o = new URL(url).searchParams.get('orderId'); return pages.track({ order: o, code: 'SHIPPED', promise: o === id(1) ? 'Arriving today' : 'Arriving Friday', company: 'Amazon', number: 'UK' + o.slice(-10).replace(/\D/g, '0') }); },
    dpd: url => /brother|b2clogin/.test(url) ? { url: 'https://example.b2clogin.com/authorize', text: 'x' } : /ebay/.test(url) ? { status: 403, text: 'x' } : new Promise(() => {}) };
  const w = await open(world), notes = []; w.page.on('request', r => { if (/api\/note$/.test(r.url())) notes.push(r.postDataJSON()); });
  const minutes = async n => { for (let i = 0; i < n * 6; i++) { await w.page.clock.runFor(10000); await sleep(40); } }, // fixed wait: the page's clock runs on while the shops answer
    running = () => w.page.evaluate(() => running), today = () => w.asked.filter(a => a.includes(id(1))).length;
  const others = ['https://store.brother.co.uk/account-management/my-order?id=1', 'https://order.ebay.co.uk/ord/show?orderId=1', 'https://www.aliexpress.com/p/tracking/index.html?tradeOrderId=1'];
  await w.page.clock.setSystemTime(new Date('2026-12-29T07:00:00Z')); await w.page.evaluate(([links, n]) => localStorage.setItem('parcels', JSON.stringify([...links.map(l => ({ ...shopLink(l), added: Date.now() })), { n, added: Date.now() }])), [[LINK, ...others], DHL]);
  await w.page.clock.setSystemTime(new Date('2026-12-29T09:57:40Z')); await w.page.reload(); await minutes(1); assert.deepEqual([w.fed.length, w.asked.length], [0, 0], 'before ten');
  await w.page.evaluate(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }));
  const ended = async (turn, why) => {
    await w.idle(); await w.heard(); const orders = notes.filter(x => x.orders === 'amazon'), lines = notes.filter(x => x.line); assert.deepEqual(orders.map(x => [x.error, x.pages]), [[undefined, 3]], why); assert.deepEqual(w.fed.map(at), [0, 1, 2], why);
    assert.deepEqual([lines.length, lines.filter(x => x.turn).length], [5, turn ? 2 : 0], why); const text = (await w.lines()).join('\n'); assert.match(text, /Signed out[^\n]*Sign in at Brother/, why); for (const n of [0, 1, 2]) assert.ok((await w.page.evaluate(() => list.map(p => p.order))).includes(id(10 + n)), `${why}, page ${n}`); assert.match(await w.page.locator('#count').innerText(), / · as of \d\d:\d\d · refreshes itself daily at 10:00$/);
  };
  // At ten, unseen. AliExpress is silent for 100 seconds; the package of the day has its turn meanwhile, and its next one after it.
  for (let i = 0; i < 20 && !await running(); i++) await minutes(1 / 6); assert.equal(await running(), true); await w.until(() => today()); assert.equal(today(), 1); await w.page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('parcels-next')) || {}).length);
  await w.page.evaluate(() => { const k = Object.keys(JSON.parse(localStorage.getItem('parcels-next')))[0]; localStorage.setItem('parcels-next', JSON.stringify({ [k]: Date.now() + 1000 })); }); await minutes(4 / 3); assert.equal(await running(), true, 'the silent one'); await w.until(() => today() >= 2); assert.equal(today(), 2, 'its turn'); await minutes(3); await ended(true, 'ten');
  const wait = await w.page.evaluate(() => (Object.values(JSON.parse(localStorage.getItem('parcels-next')))[0] - Date.now()) / 60000); assert.ok(wait > 50 && wait <= 120, wait); await minutes(5); assert.equal(w.fed.length, 3, 'once');
  // By the button, a day later: the whole list again. Loaded anew before each press: the browser ends a silent question after 30 seconds, this test's stand-in for it never. Then turned away by Amazon, signed out there, and a list whose next page is the first one again.
  const press = async () => { w.fed.length = notes.length = 0; await w.load(); await minutes(4); await w.idle(); await w.heard(); return [w.fed.length, ...notes.filter(x => x.orders === 'amazon').map(x => x.error)]; };
  await w.page.clock.setSystemTime(new Date('2026-12-30T08:00:00Z')); await press(); await ended(false, 'press');
  await w.page.clock.setSystemTime(new Date('2026-12-31T08:00:00Z')); world.feed = () => pages.robot; assert.deepEqual(await press(), [1, 'robot']); world.feed = () => pages.signin; assert.deepEqual(await press(), [1, 'signin']);
  world.feed = () => pages.orders([], '/your-orders/orders?timeFilter=months-3&amp;other=1'); assert.deepEqual(await press(), [1, 'again']); await w.end();
});
test('"your orders being read" stands only while "Refresh all" runs; a list that never answers ends after 100 seconds', async () => {
  let go; const w = await open({ feed: () => new Promise(done => { go = done; }), amazon: nobody, dpd: nobody, track: nobody }), text = () => w.page.locator('#count').innerText(), tick = s => w.page.clock.runFor(s * 1000).then(() => sleep(100));
  await tick(5); assert.doesNotMatch(await text(), /orders/); await w.page.locator('#all').click(); await tick(1); assert.match(await text(), /your orders being read/); await tick(90); assert.match(await text(), /your orders being read/); await tick(15); assert.doesNotMatch(await text(), /being/); assert.equal(await w.page.evaluate(() => running), false);
  go(pages.orders([])); await tick(1); await w.page.reload(); await tick(5); assert.doesNotMatch(await text(), /orders/); assert.equal(w.fed.length, 1);
  await w.page.locator('#all').click(); await tick(1); assert.match(await text(), /your orders being read/); go(pages.orders([])); await sleep(100); await tick(1); assert.match(await text(), /^0 packages · as of 12:0\d · refreshes itself daily at 10:00$/); assert.equal(w.fed.length, 2); await w.end();
});
test('DPD UK: day, depot and hour by the browser\'s own sign-in; signed out the line says what to do; a silent company stays out of the line', async () => {
  const way = 'We have your parcel and it\'s on its way to our depot', v = { way, events: [{ eventDate: '2026-12-28 08:35:00', eventText: way, eventLocation: 'DPD' }, { eventDate: '2026-12-27 18:00:00', eventText: 'Your parcel has left the sender', eventLocation: 'Exeter' }] };
  const track = p => ({ v: 2, stage: 'in_transit', scans: [{ time: '2026-12-28T08:35:00Z', text: way, by: 'DPD UK' }], carriers: [{ id: 'dpd-uk', name: 'DPD UK' }, { id: 'dpd-nl', name: 'DPD Netherlands' }], silent: ['DPD Netherlands'], also: [], due: '', ...(!p.postcode && { opens: 'DPD Netherlands' }), url: 'https://track.dpd.co.uk/parcels/' + NUMBER }), w = await open({ dpd: dpd(v), track, amazon: nobody });
  const load = async () => { await w.load(); await w.idle(); return (await w.see(/depot/)); };
  await w.paste(NUMBER); let l = await w.see(/on its way to our depot/); assert.doesNotMatch(l, /Netherlands|due /); await w.page.locator('summary .name').click(); await w.page.getByText('type the postcode there, then press "Refresh"').waitFor(); assert.equal(await w.page.getByRole('link', { name: 'Open DPD UK page' }).getAttribute('href'), 'https://track.dpd.co.uk/parcels/' + NUMBER); await w.shot('dpd-signed-out');
  // DPD Netherlands says more to whoever has the postcode: it goes with every question from then on.
  await w.page.getByText('DPD Netherlands says more to whoever has the delivery postcode').waitFor(); await w.page.getByLabel('Delivery postcode').fill('AB1 2CD'); await w.page.getByLabel('Delivery postcode').press('Enter'); await w.page.locator('#all').click(); await w.page.getByText('DPD Netherlands says more').waitFor({ state: 'detached' }); assert.match(w.sent.at(-1), /"postcode":"AB1 2CD"/);
  v.signed = { parcelStatusHtml: 'We have your parcel, and it\'s on its way to our <b>Greenwich</b> depot', estimatedInstructions: 'Your parcel is due for delivery Tuesday. This 1 hour time slot is available as soon as your parcel leaves your local depot.' };
  l = await load(); assert.match(l, /our Greenwich depot/); assert.equal(w.asked.filter(a => /parcelevents/.test(a)).length, 3, 'once with each press'); assert.match(l, /due tomorrow(?!,)/); assert.doesNotMatch(l, /Netherlands/); await w.page.locator('summary .name').click(); await w.page.getByText('Your parcel has left the sender').waitFor(); assert.equal(await w.page.getByText('type the postcode there').count(), 0); await w.shot('dpd-signed-in');
  Object.assign(v.signed, { estimatedDeliveryDate: '30/12/2026', estimatedDeliveryStartTime: '07:00', estimatedDeliveryEndTime: '22:00' }); assert.match(await load(), /due Wed,? 30 Dec(?!,)/);
  Object.assign(v.signed, { estimatedDeliveryDate: '2026-12-29', estimatedDeliveryStartTime: '10:15', estimatedDeliveryEndTime: '11:15' }); assert.match(await load(), /due tomorrow, 10:15–11:15/);
  // The sign-in ends after a day: the day DPD named stands, and the line says how to sign in again.
  v.events.length = 1; v.signed = undefined; assert.match(await load(), /due tomorrow, 10:15–11:15/); await w.page.locator('summary .name').click(); await w.page.getByText('type the postcode there, then press "Refresh"').waitFor(); assert.match((await w.lines())[0], /^Dispatched/);
  v.events = [{ eventDate: '2026-12-28 08:35:00', eventText: 'We\'ve received your order details, but have not yet received your parcel', eventLocation: 'DPD' }]; v.way = v.events[0].eventText; await w.page.evaluate(() => { localStorage.clear(); }); await w.page.reload(); await w.paste(NUMBER); await w.see(/^Ordered.*not yet received/); await w.idle(); assert.match((await w.lines())[0], /^Ordered/); await w.end();
});
test('DPD signed out: the postcode goes to DPD only; it opens the map, or DPD\'s own page is named; 429 rests an hour', async () => {
  const v = { after: 'AB1 2CD', own: 9, done: 3, at: [51.47, -0.02], window: ['13:00', '14:00'] }, w = await open({ dpd: dpd(v), track: byDpd(v), amazon: nobody });
  await w.paste(NUMBER); await w.see(/With the driver/); await w.page.locator('summary .name').click(); await w.page.getByText('it goes to DPD only').waitFor(); await w.shot('dpd-postcode');
  const type = async code => { await w.page.locator('.ride input').fill(code); await w.page.locator('.ride input').press('Enter'); await w.page.locator('#all').click(); };
  await type('SE1 1AA'); await w.page.getByText('DPD shows the driver after its own sign-in').waitFor(); assert.equal(await w.page.getByRole('link', { name: 'Open DPD\'s page' }).getAttribute('href'), 'https://track.dpd.co.uk/parcels/' + NUMBER); assert.equal(w.tiles.length, 0);
  v.signed = true; await w.load(); await w.see(/5 stops before you · 13:00–14:00/);
  await w.page.locator('#all').click(); await sleep(300); assert.ok(!w.sent.some(b => /SE1/.test(b)), 'the postcode went to the server');
  v.limit = true; await w.ask(); await w.page.getByText('It is left alone for an hour.').waitFor(); await sleep(300); const n = w.asked.length; await w.pass(30); await w.load(); await w.see(/With the driver/); await w.pass(20); assert.equal(w.asked.length, n); v.limit = false; await w.ask(12); await w.see(/5 stops/); await w.end();
  const u = { after: 'AB1 2CD', own: 9, done: 3, at: [51.47, -0.02] }, x = await open({ dpd: dpd(u), track: byDpd(u), amazon: nobody });
  await x.paste(NUMBER); await x.see(/With the driver/); await x.page.locator('summary .name').click(); await x.page.locator('.ride input').fill('AB1 2CD'); await x.page.locator('.ride input').press('Enter'); await x.page.locator('#all').click(); await x.see(/5 stops before you/); assert.ok(!x.sent.some(b => /AB1/.test(b)));
  // A map whose van cannot be read stands as DPD's own picture, with no tile.
  const tiles = x.tiles.length; u.bytes = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')]; await x.ask(); await x.page.locator('.map img.whole').waitFor(); assert.equal(x.tiles.length, tiles); await x.end();
});
test('loaded again with the newest script no line asks for an update of it', async () => {
  const w = await open({ amazon: amazon({ stops: '5', at: [51.487, 0.012] }), dpd: nobody, track: nobody }); await w.paste(LINK); await w.see(/5 stops before you/); await w.page.waitForFunction(() => !running);
  await w.page.reload(); await w.page.waitForFunction(() => settled && script); await sleep(300); const [line] = await w.lines(); assert.match(line, /^Out for delivery/); assert.doesNotMatch(line, /Update the script/); await w.end();
});
test('"Update the script" only where a parcel is out for delivery at Amazon or DPD UK', async () => {
  const old = SCRIPT.replace(', live: true', ''); assert.notEqual(old, SCRIPT); const v = {}, w = await open({ amazon: (url, r) => pages.track({ order: ORDER, code: v.out ? 'OUT_FOR_DELIVERY' : 'SHIPPED', promise: 'Arriving today', company: 'Amazon' }), track: () => ({ stage: 'out_for_delivery', scans: [{ text: 'With the driver' }], carriers: [{ id: 'evri', name: 'Evri' }] }), dpd: nobody }, { script: old });
  await w.paste(`${LINK}\n${NUMBER}`); await w.see(/Dispatched[^]*With the driver/); await w.pass(1); assert.equal(await w.page.locator('#lists').getByText('Update the script').count(), 0); assert.equal(await w.page.locator('#newer').isVisible(), false);
  v.out = true; await w.page.locator('#all').click(); await w.see(/Update the script/); assert.equal(await w.page.locator('summary', { hasText: 'Update the script' }).count(), 1); await w.end();
});
test('bpost through the server: the stops alone, then the map; the postcode is asked once', async () => {
  const got = [], v = { at: NOW, stops: 7 }, w = await open({ live: q => { got.push(q); return q.postcode ? v : { error: 'postcode' }; }, track: brought('bpost', 'bpost')({}), amazon: nobody, dpd: nobody });
  await w.paste(NUMBER); await w.see(/With the driver/); await w.page.locator('summary .name').click(); await w.page.getByText('it goes to bpost through this page\'s server').waitFor(); await w.page.locator('.ride input').fill('1000'); await w.page.locator('.ride input').press('Enter'); await w.page.locator('#all').click();
  await w.see(/7 stops before you/); assert.equal(await w.page.locator('.map').count(), 0); assert.equal(w.tiles.length, 0); assert.deepEqual([got.at(-1).company, got.at(-1).number, got.at(-1).postcode], ['bpost', NUMBER, '1000']);
  v.driver = { lat: 51.48, lon: 0.01 }; await w.ask(); await w.page.locator('.map').waitFor(); assert.equal((await w.dot('Home')).length, 0); await w.end();
});
test('the server reads ArrowXL\'s crew page and bpost\'s round', async () => {
  const real = globalThis.fetch, asked = []; let body, status = 200; globalThis.fetch = async url => { asked.push(url); return new Response(body, { status }); };
  const crew = `<script>var markerYou = new google.maps.LatLng(51.4779, 0.0015); var markerUs = new google.maps.LatLng(51.5000, -0.0100);</script><div class="hismo-top"><p>Your delivery crew are <span class="heading-weight">Alex</span>, they are currently on delivery number <span class="delivery-number">3</span> and your order is number <span class="delivery-number">5</span></p></div><div class="hismo-second-header">between <span class='inaccurate-drop-window'>10:15</span> and <span class='inaccurate-drop-window'>12:15</span> and <span class='accurate-drop-window'>11:00</span> and <span class='accurate-drop-window'>11:30</span></div>`;
  try {
    body = crew; const { at, from, to, ...a } = await live({ company: 'arrow-xl', number: 'TEST00000001', postcode: 'ab1 2cd' }); assert.deepEqual(a, { driver: { lat: 51.5, lon: -0.01 }, home: { lat: 51.4779, lon: 0.0015 }, stops: 2 }); assert.match(from + to, /^\d{4}-\d\d-\d\dT11:00\d{4}-\d\d-\d\dT11:30$/); assert.equal(asked[0], 'https://askaxl.co.uk/tracking?upi=TEST00000001&postcode=AB1+2CD');
    body = crew.replace('51.4779, 0.0015', '0, 0'); assert.equal((await live({ company: 'arrow-xl', number: 'TEST00000001', postcode: 'AB1 2CD' })).home, undefined);
    body = '<h1>keeping track</h1>'; assert.deepEqual(Object.keys(await live({ company: 'arrow-xl', number: 'TEST00000001', postcode: 'AB1 2CD' })), ['at']);
    body = '{"status":"OK","itemOnRoundStatus":{"nrOfStopsUntilTarget":[3],"lastKnownLocation":[{"lat":50.8,"long":4.3}],"targetLocation":[{"latitude":50.9,"longitude":4.4}]}}'; const b = await live({ company: 'bpost', number: '323200000000000000000001', postcode: '1000' }); assert.deepEqual([b.driver, b.home, b.stops], [{ lat: 50.8, lon: 4.3 }, { lat: 50.9, lon: 4.4 }, 3]);
    body = '{"error":"No round status info can be rendered"}'; assert.equal((await live({ company: 'bpost', number: '323200000000000000000001', postcode: '1000' })).stops, undefined);
    status = 429; assert.deepEqual(await live({ company: 'bpost', number: '323200000000000000000001', postcode: '1000' }), { error: 'busy' }); const n = asked.length;
    assert.deepEqual([await live({ company: 'bpost', number: '323200000000000000000001' }), await live({ company: 'constructor', number: '323200000000000000000001', postcode: '1000' })], [{ error: 'postcode' }, { error: 'unread' }]); assert.equal(asked.length, n);
  } finally { globalThis.fetch = real; }
});
});
