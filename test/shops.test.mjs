// Orders at shops, on the user's way: paste, script, line. Headless Firefox, the page's own server, hand-written shop pages; no request leaves this computer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { firefox } from 'playwright-core';
import * as pages from './shops/pages.mjs';

const SCRIPT = readFileSync(new URL('../shops.user.js', import.meta.url), 'utf8'), NOW = new Date('2026-12-28T20:00:00Z'), UK = 'https://www.amazon.co.uk';
let app, server, address;
before(async () => {
  server = spawn(process.execPath, ['server.mjs'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  [app, address] = await Promise.all([firefox.launch(), new Promise(go => server.stdout.once('data', d => go(String(d).trim())))]);
});
after(async () => { await app?.close(); server?.kill(); });

/** The parcels page. shop(url, request) gives the shop's answer: html, or { status, url, text }; without it no script is there. */
const FEED = UK + '/your-orders/orders?timeFilter=months-3';
async function open({ shop, feed = () => pages.orders([]), width = 1280, track = () => ({ why: 'unknown', carriers: [], again: 30 }), context } = {}) {
  context ??= await app.newContext({ viewport: { width, height: 844 }, timezoneId: 'Europe/London' });
  const page = await context.newPage(), sent = [], asked = [], fed = [], errors = []; let now = 0, most = 0;
  page.setDefaultTimeout(40000); page.on('pageerror', e => errors.push(String(e))); page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await page.clock.setFixedTime(NOW);
  page.on('request', r => { if (r.method() === 'POST') sent.push(r.postData()); if (!r.url().startsWith(address) && !r.url().startsWith('data:')) errors.push('request to ' + r.url()); });
  await page.route('**/api/track', route => { const { parcels } = route.request().postDataJSON(); route.fulfill({ body: parcels.map((p, i) => JSON.stringify({ i, ...track(p) })).join('\n') + '\n' }); });
  const world = { page, context, sent, asked, fed, errors, most: () => most, set: f => { shop = f; }, feed: f => { feed = f; }, lines: () => page.locator('summary').allInnerTexts().then(all => all.map(t => t.replace(/\s*\n\s*/g, ' | ').replace(/ \| (?:Refresh|Asking)(?= \||$)/, ''))) };
  if (shop) {
    await page.exposeFunction('shopAnswers', async (url, request) => { const own = /your-orders\/orders\?.*timeFilter=months-3/.test(url); (own ? fed : asked).push([url, request]); most = Math.max(most, ++now); await new Promise(go => setTimeout(go, 5)); now--; const a = await (own ? feed : shop)(url, request); return typeof a === 'string' ? { status: 200, url, text: a } : { status: 200, url, text: '', ...a }; });
    await page.addInitScript(`window.GM_addValueChangeListener = () => {}; window.GM_xmlhttpRequest = o => shopAnswers(o.url, { method: o.method, data: o.data }).then(a => o.onload({ status: a.status, finalUrl: a.url, responseText: a.text, responseHeaders: a.headers }), o.onerror);\n${SCRIPT}`);
  }
  await page.goto(address);
  // Pasted, then "Refresh all": nothing is asked before. add: pasted alone; press: the button alone.
  world.press = () => page.locator('#all').click();
  world.load = async () => { await page.reload(); await page.waitForFunction(() => settled); await world.press(); };
  world.paste = async text => { await world.add(text); await page.waitForFunction(() => !list.length || !document.getElementById('bar').hidden); };
  world.add = async text => { const before = await page.evaluate(() => { say(''); return list.length; }); await world.put(text); await page.waitForFunction(n => list.length !== n || document.getElementById('say').textContent, before); };
  world.put = async text => { await page.locator('#field').focus(); await page.evaluate(t => { document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true })); document.execCommand('insertText', false, t); }, text); };
  world.quiet = n => page.waitForFunction(n => (n === undefined || document.querySelectorAll('summary').length === n) && !running, n);
  world.saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('parcels') || '[]').filter(p => !p.feed));
  return world;
}
const order = n => `203-0000000-${String(n).padStart(7, '0')}`, link = (n, site = UK) => `${site}/progress-tracker/package?itemId=abc${n}&orderId=${order(n)}`;
/** What the script reads out of one page. */
async function reads(html, url = link(1), more) {
  const w = await open({ shop: () => html, ...more }); await w.paste(url); await w.quiet(1);
  const [p] = await w.saved(); assert.deepEqual(w.errors, []); await w.context.close(); return p;
}

describe('orders at shops', { concurrency: 4 }, () => {
test('the page offers "Update the script" until the script is the one it gives out', async () => {
  const version = /@version\s+(\S+)/.exec(SCRIPT)[1]; assert.ok(readFileSync(new URL('../index.html', import.meta.url), 'utf8').includes(`NEWEST = '${version}'`)); assert.match(SCRIPT, new RegExp(`VERSION = '${version}'`));
  for (const [script, shown] of [[SCRIPT, false], [SCRIPT.replace(`VERSION = '${version}'`, "VERSION = '1.7.0'"), true]]) { const w = await tabs({ track: () => ({}), script }); await w.main.locator('#all').waitFor(); assert.equal(await w.main.locator('#newer').isVisible(), shown); assert.equal(w.seen.opened.length, 0); await w.context.close(); }
});
test('Amazon: the days of six languages become times, in the shop\'s time zone', async () => {
  const cases = [
    ['amazon.co.uk', { lang: 'en-gb', code: 'OUT_FOR_DELIVERY', promise: 'Arriving today', company: 'Delivery facilitated by Amazon', number: 'TBA000000000001', days: [['Today', [['9:05 am', 'Out for delivery', 'Exeter, GB']]], ['Yesterday', [['11:40 pm', 'Arrived']]], ['Saturday, 26 December', [['12:10 am', 'Left']]]] }, 'out_for_delivery', ['2026-12-28T09:05', '2026-12-27T23:40', '2026-12-26T00:10'], '2026-12-28', 'Amazon'],
    ['amazon.de', { lang: 'de-de', code: 'SHIPPED', promise: 'Lieferung morgen', company: 'Versand durch DHL', number: '00340000000000000001', days: [['Heute', [['14:32', 'Im Zustellzentrum', 'Köln, DE']]], ['Mittwoch, 9. Dezember', [['08:00', 'Versandt']]]] }, 'in_transit', ['2026-12-28T13:32', '2026-12-09T07:00'], '2026-12-29', 'Amazon → DHL'],
    ['amazon.fr', { lang: 'fr-fr', code: 'IN_TRANSIT', promise: 'Arrive jeudi 31 décembre', company: 'Expédié avec Colissimo', number: '6A00000000001', days: [['mercredi 9 décembre', [['14:32', 'Colis pris en charge']]]] }, 'in_transit', ['2026-12-09T13:32'], '2026-12-31', 'Amazon → La Poste / Colissimo'],
    ['amazon.co.jp', { lang: 'ja-jp', code: 'SHIPPED', promise: '1月2日 土曜日に到着予定', company: 'Amazon', number: 'TBA000000000002', days: [['12月26日 土曜日', [['午後2:32', '発送済み']]]] }, 'in_transit', ['2026-12-26T05:32'], '2027-01-02', 'Amazon'],
    ['amazon.es', { lang: 'es-es', code: 'SHIPPED', promise: 'Llega el 30 de diciembre', company: 'Enviado con Correos', number: 'PQ0000000000001', days: [['mar, 22 dic', [['3:05 p. m.', 'En tránsito']]]] }, 'in_transit', ['2026-12-22T14:05'], '2026-12-30', 'Amazon → Correos'],
    ['amazon.pl', { lang: 'pl-pl', code: 'SHIPPED', promise: 'Dostawa: środa, 30 grudnia', company: 'InPost', number: '600000000000000000000001', days: [['niedziela, 27 grudnia', [['10:00', 'W drodze']]]] }, 'in_transit', ['2026-12-27T09:00'], '2026-12-30', 'Amazon → InPost'],
  ];
  await Promise.all(cases.map(async ([site, page, stage, times, due, firm]) => {
    const p = await reads(pages.track({ order: order(1), ...page }), link(1, 'https://www.' + site));
    assert.deepEqual([p.a.stage, p.a.scans.map(s => s.time.slice(0, 16)), p.a.due, p.a.carriers.map(c => c.name).join(' → '), p.num, p.item, p.order], [stage, times, due, firm, page.number, 'Desk lamp, brass', order(1)], site);
    assert.ok(!JSON.stringify(p).includes('Example Street'), 'no address');
  }));
});
test('Amazon: the scans in the clock that puts none into the future, also when they are old later on; the log names the clocks', async () => {
  for (const [zone, wall, read, time] of [['Europe/London', '7:25 PM', 'Europe/London', '19:25'], ['America/Los_Angeles', '7:25 PM', 'Europe/London', '19:25'], ['Europe/London', '11:25 PM', 'Asia/Shanghai', '15:25'], [undefined, '7:25 PM', 'Europe/London', '19:25']]) {
    const w = await open({ shop: () => pages.track({ order: order(1), zone, code: 'OUT_FOR_DELIVERY', promise: 'Arriving today', company: 'Evri', days: [[now ? 'Yesterday' : 'Today', [[wall, 'Out for delivery'], ['9:50 AM', 'Arrived']]]] }) }); let now = 0; const times = async () => (await w.saved())[0].a.scans[0].time, notes = async () => { let l = []; for (let i = 0; i < 50 && !l.length; i++) { l = w.sent.filter(b => /"clocks"/.test(b)).map(b => JSON.parse(b).clocks); await w.page.waitForTimeout(50); } return l; };
    await w.paste(link(1)); await w.quiet(1); assert.equal(await times(), `2026-12-28T${time}:00.000Z`, `${zone} ${wall}`); assert.deepEqual(await notes(), [{ ...(zone && { named: zone }), shop: 'Europe/London', wall, read }]);
    now = 1; await w.page.clock.setFixedTime(new Date(+NOW + 13 * 36e5)); await w.press(); await w.quiet(1); assert.equal(await times(), `2026-12-28T${time}:00.000Z`, `${zone} ${wall}, the day after`); assert.deepEqual(w.errors, []); await w.context.close();
  }
});
test('Amazon: last January keeps its year; a day that cannot be read keeps its words and gets no date', async () => {
  const p = await reads(pages.track({ order: order(1), code: 'DELIVERED', promise: 'Delivered 9 January', days: [['Friday, 9 January', [['11:35 am', 'Delivered']]], ['Brumalia the third', [['1:00 am', 'Shipped']]]] }));
  assert.equal(p.a.stage, 'delivered'); assert.equal(p.a.scans[0].time, '2026-01-09T11:35:00.000Z'); assert.deepEqual(p.a.scans[1], { text: 'Brumalia the third, 1:00 am: Shipped', by: 'Amazon' });
});
test('Amazon: not shipped, returned to sender, sign-in page, robot check, 503, another address', async () => {
  const state = async html => { const p = await reads(html); return p.a ? p.a.stage : p.f.why; };
  assert.deepEqual(await Promise.all([pages.track({ order: order(1), code: 'ORDERED', promise: 'Arriving 2 January' }), pages.track({ order: order(1), code: 'SHIPPED', exception: 'RETURNING', promise: 'Returning' }),
    { url: UK + '/ap/signin?openid', text: pages.signin }, pages.signin, pages.robot, { status: 503, text: pages.busy }, { url: 'https://www.amazon.co.uk/gp/cart', text: 'x' }].map(state)), ['registered', 'returned', 'signin', 'signin', 'robot', 'robot', 'unread']);
  const words = ['Delivered by mailbox', 'Delivered by your courier', 'Delivered', 'Delivered by 8 January', 'Delivered by Friday, 8 January', 'Delivered between 14:00 and 16:00', 'Delivered by tomorrow', 'Delivered by the end of the day'];
  assert.deepEqual((await Promise.all(words.map(promise => state(pages.track({ order: order(1), promise }))))).map(s => s === 'delivered'), words.map((w, i) => i < 3), 'a promise is no delivery');
});
test('Amazon: an order in three parcels, an order number alone, the order list on two pages, encrypted, empty', async () => {
  const shop = url => {
    const u = new URL(url), n = u.searchParams.get('orderId'), s = u.searchParams.get('shipmentId');
    if (/progress-tracker/.test(url)) return pages.track({ order: n, shipment: s, code: s === 'Sgone' ? 'DELIVERED' : 'SHIPPED', promise: 'Arriving tomorrow', item: 'Item ' + s });
    if (/order-details/.test(url)) return pages.orders([[u.searchParams.get('orderID'), [['Arriving tomorrow', 'S1', 'Lamp'], ['Delivered 9 December', 'S2', 'Book'], ['Dispatched', 'S3', 'Pen']]]]);
    if (u.searchParams.get('startIndex')) return pages.orders([[order(6), [['Arriving Friday', 'S7', 'Hat']]]]);
    if (!u.searchParams.get('disableCsd')) return pages.encrypted;
    return pages.orders([[order(4), [['Delivered 3 December', 'S5', 'Cup'], ['Out for delivery', 'S6', 'Bag']]], [order(5), [['Versandstatus', 'Sgone', 'Jar']]]], '/your-orders/orders?timeFilter=last30&amp;startIndex=10');
  };
  const w = await open({ shop }); await w.paste(`${UK}/-/en/gp/your-account/order-details/ref=x?ie=UTF8&orderID=${order(2)}`); await w.quiet(3);
  assert.deepEqual((await w.saved()).map(p => p.id), ['S1', 'S2', 'S3'].map(s => `${order(2)}/${s}`));
  await w.paste(order(3)); await w.quiet(6);
  await w.paste(UK + '/gp/css/order-history?ref_=nav'); await w.quiet(8);
  assert.deepEqual((await w.saved()).slice(6).map(p => p.id).sort(), [`${order(4)}/S6`, `${order(6)}/S7`]);
  // The same parcel through another item's link is no second line.
  await w.paste(`${UK}/progress-tracker/package?itemId=other&orderId=${order(4)}&shipmentId=S6`); await w.page.waitForTimeout(300); await w.quiet(8);
  w.set(() => pages.orders([])); await w.paste(UK + '/your-orders/orders'); await w.page.getByText('No package is on its way in this list').waitFor(); await w.quiet(8);
  assert.deepEqual(w.errors, []); assert.ok(!w.sent.some(b => /203-0000000|progress-tracker|orderI/.test(b)), 'no order number and no link went to the server'); await w.context.close();
});
test('Amazon: links in an email, wrapped; its order number stays here, its parcel of another company is found', async () => {
  const w = await open({ shop: () => pages.track({ order: order(1), code: 'SHIPPED', promise: 'Arriving tomorrow' }) });
  await w.paste(`Your order ${order(1)} was dispatched.\nTrack: ${UK}/gp/r.html?C=A1&K=B2&U=${encodeURIComponent(link(1))}&H=C3\n`); await w.quiet(1);
  assert.match(w.asked[0][0], /^https:\/\/www\.amazon\.co\.uk\/progress-tracker\/package\?itemId=abc1&orderId=203-0000000-0000001$/);
  await w.paste(`your order ${order(9)} has shipped with PostNord.\nTracking number: RR689878411SE`); await w.quiet(2);
  assert.ok(!w.sent.some(b => b.includes('203-0000000'))); await w.context.close();
});
const SHARE = UK + '/progress-tracker/package/share/?unauthenticated=1&vt=SHARED_PACKAGE_TRACKING&shareToken=00000000-0000-4000-8000-000000000001';
test('Amazon: the share link is made once and kept; another device asks the server with it', async () => {
  const shop = (url, r) => r.method === 'POST' ? { text: JSON.stringify({ success: true, value: SHARE }) } : pages.track({ order: order(1), code: 'SHIPPED', promise: 'Arriving tomorrow' });
  const w = await open({ shop }); await w.paste(link(1)); await w.quiet(1); assert.equal(w.asked.length, 1, 'no link is made before it is wanted');
  await w.page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => (window.copied = t, Promise.resolve()) }, configurable: true })); await w.page.locator('#share').click(); await w.page.getByRole('button', { name: 'Copy its link' }).click(); assert.equal((await w.saved())[0].share, SHARE); w.asked.shift();
  assert.deepEqual(Object.fromEntries(new URLSearchParams(w.asked[1][1].data)), { csrfToken: 'tok/en+1234567==', orderId: order(1), shipmentId: 'Sa1', packageIndex: '0', baseUrl: '/progress-tracker/package/share/?unauthenticated=1&vt=SHARED_PACKAGE_TRACKING' });
  await w.page.locator('#all').click(); await w.quiet(1); assert.equal(w.asked.filter(a => a[1].method === 'POST').length, 1);
  const url = await w.page.evaluate(() => { document.getElementById('share').click(); return window.copied; });
  const got = []; const phone = await open({ width: 390, track: p => { got.push(p); return { stage: 'out_for_delivery', scans: [{ time: '2026-12-28T08:00:00Z', text: 'Out for delivery' }], carriers: [{ name: 'Amazon' }], again: 30 }; } });
  await phone.page.goto(url); await phone.page.getByText('Out for delivery').first().waitFor(); await phone.page.waitForFunction(() => !running);
  assert.equal(got[0].link, SHARE); assert.ok(!phone.sent.some(b => b.includes(order(1))));
  const count = got.length; await phone.page.reload(); await phone.page.goto(url.replace('#', '?x#')); await phone.page.waitForFunction(() => list.length); await phone.page.waitForTimeout(500); assert.equal(got.length, count, 'already in the list asks nothing'); assert.deepEqual(phone.errors, []); await Promise.all([w.context.close(), phone.context.close()]);
});
test('Amazon: another company\'s own scans stand beside the shop\'s; Amazon\'s own parcels are not asked there', async () => {
  const got = [], track = p => { got.push(p); return { stage: 'out_for_delivery', scans: [{ time: '2026-12-28T10:00:00Z', text: 'With the driver' }], carriers: [{ name: 'DHL' }], url: 'https://www.dhl.de/', again: 30 }; };
  const w = await open({ track, shop: url => /abc1&/.test(url) ? pages.track({ order: order(1), code: 'SHIPPED', promise: 'Arriving tomorrow', company: 'Shipped with DHL', number: 'JJD000000000000000001', days: [['Yesterday', [['9:00 am', 'Left the warehouse']]]] }) : pages.track({ order: order(2), code: 'SHIPPED', company: 'Amazon', number: 'TBA000000000001', promise: 'Arriving tomorrow' }) });
  await w.paste(link(1) + '\n' + link(2)); await w.page.getByText('With the driver').first().waitFor();
  const p = (await w.saved()).find(p => p.order === order(1)); assert.equal(p.a.stage, 'out_for_delivery'); assert.deepEqual(p.a.scans.map(s => s.text), ['With the driver', 'Left the warehouse']); assert.deepEqual(got.map(g => g.number), ['JJD000000000000000001']);
  await w.context.close();
});
test('"Refresh all" asks for all at once, each time; loading again and coming back hours later ask nothing; what another company said stays beside the shop\'s', async () => {
  const track = p => p.number === 'JJD000000000000000001' ? { stage: 'out_for_delivery', scans: [{ time: '2026-12-28T10:00:00Z', text: 'With the driver' }], carriers: [{ name: 'DHL' }], again: 30 } : { stage: 'in_transit', scans: [{ time: '2026-12-28T10:00:00Z', text: 'On the road' }], carriers: [{ name: 'DHL' }], again: 30 };
  const w = await open({ track, shop: () => pages.track({ order: order(1), code: 'SHIPPED', promise: 'Arriving tomorrow', company: 'Shipped with DHL', number: 'JJD000000000000000001', days: [['Yesterday', [['9:00 am', 'Left the warehouse']]]] }) });
  const numbers = () => w.sent.filter(b => /"parcels"/.test(b)).flatMap(b => JSON.parse(b).parcels.map(p => p.number)).sort(), all = [1, 2, 3].map(i => 'JJD00000000000000000' + i), beside = async () => assert.deepEqual((await w.saved()).find(p => p.order === order(1)).a.scans.map(s => s.text), ['With the driver', 'Left the warehouse']);
  await w.paste(`${link(1)}\n${all[1]}\n${all[2]}`); await w.page.getByText('With the driver').first().waitFor(); await w.quiet(3); assert.deepEqual(numbers(), all); assert.equal(w.asked.length, 1);
  await w.page.clock.setFixedTime(new Date(+NOW + 300 * 60000)); await w.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await w.page.waitForTimeout(400); assert.deepEqual([numbers().length, w.asked.length], [3, 1]);
  for (const [i, act] of [w.press, w.load, w.load].entries()) { const want = [6 + 3 * i, 2 + i], now = () => [numbers().length, w.asked.length]; await act(); for (let n = 0; n < 200 && String(now()) !== String(want); n++) await w.page.waitForTimeout(100); await w.page.waitForTimeout(500); await w.quiet(3); assert.deepEqual(now(), want); await beside(); }
  assert.deepEqual(numbers().slice(0, 4), Array(4).fill(all[0])); assert.deepEqual(w.errors, []); await w.context.close();
});
test('"Refresh" on a line asks the companies of that package and nobody else; the others, the shops\' lists and the time of "Refresh all" stay', async () => {
  const evri = 'H46SVA7985693130', other = 'JJD000000000000000001', own = 'UK0000000009', orders = { 1: { code: 'OUT_FOR_DELIVERY', promise: 'Arriving today', company: 'Evri', number: evri }, 2: { code: 'SHIPPED', promise: 'Arriving tomorrow', company: 'Shipped with DHL', number: other }, 4: { code: 'SHIPPED', promise: 'Arriving tomorrow', company: 'Amazon', number: own } };
  let hours = ['14:00', '16:00']; const track = p => p.number === own ? { why: 'link', carriers: [{ id: 'amazon-logistics', name: 'Amazon Logistics' }] } : { stage: p.number === evri ? 'out_for_delivery' : p.number === other ? 'in_transit' : 'delivered', scans: [{ time: '2026-12-28T08:00:00Z', text: p.number === evri ? 'Out for delivery' : 'Seen' }], carriers: [p.number === evri ? { id: 'evri-uk', name: 'Evri UK' } : { name: 'DHL' }], ...(p.number === evri ? { due: `2026-12-28T${hours[1]}:00Z`, dueFrom: `2026-12-28T${hours[0]}:00Z` } : {}) };
  const w = await open({ track, feed: () => pages.orders([[order(4), [['Arriving tomorrow', 'S4', 'Cup']]]]), shop: url => { const n = +/orderId=203-0000000-0*(\d+)/.exec(url)[1]; return pages.track({ order: order(n), item: 'Item ' + n, ...orders[n] }); } });
  const numbers = () => w.sent.filter(b => /"parcels"/.test(b)).flatMap(b => JSON.parse(b).parcels.map(p => p.number)), line = text => w.page.locator('li', { has: w.page.locator('summary', { hasText: text }) }), again = text => line(text).locator('.again'), clear = () => { w.sent.length = w.asked.length = w.fed.length = 0; }, idle = () => w.page.waitForFunction(() => !running), count = () => w.page.locator('#count').innerText(), at = m => w.page.clock.setFixedTime(new Date(+NOW + m * 60000));
  await w.page.evaluate(([a, b, num]) => { const items = [...shopItems(a).items, ...shopItems(b).items, { number: num }].map(i => ({ n: i.number || undefined, link: i.link, c: i.carrier || undefined, ch: i.choices, name: i.name || undefined, added: Date.now(), shop: i.shop, item: i.item, order: i.order })); localStorage.setItem('parcels', JSON.stringify(items)); }, [link(1), link(2), '00340000000000000003']); await w.page.reload(); await w.page.waitForFunction(() => settled);
  assert.deepEqual([w.fed.length, w.asked.length, numbers().length], [0, 0, 0]); await again('00340000000000000003').waitFor(); assert.equal(await w.page.getByRole('button', { name: /^Refresh / }).count(), 4, 'one for each, one for all');
  // One line, never asked before: the others stay as they are.
  const first = await w.page.evaluate(() => { const b = rows.get(list.find(p => p.link?.includes('0000001'))).again; b.focus(); b.click(); return [b.textContent, b.ariaBusy, document.activeElement === b, document.querySelectorAll('.again[aria-busy=true]').length]; }); assert.deepEqual(first, ['Asking', 'true', true, 1]);
  await line('Item 1').getByText('due today, 14:00–16:00').waitFor(); await idle(); assert.deepEqual([w.fed.length, w.asked.length, numbers()], [0, 1, [evri]]); for (let i = 0; i < 40 && !w.sent.some(b => /"line"/.test(b)); i++) await w.page.waitForTimeout(50); assert.deepEqual(w.sent.filter(b => /"line"/.test(b)).map(b => { const { line, from, to } = JSON.parse(b); return [line, from, to]; }), [[['amazon', 'evri-uk'], '2026-12-28T14:00', '2026-12-28T16:00']], 'the log gets the line as it stands after the press'); assert.equal(await again('Item 1').innerText(), 'Refresh'); assert.ok(await again('Item 1').evaluate(b => b === document.activeElement), 'the focus stays'); assert.equal(await w.page.locator('details[open]').count(), 0, 'the line does not open');
  assert.equal((await w.lines()).filter(l => /^Not asked yet \| .*Comes with "Refresh" or "Refresh all"/.test(l)).length, 2, (await w.lines()).join('\n'));
  await w.press(); await w.page.waitForFunction(() => list.filter(p => p.a && !p.feed).length === 4 && !running); assert.match(await count(), / · as of 20:00 · refreshes itself daily at 10:00$/); assert.equal(w.fed.length, 1);
  // Later the company names other hours: its line alone is asked, at the shop and at Evri.
  at(20); hours = ['13:00', '15:00']; clear(); const before = await w.saved(); await again('Item 1').click(); await line('Item 1').getByText('due today, 13:00–15:00').waitFor(); await idle(); assert.deepEqual([w.fed.length, w.asked.length, numbers()], [0, 1, [evri]]);
  const rest = l => l.filter(p => p.order !== order(1)); assert.deepEqual(rest(await w.saved()), rest(before)); assert.match(await count(), / · as of 20:00 · refreshes itself daily at 10:00$/); assert.match(await again('Item 1').getAttribute('title'), /^Asks the companies of this package only\. Last answer: now\. By itself at \d\d:\d\d\.$/);
  // A delivered one, too, which "Refresh all" leaves alone.
  clear(); await w.press(); await idle(); assert.ok(!numbers().includes('00340000000000000003')); clear(); await again('00340000000000000003').click(); await w.page.waitForTimeout(300); await idle(); assert.deepEqual([w.fed.length, w.asked.length, numbers()], [0, 0, ['00340000000000000003']]);
  // Loaded again nothing is asked. A number of Amazon's own carrier is looked for in Amazon's orders, and in no other line's company.
  clear(); await w.page.reload(); await w.page.waitForFunction(() => settled); await w.page.waitForTimeout(400); assert.deepEqual([w.fed.length, w.asked.length, numbers()], [0, 0, []]);
  await w.page.evaluate(own => { const p = list.find(p => p.order?.endsWith('4')); remove(p); forget(p, true); const q = { n: own, added: Date.now() }; list.push(q); save(); draw(q); say(''); }, own); clear(); await again(own).click(); await line('Item 4').getByText('due tomorrow').waitFor(); await idle(); assert.deepEqual([w.fed.length, w.asked.length, numbers()], [1, 1, [own]]); assert.equal((await w.saved()).length, 4);
  assert.deepEqual(w.errors, []); await w.context.close();
});
const tracked = (url, more) => { const q = new URL(url).searchParams; return pages.track({ order: q.get('orderId'), shipment: q.get('shipmentId'), code: 'SHIPPED', promise: 'Arriving tomorrow', item: 'Item ' + q.get('shipmentId'), ...more }); };
for (const width of [1280, 390]) test(`the orders under way come in with "Refresh all", once each; one line for a number pasted before, ${width} px`, async () => {
  const first = [[order(1), [['Arriving tomorrow', 'S1', 'Lamp'], ['Delivered 9 December', 'S2', 'Book']]], [order(2), [['Now arriving today 4 PM - 7 PM', 'S3', 'Pen']]], [order(8), [['Cancelled', '', 'Rug']]]], last = [[order(3), [['Arriving 2 January - 5 January', 'S4', 'Cup']]], [order(4), [['Preparing for dispatch', '', 'Hat']]]];
  const feed = url => /startIndex/.test(url) ? pages.orders(last) : pages.orders(first, '/your-orders/orders?timeFilter=months-3&amp;startIndex=10');
  const shop = url => /order-details/.test(url) ? pages.orders([[order(4), [['Arriving 6 January', '', 'Hat']]]]) : tracked(url, { S1: { number: 'UK0000000001', company: 'Amazon' }, S3: { promise: 'Now arriving today 4 PM - 7 PM' }, S4: { promise: 'Arriving 2 January - 5 January' } }[new URL(url).searchParams.get('shipmentId')]);
  const track = () => ({ why: 'link', carriers: [{ id: 'amazon-logistics', name: 'Amazon Logistics' }], again: 30 });
  // Before the script: the number alone names the script, no detour through the order.
  const w = await open({ width, track }); await w.paste('UK0000000001'); await w.page.getByRole('link', { name: 'Install the script' }).waitFor(); assert.match((await w.lines())[0], /Script needed/); assert.ok(!/Share tracking/.test(await w.page.locator('body').innerText()));
  await w.page.getByLabel('Your name for this package').fill('Bedside'); await w.page.getByLabel('Your name for this package').blur(); if (process.env.SHOTS) await w.page.screenshot({ path: `${process.env.SHOTS}/feed-none-${width}.png` });
  const a = await open({ width, track, feed, shop, context: w.context }); await a.page.waitForTimeout(300); assert.deepEqual([a.fed.length, a.asked.length, a.sent.length], [0, 0, 0], 'loading asks nothing'); await a.press(); await a.quiet(4);
  const lines = await a.lines(); assert.equal(lines.filter(l => /Bedside/.test(l) && /due tomorrow/.test(l)).length, 1); assert.ok(!lines.some(l => /UK0000000001|Cancelled|Rug|Your orders/.test(l)));
  assert.ok(lines.some(l => /due today, 16:00–19:00/.test(l)), lines.join('\n')); assert.ok(lines.some(l => /est\. 2 Jan – 5 Jan/.test(l)), lines.join('\n')); assert.ok(lines.some(l => /Hat/.test(l) && /6 Jan/.test(l)), lines.join('\n'));
  if (process.env.SHOTS) await a.page.screenshot({ path: `${process.env.SHOTS}/feed-${width}.png` });
  // Pasted again it is the line that stands there; removed it stays away, also when the list is read again.
  await a.paste('UK0000000001'); await a.page.getByText('Bedside is already in the list.').waitFor(); await a.quiet(4);
  await a.page.locator('summary', { hasText: 'Item S3' }).locator('.name').click(); await a.page.getByRole('button', { name: 'Remove' }).click(); await a.quiet(3);
  a.fed.length = 0; await a.page.clock.setFixedTime(new Date(+NOW + 31 * 60000)); await a.load(); await a.quiet(3); assert.equal(a.fed.length, 1, 'only the first page, nothing on it is new');
  // The order that was not sent yet is on its way now, and a new one is there: one line each.
  a.feed(url => /startIndex/.test(url) ? pages.orders([[order(3), [['Arriving 2 January - 5 January', 'S4', 'Cup']]], [order(4), [['Arriving 6 January', 'S5', 'Hat']]]]) : pages.orders([[order(5), [['Arriving Friday', 'S6', 'Bag']]], ...first], '/your-orders/orders?timeFilter=months-3&amp;startIndex=10'));
  a.set(url => /order-details/.test(url) ? pages.orders([[order(4), [['Arriving 6 January', 'S5', 'Hat']]]]) : tracked(url)); await a.page.clock.setFixedTime(new Date(+NOW + 62 * 60000)); await a.load(); await a.quiet(4);
  assert.deepEqual((await a.saved()).map(p => p.id).sort(), [`${order(1)}/S1`, `${order(3)}/S4`, `${order(4)}/S5`, `${order(5)}/S6`]);
  assert.ok(await a.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); for (const b of [...w.sent, ...a.sent]) assert.ok(!/203-0000000|S\d"/.test(b), 'an order number went out: ' + b); assert.deepEqual([...w.errors, ...a.errors], []); await w.context.close();
});
test('Amazon\'s list without its link to the next page is not taken for the whole one: the next press reads on, then only as far as something is new; what an older page noted does not count', async () => {
  let linked = false; const at = url => +(new URL(url).searchParams.get('page') || 0), feed = url => pages.orders([[order(1 + at(url)), [['Arriving tomorrow', 'S' + at(url), 'Cup']]]], linked && at(url) < 2 ? `/your-orders/orders?timeFilter=months-3&amp;page=${at(url) + 1}&amp;ref_=x` : '');
  const w = await open({ feed, shop: tracked }), press = async n => { w.fed.length = 0; await w.press(); await w.quiet(n); return w.fed.map(f => at(f[0])); };
  assert.deepEqual(await press(1), [0]); linked = true; assert.deepEqual(await press(3), [0, 1, 2]); assert.deepEqual(await press(3), [0]);
  await w.page.evaluate(() => { const l = JSON.parse(localStorage.getItem('parcels')); for (const p of l) if (p.feed) { delete p.through; p.whole = Date.now(); } localStorage.setItem('parcels', JSON.stringify(l)); }); await w.page.reload(); await w.page.waitForFunction(() => settled);
  assert.deepEqual(await press(3), [0, 1, 2]); assert.deepEqual(w.errors, []); await w.context.close();
});
test('the list of orders signed out, with nothing else there; signed in again; a number that no order has', async () => {
  const out = () => ({ url: UK + '/ap/signin', text: pages.signin }), track = () => ({ why: 'link', carriers: [{ id: 'amazon-logistics', name: 'Amazon Logistics' }], again: 30 });
  const w = await open({ track, feed: out, shop: tracked }); await w.press(); await w.quiet(1); assert.match((await w.lines())[0], /Signed out \| Your orders \| Amazon \| never \| Sign in at Amazon/);
  assert.equal(await w.page.locator('summary a').getAttribute('href'), FEED); await w.paste('UK0000000009'); await w.quiet(2); assert.match((await w.lines()).join('\n'), /Signed out \| UK0000000009/); if (process.env.SHOTS) await w.page.screenshot({ path: `${process.env.SHOTS}/feed-out.png` });
  w.feed(() => pages.orders([[order(1), [['Arriving tomorrow', 'S1', 'Lamp']]]])); await w.load(); await w.page.getByText('Item S1').first().waitFor(); await w.quiet(2);
  assert.match((await w.lines()).join('\n'), /Not found \| UK0000000009 \| Amazon Logistics \| false \| never \| None of your Amazon orders under way has this number/); assert.deepEqual(w.errors, []); await w.context.close();
});
for (const width of [1280, 390]) test(`one state, one word: Amazon beside other companies in every state, ${width} px`, async () => {
  // word, heading, what Amazon's page says, what other companies say: [stage, newest scan]
  const steps = ['Ordered', 'Dispatched', 'Out for delivery', 'Delivered'], german = ['Bestellt', 'Versandt', 'In Zustellung', 'Zugestellt'], at = { DE: 'https://www.amazon.de', US: 'https://www.amazon.com' }, OPEN = 'Not yet delivered', YOU = 'Needs you';
  const states = [
    ['Ordered', OPEN, [[{ code: 'ORDERED' }], [{ code: 'ORDERED', steps }], [{ code: 'NOT_YET_SHIPPED', steps: german }, 'DE']], [['registered', 'The sender has announced it']]],
    ['Dispatched', OPEN, [[{ code: 'SHIPPED', steps }], [{ code: 'IN_TRANSIT' }], [{ code: 'IN_TRANSIT', steps: ['Ordered', 'Shipped', 'Out for delivery', 'Delivered'] }, 'US'], [{ code: 'SHIPPED', steps: german }, 'DE']], [['in_transit', 'At the depot'], ['accepted', 'Handed in at the shop']]],
    ['In customs', OPEN, [], [['customs', 'Held by customs']]],
    ['Out for delivery', 'Out for delivery', [[{ code: 'OUT_FOR_DELIVERY', steps }], [{ code: 'OUT_FOR_DELIVERY', steps: german }, 'DE']], [['out_for_delivery', 'With the driver']]],
    ['Delivered', 'Delivered', [[{ code: 'DELIVERED', steps }], [{ code: 'PICKED_UP' }], [{ code: 'DELIVERED', steps: german }, 'DE']], [['delivered', 'Left with a neighbour'], ['delivered', 'Collected at the shop']]],
    ['Available for pickup', YOU, [[{ code: 'AVAILABLE_FOR_PICKUP' }]], [['ready_for_pickup', 'Waiting at the shop']]],
    ['Delivery attempted', YOU, [[{ code: 'DELIVERY_ATTEMPTED' }]], [['failed_attempt', 'Nobody was at home']]],
    ['Problem', YOU, [], [['exception', 'Address correction required']]],
    ['Undeliverable', YOU, [[{ code: 'UNDELIVERABLE' }]], [['exception', 'Undeliverable as addressed']]],
    ['Lost', YOU, [[{ code: 'LOST' }]], [['exception', 'The parcel is lost']]],
    ['Refused', YOU, [[{ code: 'REFUSED_BY_CUSTOMER' }]], [['exception', 'Refused by the recipient'], ['failed_attempt', 'Delivery rejected']]],
    ['Delayed', OPEN, [[{ code: 'SHIPPED', exception: 'DELAYED', steps }]], [['in_transit', 'Your parcel is delayed'], ['exception', 'Shipment process is being delayed for the reason: weather']]],
    ['Returning', OPEN, [[{ code: 'SHIPPED', exception: 'RETURNING', steps }]], [['returned', 'Your parcel is on its way back to the retailer'], ['returned', 'Processed and ready to be returned to the retailer.'], ['exception', 'Shipment will be returned to sender. Delivery was not possible'], ['exception', 'in restituzione al mittente']]],
    ['Returned', OPEN, [[{ code: 'RETURNED' }]], [['returned', 'Returned to sender'], ['returned', 'We have returned the parcel back to the sender.'], ['returned', 'The parcel has returned to Sender'], ['exception', 'Delivered. (Return to sender)']]],
    ['Cancelled', OPEN, [[{ code: 'CANCELLED' }]], [['exception', 'CANCELLED'], ['returned', 'Cancelled']]],
  ];
  const shown = [], pasted = [], others = [], firms = [['dhl', 'DHL'], ['royal-mail', 'Royal Mail'], ['evri', 'Evri'], ['dpd', 'DPD']];
  for (const [word, heading, amazon, rest] of states) {
    for (const [page, site] of amazon) { if (page.code === 'CANCELLED') continue; shown.push({ page: { ...page, lang: site === 'DE' ? 'de-de' : 'en-gb' }, word, heading }); pasted.push(link(shown.length - 1, at[site])); }
    for (const [stage, text] of rest) { const [id, name] = firms[others.length % 4]; others.push({ n: `RR${String(others.length).padStart(8, '0')}0SE`, name: 'Other ' + others.length, word, heading, added: +NOW, t: +NOW, next: +NOW + 9e6, a: { v: 2, carriers: [{ id, name }], stage, scans: [{ time: new Date(+NOW - 36e5).toISOString(), text, place: '', by: name }], also: [], due: '', todo: '' } }); }
  }
  const context = await app.newContext({ viewport: { width, height: 1600 }, timezoneId: 'Europe/London' }); await context.addInitScript(l => { if (!localStorage.getItem('parcels')) localStorage.setItem('parcels', l); }, JSON.stringify(others));
  const w = await open({ context, shop: url => { const id = /orderId=([\d-]+)/.exec(url)[1]; return pages.track({ order: id, promise: 'Arriving tomorrow', item: 'Item ' + +id.slice(-7), ...shown[+id.slice(-7)].page }); } });
  await w.quiet(others.length); await w.paste(pasted.join('\n')); await w.quiet(others.length + shown.length);
  const got = await w.page.evaluate(() => Object.fromEntries([...document.querySelectorAll('section')].flatMap(s => [...s.querySelectorAll('summary')].map(l => [l.querySelector('.name').textContent, [l.querySelector('.state').textContent, s.querySelector('h2').textContent]]))));
  const want = Object.fromEntries([...others.map(o => [o.name, [o.word, o.heading]]), ...shown.map((o, i) => ['Item ' + i, [o.word, o.heading]])]); assert.deepEqual(got, want);
  assert.match(await w.page.locator('#count').innerText(), /3 out for delivery, 2 available for pickup, 5 delivered/); assert.ok(!/On the way|Announced|Shipped|Handed in\b(?! at)|Pick it up|Not delivered|Going back/.test(await w.page.locator('body').innerText()));
  if (process.env.SHOTS) await w.page.screenshot({ path: `${process.env.SHOTS}/words-${width}.png`, fullPage: true }); assert.deepEqual(w.errors, []); await context.close();
});
test('days and hours in a shop\'s sentence', async () => {
  const cases = { 'Arriving today 14:30 - 16:30': ['2026-12-28T16:30', '2026-12-28T14:30'], 'Arriving today by 10 PM': ['2026-12-28T22:00'], 'Arriving today 11 AM - 1 PM': ['2026-12-28T13:00', '2026-12-28T11:00'], 'Arriving today 5:15 - 8:15pm': ['2026-12-28T20:15', '2026-12-28T17:15'], 'Arriving 5 - 8 January': ['2027-01-08', '2027-01-05'], 'Arriving 31 December - 4 January': ['2027-01-04', '2026-12-31'], 'Arriving January 5 - 8': ['2027-01-08', '2027-01-05'], 'Arriving Thursday': ['2026-12-31'], 'Expected by 7 January': ['2027-01-07'], 'Running late': [undefined] };
  const got = await Promise.all(Object.keys(cases).map(async promise => { const p = await reads(pages.track({ order: order(1), code: 'SHIPPED', promise })); return [promise, [p.a.due, p.a.dueFrom].filter((x, i) => !i || x).map(x => x?.slice(0, 16))]; }));
  assert.deepEqual(Object.fromEntries(got), Object.fromEntries(Object.entries(cases).map(([k, v]) => [k, v.map(x => x ?? null).map(x => x ?? undefined)])));
});
const EVRI = 'H46SVA7985693130'; // Made up, delivered long ago: tests' own scans.
test('a shop names whom it gave the parcel to: the head and a button name who brings it, no hour is later than its reading, no place stands twice', async () => {
  const page = url => pages.track({ order: new URL(url).searchParams.get('orderId'), code: 'OUT_FOR_DELIVERY', promise: 'Arriving today', zone: 'America/Los_Angeles', company: /0000002/.test(url) ? 'Shipped with DHL' : 'VOC', number: /0000002/.test(url) ? '00340000000000000001' : EVRI, days: [['Today', [['2:05 pm', 'Out for delivery', 'Bristol, GB GB'], ['11:20 am', 'Parcel arrived at a carrier facility', 'Swindon, GB GB']]]] });
  const got = [], track = p => { got.push(p.carrier); return p.number === EVRI ? { stage: 'out_for_delivery', scans: [{ time: '2026-12-28T18:40:00Z', text: 'With your courier', by: 'Evri UK' }], carriers: [{ id: 'evri-uk', name: 'Evri UK', url: `https://www.evri.com/track/parcel/${EVRI}/details` }], also: [], due: '2026-12-28T21:30', dueFrom: '2026-12-28T20:30' } : { why: 'refused', carriers: [{ id: 'dhl', name: 'DHL' }] }; };
  const w = await open({ shop: page, track }); await w.paste(link(1) + '\n' + link(2)); await w.quiet(2); assert.deepEqual(got.sort(), ['dhl', 'evri-uk']);
  const look = async () => { for (const s of await w.page.locator('summary').all()) if (!await s.evaluate(s => s.parentElement.open)) await s.locator('.name').click(); return w.page.evaluate(() => [...document.querySelectorAll('details')].map(d => [d.querySelector('.carrier').textContent, d.querySelector('.due').textContent, d.querySelector('.ago').textContent, d.querySelector('.news').textContent, [...d.querySelectorAll('.panel a.out')].map(a => a.textContent + ' ' + new URL(a.href).host), [...d.querySelectorAll('time')].map(t => t.textContent)])); };
  assert.deepEqual(await look(), [
    ['Amazon → Evri UK', 'due today, 20:30–21:30', '1 hr ago', 'With your courier', ['Open Amazon page www.amazon.co.uk', 'Open Evri UK page www.evri.com'], ['28 Dec, 18:40', '28 Dec, 14:05', '28 Dec, 11:20']],
    ['Amazon → DHL', 'due today', '5 hr ago', 'Out for delivery · Bristol, GB', ['Open Amazon page www.amazon.co.uk', 'Open DHL page www.dhl.de'], ['28 Dec, 14:05', '28 Dec, 11:20']],
  ]);
  assert.ok((await w.page.locator('.panel a.out').evaluateAll(all => all.map(a => a.href))).filter(h => /evri/.test(h)).every(h => h.includes(EVRI))); assert.deepEqual(w.errors, []); await w.context.close();
});
test('a company not reached stays "not reached" when nobody else knows the number; "unknown" is said only where it was asked', async () => {
  for (const [first, last, says] of [['offline', 'unknown', 'could not be reached'], ['slow', 'unknown', 'took too long to answer'], ['unknown', 'offline', 'could not be reached'], ['unknown', 'unknown', 'No company knows this number: too new, too old or mistyped']]) {
    const w = await open({ track: p => ({ why: p.more ? last : first, carriers: [{ id: 'royal-mail', name: 'Royal Mail' }], more: !p.more }) });
    await w.paste('CC521421841DE'); await w.page.waitForFunction(() => !running && !list.some(p => p.busy)); await w.page.waitForTimeout(200); assert.match(await w.page.locator('summary').innerText(), new RegExp(says), first + ', ' + last); assert.equal(w.sent.filter(b => /"parcels"/.test(b)).length, 2); await w.context.close();
  }
});
test('delivered by one company stays delivered, whatever another writes later of the way; the tab counts it; its own later word counts', async () => {
  const scan = (time, text, stage, by = 'Evri UK') => ({ time: `2026-12-28T${time}:00Z`, text, stage, by }), firm = { id: 'evri-uk', name: 'Evri UK' }, way = [scan('12:00', 'With your courier', 'out_for_delivery')], there = [scan('18:50', 'Delivered', 'delivered'), ...way];
  let days = [['Today', [['11:20 am', 'Out for delivery']]]], says = { stage: 'out_for_delivery', scans: way };
  const w = await open({ shop: () => pages.track({ order: order(1), code: 'OUT_FOR_DELIVERY', promise: 'Arriving today', item: 'Lamp', company: 'VOC', number: EVRI, days }), track: () => says.scans ? { carriers: [firm], also: [], due: '', ...says } : { why: 'refused', carriers: [firm] } });
  const look = async () => { await w.page.waitForFunction(() => !running && !list.some(p => p.busy || p.going)); await w.page.waitForTimeout(200); return [await w.page.title(), ...await w.page.evaluate(() => { const l = document.querySelector('summary'), c = q => l.querySelector(q)?.textContent; return [l.closest('section').querySelector('h2').textContent, c('.due'), c('.news')]; })]; }, again = async () => { await w.page.locator('.again').click(); await w.page.waitForTimeout(100); };
  const good = ['1 NEW DELIVERY', 'Delivered', 'today, 18:50', 'Delivered'];
  await w.paste(link(1)); assert.deepEqual((await look()).slice(0, 2), ['Packages', 'Out for delivery']);
  says = { stage: 'delivered', scans: there }; await again(); assert.deepEqual(await look(), good, 'the company says so');
  days = [['Today', [['7:20 pm', 'Out for delivery'], ['11:20 am', 'Out for delivery']]]]; await again(); assert.deepEqual(await look(), good, 'the shop writes later'); assert.equal((await w.saved())[0].a.scans.length, 4);
  says = {}; await again(); assert.deepEqual(await look(), good, 'the company does not answer this time');
  // As an older page has stored it: right as soon as it is loaded, with no question.
  const asked = w.sent.filter(b => /"parcels"/.test(b)).length; await w.page.evaluate(() => { const l = JSON.parse(localStorage.getItem('parcels')); l[0].a.stage = 'out_for_delivery'; l[0].a.due = '2026-12-28'; localStorage.setItem('parcels', JSON.stringify(l)); }); await w.page.reload(); assert.deepEqual(await look(), good, 'loaded'); assert.equal(w.sent.filter(b => /"parcels"/.test(b)).length, asked);
  says = { stage: 'in_transit', scans: [scan('19:40', 'Back at the depot', 'in_transit'), ...there] }; await again(); assert.deepEqual((await look()).slice(0, 2), ['Packages', 'Not yet delivered'], 'the same company takes it back');
  // Each pair, each way an answer comes in: the shop, a company's own page, the company further on, the server's one answer of two.
  assert.deepEqual(await w.page.evaluate(() => {
    const s = (h, by, stage, text = stage) => ({ time: `2026-12-28T${h}:00Z`, by, stage, text }), end = a => { const p = { n: 'x', added: 1, ...a }; if (p.own) rejoin(p); settle(p); return p.a.stage; }, base = (stage, ...scans) => ({ stage, scans, carriers: [{ name: 'A' }, { name: 'DHL' }], also: [], due: '2026-12-28' });
    return [
      end({ a: base('out_for_delivery', s('15:30', 'A', 'out_for_delivery'), s('14:15', 'B', 'delivered')) }), end({ a: base('in_transit', s('15:30', 'B', 'in_transit'), s('14:15', 'A', 'delivered')) }),
      end({ a: base('out_for_delivery', s('15:30', 'A', 'out_for_delivery')), own: { id: 'dhl', t: 1, said: { stage: 'delivered', scans: [{ time: '2026-12-28T14:15:00Z', text: 'Left at the door' }], due: '' } } }), end({ a: base('out_for_delivery', s('14:15', 'A', 'out_for_delivery'), s('14:15', 'A', 'delivered')) }),
      end({ a: base('returned', s('15:30', 'A', 'returned'), s('14:15', 'B', 'delivered')) }), end({ a: { ...base('exception', s('15:30', 'A', undefined), s('14:15', 'B', 'delivered')), told: 'exception', code: 'CANCELLED' } }), end({ a: base('in_transit', s('15:30', 'B', 'in_transit'), s('14:15', 'B', 'delivered')) }),
      end({ a: base('failed_attempt', s('15:30', 'A', undefined), s('14:15', 'B', 'delivered')) }), end({ a: base('failed_attempt', s('14:15', 'B', 'delivered'), s('09:30', 'A', undefined)) }),
      ...['Delivered', 'Delivered and signed', 'Delivered to local carrier', 'Delivered by 8 January', 'Not delivered'].map(t => end({ a: base('in_transit', s('15:30', 'A', 'in_transit'), s('14:15', 'B', undefined, t)) })),
    ];
  }), ['delivered', 'delivered', 'delivered', 'delivered', 'returned', 'exception', 'in_transit', 'failed_attempt', 'delivered', 'delivered', 'delivered', 'in_transit', 'in_transit', 'in_transit']);
  assert.deepEqual(w.errors, []); await w.context.close();
});
test('two answers on the day of delivery: hours count before the day alone, the company\'s day before the shop\'s, an estimate only where the shop names none', async () => {
  const cases = [['today', { due: '2026-12-28T21:30', dueFrom: '2026-12-28T20:30' }, 'due today, 20:30–21:30'], ['today 9 PM - 10 PM', { due: '2026-12-28' }, 'due today, 21:00–22:00'], ['today 9 PM - 10 PM', { due: '2026-12-28T21:30', dueFrom: '2026-12-28T20:30' }, 'due today, 20:30–21:30'],
    ['tomorrow', { due: '2026-12-31' }, 'due Thu 31 Dec'], ['tomorrow', { due: '2026-12-31', dueEst: true }, 'due tomorrow'], ['tomorrow', { due: '' }, 'due tomorrow'], ['', { due: '2026-12-31', dueEst: true }, 'est. Thu 31 Dec']];
  const w = await open({ shop: url => { const n = +/orderId=[\d-]*?(\d)$/.exec(url)[1]; return pages.track({ order: order(n), code: 'SHIPPED', promise: cases[n][0] && 'Arriving ' + cases[n][0], company: 'Evri', number: 'H01SVA006309060' + n }); }, track: p => ({ stage: 'in_transit', scans: [{ time: '2026-12-28T10:00:00Z', text: 'At the depot', by: 'Evri UK' }], carriers: [{ id: 'evri-uk', name: 'Evri UK' }], also: [], ...cases[+p.number.at(-1)][1] }) });
  await w.paste(cases.map((c, n) => link(n)).join('\n')); await w.quiet(cases.length);
  assert.deepEqual(await w.page.evaluate(() => list.filter(p => !p.feed).sort((a, b) => a.num < b.num ? -1 : 1).map(due)), cases.map(c => c[2])); assert.deepEqual(w.errors, []); await w.context.close();
});
test('a list read before the hours were set right is right on loading, with nothing asked: China\'s clock, an hour to come, the company that wrote the scans', async () => {
  const t = +NOW - 6e4, yun = (time, text, place) => ({ time, text, place, by: 'YunExpress' }), shop = (n, more) => ({ shop: 'amazon', link: link(n), name: 'Line ' + n, added: t, t, num: 'N' + n, ...more });
  const list = [
    shop(1, { a: { stage: 'out_for_delivery', due: '2026-12-28', also: ['N1'], carriers: [{ name: 'Amazon' }, { name: 'VOC' }], scans: [{ time: '2026-12-29T03:25:00.000Z', text: 'Out for delivery', place: 'Bristol, GB GB', by: 'Amazon' }, { time: '2026-12-28T18:40:00Z', text: 'Out For Delivery', by: 'Evri' }, { time: '2026-12-28', text: 'Left', by: 'Amazon' }] } }),
    shop(2, { own: { t, id: 'yunexpress', said: { stage: 'in_transit', scans: [yun('2026-12-29T02:45:00', 'Arrived at origin facility', 'Mainland China, CN'), yun('2026-12-28T09:40:00', 'Shipment information received', '')].map(({ by, ...s }) => s) } }, a: { stage: 'in_transit', due: '2027-01-14', also: ['N2'], carriers: [{ name: 'Amazon' }, { id: 'yunexpress', name: 'YunExpress' }], scans: [yun('2026-12-29T02:45:00', 'Arrived at origin facility', 'Mainland China, CN'), yun('2026-12-28T09:40:00', 'Shipment information received', '')] } }),
    // The parcel has landed: its last leg stands on the clock of the place it is in.
    { n: 'YT0000000000000011', name: 'Line 3', added: t, t, a: { v: 3, stage: 'in_transit', due: '2026-12-26', also: [], carriers: [{ id: 'yunexpress', name: 'YunExpress' }], scans: [yun('2026-12-28T10:00:00', 'Start Customs Clearence', ''), yun('2026-12-28T09:00:00', 'International flight has arrived', ''), yun('2026-12-28T04:00:00', 'International flight has departed', ''), yun('2026-12-27T20:00:00', 'Departed from sort facility', 'Mainland China, CN')] } },
  ];
  const context = await app.newContext({ viewport: { width: 1280, height: 844 }, timezoneId: 'Europe/London' }); await context.addInitScript(l => localStorage.setItem('parcels', l), JSON.stringify(list));
  const w = await open({ context }); await w.page.waitForFunction(() => document.querySelectorAll('summary').length === 3);
  assert.deepEqual(await w.page.evaluate(() => list.filter(p => !p.feed).map(p => [firm(p), p.a.scans.map(s => s.time.length > 10 ? date(s.time).toISOString().slice(0, 16) : s.time)])), [
    ['Amazon → Evri', ['2026-12-28T18:40', '2026-12-28', '2026-12-28']], ['Amazon → YunExpress', ['2026-12-28T18:45', '2026-12-28T01:40']], ['YunExpress', ['2026-12-28T10:00', '2026-12-28T09:00', '2026-12-27T20:00', '2026-12-27T12:00']]]);
  assert.deepEqual(await w.page.locator('summary .name').allInnerTexts(), ['Line 1', 'Line 3', 'Line 2']); assert.deepEqual(w.sent, []); assert.deepEqual(w.errors, []); await context.close();
});
for (const width of [1280, 390]) test(`the list stands by day of delivery, ${width} px`, async () => {
  const kinds = { 'span of days': { due: '2026-12-31', dueFrom: '2026-12-29', dueEst: true }, 'no day': {}, 'day': { due: '2026-12-31' }, 'evening': { due: '2026-12-30T21:00:00Z', dueFrom: '2026-12-30T18:00:00Z' }, 'morning': { due: '2026-12-30T13:10:00Z', dueFrom: '2026-12-30T09:10:00Z' }, 'by an hour': { due: '2026-12-30T10:00:00Z' }, 'day passed': { due: '2026-12-26' }, 'out for delivery': { stage: 'out_for_delivery' }, 'next year': { due: '2027-01-02' },
    'long passed': { due: '2026-09-01' }, 'weeks passed': { due: '2026-12-07' }, 'today': { due: '2026-12-28' }, 'today, an hour': { due: '2026-12-28T21:00:00Z', dueFrom: '2026-12-28T20:30:00Z' }, 'out, late': { stage: 'out_for_delivery', due: '2026-12-28T22:00:00Z', dueFrom: '2026-12-28T21:00:00Z' }, 'out, early': { stage: 'out_for_delivery', due: '2026-12-28T20:30:00Z' }, 'out, was due': { stage: 'out_for_delivery', due: '2026-12-26' }, 'out, charges': { stage: 'out_for_delivery', todo: 'Pay the import charges', due: '2026-12-29' }, 'delivered': { stage: 'delivered', due: '2026-12-29' }, 'pick it up': { stage: 'ready_for_pickup' }, 'charges': { todo: 'Pay the import charges', due: '2027-01-09' } };
  const list = Object.entries(kinds).map(([name, a], i) => ({ n: `RR00000000${i}SE`, name, added: +NOW, t: +NOW, next: +NOW + 9e6, a: { v: 2, carriers: [{ id: 'dhl', name: 'DHL' }], stage: 'in_transit', scans: [{ time: new Date(+NOW - 36e5 * (i + 1)).toISOString(), text: 'At the depot', place: '', by: 'DHL' }], also: [], due: '', todo: '', ...a } }));
  const context = await app.newContext({ viewport: { width, height: 1100 }, timezoneId: 'Europe/London' }); await context.addInitScript(l => localStorage.setItem('parcels', l), JSON.stringify(list));
  const w = await open({ context }); await w.quiet(list.length);
  assert.deepEqual(await w.page.locator('summary .name').allInnerTexts(), ['delivered', 'out, early', 'out, late', 'out for delivery', 'out, was due', 'out, charges', 'charges', 'pick it up', 'today, an hour', 'today', 'day passed', 'weeks passed', 'morning', 'by an hour', 'evening', 'day', 'span of days', 'next year', 'no day', 'long passed']);
  if (process.env.SHOTS) await w.page.screenshot({ path: `${process.env.SHOTS}/order-${width}.png` }); assert.deepEqual(w.errors, []); await context.close();
});
for (const width of [1280, 390]) test(`40 links in one paste, opened again, signed out, signed in again, ${width} px`, async () => {
  const good = url => pages.track({ order: new URL(url).searchParams.get('orderId'), code: 'SHIPPED', promise: 'Arriving tomorrow', days: [['Today', [['9:05 am', 'Left the depot', 'Exeter']]]] });
  const w = await open({ shop: good, width }); await w.paste(Array.from({ length: 40 }, (_, i) => link(i + 1)).join('\n')); await w.quiet(40);
  assert.equal((await w.lines()).filter(l => /Dispatched/.test(l) && /Left the depot/.test(l) && /due tomorrow/.test(l)).length, 40); assert.equal(w.asked.length, 40 * 1 + w.asked.filter(a => a[1].method === 'POST').length); assert.ok(w.most() <= 3, `${w.most()} at a time`);
  assert.ok(await w.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); if (process.env.SHOTS) await w.page.screenshot({ path: `${process.env.SHOTS}/shops-${width}.png`, caret: 'initial' });
  const before = w.asked.length; await w.load(); await w.quiet(40); await w.page.waitForTimeout(500); await w.quiet(40); assert.equal(w.asked.length, 2 * before, 'pressed again all are asked again');
  await w.page.clock.setFixedTime(new Date(+NOW + 31 * 60000)); w.set(() => ({ url: UK + '/ap/signin', text: pages.signin })); await w.load(); await w.page.getByRole('link', { name: 'Sign in at Amazon' }).nth(39).waitFor(); await w.quiet(40);
  assert.ok(w.asked.length - 2 * before <= 3, 'a signed-out shop is not asked 40 times'); assert.equal((await w.lines()).filter(l => /Dispatched/.test(l) && /31 min/.test(l)).length, 40);
  if (process.env.SHOTS) await w.page.screenshot({ path: `${process.env.SHOTS}/shops-out-${width}.png`, caret: 'initial' });
  w.set(good); await w.load(); await w.page.waitForFunction(() => !document.querySelector('summary a')); await w.quiet(40);
  assert.deepEqual(w.errors, []); await w.context.close();
});
for (const width of [1280, 390]) test(`without the script: one sentence, one button; asked once it is there, ${width} px`, async () => {
  const w = await open({ width }); await w.paste(link(1) + '\n' + link(2)); const button = w.page.getByRole('link', { name: 'Install the script' }); await button.waitFor();
  assert.equal(await button.count(), 1); assert.equal(await button.getAttribute('href'), '/shops.user.js'); assert.equal((await w.lines()).filter(l => /Script needed/.test(l)).length, 2); assert.ok(await w.page.getByText('Amazon shows this only to you, signed in. A small script lets this page read it in this browser.').isVisible());
  assert.ok(await w.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); if (process.env.SHOTS) await w.page.screenshot({ path: `${process.env.SHOTS}/shops-none-${width}.png`, caret: 'initial' });
  assert.equal(w.sent.length, 0); assert.match(await (await fetch(address + '/shops.user.js')).text(), /==UserScript==/);
  const again = await open({ context: w.context, shop: url => pages.track({ order: new URL(url).searchParams.get('orderId'), code: 'SHIPPED', promise: 'Arriving tomorrow' }) }); await again.press(); await again.page.getByText('Dispatched').nth(1).waitFor(); await again.quiet(2);
  assert.equal((await again.lines()).filter(l => /Dispatched/.test(l)).length, 2); assert.deepEqual([...w.errors, ...again.errors], []); await w.context.close();
});
const ALI = 'https://www.aliexpress.com', ALINO = 8100000000000001n;
test('AliExpress: the signed question, the number goes to the server, two parcels, the list, signed out', async () => {
  const T = Date.parse('2026-12-26T11:40:00Z'), got = []; let out = false;
  const shop = url => {
    const q = new URL(url).searchParams, [token] = ['c0ffee'], right = createHash('md5').update(`${token}&${q.get('t')}&12574478&${q.get('data')}`).digest('hex'), say = (ret, data = {}) => ({ headers: 'set-cookie: _m_h5_tk=c0ffee_1; Path=/', text: JSON.stringify({ ret: [ret], data }) });
    if (out) return say('FAIL_SYS_SESSION_EXPIRED::x'); if (q.get('sign') !== right) return say('FAIL_SYS_ILLEGAL_ACCESS::x');
    if (/order\.list/.test(url)) return say('SUCCESS::x', { data: { a: { fields: { orderId: String(ALINO + 5n), statusText: 'Awaiting delivery', orderLines: [{ itemTitle: 'Cable' }] } }, b: { fields: { orderId: String(ALINO + 6n), statusText: 'Completed' } } } });
    const n = BigInt(JSON.parse(q.get('data')).tradeOrderId) - ALINO, line = (no, item) => [no, 'Cainiao', item, [[T, 'In transit', 'Left <b>the</b> country'], [T - 9e6, 'Accepted', 'Accepted by carrier']]];
    return say('SUCCESS::x', pages.ali(n === 1n ? [line('LP00000000000002', 'Case'), line('LP00000000000003', 'Stand')] : [line('LP0000000000000' + (n + 1n), 'Keyboard')]));
  };
  const w = await open({ shop, track: p => { got.push(p); return p.number === 'LP00000000000001' ? { stage: 'customs', scans: [{ time: '2026-12-27T09:00:00Z', text: 'Customs cleared' }, { time: new Date(T).toISOString(), text: 'Left the country' }], carriers: [{ name: 'Yodel' }], again: 30 } : { why: 'unknown', again: 30 }; } });
  await w.paste(`${ALI}/p/tracking/index.html?spm=a2g&tradeOrderId=${ALINO}`); await w.page.getByText('Customs cleared').first().waitFor();
  const [p] = await w.saved(); assert.deepEqual([p.a.stage, p.a.scans.map(s => s.text), p.num, p.item, got.some(g => g.number === p.num) && p.num], ['customs', ['Customs cleared', 'Left the country', 'Accepted by carrier'], 'LP00000000000001', 'Keyboard', 'LP00000000000001']);
  await w.paste(`${ALI}/p/order/detail.html?orderId=${ALINO + 1n}`); await w.quiet(3); await w.paste(ALI + '/p/order/index.html'); await w.quiet(4); assert.deepEqual((await w.saved()).map(p => p.num).sort(), ['LP00000000000001', 'LP00000000000002', 'LP00000000000003', 'LP00000000000006']);
  assert.ok(!w.sent.some(b => b.includes('81000000'))); out = true; await w.page.locator('#all').click(); await w.page.getByRole('link', { name: 'Sign in at AliExpress' }).nth(3).waitFor(); assert.deepEqual(w.errors, []); await w.context.close();
});
test('AliExpress: a number alone brings the orders in; the line gets the days, a removed order stays away', async () => {
  const T = Date.parse('2026-12-26T11:40:00Z'), id = i => String(ALINO + BigInt(i)), no = i => 'JJD000000000000000' + i; let out = false, lists = 0;
  const shop = url => {
    const q = new URL(url).searchParams, say = (ret, data = {}) => ({ headers: 'set-cookie: _m_h5_tk=c0ffee_1; Path=/', text: JSON.stringify({ ret: [ret], data }) }); if (!/order\.list|querydetail/.test(url)) throw Error(url);
    if (q.get('sign') !== createHash('md5').update(`c0ffee&${q.get('t')}&12574478&${q.get('data')}`).digest('hex')) return say('FAIL_SYS_ILLEGAL_ACCESS::x'); if (out) return say('FAIL_SYS_SESSION_EXPIRED::x');
    if (/order\.list/.test(url)) { lists++; return say('SUCCESS::x', { data: Object.fromEntries([1, 2, 3].map(i => ['a' + i, { fields: { orderId: id(i), statusText: 'Awaiting delivery', orderLines: [{ itemTitle: 'Item ' + i }] } }])) }); }
    const i = Number(BigInt(JSON.parse(q.get('data')).tradeOrderId) - ALINO); return say('SUCCESS::x', pages.ali([[no(i), 'Cainiao', 'Item ' + i, [[T, 'In transit', 'Left the country']], i < 3 && [T + 2 * 864e5, T + (i === 1 ? 12 : 2) * 864e5]]]));
  };
  const track = p => ({ stage: 'in_transit', scans: [{ time: new Date(T).toISOString(), text: 'Left the country', by: 'AliExpress / Cainiao' }], carriers: [{ id: 'aliexpress', name: 'AliExpress / Cainiao' }], also: [], due: '', again: 30 }), w = await open({ shop, track });
  const pass = async minutes => { await w.page.clock.setFixedTime(new Date(+NOW + minutes * 60000)); await w.page.evaluate(() => refresh()); await w.page.waitForTimeout(400); };
  await w.paste(no(1)); await w.quiet(1); assert.equal(lists, 0); await pass(1); await w.quiet(3); const lines = (await w.lines()).join('\n');
  assert.match(lines, /JJD0000000000000001|Item 1/); assert.match(lines, /est\. 28 Dec – 7 Jan/); assert.match(lines, /due today/); assert.equal((await w.saved()).filter(p => p.num === no(1) || p.n === no(1)).length, 1); assert.ok(!/Your orders/.test(lines));
  await w.page.locator('summary', { hasText: 'Item 2' }).locator('.name').click(); await w.page.getByRole('button', { name: 'Remove' }).click(); await w.quiet(2); await pass(60); await w.quiet(2); assert.equal(lists, 2);
  assert.ok(!w.sent.some(b => b.includes('81000000'))); assert.deepEqual(w.errors, []); await w.context.close();
  out = true; const x = await open({ shop, track }); await x.paste(no(4)); await x.quiet(1); await x.page.clock.setFixedTime(new Date(+NOW + 60000)); await x.page.evaluate(() => refresh()); await x.page.waitForTimeout(400); await x.quiet(1); await x.page.locator('summary .name').click();
  await x.page.getByText('AliExpress tells its own day of delivery to the buyer only.').waitFor(); assert.equal(await x.page.getByRole('link', { name: 'Sign in at AliExpress' }).getAttribute('href'), ALI + '/p/order/index.html'); assert.equal((await x.lines()).length, 1); await x.context.close();
});
test('eBay: an order, one in two parcels, the list, signed out', async () => {
  const EBAY = 'https://order.ebay.co.uk/ord/show?orderId=', n = i => `12-00000-0000${i}`, got = [];
  const shop = url => /purchase/.test(url) ? pages.ebayList([[n(3), 'Paid', 'Hat'], [n(4), 'Delivered', 'Cup']]) : url.includes(n(5)) ? { url: 'https://signin.ebay.co.uk/ws/eBayISAPI.dll', status: 403, text: 'x' } : pages.ebay(url.includes(n(2)) ? [['Evri', 'H0000000000000A1', 2], ['Royal Mail', 'RR467197169GB', 3]] : [['Royal Mail', 'RR0000000' + url.at(-1) + '0GB', 2]]);
  const w = await open({ shop, track: p => { got.push(p.number); return { stage: 'out_for_delivery', scans: [{ time: '2026-12-28T08:00:00Z', text: 'With the postman' }], carriers: [{ name: 'Royal Mail' }], again: 30 }; } });
  await w.paste(EBAY + n(1) + '&mkcid=1'); await w.page.getByText('With the postman').first().waitFor(); await w.quiet(1); await w.press(); await w.quiet(2); assert.deepEqual((await w.saved()).map(p => [p.a.stage, p.a.carriers[1].name]), [['out_for_delivery', 'Royal Mail'], ['out_for_delivery', 'Royal Mail']], 'the one pasted, and the one under way in the list');
  await w.paste(EBAY + n(2)); await w.quiet(4); assert.deepEqual((await w.saved()).slice(2).map(p => p.num), ['H0000000000000A1', 'RR467197169GB']); assert.equal((await w.saved())[3].a.stage, 'delivered');
  await w.paste('https://www.ebay.co.uk/mye/myebay/purchase'); await w.quiet(4); await w.paste(EBAY + n(5)); await w.page.getByRole('link', { name: 'Sign in at eBay' }).waitFor();
  assert.ok(!w.sent.some(b => /12-00000/.test(b))); assert.deepEqual(w.errors, []); await w.context.close();
});
test('Brother UK: signed out at the shop and still signed in at its sign-in service, the order is read with no step of the user; a form for another address is not sent', async () => {
  const at = 'https://store.brother.co.uk/account-management/my-order?id=Entity-Order-00000000000000000000000000000001', B2C = 'https://brotheratyourside.b2clogin.com/brotheratyourside.onmicrosoft.com/oauth2/v2.0/authorize', got = []; let there = false, to = 'https://store.brother.co.uk', land = 'https://store.brother.co.uk/', keeps = true;
  const shop = (url, r) => { got.push([r.method, new URL(url).hostname]); if (r.method === 'POST') { assert.deepEqual(Object.fromEntries(new URLSearchParams(r.data)), { state: 'a+b/c=', id_token: 'made.up&token' }); there = keeps; return { url: land, text: land === at ? pages.brother() : '<p>Home</p>' }; }
    if (!url.startsWith(B2C)) return there ? pages.brother() : { url: B2C + '?state=1', text: pages.signin }; // Over the redirect go the shop's cookies: not known there.
    return { text: `<html><head><title>Submit this form</title></head><body><form id='auto' method='post' action='${to}'><div><input type='hidden' name='state' value='a+b/c='/><input type='hidden' name='id_token' value='made.up&amp;token'/></div></form><script>document.getElementById('auto').submit();</script></body></html>` }; };
  const w = await open({ shop }), again = async () => { got.length = 0; await w.press(); await w.quiet(1); return got.map(g => g.join(' ')); }, P = 'POST store.brother.co.uk', G = 'GET store.brother.co.uk', S = 'GET brotheratyourside.b2clogin.com';
  await w.paste(at); await w.quiet(1); assert.equal((await w.saved())[0].a.stage, 'registered'); assert.deepEqual(got.map(g => g.join(' ')), [G, S, P, G]);
  assert.deepEqual(await again(), [G]); there = false; land = at; assert.deepEqual(await again(), [G, S, P]); assert.equal((await w.saved())[0].f, null);
  // The shop does not take it, or the form is for somebody else: signed out, and no third try.
  land = 'https://store.brother.co.uk/'; there = keeps = false; assert.deepEqual(await again(), [G, S, P, G]); assert.equal((await w.saved())[0].f.why, 'signin'); assert.match((await w.lines())[0], /Sign in at Brother/);
  to = 'https://store.brother.co.uk.example'; assert.deepEqual(await again(), [G, S]); assert.equal((await w.saved())[0].f.why, 'signin');
  await w.page.locator('summary .name').click(); await w.page.getByText('Tick "Keep me signed in" there. Then press "Refresh".').waitFor(); assert.ok(!w.sent.some(b => /made\.up|id_token/.test(b)), 'nothing of the sign-in goes to the server'); assert.deepEqual(w.errors, []); await w.context.close();
});
test('Brother UK: an order link is "Order placed" until the page has a tracking link, then followed as normal; two parcels; signed out', async () => {
  const ids = [1, 2, 3, 4].map(i => 'Entity-Order-0000000000000000000000000000000' + i), at = i => `https://store.brother.co.uk/account-management/my-order?id=${ids[i - 1]}`;
  const pagesBy = {}, got = [], asked = []; let out = false;
  const shop = url => { asked.push(url); if (out) return { url: 'https://brotheratyourside.b2clogin.com/brotheratyourside.onmicrosoft.com/oauth2/v2.0/authorize', text: '<html><form name="signIn"></form></html>' }; return pagesBy[new URL(url).searchParams.get('id')] || pages.brother(); };
  const w = await open({ shop, track: p => { got.push(p.number); return { stage: 'in_transit', scans: [{ time: '2026-12-29T09:00:00Z', text: 'Parcel collected' }], carriers: [{ name: p.number.startsWith('RR') ? 'Royal Mail' : 'DPD UK' }], again: 30 }; } });
  pagesBy[ids[0]] = pages.brother({ order: '9000000001' });
  await w.paste(at(1) + '&utm_source=x#frag'); await w.quiet(1);
  assert.equal(asked[0], at(1), 'the address keeps its id and drops the rest');
  let [p] = await w.saved();
  assert.deepEqual([p.a.stage, p.a.scans[0].text, p.order, p.item, p.num, p.a.carriers[0].name], ['registered', 'Order placed', '9000000001', 'Sample cartridge', undefined, 'Brother']);
  assert.equal(got.length, 0, 'no company is asked before there is a number');
  pagesBy[ids[0]] = pages.brother({ order: '9000000001', tracking: '01234567890123', href: 'https://track.dpd.co.uk/tracking?parcel=01234567890123' });
  await w.press(); await w.page.getByText('Parcel collected').waitFor(); await w.quiet(1);
  [p] = await w.saved();
  assert.deepEqual([p.a.stage, p.num, p.a.carriers.map(c => c.name), p.a.scans[0].text], ['in_transit', '01234567890123', ['Brother', 'DPD UK'], 'Parcel collected']);
  assert.deepEqual(got, ['01234567890123']);
  // Two tracking links on the page become two lines, each with its own number.
  pagesBy[ids[0]] = pages.brother({ order: '9000000001', links: [['https://track.dpd.co.uk/tracking?parcel=01234567890123', 'Track parcel 1'], ['https://www.royalmail.com/track-your-item#/tracking-results/RR568826960GB', 'Track parcel 2']] });
  await w.press(); await w.quiet(2);
  assert.deepEqual((await w.saved()).map(x => x.num).sort(), ['01234567890123', 'RR568826960GB']);
  // A number in the page's words, with its company beside it.
  pagesBy[ids[2]] = pages.brother({ order: '9000000003', extra: '<p class="order-status"><span class="label">Tracking Number:</span><span class="value">RR541098208GB</span> <span>Royal Mail</span></p>' });
  await w.paste(at(3)); await w.quiet(3);
  assert.equal((await w.saved()).find(x => x.link === at(3)).num, 'RR541098208GB');
  assert.equal((await w.saved()).find(x => x.link === at(3)).a.carriers[1].name, 'Royal Mail');
  out = true; await w.paste(at(2)); await w.page.getByRole('link', { name: 'Sign in at Brother' }).first().waitFor();
  assert.ok(!w.sent.some(b => /Entity-Order|9000000001/.test(b)), 'no order number or id goes to the server');
  assert.deepEqual(w.errors, []); await w.context.close();
});
// The sample pages of amazon-orders (MIT), read from their own folder: SAMPLES=…/amazon-orders/tests/resources
test('a signature asked for by a shop stands in its column: "true" in red, "false" as the text; after the delivery, too', async () => {
  const w = await open({ shop: url => {
    const i = Number(/orderId=.*?(\d)(?:&|$)/.exec(url)?.[1]); if (/ebay/.test(url)) return pages.ebay([[i === 6 ? 'Royal Mail Special Delivery' : 'Royal Mail', 'RR0000000' + i + '0GB', 2]]);
    return pages.track({ order: order(i), shipment: 'S' + i, code: i === 3 ? 'DELIVERED' : 'SHIPPED', promise: i === 3 ? 'Delivered today' : 'Arriving tomorrow', item: 'Item ' + i, steps: i === 1 ? ['This package requires a signature'] : i === 2 ? ['Signed for by: A NEIGHBOUR'] : [], state: i === 3 ? { signatureRequired: true } : {} });
  } });
  for (const i of [1, 2, 3, 4]) await w.paste(link(i)); for (const i of [5, 6]) await w.paste('https://order.ebay.co.uk/ord/show?orderId=12-00000-0000' + i); await w.quiet(6);
  const told = await w.page.evaluate(() => { const plain = getComputedStyle(document.querySelector('.name')).color, red = Object.assign(document.createElement('i'), { className: 'bad' }); document.body.append(red); const bad = getComputedStyle(red).color; red.remove(); return Object.fromEntries(list.filter(p => !p.feed).map(p => { const s = rows.get(p).summary.querySelector('.sign'), c = getComputedStyle(s).color; return [(p.order ?? '').slice(-1), [s.textContent, c === bad ? 'red' : c === plain ? 'plain' : c]]; })); });
  assert.deepEqual(told, { 1: ['true', 'red'], 2: ['false', 'plain'], 3: ['true', 'red'], 4: ['false', 'plain'], 5: ['false', 'plain'], 6: ['true', 'red'] });
  await w.page.reload(); await w.quiet(6); assert.equal(await w.page.locator('.sign.bad').count(), 3, 'kept'); assert.deepEqual(w.errors, []); await w.context.close();
});
test('the list fills the window: one set of columns, no margin beside it, nothing wider than the screen, the open line changes no column', async () => {
  for (const width of [2400, 1700, 1410, 1300, 900, 390]) {
    const w = await open({ shop: url => { const i = Number(/orderId=.*?(\d)(?:&|$)/.exec(url)[1]); return pages.track({ order: order(i), shipment: 'S' + i, code: ['SHIPPED', 'DELIVERED', 'OUT_FOR_DELIVERY'][i % 3], promise: 'Arriving tomorrow', item: 'Item ' + i, company: i % 2 ? 'Amazon' : 'A company with quite a long name of its own', days: [['Today', [['9:05 am', i === 4 ? 'A sentence that goes on '.repeat(20) : 'Left', 'Exeter, GB']]]] }); }, width });
    for (const i of [1, 2, 3, 4, 5]) await w.paste(link(i)); await w.quiet(5);
    const look = () => w.page.evaluate(() => { const r = e => e.getBoundingClientRect(), all = [...document.querySelectorAll('summary')]; return { over: document.documentElement.scrollWidth - innerWidth, left: Math.min(...all.map(s => r(s).left)), right: innerWidth - Math.max(...all.map(s => r(s).right)), starts: ['state', 'name', 'carrier', 'due', 'sign', 'ago', 'news'].map(c => new Set(all.map(s => Math.round(r(s.querySelector('.' + c)).left))).size), at: all.map(s => Math.round(r(s.querySelector('.sign')).left)), high: Math.max(...all.map(s => r(s).height)) }; });
    const shut = await look(); assert.ok(shut.over <= 0 && shut.left <= 16 && shut.right <= 16, width + JSON.stringify(shut)); if (width > 960) assert.deepEqual(shut.starts, [1, 1, 1, 1, 1, 1, 1], width + ' px: the columns of all groups are the same'); if (width > 1408) assert.ok(shut.high < 50, 'one line each');
    await w.page.locator('summary .name').nth(2).click(); await w.page.locator('.scans').waitFor(); const wide = await look(); assert.deepEqual(wide, shut, width + ' px, open'); assert.deepEqual(w.errors, []); await w.context.close();
  }
});
test('the sample pages of amazon-orders', { skip: !process.env.SAMPLES }, async () => {
  const sample = f => readFileSync(`${process.env.SAMPLES}/${f}`, 'utf8'), US = 'https://www.amazon.com', track = f => reads(sample('tracking/' + f), link(1, US));
  const [own, ups, none, status] = await Promise.all(['progress-tracker-amazon.html', 'progress-tracker-ups.html', 'progress-tracker-not-shipped.html', 'progress-tracker-status-only.html'].map(track));
  console.log(JSON.stringify([own, ups, none, status].map(p => [p.a?.stage ?? p.f.why, p.a?.scans.length, p.a?.scans[0], p.a?.carriers, p.num, p.item])));
  const seen = {}; for (const [f, url] of [['order-details-112-9685975-5907428', '/your-orders/order-details?orderID=112-9685975-5907428'], ['order-history-2023-10', '/your-orders/orders'], ['order-history-2023-zero-orders', '/your-orders/orders'], ['order-history-csd-encrypted', '/your-orders/orders'], ['order-history-2026-220', '/your-orders/orders'], ['order-history-multi-item-shipments', '/your-orders/orders']]) {
    const w = await open({ shop: u => /progress-tracker|ship-track/.test(u) ? pages.track({ order: new URL(u).searchParams.get('orderId'), shipment: new URL(u).searchParams.get('shipmentId') ?? undefined, code: 'SHIPPED', promise: 'x' }) : sample(`orders/${f}.html`) }); await w.paste(US + url); await w.page.waitForTimeout(1500); await w.quiet();
    seen[f] = (await w.saved()).map(p => p.f?.why ?? `${p.id} ${p.a.stage}`); await w.context.close(); }
  console.log(JSON.stringify(seen, null, 1));
  assert.deepEqual([own, ups, none].map(p => p.a.stage), ['delivered', 'delivered', 'registered']); assert.equal(ups.num, '1Z492AA69409096545'); assert.equal(ups.a.carriers[1].name, 'UPS');
});
});

// Companies that answer only on their own page. Two pages of one browser stand for the two tabs: the script's store and tabs are made here, the companies' pages are hand-written and ask as the real ones do.
const SCANS = { a: '2026-12-27T17:30:00', b: '2026-12-23T20:15:00' };
const OWN = {
  fedex: { n: '700000000018', url: 'https://api.fedex.com/track/v2/shipments', body: n => ({ output: { packages: [{ trackingNbr: n, keyStatusCD: 'IT', signatureRequired: 1, recipientName: 'EXAMPLE PERSON', estDeliveryDt: '2026-12-30T22:00:00+00:00', estDelTimeWindow: { estDelTmWindowStart: '2026-12-30T09:10:00+00:00', estDelTmWindowEnd: '2026-12-30T13:10:00+00:00' }, scanEventList: [{ date: '2026-12-27', time: '17:30:00', gmtOffset: '+01:00', status: 'On the way', scanLocation: 'EXAMPLE TOWN IT' }, { date: '2026-12-23', time: '20:15:00', gmtOffset: '+01:00', status: 'Picked up', scanLocation: 'EXAMPLE TOWN IT' }] }] } }), wrong: n => ({ output: { packages: [{ trackingNbr: n, errorList: [{ code: 'TRACKING.TRACKINGNUMBER.NOTFOUND' }] }] } }) },
  yunexpress: { n: 'YT0000000000000011', url: 'https://services.yuntrack.com/Track/Query', body: n => ({ ResultList: [{ Id: n, Status: 20, TrackInfo: { EstimatedDeliveryFromDate: '2026-12-31T00:00:00', EstimatedDeliveryToDate: '2027-01-05T00:00:00', TrackEventDetails: [{ CreatedOn: SCANS.b, ProcessContent: 'Picked up' }, { CreatedOn: SCANS.a, ProcessContent: 'Arrived', ProcessLocation: 'Mainland China, CN' }] } }] }) },
  speedy: { n: '00000000012', url: 'https://myspeedy.speedy.bg/rest/public/track?id=1', body: n => ({ barcode: n, info: { phase: 'DELIVERED' }, events: [{ operationCode: 1, description: 'Arrival Scan', dateTime: '2026-12-26T10:00:00+0200' }, { operationCode: -14, description: 'Delivered', dateTime: '2026-12-27T10:00:00+0200', comments: [{ text: 'EXAMPLE PERSON' }] }] }) },
  'sf-express': { n: 'SF0000000000004', url: 'https://parcelsapp.com/api/v2/parcels?sf', body: () => ({ states: [{ date: '2026-12-27T08:25:00Z', location: 'London', status: 'Your express has been delivered' }] }) },
  usps: { n: 'LS504592280US', url: 'https://parcelsapp.com/api/v2/parcels', body: () => ({ eta: { period: ['2027-01-02', '2027-01-04'], remaining: [5, 7], parcels: 19565 }, states: [{ date: '2026-12-27T08:25:00Z', location: 'ISLAND PARK, NY 11558', status: 'Processing at USPS Facility, ISLAND PARK, NY 11558' }, { date: '2026-12-26T08:25:00Z', location: 'X', status: 'Accepted' }] }) },
  inpost: { n: 'JJD0000000000000013', url: 'https://inpost.co.uk/tracking/api', body: n => ({ status: 'ok', data: [{ mainTrackingNumber: n, events: [{ eventCode: 'MMD.1001', eventTitle: 'We have your parcel', timestamp: '2026-12-23T10:00:00Z', location: { city: 'Exeter' } }] }] }) },
  'royal-mail': { n: 'RR586764528GB', url: 'https://api-web.royalmail.com/mailpieces/microsummary/v1/summary/RR586764528GB', body: (n, events) => ({ mailPieces: { mailPieceId: n, summary: { statusCategory: 'In customs', lastEventCode: 'EVJIA', lastEventName: 'Customs Charge Paid (in GBP)', lastEventDateTime: '2026-12-27T11:30:00Z' }, ...(events && { events: [{ eventCode: 'EVJIA', eventName: 'Customs Charge Paid (in GBP)', eventDateTime: '2026-12-27T11:30:00Z' }, { eventCode: 'EVIMC', eventName: 'Item arrived at', locationName: 'Example MC [AB1 2CD]', eventDateTime: '2026-12-08T15:35:00Z' }] }) } }) },
};
const near = (days, clock) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10) + `T${clock}:00+01:00`;
OWN.dhl = { n: '00340434955889692368', url: 'https://www.dhl.de/int-verfolgen/data/search?piececode=00340434955889692368&language=en', body: (n, more) => ({ sendungen: [{ id: n, hasCompleteDetails: true, sendungsinfo: { gesuchteSendungsnummer: n }, sendungsdetails: { sendungsnummern: { sendungsnummer: n }, zielland: 'Germany', istZugestellt: false, produkt: ['PERSOENLICHEUEBERGABE'],
  sendungsverlauf: { fortschritt: 4, events: [{ datum: near(-2, '18:00'), status: 'The shipment has been processed in the parcel center.', ort: 'Bremen' }, { datum: near(-1, '08:10'), status: 'The shipment has been <b>loaded onto the delivery vehicle</b>.', ort: 'Köln' }] }, zustellung: { zustellzeitfensterVon: near(0, '23:10'), zustellzeitfensterBis: near(0, '23:40') }, panEmpfaenger: { name: 'EXAMPLE PERSON', strasse: 'Example Street 1', ort: 'AB1 2CD' }, ...more } }] }) };
const NAMES = { dhl: 'DHL', 'sf-express': 'SF Express', fedex: 'FedEx', yunexpress: 'YunExpress', speedy: 'Speedy', usps: 'USPS', inpost: 'InPost', 'royal-mail': 'Royal Mail' };
const NODAYS = SCRIPT.replace(' parcelsapp: general,', ''), older = v => SCRIPT.replace(/VERSION = '[\d.]+'/, `VERSION = '${v}'`); // NODAYS opens no tab for parcelsapp's estimate.
async function tabs({ width = 1280, script = NODAYS, track, company = id => ({ status: 200, body: OWN[id].body(OWN[id].n) }), fast, context, at = address, store = {} } = {}) {
  context ??= await app.newContext({ viewport: { width, height: 844 }, timezoneId: 'Europe/London' }); const seen = { opened: [], most: 0, open: 0, sent: [], errors: [], store }; let main;
  const each = f => Promise.all(context.pages().map(p => p.evaluate(f[0], f[1]).catch(() => {})));
  if (script) {
    await context.exposeFunction('gmSet', async (k, v) => { if (v === null) delete store[k]; else store[k] = v; await each([([k, v]) => { if (v === null) delete gmStore[k]; else gmStore[k] = v; for (const f of gmEars) f(k, v); }, [k, v]]); });
    const byTab = new Map(); await context.exposeFunction('gmOpen', async (id, url) => { seen.opened.push(url); seen.most = Math.max(seen.most, ++seen.open); const t = await context.newPage(); byTab.set(id, t); t.on('close', () => { seen.open--; }); t.goto(url).catch(() => {}); });
    await context.exposeFunction('gmClose', async id => { for (let i = 0; i < 40 && !byTab.has(id); i++) await new Promise(go => setTimeout(go, 50)); await byTab.get(id)?.close(); });
    const init = () => 'if (window === top) { window.gmStore = ' + JSON.stringify(store) + '; window.gmEars = new Set();' + "window.unsafeWindow = window; GM_getValue = k => structuredClone(gmStore[k]); GM_setValue = (k, v) => { gmStore[k] = v; gmSet(k, v); }; GM_deleteValue = k => { delete gmStore[k]; gmSet(k, null); }; GM_addValueChangeListener = (k, f) => { const e = (n, v) => n === k && f(n, undefined, v); gmEars.add(e); return e; }; GM_removeValueChangeListener = e => gmEars.delete(e); GM_openInTab = url => { const id = crypto.randomUUID(); gmOpen(id, url); const tab = { close: () => gmClose(id).then(() => { tab.closed = true; tab.onclose?.(); }) }; return tab; }; GM_xmlhttpRequest = o => window.mondial ? mondial(o.url).then(t => o.onload({ status: 200, responseText: t })) : o.onload({ status: 200, finalUrl: o.url, responseText: ''});\n" + (fast ? script.replace('TAB_MS = 45e3', 'TAB_MS = 12e3') : script) + '\n}';
    seen.init = init;
  }
  await context.route(/^https:\/\//, async route => { const u = route.request().url(), id = /parcels\?sf/.test(u) ? 'sf-express' : Object.keys(OWN).find(i => i !== 'sf-express' && u.startsWith(OWN[i].url.split('?')[0]) || i === 'royal-mail' && /api-web\.royalmail/.test(u) || i === 'dhl' && /int-verfolgen\/data/.test(u)), cors = { 'access-control-allow-origin': '*' };
    if (id) { const a = company(id, u); return a === 'silent' ? undefined : a === 'reset' ? route.abort() : route.fulfill({ status: a.status, headers: cors, body: a.text ?? JSON.stringify(a.body) }); }
    const here = /\/SF/.test(u) ? 'sf-express' : Object.keys(OWN).find(i => ({ 'sf-express': /(?!)/, fedex: /fedex/, yunexpress: /yuntrack/, speedy: /speedy/, usps: /parcelsapp/, inpost: /inpost/, dhl: /dhl/, 'royal-mail': /royalmail/ })[i].test(u)); if (!here) return route.abort();
    const extra = company(here, 'page'), ask = JSON.stringify(OWN[here].url), xhr = "const x = new XMLHttpRequest(); x.open('GET', " + ask + '); x.send();';
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><script>' + (script ? seen.init() : '') + '</script><script>window.native = /native code/.test(fetch) && /native code/.test(XMLHttpRequest.prototype.open);</script>' + (extra.html ?? '') + (here === 'royal-mail' ? '<button id="btn-more-details" onclick="fetch(\'https://api-web.royalmail.com/mailpieces/v3/RR586764528GB/events\')">More</button>' : '') + '<script>' + (here === 'speedy' ? 'fetch(' + ask + ')' : xhr) + '</script>' }); });
  main = await context.newPage(); main.setDefaultTimeout(40000); main.on('pageerror', e => seen.errors.push(String(e))); const day = +NOW - Date.now();
  await main.addInitScript(d => { const R = Date; window.jump = 0; Date = class extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + d + window.jump); } static now() { return R.now() + d + window.jump; } }; }, script ? 0 : day);
  if (script) await main.addInitScript(seen.init());
  await main.route('**/api/track', route => { const { parcels } = route.request().postDataJSON(); seen.sent.push(...parcels); route.fulfill({ body: parcels.map((p, i) => JSON.stringify({ i, again: 30, ...track(p) })).join('\n') + '\n' }); });
  await main.goto(at); return { ...seen, seen, main, context, saved: () => main.evaluate(() => JSON.parse(localStorage.getItem('parcels') || '[]').filter(p => !p.feed)), lines: () => main.locator('summary').allInnerTexts().then(all => all.map(t => t.replace(/\s*\n\s*/g, ' | ').replace(/ \| (?:Refresh|Asking)(?= \||$)/, ''))), put: items => main.evaluate(items => { add(items); refresh(); }, items), press: () => main.locator('#all').click(), load: async () => { await main.reload(); await main.waitForFunction(() => settled); await main.locator('#all').click(); } };
}
const refused = p => { const id = Object.keys(OWN).find(i => OWN[i].n === p.number); return { why: 'refused', carriers: [{ id, name: NAMES[id] }], url: 'https://example.org/' + id }; }, item = id => ({ number: OWN[id].n, carrier: { id, name: NAMES[id] }, choices: [] });
describe('companies\' own pages', { concurrency: 2 }, () => {
for (const width of [1280, 390]) test('companies\' own pages: eight in one paste, one tab at a time, no name and no postcode, ' + width + ' px', async () => {
  const company = (id, u) => ({ status: 200, body: OWN[id].body(OWN[id].n, /events$/.test(u)) }), w = await tabs({ width, track: refused, company }); await w.put(Object.keys(OWN).map(item));
  await w.main.waitForFunction(() => list.filter(p => p.a && !p.feed).length === 8 && !list.some(p => p.reading), null, { timeout: 100000 }); const all = Object.fromEntries((await w.saved()).map(p => [p.a.carriers[0].id, p]));
  assert.equal(w.seen.most, 1); assert.equal(w.seen.opened.length, 8); await w.main.waitForTimeout(300); assert.equal(w.context.pages().length, 1, 'every tab is closed'); assert.deepEqual(w.seen.store, {});
  assert.deepEqual(Object.fromEntries(Object.entries(all).map(([id, p]) => [id, [p.a.stage, p.a.scans.length, p.a.scans[0].by]])), { fedex: ['in_transit', 2, 'FedEx'], yunexpress: ['in_transit', 2, 'YunExpress'], speedy: ['delivered', 2, 'Speedy'], usps: ['in_transit', 2, 'USPS'], 'sf-express': ['delivered', 1, 'SF Express'], inpost: ['in_transit', 1, 'InPost'], dhl: ['out_for_delivery', 2, 'DHL'], 'royal-mail': ['in_transit', 2, 'Royal Mail'] });
  assert.deepEqual([all.yunexpress.a.due, all.yunexpress.a.dueFrom], ['2027-01-05', '2026-12-31']); assert.deepEqual([all.usps.a.due, all.usps.a.dueFrom, all.usps.a.dueEst], ['2027-01-04', '2027-01-02', true]);
  const fedex = all.fedex.a; assert.deepEqual([fedex.due, fedex.dueFrom, fedex.dueBy, fedex.dueEst, fedex.scans[0].time], ['2026-12-30T13:10', '2026-12-30T09:10', 'fedex', undefined, '2026-12-27T17:30:00+01:00']);
  assert.deepEqual(await w.main.evaluate(() => list.filter(p => !p.feed && signs(p)).map(p => p.a.carriers[0].id)), ['fedex'], 'only FedEx asks for a signature');
  assert.match((await w.lines()).find(l => /\| DHL \|/.test(l) || / DHL /.test(l)), /due today, 22:10–22:40/); assert.deepEqual([all.dhl.a.scans[0].text, all.dhl.a.scans[0].place], ['The shipment has been loaded onto the delivery vehicle.', 'Köln']);
  assert.ok(!/EXAMPLE PERSON|Example Street|AB1 2CD|11558/.test(JSON.stringify(all))); await w.main.locator('summary', { hasText: OWN.fedex.n }).locator('.name').click(); await w.main.getByText('Someone has to sign for it.').waitFor(); assert.equal(await w.main.getByRole('link', { name: 'Open FedEx page' }).getAttribute('href'), 'https://example.org/fedex');
  assert.ok(await w.main.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); if (process.env.SHOTS) await w.main.screenshot({ path: process.env.SHOTS + '/own-' + width + '.png' });
  // The next round of the server: its join() keeps scans, state and day; each press reads the five pages again that are not delivered.
  const { join } = await import('../track.mjs'), had = { ...fedex, scans: fedex.scans.map(s => ({ ...s, place: s.place ?? '' })), again: 30 }, tracker = { carriers: [{ id: 'fedex', name: 'FedEx' }], stage: 'in_transit', scans: [{ time: '2026-12-27T15:30:00Z', text: 'Package is moving', place: '', by: 'FedEx', g: 1 }], also: [], due: '2027-01-03', dueEst: true, dueTold: true, todo: '' }, next = join([had, tracker]);
  assert.deepEqual([next.scans.length, next.due, next.dueEst, next.silent], [2, '2026-12-30T13:10', undefined, undefined]);
  await w.press(); await w.main.waitForFunction(() => !running, null, { timeout: 60000 }); assert.equal(w.seen.opened.length, 14);
  assert.deepEqual(w.seen.errors, []); await w.context.close();
});
test('companies\' own pages: a tracker passes on two companies\' scans; the deliverer\'s own page gives its words and hours, each event once', async () => {
  // On the day of delivery. Words as DHL and Royal Mail write them; number, times and places made up.
  const n = OWN['royal-mail'].n, today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', dateStyle: 'short' }).format(new Date()), d = (time, text, by, place = '') => ({ time, text, by, place, g: 1 }), firms = [{ id: 'dhl', name: 'DHL' }, { id: 'royal-mail', name: 'Royal Mail' }];
  const passed = [d(today + 'T00:11:10Z', 'Out for Delivery', 'Royal Mail', 'Example Depot'), d(today + 'T00:11:00Z', 'The shipment has been loaded onto the delivery vehicle', 'DHL'), d('2026-12-21T11:45:00Z', 'The customs clearance process for import has been completed.', 'DHL'), d('2026-12-21T11:45:00Z', 'The shipment has left the import parcel center', 'DHL'), d('2026-12-15T04:20:00Z', 'The shipment will be transported to the destination country', 'DHL'), d('2026-12-07T09:25:00Z', 'The instruction data have been provided', 'DHL')];
  const track = () => ({ v: 3, stage: 'out_for_delivery', carriers: firms, also: [], due: '', url: 'https://example.org/dhl', url2: 'https://www.royalmail.com/track-your-item#/tracking-results/' + n, scans: passed });
  const events = [['EVGPD', 'Due to be delivered today by', 'Example Depot', today + 'T00:11:10+00:00'], ['EVJIA', 'Customs Charge Paid (in GBP)', undefined, '2026-12-22T11:30:00+00:00'], ['EVIPP', 'Item has left our International Processing Centre', 'Example Hub', '2026-12-21T11:45:00+00:00'], ['EVIAV', 'Item Leaving overseas', 'Example Country', '2026-12-15T04:20:00+00:00']].map(([eventCode, eventName, locationName, eventDateTime]) => ({ eventCode, eventName, locationName, eventDateTime }));
  const answer = more => ({ mailPieces: { mailPieceId: n, summary: { statusCategory: 'On its way', lastEventCode: 'EVGPD', lastEventName: events[0].eventName, lastEventLocationName: 'Example Depot', lastEventDateTime: events[0].eventDateTime }, estimatedDelivery: { date: today, startOfEstimatedWindow: '09:20:00+00:00', endOfEstimatedWindow: '13:20:00+00:00' }, ...(more && { events }) } });
  const long = s => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', dateStyle: 'full' }).format(new Date(s)).replace(',', ''), shows = `<div class="tracking-section"><h2>We have your item</h2><p>We expect to deliver it today between 9:20am and 1:20pm</p>${events.map(e => `<h3>${long(e.eventDateTime)}</h3><div>${e.eventDateTime.slice(11, 16)}</div><div>${e.eventName}</div>${e.locationName ? `<div>${e.locationName}</div>` : ''}`).join('')}<a>Show less</a></div>`;
  const want = ['Royal Mail: Due to be delivered today by Example Depot', 'Royal Mail: Customs Charge Paid (in GBP)', 'Royal Mail: Item has left our International Processing Centre', 'DHL: The customs clearance process for import has been completed.', 'Royal Mail: Item Leaving overseas', 'DHL: The instruction data have been provided'];
  const right = async w => { const [p] = await w.saved(); assert.deepEqual(p.a.scans.map(s => s.by + ': ' + s.text), want); assert.deepEqual([p.a.stage, p.a.due.slice(0, 16), p.a.dueFrom.slice(0, 16), p.a.dueEst, p.a.silent], ['out_for_delivery', today + 'T13:20', today + 'T09:20', undefined, undefined]); const [line] = await w.lines(); assert.match(line, /^Out for delivery \| .* \| DHL → Royal Mail \| due today, 09:20–13:20 \| false \| .*Due to be delivered today by Example Depot/); };
  const read = w => w.main.waitForFunction(() => list.some(p => p.own?.said) && !list.some(p => p.busy || p.reading));
  // The page's own answer; then only what it shows, its answer in a shape not known.
  for (const company of [(id, u) => u === 'page' ? {} : { status: 200, body: answer(/events$/.test(u)) }, (id, u) => u === 'page' ? { html: shows } : { status: 200, body: { other: 1 } }]) {
    const w = await tabs({ track, company }); await w.put([item('royal-mail')]); await read(w); await right(w); assert.equal(w.seen.opened.length, 1); assert.equal(w.context.pages().length, 1); assert.deepEqual(w.seen.store, {}); assert.deepEqual(w.seen.errors, []); await w.context.close();
  }
  // The background tab is turned away; the page opened by hand is not: what it says comes into the line, the tab stays.
  let front = false; const w = await tabs({ track, fast: true, company: (id, u) => u === 'page' ? {} : front ? { status: 200, body: answer(/events$/.test(u)) } : 'reset' });
  await w.put([item('royal-mail')]); await w.main.waitForFunction(() => list.some(p => p.own?.why)); await w.main.locator('summary .name').click(); await w.main.getByText('Press "Open Royal Mail page": what it shows there comes into this line.').waitFor(); assert.match((await w.lines())[0], /Out for Delivery · Example Depot/);
  front = true; await w.main.getByRole('link', { name: 'Open Royal Mail page' }).click(); await read(w); await right(w); await w.main.waitForTimeout(3500); assert.equal(w.context.pages().length, 2); assert.deepEqual(w.seen.store, {}); assert.deepEqual(w.seen.errors, []); await w.context.close();
  // Turned away with nobody at hand: parcelsapp's page has the company's words, too; the hours are only on its own page, and the line says how they come.
  const states = events.map(e => ({ date: e.eventDateTime, location: e.locationName, status: e.eventName === events[0].eventName ? 'Due to be delivered today' : e.eventName, carrier: 1 })).concat({ date: '2026-12-07T09:25:00Z', status: 'Announced', carrier: 0 });
  const x = await tabs({ track, fast: true, script: SCRIPT, company: (id, u) => u === 'page' ? {} : id === 'usps' ? { status: 200, body: { states, carriers: ['Deutsche Post - DHL Paket', 'Parcelforce'] } } : 'reset' }), notes = []; x.main.on('request', r => { if (r.url().endsWith('/api/note')) notes.push(r.postDataJSON()); });
  await x.put([item('royal-mail')]); await read(x); const [q] = await x.saved(); assert.deepEqual(q.a.scans.map(s => s.by + ': ' + s.text), [want[0].replace(' by Example Depot', ''), ...want.slice(1)]); assert.deepEqual([q.a.stage, q.a.due, q.own.why], ['out_for_delivery', '', 'refused']);
  await x.main.locator('summary .name').click(); await x.main.getByText('Press "Open Royal Mail page"').waitFor(); assert.equal(x.seen.opened.length, 2); assert.equal(x.context.pages().length, 1); assert.deepEqual(notes.filter(n => n.company).map(n => [n.company, n.error, n.closed, n.times?.length]), [['royal-mail', 'refused', true, undefined], ['parcelsapp', undefined, true, 4]]); assert.ok(!JSON.stringify(notes).includes(n)); assert.deepEqual(x.seen.errors, []); await x.context.close();
  // A tracker tells of the delivery first: the company's page is read once more, then no more; one delivered weeks ago is not read.
  const ago = h => new Date(Date.now() - h * 36e5).toISOString(), done = h => () => ({ ...track(), stage: 'delivered', scans: [d(ago(h), 'Delivered', 'Royal Mail'), ...passed.slice(1)] }), end = { ...answer(true), mailPieces: { ...answer(true).mailPieces, summary: { statusCategory: 'Delivered', lastEventCode: 'EVKSP', lastEventName: 'Delivered and signed', lastEventDateTime: ago(1) } } };
  for (const [h, tabs_, first] of [[1, 1, 'Delivered and signed'], [24 * 20, 0, 'Delivered']]) {
    const y = await tabs({ track: done(h), company: (id, u) => u === 'page' ? {} : { status: 200, body: end } }); await y.put([item('royal-mail')]); await y.main.waitForFunction(() => list.some(p => p.a) && !list.some(p => p.busy || p.reading)); await y.main.evaluate(() => { for (const p of list) if (p.own) p.own.t -= 10 * 60000; refresh(); }); await y.main.waitForTimeout(700); await y.main.waitForFunction(() => !list.some(p => p.busy || p.reading));
    const [r] = await y.saved(); assert.deepEqual([y.seen.opened.length, r.a.stage], [tabs_, 'delivered']); if (h === 1) assert.ok(r.a.scans.some(s => s.text === first)); assert.deepEqual(y.seen.errors, []); await y.context.close();
  }
  // Names stored by an older version are asked anew, and the company's own scans stay.
  const o = await tabs({ track, script: older('1.5.0'), company: (id, u) => u === 'page' ? {} : 'reset', fast: true }); await o.main.evaluate(([n, firms]) => { localStorage.setItem('parcels', JSON.stringify([{ n, c: firms[1], added: 1, t: 1, a: { v: 2, stage: 'in_transit', carriers: firms, silent: ['DHL'], also: [], due: '', scans: [{ time: '2026-12-15T05:20:00', text: 'The shipment will be transported to the destination country', by: 'Royal Mail' }] } }])); }, [n, firms]); await o.load();
  await o.main.waitForFunction(() => list.some(p => p.own?.why)); const [p] = await o.saved(); assert.deepEqual(p.a.scans.map(s => s.by), ['Royal Mail', 'DHL', 'DHL', 'DHL', 'DHL', 'DHL']); assert.equal(p.a.silent, undefined); await o.main.locator('summary .name').click(); await o.main.locator('#lists').getByRole('link', { name: 'Update the script' }).waitFor(); await o.context.close();
});
test('delivered parcels stand first, the newest delivery on top, their word in green; then what needs somebody, then the others by their day', async () => {
  const context = await app.newContext({ viewport: { width: 1280, height: 844 }, timezoneId: 'Europe/London', colorScheme: 'dark' }), ago = h => new Date(NOW - h * 36e5).toISOString(), firm = { id: 'cainiao', name: 'Cainiao' }, n = i => 'ZZ00000000' + i;
  const of = { 1: ['in_transit', 1, '2027-01-04'], 2: ['delivered', 30, '', 'Collected'], 3: ['out_for_delivery', 2], 4: ['delivered', 3, '', 'Delivered and Signed'], 5: ['ready_for_pickup', 5], 6: ['in_transit', 4, '2026-12-30'] }; let all = false;
  const w = await tabs({ context, script: null, track: p => { const [stage, h, due = '', text = 'Told'] = of[p.number.slice(-1)] ?? []; return stage ? { v: 3, stage: all ? 'delivered' : stage, carriers: [firm], also: [], due: all ? '' : due, scans: [{ time: ago(h), text, by: 'Cainiao' }] } : { why: 'unknown', carriers: [] }; } });
  const groups = () => w.main.evaluate(() => [...document.querySelectorAll('section:not([hidden])')].map(s => [s.querySelector('h2').textContent, ...[...s.querySelectorAll('summary')].map(l => l.querySelector('.name').textContent.slice(-1))])), put = async is => { await w.put(is.map(i => ({ number: n(i), carrier: firm, choices: [] }))); await w.main.waitForFunction(() => !list.some(p => p.busy)); };
  const stand = async (want, why) => { for (let i = 0; i < 400 && JSON.stringify(await groups()) !== JSON.stringify(want); i++) await w.main.waitForTimeout(50); assert.deepEqual(await groups(), want, why); };
  await put([1, 6]); await stand([['Not yet delivered', '6', '1']], 'none delivered');
  await put([2, 3, 4, 5, 7]); await stand([['Delivered', '4', '2'], ['Out for delivery', '3'], ['Needs you', '5'], ['Not yet delivered', '6', '1'], ['No answer yet', '7']]);
  const states = await w.main.evaluate(() => { const good = Object.assign(document.createElement('i'), { className: 'good' }); document.body.append(good); const green = getComputedStyle(good).color; good.remove(); return [...document.querySelectorAll('section:first-of-type .state')].map(e => [e.textContent, getComputedStyle(e).color === green]); }); assert.deepEqual(states, [['Delivered', true], ['Delivered', true]]);
  if (process.env.SHOTS) await w.main.screenshot({ path: process.env.SHOTS + '/delivered-first.png' });
  all = true; await w.main.evaluate(() => { drop(list.find(p => p.n.endsWith('7'))); refresh(); }); await w.main.waitForFunction(() => list.every(p => p.a?.stage === 'delivered') && !list.some(p => p.busy)); await stand([['Delivered', '1', '3', '4', '6', '5', '2']], 'all delivered'); assert.deepEqual(w.seen.errors, []); await w.context.close();
});
test('companies\' own pages: a signature named by a field or by the service, kept after the delivery; the same without it', async () => {
  const body = { yunexpress: on => { const b = OWN.yunexpress.body(OWN.yunexpress.n); b.ResultList[0].TrackInfo.IsSignature = on; return b; }, 'royal-mail': (on, events) => { const b = OWN['royal-mail'].body(OWN['royal-mail'].n, events); Object.assign(b.mailPieces.summary, { productName: on ? 'Royal Mail Tracked 48 with Signature' : 'Royal Mail Tracked 48', statusCategory: 'Delivered', lastEventCode: 'EVKSP', lastEventName: 'Delivered and Signed', lastEventDateTime: '2026-12-28T11:30:00Z' }); return b; } };
  for (const on of [true, false]) {
    // Read by an older script, which knew no signature at Royal Mail, and delivered: read once more by this one, then no more.
    const later = new Date(Date.now() - 36e5).toISOString(), had = [{ n: OWN['royal-mail'].n, c: { id: 'royal-mail', name: 'Royal Mail' }, added: 1, t: 1, own: { t: Date.now() - 18e5, id: 'royal-mail', sign: false, said: { stage: 'delivered', scans: [{ time: later, text: 'Delivered' }] } }, a: { v: 3, stage: 'delivered', carriers: [{ id: 'royal-mail', name: 'Royal Mail' }], also: [], due: '', scans: [{ time: later, text: 'Delivered', by: 'Royal Mail' }] } }];
    const o = await tabs({ track: refused, company: (id, u) => ({ status: 200, body: body[id](on, /events$/.test(u)) }) }); await o.main.evaluate(l => { localStorage.setItem('parcels', JSON.stringify(l)); }, had); await o.load(); await o.main.waitForFunction(() => list.find(p => p.n)?.own?.heard && !list.some(p => p.reading)); assert.equal(await o.main.locator('.sign').first().innerText(), String(on));
    await o.main.evaluate(() => { list.find(p => p.n).own.t -= 10 * 60000; save(); }); await o.load(); await o.main.waitForTimeout(1500); assert.equal(o.seen.opened.length, 1); assert.deepEqual(o.seen.errors, []); await o.context.close();
    const w = await tabs({ track: refused, company: (id, u) => ({ status: 200, body: body[id](on, /events$/.test(u)) }) }); await w.put(['yunexpress', 'royal-mail'].map(item)); await w.main.waitForFunction(() => list.filter(p => p.a && !p.feed).length === 2 && !list.some(p => p.reading), null, { timeout: 60000 });
    assert.deepEqual((await w.saved()).map(p => [p.a.stage, p.own.sign]), [['in_transit', on], ['delivered', on]]); assert.deepEqual(await w.main.locator('.sign').allInnerTexts(), [String(on), String(on)]); assert.deepEqual(w.seen.errors, []); await w.context.close();
  }
});
test('companies\' own pages: a puzzle, a reset, no answer, a wrong number', async () => {
  const told = async (id, answer) => { const w = await tabs({ track: refused, company: answer, fast: true }); await w.put([item(id)]); await w.main.waitForFunction(() => list.some(p => p.own?.why)); const [p] = await w.saved(); await w.main.waitForTimeout(300); assert.equal(w.context.pages().length, 1); await w.context.close(); return [p.own.why, !!p.a]; };
  assert.deepEqual(await Promise.all([told('royal-mail', (id, u) => u === 'page' ? { html: '<iframe src="https://newassets.hcaptcha.com/x#frame=challenge" width=400 height=400></iframe>' } : 'silent'), told('royal-mail', (id, u) => u === 'page' ? {} : 'reset'), told('yunexpress', (id, u) => u === 'page' ? {} : 'silent'), told('fedex', () => ({ status: 200, body: OWN.fedex.wrong(OWN.fedex.n) }))]), [['refused', false], ['refused', false], ['slow', false], ['unknown', false]]);
});
test('companies\' own pages: adding reads each once; loaded again, back in the tab, ten hours on, the script new on page ask no more', async () => {
  const w = await tabs({ track: refused, script: SCRIPT }), idle = async (want, step) => { await w.main.waitForTimeout(1700); assert.deepEqual([w.seen.opened.length, w.seen.sent.length], want, step); };
  await idle([0, 0], 'loaded');
  await w.main.evaluate(items => add(items), ['fedex', 'royal-mail'].map(item)); await w.main.waitForFunction(() => list.filter(p => p.a).length === 2 && !running && !list.some(p => p.reading), null, { timeout: 60000 });
  assert.deepEqual([w.seen.opened.length, w.seen.sent.length], [3, 2], 'two companies and one estimate of the day'); assert.ok((await w.lines()).every(l => !/Not asked|Script/.test(l)), (await w.lines()).join('\n'));
  await idle([3, 2], 'added');
  await w.main.evaluate(() => { window.jump += 600 * 60000; document.dispatchEvent(new Event('visibilitychange')); dispatchEvent(new Event('focus')); document.dispatchEvent(new CustomEvent('parcels-page')); }); await idle([3, 2], 'ten hours on'); await w.main.reload(); await idle([3, 2], 'loaded again');
  assert.ok((await w.lines()).every(l => !/Not asked/.test(l))); assert.match(await w.main.locator('#count').innerText(), /^2 packages.* · refreshes itself daily at 10:00$/); assert.deepEqual(w.seen.errors, []); await w.context.close();
});
test('companies\' own pages: "Refresh" on a line opens the tab of its company alone, also twice within five minutes', async () => {
  const w = await tabs({ track: refused, script: SCRIPT }), again = id => w.main.locator('summary', { hasText: OWN[id].n }).locator('.again'), done = () => w.main.waitForFunction(() => !running), hosts = () => w.seen.opened.splice(0).map(u => new URL(u).hostname);
  await w.main.evaluate(items => add(items), ['fedex', 'royal-mail', 'yunexpress'].map(item)); await w.main.waitForFunction(() => list.filter(p => p.a).length === 3 && !running && !list.some(p => p.reading), null, { timeout: 90000 }); w.seen.opened.length = w.seen.sent.length = 0;
  await again('fedex').click(); assert.deepEqual(await w.main.locator('.again').allInnerTexts().then(t => t.sort()), ['Asking', 'Refresh', 'Refresh']); await done(); assert.deepEqual([hosts(), w.seen.sent.splice(0).map(p => p.number)], [['www.fedex.com'], [OWN.fedex.n]]);
  await again('fedex').click(); await done(); assert.deepEqual([hosts(), w.seen.sent.splice(0).length], [['www.fedex.com'], 1]);
  // Royal Mail names no day: parcelsapp's estimate is read for this package, not for the one beside it.
  await again('royal-mail').click(); await done(); assert.deepEqual([hosts(), w.seen.sent.splice(0).map(p => p.number)], [['www.royalmail.com', 'parcelsapp.com'], [OWN['royal-mail'].n]]); assert.equal((await w.lines()).filter(l => /^Not asked yet/.test(l)).length, 0); assert.deepEqual(w.seen.errors, []); await w.context.close();
});
test('companies\' own pages: one that failed is read again on "Refresh all", not by itself and not on loading', async () => {
  for (const [id, answer, why] of [['fedex', (id, u) => u === 'page' ? {} : 'silent', 'slow'], ['royal-mail', (id, u) => u === 'page' ? {} : 'reset', 'refused']]) {
    const w = await tabs({ track: refused, company: answer, fast: true }), still = () => w.main.waitForFunction(() => list.length && !list.some(p => p.reading || p.busy)), opened = async n => { await w.main.waitForTimeout(500); await still(); assert.equal(w.seen.opened.length, n); };
    await w.put([item(id)]); await w.main.waitForFunction(() => list.some(p => p.own?.why)); assert.equal((await w.saved())[0].own.why, why); await w.main.locator('summary', { hasText: OWN[id].n }).locator('.name').click(); await w.main.getByText('It is read again with the next "Refresh".').waitFor();
    await w.main.evaluate(() => { window.jump += 600 * 60000; document.dispatchEvent(new Event('visibilitychange')); }); await opened(1); await w.press(); await opened(2); await w.main.reload(); await w.main.waitForTimeout(1700); await opened(2); await w.press(); await opened(3); await w.context.close();
  }
});
test('DHL: a browser it sends to its error page is refused at once; a package shown after the postcode comes in when its page is opened by hand; an older script opens nothing', async () => {
  const asks = { sendungen: [{ id: OWN.dhl.n, plzBenoetigt: true, sendungsinfo: { gesuchteSendungsnummer: OWN.dhl.n }, sendungsdetails: {} }] }, went = Date.now(); let body = asks;
  const why = async company => { const w = await tabs({ track: refused, company }); await w.put([item('dhl')]); await w.main.waitForFunction(() => list.some(p => p.own?.why)); const [p] = await w.saved(); return [w, p.own.why, p.own.by]; };
  const [a, ...no] = await why((id, u) => id === 'dhl' && u !== 'page' ? { status: 200, text: '<!doctype html><p>An error has occurred' } : u === 'page' ? {} : { status: 503 }); assert.deepEqual(no, ['refused', 'dhl']); assert.ok(Date.now() - went < 30000); await a.context.close();
  const [w, ...post] = await why((id, u) => u === 'page' ? { html: `<button onclick="const x = new XMLHttpRequest(); x.open('POST', 'https://www.dhl.de/int-verfolgen/data/shipment?language=en'); x.send('{}')">Send</button>` } : { status: 200, body }); assert.deepEqual(post, ['postcode', 'dhl']);
  await w.main.locator('summary .name').click(); await w.main.getByText('DHL\'s own page asks for the delivery postcode').waitFor(); await w.main.getByText('Press "Open DHL page": what it shows there comes into this line.').waitFor();
  await w.main.evaluate(() => tell('parcels-watch', { company: 'dhl', number: list.find(p => !p.feed).n })); const own = await w.context.newPage(); await own.goto('https://www.dhl.de/en/privatkunden/pakete-empfangen/verfolgen.html?piececode=' + OWN.dhl.n); await own.waitForTimeout(500); assert.equal((await w.saved())[0].a, undefined);
  body = OWN.dhl.body(OWN.dhl.n); await own.getByText('Send').click(); await w.main.waitForFunction(() => list.some(p => p.a?.stage === 'out_for_delivery')); assert.match((await w.lines())[0], /due today, 22:10–22:40/); assert.equal(own.isClosed(), false); assert.deepEqual(w.seen.errors, []); await w.context.close();
  const o = await tabs({ track: refused, script: older('1.8.0') }); await o.put([item('dhl')]); await o.main.waitForFunction(() => !running); assert.equal(o.seen.opened.filter(u => /dhl/.test(u)).length, 0); await o.context.close();
});
test('YunExpress names the number at the company that brings the package: it is asked with that, and its page, scans, hours and state stand in the one line', async () => {
  const evri = 'H46SVA7985693130', yun = OWN.yunexpress.n, body = OWN.yunexpress.body(yun), today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', dateStyle: 'short' }).format(new Date()); let stage = 'out_for_delivery', known = true;
  // Days from today on: with fixed ones this test failed from 1 January 2027.
  const from = new Date(Date.now() + 3 * 864e5), to = new Date(Date.now() + 8 * 864e5), iso = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', dateStyle: 'short' }).format(d), word = d => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' }).format(d);
  Object.assign(body.ResultList[0].TrackInfo, { EstimatedDeliveryFromDate: iso(from) + 'T00:00:00', EstimatedDeliveryToDate: iso(to) + 'T00:00:00', WaybillNumber: yun, TrackingNumber: evri, AdditionalNotes: `<p>Last Mile:&nbsp;</p><p><a href="https://www.evri.com/track/parcel/${evri}/details" target="_blank">https://www.evri.com</a></p>`, LastTrackEvent: { CreatedOn: SCANS.a, GmtProcessTimezone: 'GMT+08:00' } });
  const track = p => p.number === yun ? { why: 'refused', carriers: [{ id: 'yunexpress', name: 'YunExpress' }], url: 'https://www.yuntrack.com/parcelTracking?id=' + yun } : !known ? { why: 'offline', carriers: [{ id: 'evri-uk', name: 'Evri UK' }], url: `https://www.evri.com/track/parcel/${evri}/details` }
    : { v: 3, stage, scans: [{ time: today + 'T00:01:00Z', text: stage === 'delivered' ? 'Left in the porch' : 'With your courier', place: '', by: 'Evri UK' }], carriers: [{ id: 'evri-uk', name: 'Evri UK', url: `https://www.evri.com/track/parcel/${evri}/details` }], also: [], due: stage === 'delivered' ? '' : today + 'T21:30', dueFrom: today + 'T20:30', dueBy: 'evri-uk', todo: '' };
  const w = await tabs({ track, company: (id, u) => u === 'page' ? {} : { status: 200, body } }), done = () => w.main.waitForFunction(() => !running), numbers = () => w.seen.sent.splice(0).map(p => p.number), page = id => w.main.getByRole('link', { name: `Open ${id} page` }).getAttribute('href');
  known = false; await w.put([item('yunexpress')]); await done(); assert.deepEqual(numbers(), [yun, evri]); await w.main.locator('summary .name').click(); assert.match(await page('Evri UK'), new RegExp(evri)); assert.match(await page('YunExpress'), new RegExp(yun)); assert.match((await w.lines())[0], new RegExp(`\\| YunExpress → Evri UK \\| est\\. ${word(from)} – ${word(to)} \\|`));
  known = true; await w.main.locator('.again').click(); assert.equal(await w.main.locator('.again').innerText(), 'Asking'); await done(); assert.deepEqual(numbers().sort(), [evri, yun].sort()); const lines = await w.lines(); assert.equal(lines.length, 1); assert.match(lines[0], /^Out for delivery \| .* \| YunExpress → Evri UK \| due today, 20:30–21:30 \| false \| .*With your courier$/);
  assert.match(await w.main.locator('#count').innerText(), /^1 package, 1 out for delivery/); assert.equal((await w.saved()).find(p => !p.of).a.scans.at(-2).time, SCANS.a + '+08:00');
  await w.main.reload(); await w.main.waitForFunction(() => settled); assert.deepEqual((await w.lines()).map(l => l.split(' | ').slice(2, 4).join()), ['YunExpress → Evri UK,due today, 20:30–21:30']); await w.main.waitForTimeout(500); assert.deepEqual(numbers(), []);
  stage = 'delivered'; await w.press(); await done(); assert.match((await w.lines())[0], /^Delivered \| .*Left in the porch$/); await w.main.locator('summary .name').click(); await w.main.getByRole('button', { name: 'Remove' }).click(); assert.equal((await w.saved()).length, 0); assert.deepEqual(w.seen.errors, []); await w.context.close();
});
test('YunExpress: each scan in the time of its place, the sender\'s until the flight has landed, then the receiver\'s', async () => {
  const e = (CreatedOn, ProcessContent, ProcessLocation) => ({ CreatedOn, ProcessContent, ProcessLocation }), way = [e('2026-09-14T11:44:08', 'Shipment information received'), e('2026-09-25T08:34:18', 'Arrived at origin facility', 'DONGGUAN, GUANGDONG, CN'), e('2026-09-25T14:00:35', 'Sender goods issue', 'Lyon'), e('2026-09-26T15:40:26', 'Departed from sort facility', 'YUEN LONG, HK'), e('2026-10-01T20:18:00', 'International flight has departed'), e('2026-10-02T08:03:00', 'International flight has arrived'), e('2026-10-02T12:05:21', 'Clearance processing completed - Import'), e('2026-10-03T11:04:03', 'The driver is out for delivery', 'Nantes')];
  const read = async (events, more) => { const body = OWN.yunexpress.body(OWN.yunexpress.n); Object.assign(body.ResultList[0].TrackInfo, { TrackEventDetails: events, ...more }); const w = await tabs({ track: refused, company: (id, u) => u === 'page' ? {} : { status: 200, body } }); await w.put([item('yunexpress')]); await w.main.waitForFunction(() => !running); const [p] = await w.saved(); await w.context.close(); return p.a.scans.map(s => new Date(s.time).toISOString().slice(5, 16)).reverse(); };
  assert.deepEqual(await read(way, { CreatedOnTimezone: 'UTC+08:00', LastTrackEvent: { CreatedOn: way.at(-1).CreatedOn, GmtProcessTimezone: 'GMT+02:00' } }), ['09-14T03:44', '09-25T00:34', '09-25T12:00', '09-26T07:40', '10-01T12:18', '10-02T06:03', '10-02T10:05', '10-03T09:04']);
  assert.deepEqual(await read(way.slice(0, 2), { CreatedOnTimezone: 'UTC+08:00', LastTrackEvent: { CreatedOn: way[1].CreatedOn, GmtProcessTimezone: 'GMT+08:00' } }), ['09-14T03:44', '09-25T00:34'], 'still in China');
});
test('companies\' own pages: YunExpress refuses the first visit and answers the second, in the same tab; refused twice it is not asked a third time', async () => {
  for (const [answers, want] of [[[405, 200], [undefined, 'in_transit', 2]], [[405, 405], ['refused', undefined, 2]]]) {
    let n = 0; const w = await tabs({ track: refused, company: (id, u) => u === 'page' ? {} : { status: answers[n++] ?? 500, body: OWN.yunexpress.body(OWN.yunexpress.n) } });
    await w.put([item('yunexpress')]); await w.main.waitForFunction(() => list.some(p => p.own)); const [p] = await w.saved(); assert.deepEqual([p.own.why, p.a?.stage, n], want); assert.equal(w.seen.opened.length, 1); await w.context.close();
  }
});
test('companies\' own pages: visited by oneself nothing happens; without the script and with an older one the line says so', async () => {
  const w = await tabs({ track: refused }), own = await w.context.newPage(); w.seen.store.job = { key: 'k', company: 'fedex', number: OWN.fedex.n, at: Date.now() - 91e3 };
  await own.goto('https://www.fedex.com/fedextrack/?trknbr=' + OWN.fedex.n); await own.waitForTimeout(700); assert.equal(await own.evaluate(() => native), true); assert.equal(w.seen.store.answer, undefined); await w.context.close();
  for (const [script, name] of [[null, 'Install the script'], [older('1.2.0'), 'Update the script']]) { const o = await tabs({ track: refused, script }); await o.put([item('fedex')]); await o.main.waitForTimeout(1700); await o.main.locator('summary', { hasText: OWN.fedex.n }).locator('.name').click(); await o.main.locator('#lists').getByRole('link', { name }).waitFor(); assert.equal(o.seen.opened.length, 0); await o.context.close(); }
});
test('companies\' own pages: joined by parcelsapp\'s estimate where nobody names a day, one at a time, once a day; a company\'s own day stands above it; a failure stops all for 3 hours', async () => {
  const on = n => new Date(Date.now() + n * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/London' }), n = i => 'ZZ00000000' + i, put = i => ({ number: n(i), carrier: { id: 'cainiao', name: 'Cainiao' }, choices: [] }); let named = false;
  const track = p => ({ v: 2, stage: { 4: 'delivered', 5: 'out_for_delivery' }[p.number.at(-1)] || 'in_transit', carriers: [{ id: 'cainiao', name: 'Cainiao' }], also: [], due: named || p.number.endsWith('3') ? on(3) : '', scans: [{ time: new Date(Date.now() - 36e5).toISOString(), text: 'Left the country', by: 'Cainiao' }] });
  const company = (id, u) => u === 'page' ? {} : { status: 200, body: { eta: { period: [on(1), on(9)], remaining: [1, 9], parcels: 19565 }, states: [{ date: new Date().toISOString(), location: 'London', status: 'Left the country' }] } };
  const still = w => w.main.waitForFunction(() => !list.some(p => p.reading || p.busy)), later = async (w, m) => { await w.main.evaluate(m => { window.jump += m * 60000; refresh(); }, m); await w.main.waitForTimeout(500); await still(w); };
  const w = await tabs({ track, company, script: SCRIPT }); await w.put([1, 2, 3, 4, 5].map(put)); await w.main.waitForFunction(() => list.filter(p => p.guess).length === 2 && !list.some(p => p.reading)); await w.main.waitForTimeout(500);
  assert.equal(w.seen.opened.length, 2); assert.equal(w.seen.most, 1); assert.ok(w.seen.opened.every(u => /^https:\/\/parcelsapp\.com\/en\/tracking\/ZZ00000000[12]$/.test(u))); const line = async i => (await w.lines()).find(t => t.includes(n(i)));
  for (const i of [1, 2]) assert.match(await line(i), /est\. \d+ \w+ – \d+ \w+/); assert.match(await line(3), /due /); for (const i of [4, 5]) assert.doesNotMatch(await line(i), /est\. |due /); assert.ok((await w.saved()).filter(p => p.guess).every(p => !p.a.due && p.a.scans.length === 1));
  await later(w, 180); assert.equal(w.seen.opened.length, 2); await later(w, 1300); assert.equal(w.seen.opened.length, 4);
  named = true; await w.main.evaluate(() => refresh()); await w.main.waitForTimeout(400); await still(w); for (const i of [1, 2]) assert.match(await line(i), /due /); assert.deepEqual(w.seen.errors, []); await w.context.close();
  named = false; const x = await tabs({ track, company: (id, u) => u === 'page' ? {} : 'reset', script: SCRIPT }); await x.put([1, 2].map(put)); await x.main.waitForFunction(() => list.some(p => p.guess?.why)); await x.main.waitForTimeout(800); assert.equal(x.seen.opened.length, 1);
  await later(x, 170); assert.equal(x.seen.opened.length, 1); await later(x, 15); assert.equal(x.seen.opened.length, 2); assert.notEqual(x.seen.opened[0], x.seen.opened[1]); assert.ok((await x.lines()).every(t => !/est\. /.test(t))); await x.context.close();
  const o = await tabs({ track, company, script: older('1.3.9') }); await o.put([put(1)]); await o.main.waitForTimeout(1200); await o.main.locator('summary .name').click(); await o.main.locator('#lists').getByRole('link', { name: 'Update the script' }).waitFor(); assert.equal(o.seen.opened.length, 0); await o.context.close();
});
test('companies\' own pages: joined to another company\'s scans, none twice; Mondial Relay by the script alone', async () => {
  const track = p => p.number === '00000001' ? { need: 'postcode', carriers: [{ id: 'mondial-relay', name: 'Mondial Relay' }] } : { v: 2, stage: 'ready_for_pickup', carriers: [{ id: 'dhl', name: 'DHL' }, { id: 'royal-mail', name: 'Royal Mail' }], silent: ['Royal Mail'], also: [], due: '', scans: [{ time: '2026-12-20T05:20:00Z', text: 'Ready for pick-up', by: 'DHL' }, { time: '2026-12-08T16:35:00Z', text: 'Reached the country', by: 'DHL', g: 1 }] };
  const w = await tabs({ track, company: (id, u) => ({ status: 200, body: OWN[id].body(OWN[id].n, /events$/.test(u)) }) }); await w.put([item('royal-mail')]); await w.main.waitForFunction(() => list.some(p => p.own?.said)); const [p] = await w.saved();
  assert.deepEqual([p.a.stage, p.a.silent, p.a.scans.map(s => s.by + ': ' + s.text)], ['in_transit', undefined, ['Royal Mail: Customs Charge Paid (in GBP)', 'DHL: Ready for pick-up', 'Royal Mail: Item arrived at Example MC']]);
  await w.main.evaluate(() => { window.mondial = async url => /suivi/.test(url) ? '<div id="tracking" class="x" token="a:b">' : /brand=V1/.test(url) ? JSON.stringify({ Expedition: { DestinataireCodePostal: '99999', Evenements: [{ Date: '2026-12-24T12:04:29.529', Libelle: 'Colis expédié' }, { Date: '2026-12-26T13:47:42', Libelle: 'Colis livré au destinataire' }] } }) : '{}'; });
  await w.main.evaluate(() => { field.value = 'https://www.mondialrelay.fr/suivi-de-colis/?numeroExpedition=00000001&codeMarque=V1'; document.getElementById('add').requestSubmit(); }); await w.main.waitForFunction(() => list.some(p => p.brand)); await w.press(); await w.main.waitForFunction(() => list.some(p => p.brand && p.a)); const m = (await w.saved()).find(p => p.brand); assert.deepEqual([m.a.stage, m.a.scans.length, m.a.scans[0].time], ['delivered', 2, '2026-12-26T13:47:42']); assert.ok(!JSON.stringify(m).includes('99999')); assert.deepEqual(w.seen.errors, []); await w.context.close();
});
});
