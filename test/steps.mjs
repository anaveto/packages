// The steps a parcel can ask for, each done by hand in the page: node test/steps.mjs [--browser firefox] [--width 390] [--at ADDRESS] [--shots DIR]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as browsers from 'playwright-core';

const opt = (name, other) => process.argv.includes('--' + name) ? process.argv[process.argv.indexOf('--' + name) + 1] : other;
let address = opt('at', ''), server;
if (!address) {
  server = spawn(process.execPath, ['server.mjs'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  address = await new Promise(go => server.stdout.once('data', d => go(String(d).trim())));
}
const press = page => page.locator('#all').click();
const width = Number(opt('width', 1280)), app = await browsers[opt('browser', 'firefox')].launch();
const steps = {
  async 'a missing postcode is typed in the line'(page, paste) {
    await paste('534023973046026880');
    const line = page.locator('details', { hasText: '534023973046026880' });
    await line.getByText('Detail needed').waitFor(); await line.locator('summary .name').click();
    await line.locator('.panel form input').first().fill('28001'); await line.getByRole('button', { name: 'Save', exact: true }).click(); await press(page);
    await line.getByText('Asking').waitFor({ timeout: 5000 }).catch(() => {}); await line.getByText('and the postcode 28001').first().waitFor(); assert.equal(await line.locator('.panel form input').first().inputValue(), '28001');
    return await line.locator('summary').innerText();
  },
  async 'a mistyped number is corrected, the name stays'(page, paste) {
    await paste('RR689878410SE');
    const line = page.locator('details').first(); await line.getByText('Mistyped?').first().waitFor(); await line.locator('summary .name').click();
    await line.getByLabel('Your name for this package').fill('Lamp'); await line.getByLabel('Your name for this package').press('Tab');
    await line.locator('.panel form input').first().fill('RR689878411SE'); await line.getByRole('button', { name: 'Correct' }).click(); await page.getByText('Not asked yet').waitFor(); await press(page);
    const right = page.locator('details', { hasText: 'Lamp' }); await right.getByText('has been delivered').first().waitFor(); assert.equal(await page.locator('details').count(), 1);
    return await right.locator('summary').innerText();
  },
  async 'a company is named for a number nobody recognises'(page, paste) {
    await paste('2350918698');
    const line = page.locator('details').first(); await line.locator('.state:not(:text("Asking"))').waitFor(); await page.waitForFunction(() => !/being asked/.test(count.textContent), null, { timeout: 50000 });
    await line.locator('summary .name').click(); const find = line.getByLabel('Name of the company');
    if (!await find.count()) return 'answered at once: ' + await line.locator('summary').innerText();
    await find.fill('mondial'); await line.getByRole('button', { name: 'Find' }).click(); await line.getByRole('button', { name: /Mondial Relay/ }).first().click(); await press(page);
    await page.waitForFunction(() => /Mondial/.test(document.querySelector('.carrier').textContent)); return await line.locator('summary').innerText();
  },
  async 'the wrong company answered: the right one is named'(page, paste) {
    await paste('597493321'); const line = page.locator('details').first(); await page.waitForFunction(() => document.querySelector('.carrier')?.textContent && !/being asked/.test(count.textContent));
    const before = await line.locator('.carrier').innerText(); await line.locator('summary .name').click();
    const find = line.getByLabel(/company/i); await find.fill('TNT'); await line.getByRole('button', { name: 'Find' }).click(); await line.getByRole('button', { name: 'TNT', exact: true }).click(); await press(page);
    await page.waitForFunction(() => document.querySelector('.carrier').textContent === 'TNT' && !/being asked/.test(count.textContent)); return `${before} → ${await line.locator('summary').innerText()}`;
  },
  async 'a whole shipping email'(page, paste) {
    await paste('Hello,\nyour order 203-1234567-1234567 has shipped with PostNord.\nTracking number: RR689878411SE\nQuestions? Call 020 7946 0958. Total £45.99');
    await page.getByText('Delivered', { exact: true }).first().waitFor(); assert.equal(await page.locator('details').count(), 1);
    return await page.locator('summary').first().innerText();
  },
  async 'a number of an Amazon parcel for another shop'(page, paste) {
    await paste('TBA533150646729'); await page.locator('.state:not(:text("Asking"))').first().waitFor(); return await page.locator('summary').first().innerText();
  },
  async 'an order from Amazon itself names the script that reads it'(page, paste) {
    await paste('TBA515321083532'); await page.getByText('Script needed').waitFor(); await page.getByRole('link', { name: 'Install the script' }).waitFor(); return await page.locator('summary').first().innerText();
  },
  async 'Royal Mail offers the key; a made-up one is refused by Ship24'(page, paste) {
    await paste('MZ408083611GB'); const line = page.locator('details').first(); await page.waitForFunction(() => /refused/.test(document.querySelector('.news')?.textContent) && !/being asked/.test(count.textContent)); await line.locator('summary .name').click();
    await line.getByRole('link', { name: 'Get a key' }).waitFor(); assert.match(await line.getByRole('link', { name: /Open Royal Mail/ }).getAttribute('href'), /MZ408083611GB/);
    await paste('apik_madeup0000000000000'); await page.getByText('Key kept in this browser').waitFor(); await press(page); await line.locator('.news', { hasText: 'Ship24 does not know this key' }).waitFor(); assert.equal(await page.locator('#field').inputValue(), ''); return await line.locator('summary').innerText();
  },
  async 'the link takes the list to a second device'(page, paste) {
    await paste('RR689878411SE\n1Z492AA69409096545'); await page.waitForFunction(() => document.querySelectorAll('details').length === 2);
    const link = await page.evaluate(() => new Promise(go => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => (go(t), Promise.resolve()) }, configurable: true }); document.getElementById('share').click(); }));
    const other = await (await app.newContext({ viewport: { width: 390, height: 844 } })).newPage(); await other.goto(link); await other.waitForFunction(() => document.querySelectorAll('details').length === 2); return `${link.length} characters, no list left in the address: ${!other.url().includes('#')}`;
  },
};
await Promise.all(Object.entries(steps).map(async ([name, step], i) => {
  const page = await (await app.newContext({ viewport: { width, height: 844 } })).newPage(), errors = [];
  page.setDefaultTimeout(50_000); page.on('pageerror', e => errors.push(String(e)));
  // Pasted, then "Refresh all": a key is no package, its step presses itself.
  const paste = async text => { await page.locator('#field').focus().then(() => page.evaluate(t => { document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true })); document.execCommand('insertText', false, t); }, text)); if (/^apik_/.test(text)) return; await page.locator('summary').first().waitFor(); await press(page); };
  try { await page.goto(address); const said = await step(page, paste); assert.deepEqual(errors, []); console.log(`ok   ${name}: ${said.replace(/\s*\n\s*/g, ' | ')}`); }
  catch (error) { process.exitCode = 1; console.log(`FAIL ${name}: ${String(error.message).split('\n')[0]}`); }
  if (opt('shots')) await page.screenshot({ path: `${opt('shots')}/step-${i}.png`, caret: 'initial' });
}));
await app.close(); server?.kill();
