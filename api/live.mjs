import { posted } from '../http.mjs';
import { live } from '../live.mjs';

/** POST { company, number, postcode } → where the driver is and how many stops are left. */
export default async function handler(request, response) {
  const body = await posted(request, response, 10_000);
  if (!body) return;
  const gone = new AbortController();
  response.on('close', () => gone.abort());
  const answer = await live(body, gone.signal);
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(answer));
}
