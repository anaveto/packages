// The user's way through the page, headless, with real companies and made-up numbers (test/numbers.json: the engine's benchmark).
// node test/page.mjs [--browser chrome,webkit,firefox] [--width 1280,390] [--numbers 1,12] [--wait 45] [--at ADDRESS] [--shots DIR] [--dump DIR]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium, firefox, webkit } from 'playwright-core';

const opt = (name, other) => process.argv.includes('--' + name) ? process.argv[process.argv.indexOf('--' + name) + 1] : other;
const all = JSON.parse(readFileSync(new URL('numbers.json', import.meta.url)));
const shots = opt('shots', ''), wait = Number(opt('wait', 45)) * 1000;
if (shots) mkdirSync(shots, { recursive: true });
const start = { chrome: () => chromium.launch(), webkit: () => webkit.launch(), firefox: () => firefox.launch() };

let address = opt('at', ''), server;
if (!address) {
  server = spawn(process.execPath, ['server.mjs'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  address = await new Promise(go => server.stdout.once('data', d => go(String(d).trim())));
}

async function run(browser, width, count) {
  const label = `${browser} ${width} px, ${count} numbers`, facts = [], errors = [], asked = [];
  // Spread over the list, so that a dozen are of a dozen companies.
  const rows = count >= all.length ? all : Array.from({ length: count }, (_, i) => all[Math.floor(i * all.length / count)]);
  const app = await start[browser](), context = await app.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, hasTouch: width < 600 });
  const open = async () => {
    const page = await context.newPage();
    // The host's own badge script, which the page's policy keeps out, is no fault of the page.
    page.on('console', m => m.type() === 'error' && !/\/\.netlify\/scripts\/hud/.test(m.text()) && !(shots && browser === 'webkit' && /apply a stylesheet/.test(m.text())) && errors.push(m.text())); page.on('pageerror', e => errors.push(String(e)));
    page.on('request', r => { if (!r.url().startsWith(address) && !r.url().startsWith('data:')) errors.push('request to ' + new URL(r.url()).host); if (r.url().endsWith('/api/track')) asked.push(...JSON.parse(r.postData()).parcels); });
    await page.goto(address); return page;
  };
  // Playwright's screenshot puts a style of its own into WebKit's page, which the page's policy refuses.
  const shot = (page, name) => shots && page.screenshot({ caret: 'initial', path: `${shots}/${browser}-${width}-${count}-${name}.png` });
  const paste = async (page, text) => { await page.locator('#field').focus(); await page.evaluate(t => { document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true })); document.execCommand('insertText', false, t); }, text); };
  const look = page => page.evaluate(() => ({
    lines: document.querySelectorAll('summary').length, asking: [...document.querySelectorAll('.state')].filter(s => s.textContent === 'Asking').length,
    history: [...document.querySelectorAll('summary')].filter(s => s.querySelector('.ago').textContent).length, busy: running, count: count.textContent,
    wide: document.documentElement.scrollWidth - innerWidth,
  }));
  let page;
  try {
    page = await open();
    await shot(page, '0-empty');
    let stand; const t0 = Date.now(), since = () => ((Date.now() - t0) / 1000).toFixed(1) + ' s';
    await paste(page, rows.map(r => r[0]).join('\n')); await page.locator('summary').nth(rows.length > 100 ? 100 : 0).waitFor(); await page.waitForFunction(() => running || list.every(p => p.t || p.f)); assert.ok(asked.length > 0, 'new packages are asked at once'); stand = since();
    let seen, first, half, most;
    do {
      seen = await look(page);
      if (!first && seen.lines - seen.asking > 0) first = since();
      if (!half && seen.lines && seen.lines - seen.asking >= .5 * seen.lines) half = since();
      if (!most && seen.lines && seen.lines - seen.asking >= .9 * seen.lines) most = since();
      await new Promise(go => setTimeout(go, 50));
    } while ((!seen.lines || seen.busy) && Date.now() - t0 < wait);
    assert.ok(asked.length <= 2 * rows.length + 20, `${asked.length} questions for ${rows.length} parcels: two rounds at most`);
    facts.push(`list ${stand}, first answer ${first}, 50 % ${half}, 90 % ${most}, end ${since()}${seen.busy ? ' (still asking)' : ''}`, `${seen.history} histories`, seen.count);
    const kept = JSON.parse(await page.evaluate(() => localStorage.parcels)), also = new Set(kept.flatMap(p => p.a?.also ?? []));
    if (opt('dump')) writeFileSync(`${opt('dump')}/${browser}-${width}-${count}.json`, JSON.stringify(kept));
    assert.equal(kept.length, rows.length); assert.equal(seen.lines, kept.filter(p => !also.has(p.n)).length, 'every parcel has a line');
    assert.ok(seen.wide <= 0, 'nothing wider than the screen');
    await shot(page, '2-answers');

    const first2 = page.locator('section:not([hidden]) summary').first();
    await first2.click(); await page.locator('.panel').first().waitFor();
    await page.locator('.panel input').first().fill('Birthday present'); await page.locator('.panel input').first().press('Tab');
    await page.waitForFunction(() => [...document.querySelectorAll('.name')].some(n => n.textContent === 'Birthday present'));
    await shot(page, '3-open');
    assert.ok((await look(page)).wide <= 0, 'an open parcel is not wider than the screen');

    const names = () => page.locator('.name').allTextContents();
    const before = (await names()).length;
    await page.getByRole('button', { name: 'Remove' }).first().click(); await page.waitForTimeout(300);
    assert.equal((await names()).length, before - 1); await page.getByRole('button', { name: 'Undo' }).click(); await page.waitForTimeout(300);
    assert.equal((await names()).length, before, 'undo brings it back');
    await paste(page, rows.at(-1)[0]); await page.getByText('already in the list').waitFor(); assert.equal((await names()).length, before, 'pasted twice stands once');

    const old = await page.evaluate(() => localStorage.parcels); await page.close(); asked.length = 0;
    const t1 = Date.now(); page = await open(); const again = await look(page);
    facts.push(`opened again: ${again.lines} lines after ${Date.now() - t1} ms`);
    assert.equal(again.lines, before); await page.waitForTimeout(2000); assert.deepEqual(asked, [], 'loading asks nothing'); await page.locator('#all').click(); await page.waitForTimeout(500);
    const done = JSON.parse(old).filter(p => p.a?.stage === 'delivered').map(p => p.n);
    assert.ok(!asked.some(p => done.includes(p.number)), 'a delivered parcel is not asked again'); facts.push(`${asked.length} asked again`);

    await paste(page, 'RR467197160GB'); await page.getByText('Mistyped? The check digit').first().waitFor();
    const link = await page.evaluate(() => new Promise(go => { Object.defineProperty(navigator, 'share', { value: d => (go(d.url), Promise.resolve()), configurable: true }); Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => (go(t), Promise.resolve()) }, configurable: true }); document.getElementById('share').click(); }));
    const other = await app.newContext(), there = await other.newPage(); await there.route('**/api/track', r => r.abort());
    await there.goto(link); await there.locator('summary').first().waitFor(); assert.equal((await look(there)).lines, kept.length + 1, 'the link carries the list');
    assert.ok(!there.url().includes('#')); facts.push(`link of ${link.length} characters`);
    assert.deepEqual(errors, []);
    console.log(`ok   ${label}: ${facts.join('; ')}`);
  } catch (error) { process.exitCode = 1; console.log(await page.evaluate(() => [...document.querySelectorAll('details')].slice(0, 6).map(d => [d.open, !!d.querySelector('.panel input'), d.querySelector('summary').innerText.replace(/\s*\n\s*/g, ' | ').slice(0, 90)])).catch(String)); console.log(`FAIL ${label}: ${facts.join('; ')}\n     ${String(error.message).split('\n').slice(0, 4).join(' | ')}\n     ${errors.slice(0, 3).join(' | ').slice(0, 400)}`); }
  await app.close();
}

const list = (name, other) => opt(name, other).split(',');
await Promise.all(list('browser', 'chrome,webkit,firefox').flatMap(b => list('width', '1280,390').flatMap(w => list('numbers', '1,12').map(n => run(b, Number(w), Number(n))))));
server?.kill();
