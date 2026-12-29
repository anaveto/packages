import { posted } from '../http.mjs';

/** POST { orders, error, pages, seconds, script } → one line: a shop's list of orders was read.
 * POST { company, error, stage, times, from, to, closed, script, hand, clocks } → one line in the server's log: what a company's own page gave in the browser. No number, no name, no words of the company.
 * POST { line, stage, from, to, scans, script, turn } → one line: what a press, or by itself ten o'clock or its turn on the day of delivery, left on a package's line, its companies in order. */
export default async function handler(request, response) {
  const body = await posted(request, response, 5_000);
  if (!body) return;
  const word = v => typeof v === 'string' && /^[a-z\d._-]{1,24}$/.test(v) ? v : '-', time = v => /^\d{4}-\d\d-\d\d(T\d\d:\d\d)?$/.test(v) ? v : '-', times = Array.isArray(body.times) ? body.times.slice(0, 60).map(time) : [];
  if (body.orders) { console.error(`${new Date().toISOString()} orders ${word(body.orders)}, script ${word(body.script)}: ${body.error ? word(body.error) : 'read'}, ${Number(body.pages) || 0} pages in ${Number(body.seconds) || 0} s`); return response.end(); }
  if (Array.isArray(body.line)) { console.error(`${new Date().toISOString()} line ${body.line.slice(0, 6).map(word).join(' > ')}${body.turn === true ? ', by itself' : ''}, script ${word(body.script)}: ${word(body.stage)}, due ${body.from ? time(body.from) + ' to ' : ''}${time(body.to)}, ${Number(body.scans) || 0} scans`); return response.end(); }
  // Whose clock the newest scan stands in: as the page wrote it, the zone the page names, the shop's own, and the one it was read in.
  const zone = v => typeof v === 'string' && /^[A-Za-z_]{2,30}(\/[A-Za-z_-]{2,30}){0,2}$/.test(v) ? v : '-', c = body.clocks, clocks = c && typeof c === 'object' ? `; clock ${/^[\d:.]{3,5}\s?([ap]\.? ?m\.?)?$/i.test(c.wall) ? c.wall : '-'}, the page names ${zone(c.named)}, the shop's is ${zone(c.shop)}, read as ${zone(c.read)}` : '';
  const said = body.error ? word(body.error) : `${word(body.stage)}, due ${body.from ? time(body.from) + ' to ' : ''}${time(body.to)}, ${times.length} scans: ${times.join(' ')}`;
  console.error(`${new Date().toISOString()} own page ${word(body.company)}, script ${word(body.script)}${body.hand === true ? ', opened by hand' : body.closed === undefined ? '' : body.closed === true ? ', tab closed' : ', tab still open'}: ${said}${clocks}`);
  response.end();
}
