// One list on two devices: the page on the computer (headless Firefox) and on the iPhone (headless WebKit at its size), the page's own server between them, made-up companies.
// No request leaves this computer. What a line says is tested in the other files, the server's own rules in list.test.mjs.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { firefox, webkit } from 'playwright-core';
import { encode } from 'uqr';
import { serve, sleep, until } from './serve.mjs';

let mac, phone;
before(async () => { [mac, phone] = await Promise.all([firefox.launch(), webkit.launch()]); });
after(async () => { await Promise.all([mac?.close(), phone?.close()]); });

const DAY = 864e5, scan = (text, days = 1, more) => ({ time: new Date(Date.now() - days * DAY).toISOString(), text, by: 'Evri', ...more });
const answer = (stage, text, more) => ({ v: 3, stage, scans: [scan(text, 1, stage === 'delivered' ? { stage } : {})], carriers: [{ id: 'evri-uk', name: 'Evri' }], also: [], due: '', again: 30, ...more });
const stored = (n, stage, text, more) => ({ n, added: Date.now() - 2 * DAY, t: Date.now() - 36e5, a: answer(stage, text, more) });
const EVERY = [stored('T001', 'registered', 'Order received'), stored('T002', 'in_transit', 'At the depot', { due: new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10) }), stored('T003', 'customs', 'Held for clearance'), stored('T004', 'out_for_delivery', 'With the driver'),
  stored('T005', 'ready_for_pickup', 'At the shop'), stored('T006', 'failed_attempt', 'Nobody was in'), stored('T007', 'exception', 'Parcel damaged'), stored('T008', 'returned', 'Returned to sender'), stored('T009', 'delivered', 'Delivered'),
  { ...stored('T010', 'in_transit', 'At the depot'), name: 'Side table', f: { why: 'offline' } }, { n: 'T011', added: Date.now(), need: 'postcode', label: 'Delivery postcode' }, { n: 'T012', added: Date.now(), f: { why: 'unknown' } }, { n: 'T013', added: Date.now() },
  { ...stored('T014', 'ready_for_pickup', 'At the shop', { carriers: [{ name: 'AliExpress' }, { name: 'YunExpress' }, { name: 'Evri' }] }), name: 'A name of more words than a line of the iPhone can hold' }, stored('T015', 'in_transit', 'At the depot', { due: new Date(Date.now() + DAY).toISOString(), dueFrom: new Date(Date.now() + DAY - 2 * 36e5).toISOString() })];
const AMAZON = 'https://www.amazon.co.uk', ORDER = '203-0000000-0000001', LINK = `${AMAZON}/progress-tracker/package?itemId=abc&orderId=${ORDER}`;

/** A page with what it asked. `world` answers for the companies, `shop` for the script; without `shop` no script is there. */
async function page(s, { on = 'mac', saved, world = () => answer('in_transit', 'At the depot'), shop, context } = {}) {
  const ctx = context ?? await (on === 'mac' ? mac.newContext({ viewport: { width: 1280, height: 844 } }) : phone.newContext({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true })), p = await ctx.newPage(), w = { p, ctx, asked: [], errors: [], sent: 0 };
  p.setDefaultTimeout(60_000); // A full Mac takes ten times as long for the same: 3 s and 30 s, 1 January 2027.
  p.on('pageerror', e => w.errors.push(String(e))); p.on('request', q => { if (q.method() === 'POST' && q.url().endsWith('/api/list')) w.sent++; });
  await p.route('**/api/track', async route => { const { parcels } = route.request().postDataJSON(); const all = await Promise.all(parcels.map(async (q, i) => { w.asked.push(q.number); return JSON.stringify({ i, ...await world(q) }); })); await route.fulfill({ body: all.join('\n') + '\n' }).catch(() => {}); });
  await p.route('https://tile.openstreetmap.org/**', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }));
  // Safari gives a page without https none of these.
  if (on === 'phone') await p.addInitScript(() => { for (const k of ['locks', 'clipboard', 'share']) Object.defineProperty(Navigator.prototype, k, { get: () => undefined, configurable: true }); Object.defineProperty(Crypto.prototype, 'randomUUID', { value: undefined, configurable: true }); });
  if (shop) {
    await p.exposeFunction('shopSays', async d => { w.asked.push(d.url); return { id: d.id, ...await shop(d) }; });
    await p.addInitScript(() => { const say = (name, d) => document.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(d) })); document.addEventListener('parcels-page', () => say('parcels-shops', { version: '1.11.1', live: true })); document.addEventListener('parcels-ask', async e => say('parcels-answer', await shopSays(JSON.parse(e.detail)))); document.addEventListener('parcels-read', e => say('parcels-told', { id: JSON.parse(e.detail).id, error: 'unknown' })); document.addEventListener('parcels-live-ask', async e => say('parcels-live', await shopSays({ ...JSON.parse(e.detail), driver: true }))); });
  }
  if (saved) { await ctx.addInitScript(t => { if (!localStorage.getItem('parcels')) localStorage.setItem('parcels', t); }, JSON.stringify(saved)); }
  await p.goto(on === 'mac' ? s.home : s.away);
  w.joined = () => p.waitForFunction(() => joined && !sending && !dirty);
  w.lines = () => p.evaluate(() => [...document.querySelectorAll('summary')].map(r => [...r.children].map(c => c.textContent).join(' | ').replace(/ \| (Refresh|Asking)(?= \|)/, '')));
  w.count = () => p.locator('#count').innerText(); w.row = text => p.locator('summary', { hasText: text });
  w.add = text => p.evaluate(t => { document.getElementById('field').value = t; document.getElementById('add').requestSubmit(); }, text);
  w.rename = async (line, name) => { await w.row(line).locator('.name').click(); const field = p.getByLabel('Your name for this package'); await field.fill(name); await field.blur(); await w.row(name).locator('.name').click(); };
  w.remove = async line => { await w.row(line).locator('.name').click(); await p.getByRole('button', { name: 'Remove', exact: true }).click(); };
  w.end = async () => { assert.deepEqual(w.errors, []); assert.ok(w.sent < 80, `${on} sent ${w.sent} messages: the devices answer each other without end`); if (process.env.TALK) console.log(on, w.sent, 'messages'); await ctx.close(); };
  if (!saved || on === 'phone') await w.joined().catch(async e => { throw Error(`${on} did not join: ${w.errors} ${s.log} ${e.message}`); }); else await w.joined();
  return w;
}
const alike = async (a, b) => { let x, y; await until(async () => { x = await a.lines(); y = await b.lines(); return JSON.stringify(x) === JSON.stringify(y); }, () => `the same lines:\n${x.join('\n')}\n--- and\n${y.join('\n')}`); return x; };

describe('the page on the computer and on the iPhone', { concurrency: 3, timeout: 240_000 }, () => {
  for (const [name, saved] of [['no package', []], ['one', EVERY.slice(1, 2)], ['each state', EVERY], ['194', Array.from({ length: 194 }, (_, i) => ({ ...stored(`N${1000 + i}`, ['in_transit', 'delivered', 'customs'][i % 3], `Scan ${i}`), name: i % 5 ? undefined : `Thing ${i}` }))]])
    test(`the iPhone shows what the computer's browser has kept until now: ${name}`, async t => {
      const s = await serve(t), m = await page(s, { saved }), i = await page(s, { on: 'phone' }); assert.equal((await alike(m, i)).length, saved.length);
      if (saved.length) assert.equal(await i.count(), await m.count()); assert.deepEqual([m.asked, i.asked], [[], []], 'opening asks nobody');
      assert.ok(await i.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing stands out at the side'); assert.equal(await i.p.evaluate(() => localStorage.length), 0, 'the iPhone keeps none of it');
      const cut = await i.p.evaluate(() => [...document.querySelectorAll('summary :is(.state, .name, .carrier, .due, .sign, .ago, .refreshed)')].filter(e => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2).map(e => `${e.className}: ${e.textContent}`)); assert.deepEqual(cut, [], 'no word is cut on the iPhone');
      assert.equal(await i.p.evaluate(() => document.activeElement.id), '', 'the keyboard stays down'); if (process.env.SHOTS) await i.p.screenshot({ path: `${process.env.SHOTS}/iphone-${saved.length}.png`, fullPage: saved.length < 20 });
      await m.end(); await i.end();
    });
  test('packages pasted together before there was one list keep their places, on the iPhone too', async t => {
    const added = Date.now() - 2 * DAY, one = stored('T903', 'in_transit', 'At the depot'), s = await serve(t), m = await page(s, { saved: ['T903', 'T901', 'T902'].map(n => ({ ...one, n, added })) }), i = await page(s, { on: 'phone' });
    assert.deepEqual((await alike(m, i)).map(l => /T90\d/.exec(l)[0]), ['T903', 'T901', 'T902']); await m.end(); await i.end();
  });
  test('once both hold the same list nothing more is sent, also for a package that a second company brings under its own number', async t => {
    const yun = stored('YT0000000000000001', 'in_transit', 'International flight has departed'); yun.a.carriers = [{ id: 'yunexpress', name: 'YunExpress' }]; yun.a.scans[0].by = 'YunExpress';
    const s = await serve(t), m = await page(s, { saved: [yun, { ...stored('H0000000000001', 'out_for_delivery', 'With the driver'), of: yun.n }, ...EVERY] }), i = await page(s, { on: 'phone' }), sent = []; await alike(m, i); await i.joined(); await m.joined();
    for (const w of [m, i]) w.p.on('request', r => { if (r.method() === 'POST') sent.push(`${w === m ? 'Mac' : 'iPhone'} ${r.postData().slice(0, 200)}`); });
    for (const w of [m, i, m]) { await w.p.evaluate(() => { for (const p of list) draw(p); save(); }); await w.joined(); } await sleep(500); // fixed wait: what would still be sent comes meanwhile
    assert.deepEqual(sent, []); assert.match((await i.lines()).join('\n'), /YT0000000000000001 \| YunExpress → Evri/); await m.end(); await i.end();
  });
  test('the second company\'s number pasted by itself, too: both entries stay apart, and the devices come to rest', async t => {
    const yun = stored('YT0000000000000001', 'in_transit', 'International flight has departed'), its = stored('H0000000000001', 'out_for_delivery', 'With the driver'), s = await serve(t);
    const m = await page(s, { saved: [yun, { ...its, of: yun.n }, { ...stored(its.n, 'in_transit', 'At the depot'), name: 'Pasted by itself' }] }), i = await page(s, { on: 'phone' }); await alike(m, i);
    const all = w => w.p.evaluate(() => list.map(p => [p.n, p.of, p.name, p.a.stage].map(v => v ?? '-').join()).sort()); assert.equal((await all(i)).length, 3); assert.deepEqual(await all(i), await all(m)); await m.end(); await i.end();
  });
  test('added, named, removed and brought back on one device, it is so on the other', async t => {
    const s = await serve(t), m = await page(s, { saved: EVERY.slice(0, 3) }), i = await page(s, { on: 'phone' });
    for (const [here, there, n] of [[i, m, '15500000000001'], [m, i, '15500000000002']]) {
      await here.add(n); await there.row(n).waitFor(); await until(async () => /At the depot/.test(await there.row(n).innerText()), 'the answer there');
      await here.rename(n, `Name ${n}`); await there.row(`Name ${n}`).waitFor(); await alike(m, i);
      await here.remove(`Name ${n}`); await until(async () => !await there.row(`Name ${n}`).count(), 'gone there'); if (here === i) assert.notEqual(await i.p.evaluate(() => document.activeElement.id), 'field', 'the keyboard stays down'); await here.p.getByRole('button', { name: 'Undo' }).click(); await there.row(`Name ${n}`).waitFor(); await alike(m, i);
    }
    assert.deepEqual(i.asked, [], 'the computer\'s page asks for both'); assert.equal(Object.keys(s.list()).length, 6); await m.end(); await i.end();
  });
  test('"Refresh all" and "Refresh" on the iPhone: the computer\'s page asks, its script the shops, and the iPhone shows it', async t => {
    let free; const held = new Promise(go => { free = go; }), s = await serve(t), world = async q => { await held; return answer('in_transit', `Scanned anew ${q.number}`); };
    const shop = d => /your-orders/.test(d.url) ? { parcels: [] } : { order: ORDER, shipment: 'x', item: 'Kettle', stage: 'in_transit', scans: [{ time: new Date().toISOString(), text: 'Left the warehouse' }], due: '' };
    const m = await page(s, { saved: [...EVERY.slice(1, 3), { link: LINK, shop: 'amazon', added: Date.now() }], world, shop }), i = await page(s, { on: 'phone', world });
    await i.p.locator('#all').click(); await until(async () => /being asked/.test(await i.count()), () => i.count()); assert.equal(await i.row('T002').locator('.again').getAttribute('aria-busy'), 'true'); free();
    for (const text of ['Scanned anew T002', 'Scanned anew T003', 'Left the warehouse']) await i.row(text).waitFor(); await until(async () => !/being/.test(await i.count()), () => i.count()); assert.match(await i.count(), /as of \d\d:\d\d · refreshes itself daily/); await alike(m, i);
    m.asked.length = 0; await i.row('T003').locator('.again').click(); await until(() => m.asked.length, 'the question'); await m.p.waitForFunction(() => !running); assert.deepEqual([m.asked, i.asked], [['T003'], []]); await m.end(); await i.end();
  });
  test('with no page open on the computer the iPhone asks by itself what the server can, leaves the shops alone, and the computer has it when its page opens', async t => {
    const s = await serve(t), shop = () => ({ parcels: [] }), saved = [...EVERY.slice(1, 2), { ...stored('', 'in_transit', 'Now arriving'), n: undefined, link: LINK, shop: 'amazon', item: 'Kettle' }], m = await page(s, { saved, shop }); await m.p.close();
    const i = await page(s, { on: 'phone', world: () => answer('out_for_delivery', 'With the driver') }); await until(async () => /refreshes itself only with this page open on the Mac$/.test(await i.count()), () => i.count()); await i.p.locator('#all').click(); await i.row('With the driver').waitFor(); assert.match(await i.p.locator('#say').innerText(), /^Orders at shops are not asked/);
    assert.match(await i.row('Kettle').innerText(), /Now arriving/); assert.doesNotMatch((await i.lines()).join(), /Script/); assert.deepEqual(i.asked, ['T002']); await i.remove('Kettle'); await i.joined();
    const again = await page(s, { context: m.ctx, shop }); await until(async () => (await again.lines()).length === 1, () => again.lines()); assert.match((await again.lines())[0], /With the driver/); await alike(again, i); assert.equal(JSON.parse(await again.p.evaluate(() => localStorage.getItem('parcels'))).filter(p => !p.feed).length, 1);
    await again.end(); await i.end();
  });
  test('the computer out of reach: the iPhone says so and keeps the lines; what either changed meanwhile comes together again', async t => {
    const s = await serve(t), m = await page(s, { saved: EVERY.slice(0, 4) }), i = await page(s, { on: 'phone' }); await alike(m, i); await s.stop();
    await until(async () => /not connected to the Mac/.test(await i.count()), () => i.count()); assert.equal((await i.lines()).length, 4); await i.p.locator('#all').click(); assert.match(await i.p.locator('#say').innerText(), /^Not connected to the Mac: nobody is asked/);
    await i.rename('T001', 'From the iPhone'); await i.remove('T002'); await m.rename('T003', 'From the Mac'); await m.remove('T004'); await m.p.goto('about:blank'); await s.start(); await m.p.goto(s.home);
    await until(async () => (await m.lines()).length === 2 && (await i.lines()).length === 2, async () => `two lines each:\n${(await m.lines()).join('\n')}\n---\n${(await i.lines()).join('\n')}`); const lines = (await alike(m, i)).join(); assert.match(lines, /From the iPhone/); assert.match(lines, /From the Mac/); assert.doesNotMatch(await i.count(), /not connected/);
    await m.end(); await i.end();
  });
  test('removed on the iPhone while the computer asks for it: it stays removed, also an order that the shop\'s list still holds', async t => {
    let free; const held = new Promise(go => { free = go; }), s = await serve(t), listed = { parcels: [{ url: LINK, item: 'Kettle' }] };
    const shop = async d => { if (/your-orders/.test(d.url)) return listed; await held; return { order: ORDER, shipment: 'x', item: 'Kettle', stage: 'in_transit', scans: [{ time: new Date().toISOString(), text: 'Left the warehouse' }], due: '' }; };
    const m = await page(s, { saved: [...EVERY.slice(1, 2), { ...stored('', 'in_transit', 'Now arriving'), n: undefined, link: LINK, shop: 'amazon', item: 'Kettle' }], world: async () => { await held; return answer('in_transit', 'Too late'); }, shop }), i = await page(s, { on: 'phone' });
    await m.p.locator('#all').click(); await until(() => m.asked.includes('T002') && m.asked.includes(LINK), 'both asked'); await i.remove('T002'); await i.remove('Kettle'); await until(async () => !(await m.lines()).length, () => m.lines()); free(); await m.p.waitForFunction(() => !running);
    await m.p.locator('#all').click(); await m.p.waitForFunction(() => !running); await m.joined(); assert.deepEqual([await m.lines(), await i.lines()], [[], []]); assert.deepEqual(Object.values(s.list()).filter(p => p.n || p.shop && !p.feed), []); await m.end(); await i.end();
  });
  test('the driver on the day of delivery: stops and map on the iPhone, too, and their places in no store', async t => {
    const s = await serve(t), at = new Date().toISOString(), shop = d => d.driver ? { at, driver: { lat: 51.487, lon: 0.012, time: at }, home: { lat: 51.4779, lon: 0.0015 }, stops: 5 } : /your-orders/.test(d.url) ? { parcels: [] } : { order: ORDER, shipment: 'x', item: 'Kettle', stage: 'out_for_delivery', scans: [{ time: at, text: 'Out for delivery' }], due: '' };
    const m = await page(s, { saved: [{ link: LINK, shop: 'amazon', added: Date.now() }], shop }), i = await page(s, { on: 'phone' }); await i.p.locator('#all').click(); await i.row('5 stops before you').waitFor(); await i.p.locator('.map img').first().waitFor({ state: 'attached' }); await alike(m, i);
    assert.match(await i.p.locator('.ride').innerText(), /5 stops before you · Driver 1\.\d km away/); await m.joined(); assert.doesNotMatch(s.file('list.json') + s.log, /51\.4|"stops"/); await m.end(); await i.end();
  });
  test('"To another device" shows the link as a code; a second browser on the computer brings its own list along', async t => {
    // Two packages scanned in the same minute, as a depot does: each browser holds them in another order.
    const same = EVERY.slice(0, 3).map(p => ({ ...p, a: { ...p.a, scans: p.a.scans.map(x => ({ ...x, time: EVERY[0].a.scans[0].time })) } })), s = await serve(t), m = await page(s, { saved: same.slice(0, 2) }); await m.p.locator('#share').click(); const src = decodeURIComponent(await m.p.locator('#invite img').getAttribute('src')), dots = [...src.matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map(([, x, y]) => `${x},${y}`);
    const { url } = await (await fetch(s.home + '/api/link')).json(); assert.match(url, new RegExp(`^http://[\\w.-]+:${s.port}/${s.file('key')}/$`)); assert.deepEqual(dots, encode(url).data.flatMap((row, y) => row.flatMap((on, x) => on ? [`${x},${y}`] : [])));
    const b = await page(s, { saved: [same[2], { ...same[1], a: answer('pending', 'Old news') }] }); assert.equal((await alike(m, b)).length, 3); assert.doesNotMatch((await m.lines()).join(), /Old news/); await m.end(); await b.end();
  });
});
