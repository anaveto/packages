import { enableCompileCache } from 'node:module';
import { posted } from '../http.mjs';
enableCompileCache?.();
const engine = import('../track.mjs');

/** POST { text } → { parcels }, or { company } → { choices }; with { number }, the one company that brings a shop's parcel, with its page. */
export default async function handler(request, response) {
  const body = await posted(request, response);
  if (!body) return;
  const { bringer, find, named } = await engine;
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(typeof body.company === 'string' ? { choices: typeof body.number === 'string' ? [bringer(body.company, body.number)].filter(Boolean) : named(body.company) } : { parcels: find(body.text) }));
}
