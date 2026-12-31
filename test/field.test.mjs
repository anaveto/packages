// The field at the top of the page: one fitting line has no scroll bar, the field grows with its text up to its tallest and scrolls only past that, and a typed number is still added.
// Headless Firefox, the page's own server, the server's answers in the shape the page receives them; no request leaves this computer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { firefox } from 'playwright-core';
import { find } from '../track.mjs';

const NUMBER = '2350918698';
let app, server, address;
before(async () => {
  server = spawn(process.execPath, ['server.mjs'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  [app, address] = await Promise.all([firefox.launch(), new Promise(go => server.stdout.once('data', d => go(String(d).trim())))]);
});
after(async () => { await app?.close(); server?.kill(); });

async function open(width = 1280) {
  const context = await app.newContext({ viewport: { width, height: 900 } }), page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e))); page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await page.route('**/api/find', route => route.fulfill({ json: { parcels: find(route.request().postDataJSON().text) } }));
  await page.route('**/api/track', route => { const { parcels } = route.request().postDataJSON(); route.fulfill({ body: parcels.map((p, i) => JSON.stringify({ i, again: 30, why: 'unknown', carriers: [{ name: 'Mondial Relay' }] })).join('\n') + '\n' }); });
  await page.goto(address);
  return { page, context, errors };
}
const box = field => field.evaluate(f => ({ clientHeight: f.clientHeight, scrollHeight: f.scrollHeight, height: f.offsetHeight }));

for (const width of [1280, 390]) test(`an empty field and one fitting line show no scroll bar at ${width} px`, async () => {
  const { page, context, errors } = await open(width), field = page.locator('#field');
  const empty = await box(field);
  assert.ok(empty.scrollHeight <= empty.clientHeight, `the empty field overflows: ${JSON.stringify(empty)}`);
  await field.fill(NUMBER);
  const typed = await box(field);
  assert.ok(typed.scrollHeight <= typed.clientHeight, `one fitting line overflows: ${JSON.stringify(typed)}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the field grows with wrapped text up to its tallest and scrolls only past that', async () => {
  const { page, context, errors } = await open(), field = page.locator('#field');
  const one = await box(field);
  await field.fill(Array.from({ length: 20 }, () => 'a line that wraps when it is long enough '.repeat(4)).join('\n'));
  const many = await box(field);
  assert.ok(many.height > one.height, `the field did not grow with its text: ${JSON.stringify({ one, many })}`);
  assert.ok(many.scrollHeight > many.clientHeight, `the tallest field does not scroll: ${JSON.stringify(many)}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a number typed into the field and added stands as a line and empties the field', async () => {
  const { page, context, errors } = await open(), field = page.locator('#field');
  await field.fill(NUMBER);
  await page.getByRole('button', { name: 'Add' }).click();
  await page.locator('summary', { hasText: NUMBER }).waitFor();
  assert.equal(await field.inputValue(), '');
  assert.deepEqual(errors, []);
  await context.close();
});
