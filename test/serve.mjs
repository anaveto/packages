// For the tests of the list on all devices: the page's own server with a folder of its own, and waiting for an event.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

export const sleep = ms => new Promise(go => setTimeout(go, ms)), until = async (is, what) => { for (const end = Date.now() + 60_000; Date.now() < end;) { if (await is()) return; await sleep(50); } throw Error(`60 s without: ${typeof what === 'function' ? await what() : what}`); };
/** A server with a folder of its own; it goes with the test `t`, also when that fails: one left behind kept a run open for nine hours. `again` ends it and starts it anew at the same port, as launchd does. */
export async function serve(t, { list = true, files = {}, more = {} } = {}) {
  const folder = mkdtempSync(`${tmpdir()}/packages-test-`); for (const [name, text] of Object.entries(files)) writeFileSync(`${folder}/${name}`, text);
  const s = { folder, port: 0, log: '', file: name => readFileSync(`${folder}/${name}`, 'utf8'), list: () => JSON.parse(s.file('list.json')) };
  s.start = async () => {
    const env = { ...process.env, PORT: String(s.port), LIST: list ? folder : '', ...more }; delete env.HOST;
    s.process = spawn(process.execPath, ['server.mjs'], { cwd: new URL('..', import.meta.url), env, stdio: ['ignore', 'pipe', 'pipe'] }); s.process.stderr.on('data', d => { s.log += d; });
    s.home = await new Promise(go => s.process.stdout.once('data', d => go(String(d).trim()))); s.port = +new URL(s.home).port; if (list) s.away = `${s.home}/${s.file('key')}/`;
  };
  s.stop = () => new Promise(go => { if (s.process.exitCode !== null || s.process.signalCode) return go(); s.process.once('exit', go); s.process.kill(); });
  t.after(async () => { await s.stop(); rmSync(folder, { recursive: true }); });
  await s.start(); return s;
}
