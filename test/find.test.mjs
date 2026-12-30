import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ask, bringer, find, join, named, opens, shape, signs } from '../track.mjs';

const UPS = '1Z492AA69409096545', POST = 'RR467197169GB';
const numbers = text => find(text).map(p => p.number);
const AMAZON = 'https://www.amazon.fr/progress-tracker/package/share/?unauthenticated=1&vt=SHARED_PACKAGE_TRACKING&shareToken=e253332d-7088-43ae-8056-02fbbba45691';

test('one number, with or without spaces', () => {
  assert.deepEqual(numbers('1Z 492 AA6 94 0909 6545'), [UPS]);
  assert.equal(find(UPS)[0].carrier.name, 'UPS');
});
test('a list on lines, with commas, with spaces, with names beside, each number once', () => {
  for (const text of [`${UPS}\n${POST}`, `${UPS}, ${POST}`, `${UPS} ${POST}`, `Shoes ${UPS}\nBook\t${POST}`, `${UPS};${POST};${UPS}`]) assert.deepEqual(numbers(text), [UPS, POST], text);
});
test('the 194 made-up numbers of 100 companies, all at once', () => {
  const all = JSON.parse(readFileSync(new URL('numbers.json', import.meta.url))).map(r => r[0]);
  assert.equal(numbers(all.join('\n')).length, all.length);
});
test('links of a company, of Amazon and of a shop', () => {
  assert.deepEqual(numbers(`https://www.royalmail.com/track-your-item#/tracking-results/${POST}`), [POST]);
  assert.equal(find(AMAZON)[0].carrier.id, 'amazon-order'); assert.equal(find(AMAZON)[0].link, AMAZON);
  assert.deepEqual(find('https://a.co/d/abc123'), [{ number: null, link: 'https://a.co/d/abc123', carrier: null, choices: [] }]);
});
test('a shipping email gives its parcel and not its order or telephone number', () => {
  assert.deepEqual(numbers(`Hello,\nyour order 203-1234567-1234567 of 12 December has shipped with Royal Mail.\nTracking number: ${POST}\nQuestions? Call 020 7946 0958. Total £45.99`), [POST]);
  assert.deepEqual(numbers('hello there'), []);
});
test('a wrong check digit is told, two possible companies are named', () => {
  assert.ok(find('RR467197160GB')[0].mistyped.includes('Royal Mail'));
  assert.ok(find('12345678901234')[0].choices.length > 1);
  assert.equal(named('royal mail')[0].id, 'royal-mail'); assert.equal(named('evri')[0].id, 'evri-uk'); assert.deepEqual(named('qqqq'), []);
});
test('an answer: two histories in one line of time, both names, the page of each', () => {
  const at = (instant, description, stage) => ({ instant, time: instant, description, stage, location: 'Town' });
  const answer = shape('LP00123456789012', {
    carrier: 'aliexpress', source: 'aliexpress',
    result: { current_stage: 'in_transit', events: [at('2026-12-20T10:00:00Z', 'Left the country', 'in_transit'), at('2026-12-18T10:00:00Z', 'Accepted', 'accepted')] },
    handoff: { carrier: 'royal-mail', number: POST, confirmed: true, result: { current_stage: 'out_for_delivery', expected_delivery: '2026-12-24', events: [at('2026-12-24T07:00:00Z', 'Out for delivery', 'out_for_delivery'), at('2026-12-20T10:00:00Z', 'Left the country', 'in_transit')] } },
  });
  assert.equal(answer.stage, 'out_for_delivery'); assert.equal(answer.due, '2026-12-24'); assert.deepEqual(answer.also, [POST]);
  assert.deepEqual(answer.scans.map(s => s.text), ['Out for delivery', 'Left the country', 'Accepted']);
  assert.equal(answer.carriers.length, 2); assert.match(answer.url2, /^https:/);
});
test('Royal Mail with a key: the official answer, its real clock, and why there is none', async () => {
  const { createServer } = await import('node:http'), { official, read } = await import('../ship24.mjs');
  // Fields and wording as recorded from Ship24 for a real Royal Mail parcel, August 2026 (github.com/lxfoundry/held).
  const e = (occurrenceDatetime, status, statusMilestone) => ({ status, occurrenceDatetime, datetime: occurrenceDatetime.slice(0, 19) + '.000Z', hasNoTime: false, location: 'Town', courierCode: 'gb-post', statusCode: null, statusMilestone });
  const events = [e('2026-08-30T14:54:27+01:00', 'Delivered', 'delivered'), e('2026-08-30T09:13:31+01:00', 'Out for Delivery', 'out_for_delivery'), e('2026-08-30T03:05:39+01:00', 'Shipment Received in Depot', 'in_transit')];
  const answer = shape(POST, read('royal-mail', { shipment: { statusMilestone: 'delivered' }, events }));
  assert.equal(answer.stage, 'delivered'); assert.equal(answer.carriers[0].name, 'Royal Mail'); assert.equal(answer.scans.length, 3);
  assert.equal(Date.parse(answer.scans[0].time), Date.parse('2026-08-30T13:54:27Z'));
  const asked = [], server = createServer(async (q, r) => { let b = ''; for await (const c of q) b += c; asked.push([q.headers.authorization, b]); const bad = q.headers.authorization.includes('used'); r.writeHead(bad ? 403 : 201); r.end(JSON.stringify(bad ? { errors: [{ code: 'quota_limit_reached' }] } : { data: { trackings: [{ shipment: { statusMilestone: 'pending' }, events: [] }] } })); }).listen(0, '127.0.0.1');
  await new Promise(go => server.once('listening', go)); const at = `http://127.0.0.1:${server.address().port}`;
  await assert.rejects(official({ number: POST, carrier: 'royal-mail', postcode: 'AB1 2CD', key: 'apik_used0000000' }, undefined, at), { why: 'quota' });
  await assert.rejects(official({ number: POST, carrier: 'royal-mail', key: 'apik_good0000000' }, undefined, at), { why: 'new' });
  assert.deepEqual(asked.map(a => a[1]), Array(2).fill(JSON.stringify({ trackingNumber: POST, courierCode: ['gb-post'] }))); server.close();
});
test('one answer of Ship24 holds two companies\' scans: each stands under the name of its writer, and the key is asked last', async () => {
  // As Ship24 answers for a parcel of two companies, asked with a key for the last one; times and numbers made up.
  const e = (sourceCode, courierCode, occurrenceDatetime, status, statusMilestone = 'in_transit') => ({ status, occurrenceDatetime, datetime: occurrenceDatetime.slice(0, 19) + '.000Z', hasNoTime: false, sourceCode, courierCode, statusMilestone });
  const events = [e('royal-mail-tracking', 'gb-post', '2026-12-29T06:41:10+00:00', 'Out for Delivery', 'out_for_delivery'), e('dhl-group-tracking', 'gb-post', '2026-12-29T06:41:00', 'Loaded onto the vehicle', 'out_for_delivery'), e('royal-mail-tracking', 'gb-post', '2026-12-21T12:45:00+00:00', 'Arrived'), e('dhl-group-tracking', 'gb-post', '2026-12-08T15:35:00', 'Arrived')];
  const number = 'CC521421841DE', real = globalThis.fetch, asked = [];
  globalThis.fetch = async url => { const at = String(url?.url ?? url); asked.push(at); return at.includes('/public/v1/') ? Response.json({ data: { trackings: [{ shipment: { statusMilestone: 'out_for_delivery' }, events }] } }) : new Response('{}', { status: 404 }); };
  try {
    const before = { v: 2, carriers: [{ id: 'royal-mail', name: 'Royal Mail' }], stage: 'in_transit', scans: [{ time: '2026-12-08T16:35:00', text: 'Arrived', by: 'Royal Mail' }] }, ofKey = () => asked.filter(at => at.includes('/public/v1/')).length;
    const first = await ask({ number, carrier: 'royal-mail', have: before }, undefined, 'apik_good0000000'); assert.equal(first.more, true); assert.equal(ofKey(), 0);
    assert.equal((await ask({ number, carrier: 'royal-mail', more: true })).key, true, 'without a key it is offered');
    const a = await ask({ number, carrier: 'royal-mail', more: true, have: before }, undefined, 'apik_good0000000'); assert.equal(ofKey(), 1); assert.match(asked.at(-1), /public/);
    assert.deepEqual(a.scans.map(s => [s.by, s.text, s.g]), [['Royal Mail', 'Out for Delivery', 1], ['DHL', 'Loaded onto the vehicle', 1], ['Royal Mail', 'Arrived', 1], ['DHL', 'Arrived', 1]], 'what an older version stored under one name is not taken over');
    assert.deepEqual(a.carriers.map(c => c.id), ['dhl', 'royal-mail'], 'in the order of the journey'); assert.equal(a.silent, undefined); assert.match(a.url, /dhl/); assert.match(a.url2, /royalmail/);
  } finally { globalThis.fetch = real; }
});
test('nobody reached is no "unknown": the network down or silent, for a number of several companies; "not found" by most stays "unknown"', async () => {
  const real = globalThis.fetch, why = async number => (await ask({ number })).why;
  try {
    globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
    for (const number of ['3530005319294', '94369653537849', '7495966509548660074984', '206405543268']) assert.equal(await why(number), 'offline', number);
    globalThis.fetch = async () => new Response('', { status: 404 }); assert.equal(await why('94369653537849'), 'unknown');
  } finally { globalThis.fetch = real; }
});
test('the log says what a company\'s own page gave, and nothing of the parcel', async () => {
  const { default: note } = await import('../api/note.mjs'), lines = [], real = console.error; console.error = l => lines.push(l.slice(25));
  try { for (const body of [{ company: 'royal-mail', stage: 'out_for_delivery', times: ['2026-12-29T06:41', 'none'], from: '2026-12-29T09:20', to: '2026-12-29T13:20', script: '1.6.1', hand: true }, { company: 'royal-mail', error: 'refused', closed: true, script: '1.5.0' }, { company: 'CC 521 421 841 DE\nx', error: 'To: Example Person', number: 'CC521421841DE' }, { line: ['amazon', 'evri-uk', 'To: Example'], stage: 'out_for_delivery', from: '2026-12-29T14:00', to: '2026-12-29T16:00', scans: 6, script: '1.9.0' }, { line: ['fedex'], stage: 'in_transit', to: '2026-12-30', scans: 5, script: '1.9.1', turn: true }]) await note({ method: 'POST', headers: { 'content-type': 'application/json' }, body }, { setHeader() {}, end() {} }); } finally { console.error = real; }
  assert.deepEqual(lines, ['own page royal-mail, script 1.6.1, opened by hand: out_for_delivery, due 2026-12-29T09:20 to 2026-12-29T13:20, 2 scans: 2026-12-29T06:41 -', 'own page royal-mail, script 1.5.0, tab closed: refused', 'own page -, script -: -', 'line amazon > evri-uk > -, script 1.9.0: out_for_delivery, due 2026-12-29T14:00 to 2026-12-29T16:00, 6 scans', 'line fedex, by itself, script 1.9.1: in_transit, due 2026-12-30, 5 scans']);
});
test('what is missing is asked for without a request', async () => {
  const answer = await ask({ number: '29162812', carrier: 'mondial-relay' });
  assert.equal(answer.need, 'postcode'); assert.equal(answer.label, 'Delivery postcode');
  assert.equal((await ask({ number: 'x' })).why, 'mistyped');
});
test('the page carries the hashes of its own script and style, and its version', async () => {
  const { createHash } = await import('node:crypto'), page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const tag of ['script', 'style']) assert.ok(page.includes(createHash('sha256').update(page.match(new RegExp(`<${tag}>([^]*?)</${tag}>`))[1]).digest('base64')));
  const version = /<meta name="version" content="(\w+)">/.exec(page)[1]; assert.equal(version, createHash('sha256').update(page.replace(`content="${version}"`, 'content=""')).digest('hex').slice(0, 12), 'npm run build after a change');
});
test('the tables of places lie beside the bundle: without them histories are lost', () => {
  for (const file of ['places.tsv.br', 'pincodes.json', 'zipcodes.json']) assert.ok(readFileSync(new URL(`../dist/${file}`, import.meta.url)).length > 1000);
});

test('several companies\' answers about one parcel become one', () => {
  const at = (time, text, more) => ({ time, text, place: '', stage: 'in_transit', ...more }), of = (id, name, stage, scans, more) => ({ carriers: [{ id, name }], stage, scans: scans.map(s => ({ by: name, ...s })), also: [], due: '', todo: '', url: `https://${id}.example/`, again: 30, ...more });
  const post = of('dhl', 'DHL', 'ready_for_pickup', [at('2026-12-02T07:20:00Z', 'Held: import charges'), at('2026-12-01T10:00:00Z', 'Arrived in the country')], { todo: 'Pay the import charges' });
  const last = of('parcelforce', 'Parcelforce Worldwide', 'in_transit', [at('2026-12-02T11:30:00Z', 'Charges paid'), at('2026-12-02T07:20:00Z', 'Held as customs fee to pay')]);
  const both = join([post, last]);
  assert.deepEqual(both.scans.map(s => s.text), ['Charges paid', 'Held: import charges', 'Held as customs fee to pay', 'Arrived in the country']);
  assert.equal(both.stage, 'in_transit'); assert.equal(both.todo, '', 'paid charges are no task any more'); assert.equal(both.scans[0].by, 'Parcelforce Worldwide');
  assert.deepEqual(both.carriers.map(c => c.id), ['dhl', 'parcelforce'], 'in the order of the journey'); assert.deepEqual([both.url, both.url2], ['https://dhl.example/', 'https://parcelforce.example/']);
  // A general tracker tells DHL's scans again, an hour off or in other words.
  const again = of('dhl', 'DHL', 'ready_for_pickup', [at('2026-12-02T06:20:00Z', 'Held: import charges', { g: 1 }), at('2026-12-01T10:00:20Z', 'Reached destination', { g: 1 })]);
  assert.equal(join([both, again]).scans.length, 4); assert.equal(join([both, both]).scans.length, 4, 'joining twice adds nothing');
  // The same number, two years ago, at another company.
  assert.equal(join([post, of('speedy', 'Speedy', 'delivered', [at('2024-10-01T10:00:00Z', 'Delivered')])]).stage, 'ready_for_pickup');
  assert.equal(join([last, of('dhl', 'DHL', 'delivered', [at('2026-12-02T09:00:00Z', 'Delivered')])]).stage, 'delivered');
  // DHL wrote "pick it up"; Parcelforce, which has the parcel, turned the question away.
  const waits = join([post], ['parcelforce']);
  assert.deepEqual([waits.stage, waits.todo, waits.silent], ['in_transit', '', ['Parcelforce Worldwide']], 'an older company\'s word orders nothing while the last one is silent');
  assert.deepEqual([join([post]).stage, join([post]).silent], ['ready_for_pickup', undefined]);
  assert.equal(join([waits, last]).silent, undefined, 'heard since');
  assert.equal(join([{ ...post, stage: 'delivered' }], ['parcelforce']).stage, 'delivered');
});

test('the day of delivery: whose word counts', () => {
  // The hours of one day, as FedEx's own answer states them.
  const hours = shape('X', { carrier: 'fedex', result: { events: [{ time: '2026-12-28T16:20:00Z', description: 'On the way', stage: 'in_transit' }], current_stage: 'in_transit', expected_delivery: '2099-12-30 09:10–13:10' } });
  assert.deepEqual([hours.due, hours.dueFrom], ['2099-12-30T13:10', '2099-12-30T09:10']);
  const of = (id, name, time, more) => ({ carriers: [{ id, name }], stage: 'in_transit', scans: [{ time, text: `at ${name}`, place: '', by: name }], also: [], due: '', todo: '', again: 30, ...more });
  const far = of('aliexpress', 'AliExpress / Cainiao', '2026-12-20T10:00:00Z', { due: '2027-01-07', dueFrom: '2026-12-28', dueBy: 'aliexpress' }), near = of('inpost', 'InPost', '2026-12-26T10:00:00Z', { due: '2026-12-30', dueBy: 'inpost' });
  assert.deepEqual([join([far, near]).due, join([far, near]).dueEst], ['2026-12-30', undefined], 'the delivering company set it');
  const only = join([far, of('inpost', 'InPost', '2026-12-26T10:00:00Z')]);
  assert.deepEqual([only.due, only.dueFrom, only.dueEst], ['2027-01-07', '2026-12-28', true], 'another\'s span is an estimate');
  assert.equal(join([only, near]).due, '2026-12-30', 'also after a round trip through the page');
  assert.equal(join([far, { ...near, stage: 'delivered' }]).due, '');
});

test('Evri\'s own answer on the day: the shop\'s name for it does not hide it, its hours and its page stand on the line', async () => {
  // Evri's answer in its own form, set to today; times, sender and courier made up, the number a made-up one.
  const today = new Date().toISOString().slice(0, 10), [reference, history] = JSON.parse(readFileSync(new URL('evri-day.json', import.meta.url), 'utf8').replaceAll('2026-12-17', today)), number = 'H46SVA7985693130', real = globalThis.fetch;
  const its = bringer('VOC', number); assert.deepEqual([its.id, its.sure, its.url], ['evri-uk', true, `https://www.evri.com/track/parcel/${number}/details`]);
  globalThis.fetch = async url => { const at = String(url?.url ?? url); return /platform-apis\.evri/.test(at) ? Response.json(at.includes('/reference/') ? reference : history) : new Response('{}', { status: 404 }); };
  try {
    const a = await ask({ number, carrier: its.id }); assert.deepEqual([a.stage, a.dueFrom, a.due, a.dueBy, a.dueEst], ['out_for_delivery', today + 'T14:00', today + 'T16:00', 'evri-uk', undefined]);
    assert.deepEqual(a.carriers, [{ id: 'evri-uk', name: 'Evri UK', url: its.url }]); assert.match(a.scans[0].text, /between 14:00 and 16:00 today/);
  } finally { globalThis.fetch = real; }
});
test('who brings a shop\'s parcel: the name, or the number where the name is no company\'s', () => {
  const of = (name, number) => bringer(name, number)?.id;
  assert.deepEqual([of('DHL', '00340434108169648047'), of('Royal Mail', POST), of('YunExpress', 'YT1933147677585483'), of('UPS', UPS), of('VOC', UPS), of('VOC', '7')], ['dhl', 'royal-mail', 'yunexpress', 'ups', 'ups', undefined]);
  assert.deepEqual(['1234567891', 'JVGL06123456789012', 'GM652727106859353583', '1234567890', 'YT1933147677585483'].map(n => of('DHL', n)), ['dhl-express', 'dhl-ecommerce-nl', 'dhl-ecommerce', 'dhl', 'dhl'], 'one name, several companies: the number tells which');
  assert.equal(of('DHL Express', '00340434108169648047'), 'dhl-express', 'a full name stands');
});
test('hours in every form the engine gives them; on one day they count before the day alone, whoever names it', () => {
  const told = (expected_delivery, expected_delivery_from) => { const a = shape('X', { carrier: 'dhl', result: { events: [{ time: '2026-12-28T16:20:00Z', description: 'On the way', stage: 'in_transit' }], current_stage: 'in_transit', expected_delivery, expected_delivery_from } }); return [a.due, a.dueFrom]; };
  assert.deepEqual([told('2099-12-29 14:00–16:00'), told('2099-12-29 18:00'), told('2099-12-29T16:00:00Z', '2099-12-29T14:00:00Z'), told('2099-12-29'), told('2099-12-31', '2099-12-29'), told('2099-12-29T23:59:00+01:00')],
    [['2099-12-29T16:00', '2099-12-29T14:00'], ['2099-12-29T18:00', undefined], ['2099-12-29T16:00:00Z', '2099-12-29T14:00:00Z'], ['2099-12-29', undefined], ['2099-12-31', '2099-12-29'], ['2099-12-29', undefined]]);
  const of = (id, name, time, more) => ({ carriers: [{ id, name }], stage: 'in_transit', scans: [{ time, text: `at ${name}`, place: '', by: name }], also: [], todo: '', again: 30, dueBy: id, ...more });
  const early = of('dhl', 'DHL', '2026-12-26T10:00:00Z', { due: '2099-12-29T16:00', dueFrom: '2099-12-29T14:00' }), last = due => of('royal-mail', 'Royal Mail', '2026-12-28T10:00:00Z', { due });
  assert.deepEqual([join([early, last('2099-12-29')]), join([early, last('2099-12-30')])].map(a => [a.due, a.dueFrom]), [['2099-12-29T16:00', '2099-12-29T14:00'], ['2099-12-30', undefined]]);
});
test('DPD and others that say more for a postcode are named, once it is missing', () => {
  const nl = { id: 'dpd-nl', name: 'DPD Netherlands' }, uk = { id: 'dpd-uk', name: 'DPD UK' }, post = { id: 'postnord', name: 'PostNord' }, n = '15500000000001';
  assert.equal(opens({ stage: 'in_transit', carriers: [uk, nl], silent: [nl.name], due: '2026-12-29' }, n), nl.name); assert.equal(opens({ stage: 'in_transit', carriers: [nl], due: '' }, n), nl.name);
  for (const [answer, code] of [[{ stage: 'in_transit', carriers: [nl], due: '2026-12-29' }], [{ stage: 'in_transit', carriers: [nl], due: '' }, 'AB1 2CD'], [{ stage: 'delivered', carriers: [nl], due: '' }], [{ stage: 'in_transit', carriers: [uk, post], due: '' }], [{ why: 'unknown' }]]) assert.equal(opens(answer, n, code), undefined);
});
test('a sentence keeps its words and loses the web addresses in it', () => {
  const told = text => shape('CP123456785DE', { carrier: 'dhl', result: { events: [{ time: '2026-12-02T07:20:00Z', description: text }], current_stage: 'in_transit' } }).scans[0];
  assert.equal(told('Held for charges. Please find more information here https://www.dhl.example/a/b.html#c').text, 'Held for charges.');
  assert.equal(told('Arrived in the country. (Homepage / online tracking: https://www.royalmail.example/#/)').text, 'Arrived in the country.');
  assert.equal(told('Handed over. Now with the next company').text, 'Handed over. Now with the next company');
  assert.equal(told('Handed over').by, 'DHL');
});

test('a signature is read out of a raw answer: a field set for it, a service of that kind, a sentence; not what was signed, nor "if" and "no"', () => {
  for (const raw of [
    '{"signatureRequired":1}', '{"attributes":{"mailpieceSignatureRequired":true}}', '{\\"IsSignature\\":true}', '{"requiresSignature":"Y"}', '{"specialHandlingServicesList":["Weekday Delivery","Indirect Signature Required"]}',
    '{"productName":"Royal Mail Signed For\u00ae 1st Class"}', '{"productName":"Royal Mail Special Delivery Guaranteed by 1pm"}', '{"productName":"Royal Mail Tracked 48 with Signature"}', '{"service":"International Tracked & Signed"}',
    '<p>Your shipment is due on Friday</p> The driver will require the parcel to be <b>signed for</b> at the delivery address. If no-one is at home', '{"deliveryMode":"Votre Colissimo sera livr\\u00e9 \u00e0 votre adresse. Il sera livré avec signature."}',
    'Could not be delivered, signature required', 'This package requires an adult signature on delivery.', 'Someone must sign for this package. An adult has to sign for it.', 'Unterschrift bei Zustellung erforderlich', 'Se requiere firma', 'Firma obligatoria', 'Handtekening vereist',
  ]) assert.equal(signs(raw), true, raw);
  for (const raw of [
    '', undefined, '{"signatureRequired":0}', '{"signatureRequired":false,"signatureAvailable":true}', '{"IsSignature":false}', '{"signature":"OK."}', '{"signatureRequired":"Signature"}', '{"specialHandlingServicesList":["No Signature Required"]}', '{"productName":"Royal Mail Tracked 48"}', '{"service":"Tracked without signature"}',
    'Delivered and Signed', 'Signed for by: J SMITH', 'Delivered, signed for by neighbour', 'Votre colis a été livré avec signature', 'Delivered - No Signature', 'If a signature is required, the parcel will instead be delivered to a service point.', 'This parcel does not require a signature.', 'Signature required: no', 'Signature required?', '<a href="/signature-surcharge">Signature Surcharge</a>',
    '<script>const words = { a: "Signature required" }</script><p>In transit</p>',
  ]) assert.equal(signs(raw), false, raw);
  const lines = file => readFileSync(new URL(file, import.meta.url), 'utf8').match(/\/\/ <signs>[^]*?\/\/ <\/signs>/)[0].replace('export function', 'function');
  assert.equal(lines('../track.mjs'), lines('../shops.user.js'));
});
test('a signature that one company asks for stands for the parcel, through each round; another parcel under the same number has no say', () => {
  const one = (text, time, more) => ({ carriers: [{ id: 'dhl', name: 'DHL' }], stage: 'in_transit', scans: [{ time, text, place: '' }], also: [], due: '', todo: '', ...more });
  assert.equal(join([one('a', '2026-12-20T10:00:00Z'), one('b', '2026-12-21T10:00:00Z', { sign: true })]).sign, true); assert.equal(join([one('a', '2026-12-20T10:00:00Z')]).sign, undefined);
  assert.equal(join([one('a', '2026-12-20T10:00:00Z'), one('b', '2025-12-21T10:00:00Z', { sign: true })]).sign, undefined);
  assert.equal(shape('1', { carrier: 'dhl', sign: true, result: { events: [{ time: '2026-12-20T10:00:00Z', description: 'x' }] } }).sign, true);
});
