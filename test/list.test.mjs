// The list that the server keeps for all of one's devices: who gets in, what stays, what two devices change at once. No browser, no request to another computer.
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { request as ask } from 'node:http';
import { networkInterfaces } from 'node:os';
import { describe, test } from 'node:test';
import { serve } from './serve.mjs';

const status = (port, path, { host = '127.0.0.1', name = `localhost:${port}`, method = 'GET' } = {}) => new Promise((go, no) => { const r = ask({ host, port, path, method, headers: { Host: name }, agent: false }, a => { go(a.statusCode); r.destroy(); }); r.on('error', no); r.end(); });
const put = (address, body) => fetch(new URL('api/list', address), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
/** The first line of a page's stream: the whole list. */
const whole = async address => { const gone = new AbortController(), r = await fetch(new URL('api/list?id=look', address), { signal: gone.signal }); let text = ''; for await (const part of r.body.pipeThrough(new TextDecoderStream())) { text += part; if (text.includes('\n')) break; } gone.abort(); return JSON.parse(text.split('\n')[0]); };

describe('the server that keeps the list', { concurrency: 4 }, () => {
  test('another device gets in by the link alone; a page of another site gets nothing', async () => {
    const s = await serve(), key = s.file('key'), lan = Object.values(networkInterfaces()).flat().find(a => a.family === 'IPv4' && !a.internal)?.address;
    assert.match(key, /^[\w-]{22}$/); assert.equal(await status(s.port, '/'), 200);
    assert.ok(lan, 'this computer is on no network: the way from outside is not tested'); const from = (path, name) => status(s.port, path, { host: lan, name });
    for (const path of ['/', '/version', '/api/list', '/api/link', '/shops.user.js', `/${key}`, `/${key.slice(0, 21)}x/`, `//${key}/`]) { assert.equal(await from(path, `${lan}:${s.port}`), 404, path); assert.equal(await from(path, `localhost:${s.port}`), 404, `${path} under the name localhost`); }
    for (const path of ['', 'version', 'api/list']) assert.equal(await from(`/${key}/${path}`, `computer.local:${s.port}`), 200, path);
    assert.equal(await from(`/${key}/api/link`, `${lan}:${s.port}`), 404); assert.equal(await status(s.port, '/', { name: `evil.example:${s.port}` }), 403); assert.ok(!s.log.includes(key)); await s.end();
  });
  test('without LIST the page is on this computer alone and keeps its list itself', async () => {
    const s = await serve({ list: false }), lan = Object.values(networkInterfaces()).flat().find(a => a.family === 'IPv4' && !a.internal)?.address;
    assert.equal(await status(s.port, '/api/list'), 204); assert.equal(await status(s.port, '/api/link'), 404); if (lan) await assert.rejects(status(s.port, '/', { host: lan }), /ECONNREFUSED/); await s.end();
  });
  test('the list outlives the server, only its owner reads the file, and the key of Ship24 stays on the computer', async () => {
    const s = await serve(); assert.equal((await whole(s.home)).all, null);
    await put(s.home, { id: 'a', items: { A1: { n: 'A1', name: 'Lamp' }, '*': { link: '*', key: 'apik_0123456789abc' } } }); const key = s.file('key'); await s.stop(); await s.start();
    assert.equal(s.file('key'), key); for (const f of ['list.json', 'key']) assert.equal(statSync(`${s.folder}/${f}`).mode & 0o777, 0o600, f);
    assert.deepEqual((await whole(s.home)).all, { A1: { n: 'A1', name: 'Lamp' }, '*': { link: '*', key: 'apik_0123456789abc' } }); assert.deepEqual((await whole(s.away)).all['*'], { link: '*', key: true }); await s.end();
  });
  test('two devices change one package at once: both changes stay; a change to a removed one does not bring it back', async () => {
    const s = await serve(); await put(s.home, { id: 'a', items: { A1: { n: 'A1', name: 'Lamp', t: 1 } } });
    await put(s.home, { id: 'a', items: { A1: { t: 2 } } }); await put(s.away, { id: 'b', items: { A1: { name: 'Desk lamp' } } }); assert.deepEqual(s.list(), { A1: { n: 'A1', name: 'Desk lamp', t: 2 } });
    await put(s.away, { id: 'b', items: { A1: null } }); await put(s.home, { id: 'a', items: { A1: { t: 3 } } }); assert.deepEqual(s.list(), {}); await s.end();
  });
  test('a list that cannot be read is put aside and the server goes on', async () => {
    const s = await serve({ files: { 'list.json': '{"A1":{"n"' } }); assert.equal((await whole(s.home)).all, null); assert.equal(s.file('list.unreadable'), '{"A1":{"n"'); assert.match(s.log, /could not be read/); await s.end();
  });
});
