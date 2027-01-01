import { enableCompileCache } from 'node:module';
import { posted } from '../http.mjs';
enableCompileCache?.();
const engine = import('../track.mjs');

/** POST { parcels: [...], key } (key true: the one that this server keeps) → one line of JSON for each, { i, ...answer }, the moment it is there. */
export default async function handler(request, response) {
  const body = await posted(request, response);
  if (!body) return;
  const { ask } = await engine;
  const gone = new AbortController();
  response.on('close', () => gone.abort());
  response.setHeader('Content-Type', 'application/x-ndjson');
  response.setHeader('X-Accel-Buffering', 'no');
  response.flushHeaders?.();
  await Promise.all((Array.isArray(body.parcels) ? body.parcels : []).slice(0, 100).map(async (parcel, i) => {
    const answer = await ask(parcel ?? {}, gone.signal, body.key === true ? request.secret : body.key).catch(() => ({ carriers: [], why: 'offline', again: 10 }));
    if (!gone.signal.aborted) response.write(JSON.stringify({ i, ...answer }) + '\n');
  }));
  response.end();
}
