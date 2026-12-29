import { AsyncLocalStorage } from 'node:async_hooks';
import {
  CARRIER_CATALOG, carrierInfo, carrierRequirements, checksumRejections, createTracker, detectCarrierMatch, failureKind,
  normalizeTrackingNumber, parcelTrackingLinks, parseTrackingInput,
  resolveShopTrackingLink, resultStage, shopTrackingLinks, universalPlan, validTrackingNumber,
} from './dist/engine.mjs';
import { COURIERS, isKey, official } from './ship24.mjs';

const PROVIDERS = ['Ship24', 'Ordertracker', 'Track718', 'UPU'];
/** Lookups at the same time: at one company, and at one of the four trackers above. */
const PER_CARRIER = 4, UNSURE = 32, PER_PROVIDER = Number(process.env.PER_PROVIDER) || 3;
/** The whole of one answer, below the 60 s many hosts give a request. */
const LIMIT_MS = 55_000;
/** An answer is this old before it is asked again: what AliExpress and USPS want at least, and what lets a host's free server sleep in between. */
const FRESH_MINUTES = 30;

// <signs> The same lines stand in track.mjs and shops.user.js; a test holds them equal.
const SIGN = {
  field: /"(?:\w*signature_?required|is_?signature|requires_?signature|\w*signature_?(?:needed|requested))\\*"\s*:\s*\\*"?(?:true|1|y|yes|required)\b/i,
  service: /"\w*(?:service|product|shipping|feature)\w*\\*"\s*:\s*\[?\s*\\*"[^"]*?\b(?:signed for|special delivery|(?:international|tracked (?:and|&)) signed|(?:with|24|48) signature|signature (?:confirmation|on delivery))\b/i,
  words: new RegExp([
    String.raw`\bsignature (?:(?:is|will be|on delivery|on receipt) )*(?:required|needed|requested|necessary)\b`, String.raw`\b(?:requires?|needs?) (?:(?:an?|the|your|adult|direct|indirect|recipient['’]?s?) )*signature\b`,
    String.raw`\b(?:be signed|needs? signing|requires? signing) for\b(?! by)`, String.raw`\b(?:must|needs? to|ha(?:s|ve) to|required to|(?:someone|somebody|there|home|adult|present) to) sign for\b`,
    String.raw`\bsignature (?:est |sera )?(?:requise|obligatoire|n[ée]cessaire|demand[ée]e)`, String.raw`\b(?:sera (?:livr[ée]e?|remise?)|livraison|remise) (?:avec|contre) signature\b`,
    String.raw`\bunterschrift (?:(?:ist|wird|bei|der|zustellung|lieferung) )*(?:erforderlich|n[öo]tig|notwendig|ben[öo]tigt)`, String.raw`\b(?:requiere|necesita|richiede) (?:la |una )?firma\b`, String.raw`\bfirma (?:es |è )?(?:requerida|obligatoria|necesaria|richiesta|obbligatoria|necessaria)\b`,
    String.raw`\bhandtekening (?:is )?(?:vereist|nodig|verplicht)\b`, String.raw`\bassinatura (?:é )?(?:obrigat[óo]ria|necess[áa]ria)`,
  ].map(w => `(?:${w})`).join('|'), 'giu'),
  not: /(?:\b(?:if|unless|when|whenever|whether|where|may|might|si|falls|wenn|als)\b[^.!?"]{0,40}|(?:\b(?:no|not|without|never|cannot|sans|pas|ohne|keine|sin|senza|zonder|geen|sem)\b|n['’]t\b)(?: [\p{L}'’-]+){0,2}) ?$/iu,
};
/** Whether an answer says that somebody has to sign for the parcel: by a field set for it, by the kind of service, by a sentence. Said after the delivery ("signed for by"), under an "if" or with a "not" it is no such word. */
export function signs(raw) {
  if (!raw || !/sign|unterschr|firma|handteken|assinatura|special delivery/i.test(raw)) return false;
  if (SIGN.field.test(raw) || SIGN.service.test(raw)) return true;
  const said = raw.replace(/<!--[^]*?-->|<(script|style|noscript|template)\b[^]*?<\/\1\s*>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/\\u([0-9a-f]{4})/gi, (all, code) => String.fromCharCode(parseInt(code, 16))).replace(/&nbsp;|\\[nrt]|\s+/g, ' ').replace(/ {2,}/g, ' ');
  return [...said.matchAll(SIGN.words)].some(m => !SIGN.not.test(said.slice(Math.max(0, m.index - 60), m.index)) && !/^ ?(?:\?|[":=]+ ?"?(?:no|none|false|n|0)\b)/i.test(said.slice(m.index + m[0].length, m.index + m[0].length + 12)));
}
// </signs>
/** Every raw answer is heard for a word on a signature, which the engine leaves out, by the question it was asked for. */
const hearing = new AsyncLocalStorage();
async function heard(url, init) {
  const response = await fetch(url, init), ear = hearing.getStore();
  if (ear && response.ok && !/^(?:image|audio|video|font)\//.test(response.headers.get('content-type') ?? '') && !(response.headers.get('content-length') > 3e6)) ear.reads.push(response.clone().text().then(raw => { ear.sign ||= signs(raw); }).catch(() => {}));
  return response;
}
/** What `work` gives, with `sign` when an answer on the way to it asks for a signature. */
async function listen(work) {
  const ear = { reads: [] }, came = await hearing.run(ear, work);
  await Promise.race([Promise.all(ear.reads), new Promise(go => setTimeout(go, 500).unref())]);
  return ear.sign ? { ...came, sign: true } : came;
}

const options = { env: process.env, fetcher: heard };
const listening = tracker => ({ track: (...a) => listen(() => tracker.track(...a)), recognize: (...a) => tracker.recognize(...a) });
const direct = listening(createTracker({ ...options, providers: [] }));
/** Each keeps what the engine leaves out of the last raw answers: from Ship24 the company behind each scan, from Ordertracker the days it reckons for the delivery. */
const pool = Array.from({ length: PER_PROVIDER }, () => {
  const raw = {}, fetcher = async (url, init) => {
    const response = await heard(url, init);
    const at = String(url?.url ?? url), read = pick => response.clone().json().then(pick).catch(() => null);
    if (response.ok && /^https:\/\/api\.ship24\.com\//.test(at)) raw.Ship24 = await read(r => (r.data ?? r).events);
    if (response.ok && /^https:\/\/api\.ordertracker\.com\//.test(at)) raw.Ordertracker = await read(r => r.forecast);
    return response;
  };
  return { ...listening(createTracker({ ...options, fetcher, providers: PROVIDERS })), raw };
});

const known = id => id && id !== 'unknown' && Object.hasOwn(CARRIER_CATALOG, id);
const company = id => ({ id, name: carrierInfo(id).name });
const companies = ids => [...new Set(ids)].filter(known).map(company);

// ---- find: from anything pasted to a list ----

const URLS = /https?:\/\/[^\s<>"']+/gi;
const letters = text => text.replace(/[^\p{L}\p{N}]/gu, '');
/** A word that can be a parcel's number: 8 to 40 letters and digits, at least 4 of them digits. */
const numberLike = word => /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(word) && /^.{8,40}$/.test(letters(word)) && (word.match(/\d/g) ?? []).length >= 4;

function entry(raw, match = detectCarrierMatch(raw)) {
  // NACEX, Planzer and Japan Post mean the signs inside their numbers.
  const number = /[/.-]/.test(raw) ? raw.replace(/\s/g, '').toUpperCase() : normalizeTrackingNumber(raw);
  const item = { number, carrier: match.confidence === 'high' && known(match.carrier) ? company(match.carrier) : null, choices: [] };
  if (match.trackingUrl) item.link = match.trackingUrl;
  if (!item.carrier) {
    item.choices = companies(match.candidates);
    const failed = item.choices.length ? [] : companies(checksumRejections(raw).map(r => r.carrier));
    if (failed.length) item.mistyped = failed.slice(0, 3).map(c => c.name);
  }
  return item;
}

/** One line without links: one number, several, or prose with numbers in it. */
function readLine(line) {
  const found = [];
  for (const part of line.split(/[,;|\t]+/).map(p => p.trim()).filter(Boolean)) {
    const words = part.split(/\s+/).map(w => w.replace(/^[('"#:]+|[)'".:!?]+$/g, '')).filter(Boolean);
    const whole = validTrackingNumber(part) ? detectCarrierMatch(part) : null;
    if (whole?.confidence === 'high') found.push(entry(part, whole));
    else if (words.length && words.every(numberLike)) found.push(...words.map(w => entry(w)));
    else if (whole?.candidates.length || (whole && !/\p{L}{3}/u.test(part) && numberLike(letters(part)))) found.push(entry(part, whole));
    else return null;
  }
  return found;
}

/** Prose: the engine reads one number out of a text, so each one found is taken out and the rest read again. */
function readProse(text) {
  const found = [];
  let rest = text;
  while (found.length < 50) {
    const match = parseTrackingInput(rest.slice(0, 16_384));
    const at = match.trackingNumber ? rest.indexOf(match.trackingNumber) : -1;
    // The first is what the engine reads from such a text; a further one counts only when its own shape names a company.
    if (at < 0 || (found.length && match.confidence !== 'high')) break;
    found.push(entry(match.trackingNumber, match));
    rest = rest.replaceAll(match.trackingNumber, ' ');
  }
  return found;
}

/** Anything pasted, as [{ number, link, carrier, choices, mistyped }]. A shop's link has no number yet; ask() opens it. */
export function find(input) {
  const text = String(input ?? '').slice(0, 200_000);
  const found = [];
  const shops = shopTrackingLinks(text);
  for (const url of new Set(text.replaceAll('&amp;', '&').match(URLS) ?? [])) {
    if (shops.some(s => s.url === url)) continue;
    const match = parseTrackingInput(url);
    // Mondial Relay shows a parcel only with the shop's brand, which its link holds.
    const brand = match.carrier === 'mondial-relay' && /[?&]codeMarque=(\w{1,8})(?=&|$)/i.exec(url)?.[1];
    if (match.trackingNumber && match.source === 'link') found.push({ ...entry(match.trackingNumber, match), ...(brand ? { brand } : {}) });
  }
  for (const { url } of shops) found.push({ number: null, link: url, carrier: null, choices: [] });

  const prose = [];
  for (const line of text.replace(URLS, ' ').replace(/<[^>]*>/g, ' ').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const items = readLine(line.trim());
    if (items) found.push(...items);
    else prose.push(line);
  }
  // A list with names beside its numbers is read line by line, an email as a whole.
  const single = prose.map(line => readProse(line));
  if (single.some(items => items.length)) found.push(...single.flat());
  else if (prose.length) found.push(...readProse(prose.join('\n')));

  const seen = new Set();
  return found.filter(item => {
    const key = item.number ?? item.link;
    return !seen.has(key) && seen.add(key);
  });
}

/** Companies whose name fits what was typed, the closest first. */
export function named(typed) {
  const want = letters(String(typed ?? '')).toLowerCase();
  if (!want) return [];
  const fits = [];
  for (const [id, c] of Object.entries(CARRIER_CATALOG)) {
    if (!c.selectable) continue;
    const at = Math.min(...[c.displayName, ...(c.aliases ?? [])].map((name, i) => {
      const n = letters(name).toLowerCase();
      return (n === want ? 0 : n.startsWith(want) ? 2 : n.includes(want) ? 4 : 9) + (i ? 1 : 0) + n.length / 100;
    }));
    if (at < 9) fits.push([at, id]);
  }
  return companies(fits.sort((a, b) => a[0] - b[0]).slice(0, 8).map(f => f[1]));
}
const house = id => carrierInfo(id).name.split(/[\s/]/)[0].toLowerCase();
/** The company that brings a shop's parcel, with its page: the one of that name, or the one whose number it is. `sure`: the name or the number tells it beyond doubt. */
export function bringer(name, number) {
  const its = normalizeTrackingNumber(String(number)), read = detectCarrierMatch(its), full = letters(String(name)).toLowerCase(), fits = named(name).map(c => c.id).filter(id => [CARRIER_CATALOG[id].displayName, ...(CARRIER_CATALOG[id].aliases ?? [])].some(n => letters(n).toLowerCase().startsWith(full)));
  const by = read.confidence === 'high' ? read.carrier : undefined, one = titled(name);
  // A name that several companies of a house share, as "DHL": the number tells which of them.
  const kin = one && house(one) === full ? [by, read.preferred?.[0]].find(id => id && known(id) && house(id) === full) : undefined, called = kin ?? one ?? fits.find(id => id === by) ?? fits.find(id => read.candidates.includes(id));
  // A number that only one house gives, as Evri's with its check digit, tells the company, too.
  const only = new Set(read.candidates.map(house)).size === 1 ? read.preferred?.[0] ?? read.candidates[0] : undefined, id = called ?? by ?? only ?? fits[0];
  return known(id) ? { ...company(id), url: pageOf(id, its), sure: id !== fits[0] || id === called } : undefined;
}

// ---- ask: from one number to a small answer ----

const queues = new Map();
/** Runs `work` when one of `places` under `key` is free. */
async function inTurn(key, places, signal, work) {
  const q = queues.get(key) ?? queues.set(key, { busy: 0, waiting: [] }).get(key);
  if (q.busy >= places) await new Promise((go, no) => {
    q.waiting.push(go);
    signal.addEventListener('abort', () => { const i = q.waiting.indexOf(go); if (i >= 0) { q.waiting.splice(i, 1); no(signal.reason); } }, { once: true });
  });
  else q.busy++;
  try { return await work(); } finally { const next = q.waiting.shift(); next ? next() : q.busy--; }
}

const clip = (value, most) => Array.isArray(value) ? clip(value[0]?.replaceAll('-', ' '), most) : typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : '';
/** A scan's sentence without the web addresses in it, and without what only led to them. */
const plain = text => clip(clip(text, 1000).replace(/\s*\([^()]*https?:\/\/[^()]*\)/g, '').replace(/(?<=[.!?])\s+[^.!?]*https?:\/\/\S+/g, '').replace(/https?:\/\/\S+/g, '').replace(/\s*Please find more information here\.?/gi, ''), 300);
const when = e => e.instant ?? e.time ?? e.local_time ?? '';
const clock = time => Date.parse(/^\d{4}-\d\d-\d\dT[\d:.]+$/.test(time) ? time + 'Z' : time) || 0;

/** `told`: [result, company] of each company that answered. */
function scansOf(told) {
  const seen = new Set();
  return told.flatMap(([r, id]) => r.events.map(e => [e, known(id) ? carrierInfo(id).name : undefined])).map(([e, by], i) => ({ e, by, i, at: clock(when(e)) }))
    .sort((a, b) => b.at - a.at || (b.e.tie_order ?? 0) - (a.e.tie_order ?? 0) || a.i - b.i)
    .map(({ e, by, at }) => ({ time: when(e), place: clip(e.location, 80), text: plain(e.description), stage: e.stage, ...(by && { by }), key: `${Math.floor(at / 60_000)} ${plain(e.description).toLowerCase()}` }))
    .filter(s => (s.text || s.time) && !seen.has(s.key) && seen.add(s.key))
    .slice(0, 150).map(({ key, ...scan }) => scan);
}

/** What the recipient has to do, in words. Only the newest state counts: a duty paid last week is no task. */
function taskOf(result, stage) {
  if (stage === 'delivered') return '';
  const newest = result.events.slice(0, 3), charges = result.import_charges, tasks = [];
  const action = newest.find(e => e.recipient_action)?.recipient_action;
  const sum = charges && !charges.paid ? (charges.customs ?? 0) + (charges.carrier_fee_online ?? charges.carrier_fee ?? 0) : 0;
  if (sum > 0) tasks.push(`Pay ${sum.toFixed(2)} ${clip(charges.currency, 3)} import charges`);
  else if (action === 'duties') tasks.push('Pay the import charges');
  if (action === 'tax_id') tasks.push('Give the company a tax number');
  if (action === 'documents') tasks.push('Send the customs documents');
  if (newest[0]?.address_problem) tasks.push('Correct the address');
  if (newest[0]?.appointment_needed) tasks.push('Book a delivery day');
  if (stage === 'ready_for_pickup' && (result.pickup_point || result.pickup_code)) tasks.push(['Collect it', result.pickup_point && `at ${clip(result.pickup_point, 120)}`, result.pickup_code && `with code ${clip(result.pickup_code, 20)}`].filter(Boolean).join(' '));
  return tasks.join('. ');
}

function pageOf(carrier, number, link) {
  const links = parcelTrackingLinks({ carrier, trackingNumber: number, trackingUrl: link || undefined }, 'en');
  const url = (links.find(l => l.active) ?? links[0])?.url;
  return /^https?:\/\//.test(url ?? '') ? url : undefined;
}

/** Every company of the journey with its own page on the parcel, by the one of its numbers that is the company's. */
const paged = (answer, number) => {
  const gives = (c, n) => detectCarrierMatch(n).candidates.includes(c.id);
  return { ...answer, carriers: answer.carriers.map(c => { const own = !gives(c, number) && answer.also?.find(n => gives(c, n)); return { ...c, url: own ? pageOf(c.id, own) : c.url ?? pageOf(c.id, number) }; }) };
};

/** Of several answers' days the first one's; where another gives the hours of that same day, those. */
const narrowest = (first, all) => /^\d{4}-\d\d-\d\d$/.test(first?.due) ? all.find(a => a.due.length > 10 && a.due.startsWith(first.due)) ?? first : first;
/** The day of delivery the first of them names, with the day or hour it opens and who says so. */
function dueOf(stage, ...says) {
  const all = stage === 'delivered' ? [] : says.filter(([r]) => r?.expected_delivery).map(dayOf);
  return narrowest(all[0], all) ?? { due: '' };
}
function dayOf([r, by]) {
  const hours = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d)[–-](\d\d:\d\d)$/.exec(r.expected_delivery); if (hours) return { due: `${hours[1]}T${hours[3]}`, dueFrom: `${hours[1]}T${hours[2]}`, dueBy: by };
  // Midnight and a minute before it are a day, not an hour.
  const day = t => clip(t, 40).replace(/T(?:00:00|23:59)(?::\d\d)?(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)?$/, ''), due = day(r.expected_delivery).replace(/^(\S{10}) (?=\d\d:\d\d$)/, '$1T'), from = day(r.expected_delivery_from);
  return { due, ...(from && from !== due ? { dueFrom: from } : {}), dueBy: by };
}

/** The answer when a history came. */
export function shape(number, response, link) {
  const { carrier, result, handoff } = response;
  const second = handoff?.confirmed && handoff.result && handoff.result !== result ? handoff.result : null;
  const results = second ? [result, second] : [result];
  const scans = scansOf(second ? [[result, carrier], [second, handoff.carrier]] : [[result, carrier]]);
  const newest = second && clock(when(second.events[0] ?? {})) >= clock(when(result.events[0] ?? {})) ? second : result;
  const stages = results.map(r => resultStage(r));
  const stage = stages.includes('delivered') ? 'delivered' : resultStage(newest) ?? scans[0]?.stage ?? 'in_transit';
  const partner = handoff?.confirmed ? handoff.carrier : newest.delivery_carrier;
  const refresh = CARRIER_CATALOG[carrier]?.tracking.refresh;
  const also = [handoff?.confirmed && handoff.number, ...results.flatMap(r => [r.delivery_tracking_number, r.canonical_tracking_number, r.international_tracking_number])]
    .filter(n => typeof n === 'string').map(normalizeTrackingNumber).filter(n => n !== normalizeTrackingNumber(number));
  const answer = {
    carriers: companies([carrier, partner]), stage, scans, also: [...new Set(also)],
    ...dueOf(stage, [newest, newest === second ? partner : carrier], [result, carrier]),
    todo: taskOf(newest, stage), url: pageOf(carrier, number, link), ...(response.sign ? { sign: true } : {}),
    again: Math.max(FRESH_MINUTES, (stage === 'out_for_delivery' ? refresh?.outForDeliveryMinutes : undefined) ?? refresh?.minMinutes ?? 0),
  };
  if (partner && partner !== carrier && known(partner)) answer.url2 = pageOf(partner, handoff?.number ?? newest.delivery_tracking_number ?? number);
  if (!scans.length && result.last_status_text) answer.scans = [{ time: result.last_update ?? '', place: '', text: clip(result.last_status_text, 300), stage }];
  return answer;
}

/** Answers before this named the company asked, not the one that reported: the page's old ones are asked anew. */
const SAYS_WHO = 3;
const web = url => typeof url === 'string' && /^https?:\/\/\S{1,500}$/.test(url) ? url : undefined;
/** What the page knows already, as it was given to it: only the parts join() reads. */
function toldBefore(have) {
  const scans = (have?.v === SAYS_WHO && Array.isArray(have.scans) ? have.scans : []).slice(0, 60).filter(s => s && typeof s === 'object')
    .map(s => ({ time: clip(s.time, 40), place: clip(s.place, 80), text: plain(s.text), stage: clip(s.stage, 40) || undefined, ...(s.by ? { by: clip(s.by, 60) } : {}), ...(s.g ? { g: 1 } : {}) }));
  return scans.length ? { carriers: companies((have.carriers ?? []).map(c => c?.id)).map(c => ({ ...c, url: web(have.carriers.find(h => h?.id === c.id).url) })), stage: clip(have.stage, 40), scans, also: (have.also ?? []).slice(0, 5).map(n => clip(n, 40)), due: clip(have.due, 40), ...(have.dueFrom ? { dueFrom: clip(have.dueFrom, 40) } : {}), ...(have.dueBy ? { dueBy: clip(have.dueBy, 60) } : {}), ...(have.dueEst ? { dueEst: true } : {}), ...(have.dueTold ? { dueTold: true } : {}), todo: clip(have.todo, 300), url: web(have.url), url2: web(have.url2), again: FRESH_MINUTES, ...(have.notAli ? { notAli: true } : {}), ...(have.sign === true ? { sign: true } : {}) } : null;
}
const DAY = 86_400_000;
/**
 * Several companies' answers about one parcel as one: the scans by time, the state of the newest. The surest answer
 * stands first; `refused` are companies that were asked and turned the question away.
 */
export function join(answers, refused = []) {
  const all = answers.filter(Boolean), [first] = all, kept = [];
  if (!first) return first;
  for (const a of all) {
    const times = a.scans.map(s => clock(s.time)).filter(Boolean), had = kept.map(k => k.at).filter(Boolean);
    // A number used twice names another company's old parcel, too: the same parcel's scans lie close together.
    if (had.length && times.length && (Math.min(...times) > Math.max(...had) + 45 * DAY || Math.max(...times) < Math.min(...had) - 45 * DAY)) { a.other = true; continue; }
    const from = kept.length;
    for (const scan of a.scans) {
      const at = clock(scan.time), words = scan.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 30);
      // The same scan told twice: in the same words, however the teller reads its clock, or by a general tracker at the same minute or, its clock read in another zone, an hour beside it.
      const twice = kept.slice(0, from).some(k => { const apart = Math.abs(k.at - at); return (k.words === words && apart <= 14 * 3_600_000) || ((scan.g || k.scan.g) && (apart < 90_000 || Math.abs(apart - 3_600_000) < 90_000)); });
      if (!twice) kept.push({ scan, at, words });
    }
  }
  const told = all.filter(a => !a.other), last = a => Math.max(0, ...a.scans.map(s => clock(s.time)));
  const newest = told.reduce((x, a) => last(a) > last(x) ? a : x);
  // The companies in the order of the journey, each with its page.
  const pages = new Map(), since = new Map();
  for (const a of told) a.carriers.forEach((c, i) => {
    if (!pages.get(c.id)) pages.set(c.id, c.url ?? (i ? i === 1 ? a.url2 : undefined : a.url));
    // Where one answer holds the scans of several, each company stands by its own first one.
    const own = a.scans.filter(s => s.by === c.name);
    since.set(c.id, Math.min(since.get(c.id) ?? Infinity, i + Math.min(...(own.length ? own : a.scans).map(s => clock(s.time) || Infinity))));
  });
  const scans = kept.sort((x, y) => y.at - x.at).slice(0, 150).map(k => k.scan), heard = new Set(scans.map(s => s.by));
  for (const id of refused) if (known(id) && !pages.has(id)) { pages.set(id, undefined); since.set(id, Infinity); }
  const carriers = companies([...pages.keys()].sort((x, y) => since.get(x) - since.get(y) || 0)).map(c => ({ ...c, url: pages.get(c.id) }));
  // A company that carries the parcel and has not answered may know better than what another last wrote: what the
  // recipient had to do then is not asked of anybody.
  const silent = heard.size && !heard.has(undefined) ? carriers.filter(c => !heard.has(c.name)).map(c => c.name) : [], done = told.some(a => a.stage === 'delivered');
  const waits = !done && silent.length > 0, stage = done ? 'delivered' : waits && newest.stage === 'ready_for_pickup' ? 'in_transit' : newest.stage;
  // The day the delivering company names counts before another's, a company's before a general tracker's. Only the
  // delivering company's own single day is a date set; anything else is an estimate.
  const dated = told.filter(a => a.due), deliverer = carriers.at(-1)?.id, says = narrowest(dated.find(a => a.dueBy === deliverer && !a.dueTold) ?? dated.find(a => !a.dueTold) ?? dated[0], dated);
  const due = says ? { due: says.due, dueFrom: says.dueFrom, dueBy: says.dueBy, dueTold: says.dueTold, dueEst: says.dueEst || says.dueTold || says.dueBy !== deliverer || undefined } : { due: '' };
  return {
    ...first, dueFrom: undefined, dueBy: undefined, dueEst: undefined, sign: told.some(a => a.sign) || undefined, ...(all.some(a => a.notAli) ? { notAli: true } : {}), carriers, scans, silent: waits ? silent : undefined, also: [...new Set(told.flatMap(a => a.also))],
    stage, ...(done ? { due: '' } : due), todo: waits ? '' : newest.todo,
    url: pages.get(carriers[0]?.id) ?? first.url, url2: pages.get(carriers[1]?.id),
  };
}

const WHY = {
  not_found: 'unknown', indeterminate: 'new', invalid_input: 'mistyped', budget: 'slow',
  challenge: 'refused', rate_limited: 'refused', schema: 'refused', maintenance: 'offline', transport: 'offline',
};

/** The answer when none came: what is missing, or why. */
function without(number, carrier, error, link) {
  // Some companies name the field in words: "the delivery postcode".
  const asked = error.field ?? error.hint?.field, field = [[/post|zip/i, 'postcode'], [/phone/i, 'phoneDigits'], [/house/i, 'houseNumber']].find(([word]) => word.test(asked))?.[1] ?? asked;
  const at = [carrier, error.attempts?.[0]?.source, error.hint?.carrier, error.carrier].find(known);
  const answer = { carriers: companies([at]), url: at && pageOf(at, number, link), again: FRESH_MINUTES };
  if (field) {
    const rule = at && carrierRequirements(at, number).find(r => r.field === field);
    return { ...answer, need: field, label: rule?.label ?? 'Delivery postcode', help: (rule?.help ?? '').replace(/\bparcel/g, 'package').replace(/\bParcel/g, 'Package') };
  }
  if (at && CARRIER_CATALOG[at].tracking.mode === 'link-only') return { ...answer, why: 'link', again: 60 };
  const kind = error.hint?.kind ?? failureKind(error);
  const pause = CARRIER_CATALOG[at]?.tracking.refresh?.afterFailureMinutes ?? 0;
  return { ...answer, why: error.why ?? (error.name === 'TimeoutError' ? 'slow' : !at && ['transport', 'indeterminate'].includes(kind) ? 'unknown' : WHY[kind] ?? 'offline'), again: Math.max(FRESH_MINUTES, pause, (error.hint?.retryAfterMs ?? 0) / 60_000) };
}

/** What only the user's own browser got, by the address the engine would have asked: DHL's page starts with its settings, then searches. */
const SAID = { dhl: (path, said) => path === '/int-verfolgen/data/config' ? { verfolgenCsrfToken: 'none', initialWG: 0 } : path === '/int-verfolgen/data/search' ? said : undefined };
/** A company's answer out of the user's browser, read as if the engine had asked for it. Nothing leaves this computer: another question of the engine's fails. */
export async function readSaid({ company: carrier, number, said } = {}) {
  if (!Object.hasOwn(SAID, carrier) || !said || typeof said !== 'object' || !validTrackingNumber(number)) return { why: 'unread' };
  const fetcher = async url => { const at = new URL(String(url?.url ?? url)), what = SAID[carrier](at.pathname, said); if (!what) throw new TypeError('not asked'); return Response.json(what); };
  try { return shape(number, { ...await createTracker({ ...options, fetcher, providers: [] }).track({ number, carrier }), sign: signs(JSON.stringify(said)) }); } catch (error) { return without(number, carrier, error); }
}

/** The company that names the day, or gives its scans, only to who has the delivery postcode, where that is missing in the answer. */
export function opens(answer, number, postcode) {
  if (postcode || !answer.carriers || answer.stage === 'delivered') return;
  return answer.carriers.find(c => (!answer.due || answer.silent?.includes(c.name)) && carrierRequirements(c.id, number).some(r => r.field === 'postcode'))?.name;
}

async function openShop(link, signal) {
  const opened = await resolveShopTrackingLink(link, { signal, timeoutMs: 20_000 });
  if (opened.status === 'resolved' && opened.parcels.length) return {
    parcels: opened.parcels.map(p => ({ ...entry(p.trackingNumber), carrier: known(p.carrier) ? company(p.carrier) : null, ...(p.trackingUrl ? { link: p.trackingUrl } : {}) })),
  };
  const why = { no_tracking_yet: 'new', not_found: 'unknown', refused: 'refused', rate_limited: 'refused', unavailable: 'offline', unsupported: 'unread' };
  return { carriers: [], why: why[opened.reason] ?? 'unread', url: link, shop: true, again: 60 };
}

/**
 * One parcel's answer. The first round asks the company itself. An answer with `more` is not the last word, whether it
 * is a history or a refusal: the same call with `more: true` asks everyone else who may know the parcel. `have` is the
 * answer the page shows; what comes is joined to it.
 */
export async function ask({ number, carrier, postcode, phone, house, link, more, have } = {}, signal, key) {
  const limit = AbortSignal.any([AbortSignal.timeout(LIMIT_MS), ...(signal ? [signal] : [])]), before = toldBefore(have);
  if (!number && link) return await openShop(String(link), limit).catch(() => ({ carriers: [], why: 'offline', url: link, shop: true, again: FRESH_MINUTES }));
  if (typeof number !== 'string' || !validTrackingNumber(number)) return { carriers: [], why: 'mistyped', again: 1e6 };
  if (!known(carrier)) carrier = undefined;
  const input = {
    number, carrier, language: 'en', ...(postcode ? { postcode: String(postcode) } : {}), ...(link ? { trackingUrl: String(link) } : {}),
    ...(phone ? { phoneDigits: String(phone) } : {}), ...(house ? { houseNumber: String(house) } : {}),
  };
  const read = detectCarrierMatch(number), sure = carrier ?? (read.confidence === 'high' ? read.carrier : undefined);
  const likely = sure ?? (read.candidates.length === 1 ? read.candidates[0] : 'unknown');
  const turnsAway = Object.hasOwn(COURIERS, likely);
  const told = answer => ({ ...paged(answer, number), v: SAYS_WHO, opens: opens(answer, number, postcode), ...(more || answer.stage === 'delivered' ? {} : { more: true }) });
  // The number itself names a company, too: a parcel looked up at Royal Mail can be DHL's.
  const first = [...new Set([sure, ...(read.confidence === 'high' ? [read.carrier] : [])])].filter(known);
  try {
    if (more) return told(join([before, ...await everyoneElse(input, read, first, before, have, limit)], before ? [] : first));
    if (!sure) {
      const response = await inTurn('unknown', UNSURE, limit, () => whoever(input, read.candidates, limit));
      return response.choices ? { carriers: [], need: 'carrier', choices: companies(response.choices), again: FRESH_MINUTES } : told(join([shape(number, response, link), before]));
    }
    // Amazon's own network has no public page, but a parcel it carries for another shop has: same number, other tracker.
    const answers = await Promise.allSettled(first.map(id => inTurn(id, PER_CARRIER, limit, () => direct.track({ ...input, carrier: id === 'amazon-logistics' ? 'amazon-shipping' : id }, { signal: limit, budgetMs: 45_000 }))));
    const came = answers.filter(a => a.status === 'fulfilled').map(a => shape(number, a.value, link));
    if (!came.length) throw answers[0].reason;
    return told(join([...came, before], first.filter((id, i) => answers[i].status === 'rejected' && failureKind(answers[i].reason) !== 'not_found')));
  } catch (error) {
    const answer = without(number, likely, error, link);
    if (!more && answer.why !== 'link') answer.more = true;
    // The key is the last way: used, or asked for, only when nobody else had the parcel either.
    if (!more || !turnsAway || !answer.why) return answer;
    if (!isKey(key) || likely === 'mondial-relay' && !postcode) return { ...answer, key: true };
    // The log gets the company and one word, never the key or the number.
    const note = word => console.error(`${new Date().toISOString()} ship24 ${likely} ${word}`), last = AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]);
    try {
      const { raw, ...came } = await inTurn('ship24', PER_CARRIER, last, () => listen(() => official({ number: normalizeTrackingNumber(number), carrier: likely, postcode, key }, last, undefined, heard))), found = reported(shape(number, came, link), 'Ship24', number, raw);
      for (const s of found.scans) s.g = 1;
      note('history'); return told(join([before, found]));
    } catch (error) { note(error.why ?? 'slow'); return { ...answer, why: error.why ?? 'slow' }; }
  }
}

/** Who else may know the parcel: a sister company abroad, which goes on with the same number, and AliExpress's carrier, which knows each parcel it sent by the last company's number. */
function others(read, asked, have) {
  const houses = new Set(asked.map(house));
  return [...new Set([...read.candidates.filter(id => houses.has(house(id))), ...(have?.notAli ? [] : ['aliexpress'])])]
    .filter(id => known(id) && !asked.includes(id) && CARRIER_CATALOG[id].tracking.mode === 'automatic').slice(0, 10);
}
const titled = name => { const want = letters(name ?? '').toLowerCase(); return want && Object.keys(CARRIER_CATALOG).find(id => [CARRIER_CATALOG[id].displayName, ...(CARRIER_CATALOG[id].aliases ?? [])].some(n => letters(n).toLowerCase() === want)); };
/** The company behind a name, or behind Ship24's two codes for it: "dhl-group" and the like is the house of its first word. */
const called = name => !Array.isArray(name) ? titled(name) : titled(name[0]) || titled(name[0]?.split('-')[0]) || Object.keys(COURIERS).find(id => COURIERS[id] === name[1]);
/** A general tracker asked about one company passes on what another reported: each scan gets the name of its own. */
function reported(answer, source, number, raw) {
  if (source === 'Ordertracker' && !answer.due && answer.stage !== 'delivered') {
    const [from, to] = [raw?.estimatedDeliveryDateMin, raw?.estimatedDeliveryDateMax].map(t => /^\d{4}-\d\d-\d\d/.exec(t ?? '')?.[0]);
    if (to && Date.parse(to) + DAY > Date.now()) Object.assign(answer, { due: to, ...(from && from < to ? { dueFrom: from } : {}) });
  }
  if (source === 'UPU') for (const s of answer.scans) s.by = 'Postal union (UPU)';
  if (source !== 'Ship24') return answer;
  const told = (Array.isArray(raw) ? raw : []).map(e => ({ text: plain(e?.status).toLowerCase(), at: clock(e?.timestamp ?? ''), name: e?.courier?.translation?.name })), ids = new Set();
  for (const s of answer.scans) {
    // Two companies can use the same words: the nearer in time wrote it.
    const [e] = told.filter(e => e.text === s.text.toLowerCase()).sort((a, b) => Math.abs(a.at - clock(s.time)) - Math.abs(b.at - clock(s.time))), id = called(e?.name);
    s.by = id ? carrierInfo(id).name : clip(e?.name, 60) || source; if (id) ids.add(id);
  }
  if (ids.size) { const [one, two] = ids; answer.carriers = companies([...ids]); answer.url = pageOf(one, number); if (two) answer.url2 = pageOf(two, number); else delete answer.url2; }
  return answer;
}
/** Asks them all, and the general trackers, at the same time: every answer that came, the companies' own first. */
async function everyoneElse(input, read, first, before, have, signal) {
  const { trackingUrl, phoneDigits, houseNumber, ...plain } = input, { number } = input, own = [], general = [], errors = [];
  const ended = new AbortController(), either = AbortSignal.any([signal, ended.signal]), asked = [...new Set([...first, ...(before?.carriers ?? []).map(c => c.id)])];
  // The general trackers know Amazon's parcels for other shops under its other name.
  if (asked.includes('amazon-logistics')) asked.push('amazon-shipping');
  let notAli = have?.notAli;
  // With a history on the page already, a tracker that takes its 45 seconds is not waited for.
  if (before) setTimeout(() => ended.abort(), 12_000).unref();
  const came = (to, source, tracker) => response => {
    const answer = shape(number, response);
    if (source) { reported(answer, source, number, tracker?.raw[source]); for (const s of answer.scans) s.g = 1; if (answer.due) answer.dueTold = answer.dueEst = true; }
    // One that hangs is not waited for long once another has the parcel.
    to.push(answer); setTimeout(() => ended.abort(), 8_000).unref();
    return answer;
  };
  const sources = new Map();
  for (const id of asked.length ? asked : ['unknown']) for (const s of sourcesFor(id, number)) if (!sources.has(s)) sources.set(s, id);
  const look = (source, carrier) => inTurn(source, PER_PROVIDER, either, async () => {
    const tracker = pool.find(t => !t.busy?.has(source)) ?? pool[0];
    (tracker.busy ??= new Set()).add(source);
    tracker.raw[source] = null;
    try { return came(general, source, tracker)(await tracker.track({ ...plain, carrier, source }, { signal: either, budgetMs: 45_000 })); } finally { tracker.busy.delete(source); }
  }).then(answer => {
    // The company it names can be one that a further tracker knows more of.
    const next = answer.carriers.flatMap(c => sourcesFor(c.id, number).map(s => [s, c.id])).filter(([s]) => !sources.has(s) && sources.set(s));
    return Promise.all(next.map(n => look(...n)));
  }).catch(e => errors.push(e));
  await Promise.race([
    new Promise(go => either.addEventListener('abort', go, { once: true })),
    Promise.all([
      ...others(read, asked, have).map(id => inTurn(id, PER_CARRIER, either, () => direct.track({ ...plain, carrier: id }, { signal: either, budgetMs: 20_000 }))
        .then(came(own), e => { errors.push(e); if (id === 'aliexpress' && failureKind(e) === 'not_found') notAli = true; })),
      ...[...sources].map(([source, carrier]) => look(source, carrier)),
    ]),
  ]);
  ended.abort();
  const all = [...own, ...general];
  // A postcode one of them asks for is worth more than another's "not found"; "not found" more than a fault.
  if (!all.length) throw errors.find(e => e.hint?.field || e.field) ?? errors.find(e => ['not_found', 'indeterminate'].includes(e.hint?.kind)) ?? errors[0] ?? new UnknownNumber();
  if (notAli) all[0].notAli = true;
  return all;
}

/** A number that several companies could have given: the one that knows it, or { choices } when more than one does. */
async function whoever(input, candidates, signal) {
  const { carrier, choices } = await direct.recognize(input.number, { signal });
  if (carrier) return await direct.track({ ...input, carrier }, { signal, budgetMs: 45_000 });
  if (choices.length > 1) return { choices };
  // The engine leaves out a parcel finished long ago, so the history itself is asked for before "unknown" is said.
  const histories = [], asking = [], ended = new AbortController(), either = AbortSignal.any([signal, ended.signal]);
  const possible = candidates.filter(id => CARRIER_CATALOG[id].tracking.mode === 'automatic').slice(0, 12);
  const failed = [];
  await Promise.race([
    // One that hangs is not waited for: 15 s at most, and 2 s more once one of them has the parcel.
    new Promise(go => either.addEventListener('abort', go, { once: true })),
    Promise.all(possible.map(id => direct.track({ ...input, carrier: id }, { signal: either, budgetMs: 15_000 })
      .then(h => { histories.push(h); setTimeout(() => ended.abort(), 2_000).unref(); }, e => { failed.push(e); if (e.field) asking.push([id, e]); }))),
  ]);
  ended.abort();
  if (histories.length > 1) return { choices: histories.map(h => h.carrier) };
  if (histories.length) return histories[0];
  // Of two or three possible companies, one that shows nothing without a postcode may be the one.
  if (asking.length === 1 && possible.length <= 3) throw Object.assign(new Error('input'), { field: asking[0][1].field, carrier: asking[0][0] });
  // "Unknown" takes most of them: with no network, or a slow one, nobody has said it.
  const far = failed.filter(e => ['transport', 'budget', 'maintenance'].includes(e.hint?.kind ?? failureKind(e))), away = possible.length - failed.length + far.length;
  if (away * 2 > possible.length) throw Object.assign(new Error('not reached'), { why: away > far.length || far.some(e => failureKind(e) === 'budget') ? 'slow' : 'offline', carrier: possible.length === 1 ? possible[0] : undefined });
  throw (possible.length === 1 && failed[0]) || new UnknownNumber();
}
class UnknownNumber extends Error { hint = { kind: 'not_found' }; }

const sourcesFor = (carrier, number) => universalPlan({ carriers: [carrier], trackingNumber: number, enablePostalNinja: false, enableTrack123: false })
  .sources.filter(s => PROVIDERS.includes(s));
