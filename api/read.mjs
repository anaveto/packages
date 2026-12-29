import { posted } from '../http.mjs';
const engine = import('../track.mjs');

/** POST { company, number, said } → the answer a company's page gave in the user's browser, in the form of /api/track. No company is asked. */
export default async function handler(request, response) {
  const body = await posted(request, response, 1_000_000);
  if (!body) return;
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(await (await engine).readSaid(body)));
}
