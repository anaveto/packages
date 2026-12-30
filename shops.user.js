// ==UserScript==
// @name         Parcels: orders at shops
// @name:en      Packages: orders at shops
// @namespace    https://parcels-7q3k.netlify.app/
// @version      1.11.1
// @description  Lets the packages page read your own orders with this browser's sign-in, and a company's own tracking page in a background tab. Only the package's state leaves this script.
// @match        http://localhost:8410/*
// @match        http://127.0.0.1:8410/*
// @match        https://www.fedex.com/fedextrack/*
// @match        https://www.fedex.com/wtrk/track/*
// @match        https://www.royalmail.com/track-your-item*
// @match        https://www.yuntrack.com/parcelTracking*
// @match        https://myspeedy.speedy.bg/pub/tracking/*
// @match        https://parcelsapp.com/en/tracking/*
// @match        https://inpost.co.uk/tracking/result*
// @match        https://www.dhl.de/*/privatkunden/*
// @updateURL    http://localhost:8410/shops.user.js
// @downloadURL  http://localhost:8410/shops.user.js
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        unsafeWindow
// @grant        window.close
// @noframes
// @run-at       document-start
// @connect      amazon.fr
// @connect      amazon.de
// @connect      amazon.it
// @connect      amazon.es
// @connect      amazon.com.be
// @connect      amazon.nl
// @connect      amazon.co.uk
// @connect      amazon.ie
// @connect      amazon.se
// @connect      amazon.pl
// @connect      amazon.com.tr
// @connect      amazon.com
// @connect      amazon.ca
// @connect      amazon.com.mx
// @connect      amazon.com.br
// @connect      amazon.ae
// @connect      amazon.sa
// @connect      amazon.eg
// @connect      amazon.in
// @connect      amazon.co.jp
// @connect      amazon.sg
// @connect      amazon.com.au
// @connect      amazon.co.za
// @connect      aliexpress.com
// @connect      aliexpress.us
// @connect      ebay.com
// @connect      ebay.co.uk
// @connect      ebay.de
// @connect      ebay.fr
// @connect      ebay.it
// @connect      ebay.es
// @connect      ebay.at
// @connect      ebay.ch
// @connect      ebay.nl
// @connect      ebay.pl
// @connect      ebay.ie
// @connect      ebay.ca
// @connect      ebay.com.au
// @connect      ebay.be
// @connect      store.brother.co.uk
// @connect      brotheratyourside.b2clogin.com
// @connect      www.mondialrelay.fr
// @connect      apis.track.dpd.co.uk
// @connect      apis.track.dpdlocal.co.uk
// @connect      api.mapbox.com
// ==/UserScript==
(() => {
'use strict';
const VERSION = '1.11.1', AT_ONCE = 3;

// ---- days and times as a shop writes them ----
const DIGITS = [0x660, 0x6F0, 0x966, 0x9E6, 0xBE6, 0xC66, 0xCE6, 0xD66];
const plain = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f\u200e\u200f.,]/g, '').normalize('NFC').toLowerCase()
  .replace(/\p{Nd}/gu, c => { const n = c.codePointAt(0), z = DIGITS.find(d => n >= d && n < d + 10); return z ? n - z : c; }).replace(/\s+/g, ' ').trim();
const names = new Map();
/** The words a language has for months, weekdays, today and the days beside it, morning and afternoon: the browser knows them. */
function words(locale) {
  if (names.has(locale)) return names.get(locale);
  const say = (options, date, type) => plain(new Intl.DateTimeFormat(locale, { timeZone: 'UTC', calendar: 'gregory', ...options }).formatToParts(date).find(p => p.type === type)?.value);
  const w = { months: [], days: [], near: [], pm: say({ hour: 'numeric', hour12: true }, Date.UTC(2026, 0, 1, 15), 'dayPeriod'), am: say({ hour: 'numeric', hour12: true }, Date.UTC(2026, 0, 1, 9), 'dayPeriod') };
  for (const size of ['long', 'short']) {
    for (let m = 0; m < 12; m++) for (const o of [{ month: size }, { month: size, day: 'numeric' }]) w.months.push([say(o, Date.UTC(2026, m, 9), 'month'), m]);
    for (let d = 0; d < 7; d++) w.days.push([say({ weekday: size }, Date.UTC(2026, 0, 4 + d), 'weekday'), d]);
  }
  const near = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  for (const n of [0, 1, -1]) w.near.push([plain(near.format(n, 'day')), n]);
  for (const list of [w.months, w.days]) list.sort((a, b) => b[0].length - a[0].length);
  names.set(locale, w); return w;
}
const whole = name => `(?<![\\p{L}\\p{M}])${name.replace(/[$()*+?.[\\\]^{|}/]/g, '\\$&')}(?![\\p{L}\\p{M}])`;
const dayIn = zone => Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
const DAY = 864e5, iso = t => new Date(t).toISOString().slice(0, 10);
/** 'YYYY-MM-DD' of a day in words, or undefined: a day that cannot be read is never guessed. `ahead`: a day to come is possible. */
function readDay(text, locales, zone, ahead) {
  const t = plain(text), today = dayIn(zone);
  const exact = t.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/); if (exact) return exact[0];
  const year = +(t.match(/(?<!\d)20\d\d(?!\d)/) || [])[0];
  for (const locale of locales) {
    let w; try { w = words(locale); } catch { continue; }
    let rest = t, weekday;
    // "mar" is a Tuesday and a March in some languages: the weekday goes first.
    for (const [name, d] of w.days) { const m = name && rest.match(new RegExp(whole(name), 'u')); if (m && (m.index === 0 || name.length > 3)) { weekday = d; rest = rest.replace(m[0], ' ').trim(); break; } }
    let found; const cjk = [...rest.matchAll(/(\d{1,2}) ?[月월] ?(\d{1,2}) ?[日일]/g)].pop();
    if (cjk) found = [cjk[1] - 1, +cjk[2]];
    else for (const [name, m] of w.months) {
      const hit = name && [...rest.matchAll(new RegExp(`(?<!\\d)(\\d{1,2})(?:er|º|ª)? ?(?:de |d')?${whole(name)}|${whole(name)} ?(\\d{1,2})(?!\\d)`, 'gu'))].pop();
      if (hit) { found = [m, +(hit[1] || hit[2])]; break; }
    }
    if (found) {
      const years = year ? [year] : [1, 0, -1, -2].map(n => new Date(today).getUTCFullYear() + n);
      const fits = years.map(y => Date.UTC(y, ...found)).filter(d => new Date(d).getUTCDate() === found[1] && (weekday === undefined || new Date(d).getUTCDay() === weekday) && (ahead || year || d <= today + DAY));
      const best = fits.sort((a, b) => Math.abs(a - today) - Math.abs(b - today))[0];
      return best === undefined ? undefined : iso(best);
    }
    for (const [name, n] of w.near) if (name && new RegExp(whole(name), 'u').test(t) || name && /[぀-ヿ一-鿿가-힯]/.test(name) && t.includes(name)) return iso(today + n * DAY);
    if (ahead && weekday !== undefined) return iso(today + ((weekday - new Date(today).getUTCDay() + 7) % 7) * DAY);
  }
}
function readTime(text, locales) {
  const t = plain(text).replace(/(p|a) m\b/, '$1m'), m = String(text ?? '') && plain(String(text).replace(/(\d)\.(\d\d)/, '$1:$2')).match(/(\d{1,2}) ?[:h時시] ?(\d{2})/);
  if (!m) return;
  let hour = +m[1]; const is = part => locales.some(l => { try { const w = words(l)[part].replace(/(p|a) m\b/, '$1m'); return w && t.includes(w); } catch {} });
  if (hour < 12 && is('pm')) hour += 12; else if (hour === 12 && is('am')) hour = 0;
  return hour < 24 && m[2] < 60 ? [hour, +m[2]] : undefined;
}
/** The instant of a wall clock in a time zone. */
function instant(day, [hour, minute], zone) {
  const wall = Date.parse(day) + (hour * 60 + minute) * 6e4, shown = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'medium' });
  const off = t => Date.parse(shown.format(t).replace(' ', 'T') + 'Z') - Math.floor(t / 1000) * 1000;
  return new Date(wall - off(wall - off(wall))).toISOString();
}
/** The day a parcel comes, or the days or hours between which it does: "5 - 8 January", "31 December - 4 January", "today 4 PM - 7 PM", "by 10 PM". */
function readDue(text, locales, zone) {
  const parts = String(text ?? '').split(/\s*[-–—]\s*(?!\d\d-\d\d)/), day = d => readDay(d, locales, zone, true), us = String(text).match(/^(.*\p{L}\.? ?)\d{1,2}\s*[-–—]\s*(\d{1,2})$/u);
  const due = us && day(us[1] + us[2]) || parts.length === 2 && day(parts[1]) || day(text); if (!due) return {};
  const clock = t => readTime(t, locales) ?? (m => m && [m[1] % 12 + (m[2] === 'p' ? 12 : 0), 0])(plain(t).match(/(?<!\d)(\d{1,2}) ?([ap]) ?m\b/));
  const to = clock(parts.at(-1)); let from = parts.length === 2 ? clock(parts[0]) : undefined;
  if (to) {
    if (from && to[0] >= 12 && from[0] + 12 <= to[0] && !/[ap]\.? ?m\b/i.test(parts[0]) && /p\.? ?m\b/i.test(parts[1])) from = [from[0] + 12, from[1]];
    return { due: instant(due, to, zone), ...(from && { dueFrom: instant(due, from, zone) }) };
  }
  const first = parts.length === 2 && (day(parts[0]) || day(parts[0] + parts[1].replace(/^\D*\d{1,2}/, '')));
  return { due, ...(first && first < due && { dueFrom: first }) };
}

// ---- what every shop needs ----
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
function signs(raw) {
  if (!raw || !/sign|unterschr|firma|handteken|assinatura|special delivery/i.test(raw)) return false;
  if (SIGN.field.test(raw) || SIGN.service.test(raw)) return true;
  const said = raw.replace(/<!--[^]*?-->|<(script|style|noscript|template)\b[^]*?<\/\1\s*>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/\\u([0-9a-f]{4})/gi, (all, code) => String.fromCharCode(parseInt(code, 16))).replace(/&nbsp;|\\[nrt]|\s+/g, ' ').replace(/ {2,}/g, ' ');
  return [...said.matchAll(SIGN.words)].some(m => !SIGN.not.test(said.slice(Math.max(0, m.index - 60), m.index)) && !/^ ?(?:\?|[":=]+ ?"?(?:no|none|false|n|0)\b)/i.test(said.slice(m.index + m[0].length, m.index + m[0].length + 12)));
}
// </signs>
const text = e => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
const first = (root, css) => { for (const e of root.querySelectorAll(css)) if (text(e)) return text(e); return ''; };
const short = s => s && (s.length > 60 ? s.slice(0, 59).trim() + '…' : s) || undefined;
const numberIn = s => (String(s).toUpperCase().match(/[A-Z0-9]{8,40}/g) || []).filter(n => /\d/.test(n)).pop();
/** A stage from a shop's own sentence, where the page gives no code. "Delivered by 8 January" is a promise, "Delivered by courier" is none. */
const SAID = [
  ['delivered', /^((your )?(package|parcel) )?(was |has been )?delivered(?! (by|between) (the end|end|noon|mid|early|late|next|to(day|morrow|night)|\d|(mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b))|^livree?\b|^(zugestellt|geliefert)|^entregad|^consegnat|^(bezorgd|geleverd)|^levererad|^dostarczon|^teslim edildi|配達済|配達完了|お届け済|^تم التسليم|已送达|배송 완료/],
  ['failed_attempt', /delivery attempt|attempted delivery|undeliverable|zustellversuch|tentative de livraison/],
  ['ready_for_pickup', /ready (for|to) (pickup|collect)|available for (pickup|collection)|abholbereit|zur abholung bereit|disponible (en|para) (point|recog)|pret a etre retire/],
  ['out_for_delivery', /out for delivery|in zustellung|en cours de livraison|en reparto|in consegna|bezorger onderweg|配達中/],
  ['registered', /^ordered$|not yet (shipped|dispatched)|(as soon as|when) (this|your) order ships|preparing|noch nicht versandt|en preparation|発送準備/],
];
const said = s => { const t = plain(s); return SAID.find(([, words]) => words.test(t))?.[0]; };
const inOrder = scans => scans.every(s => s.time) ? scans.map((s, i) => [s, i]).sort((a, b) => (Date.parse(b[0].time) - Date.parse(a[0].time)) || a[1] - b[1]).map(x => x[0]) : scans;
const parse = html => new DOMParser().parseFromString(html, 'text/html');
const request = (url, more = {}) => new Promise((done, fail) => GM_xmlhttpRequest({
  method: 'GET', url, timeout: 30000, ...more, onload: r => done({ status: r.status, url: r.finalUrl || url, text: r.responseText, headers: r.responseHeaders || '' }), onerror: () => fail('offline'), ontimeout: () => fail('slow'),
}));
const path = u => u.pathname.replace(/^\/-\/[a-z]{2}(?:[_-][a-z]{2})?(?=\/)/i, '');

// ---- Amazon ----
const SITES = {
  'fr': ['Europe/Paris', 'fr'], 'de': ['Europe/Berlin', 'de en nl pl tr cs'], 'it': ['Europe/Rome', 'it'], 'es': ['Europe/Madrid', 'es pt'], 'com.be': ['Europe/Brussels', 'fr nl'],
  'nl': ['Europe/Amsterdam', 'nl'], 'co.uk': ['Europe/London', 'en'], 'ie': ['Europe/Dublin', 'en'], 'se': ['Europe/Stockholm', 'sv'], 'pl': ['Europe/Warsaw', 'pl'], 'com.tr': ['Europe/Istanbul', 'tr'],
  'com': ['America/New_York', 'en es zh ko pt de he ar'], 'ca': ['America/Toronto', 'en fr'], 'com.mx': ['America/Mexico_City', 'es'], 'com.br': ['America/Sao_Paulo', 'pt'], 'ae': ['Asia/Dubai', 'en ar'],
  'sa': ['Asia/Riyadh', 'ar'], 'eg': ['Africa/Cairo', 'ar'], 'in': ['Asia/Kolkata', 'en hi ta te kn ml bn mr'], 'co.jp': ['Asia/Tokyo', 'ja zh'], 'sg': ['Asia/Singapore', 'en'], 'com.au': ['Australia/Sydney', 'en'], 'co.za': ['Africa/Johannesburg', 'en'],
};
const CODES = {
  ORDER_PLACED: 'registered', ORDERED: 'registered', SHIPPING_SOON: 'registered', NOT_YET_SHIPPED: 'registered', SHIPPED: 'in_transit', IN_TRANSIT: 'in_transit', DELAYED: 'in_transit', OUT_FOR_DELIVERY: 'out_for_delivery',
  AVAILABLE_FOR_PICKUP: 'ready_for_pickup', DELIVERED: 'delivered', PICKED_UP: 'delivered', DELIVERY_ATTEMPTED: 'failed_attempt', UNDELIVERABLE: 'exception', LOST: 'exception', REFUSED_BY_CUSTOMER: 'exception', RETURNING: 'returned', RETURNED: 'returned',
};
const TRACK = 'a[href*="/progress-tracker/package"], a[href*="/ship-track"], a[href*="/shiptrack/"]';
const SHARE = '/progress-tracker/package/share/?unauthenticated=1&vt=SHARED_PACKAGE_TRACKING';
const amazon = {
  host: /^(?:www\.|smile\.)?amazon\.([a-z.]+)$/,
  allows: u => amazon.host.exec(u.hostname)?.[1] in SITES
    && /^\/(progress-tracker\/package(?!\/(share|actions|preship))|gp\/your-account\/(ship-track|order-details|order-history)|gp\/css\/(shiptrack|order-history|order-details)|your-orders\/(orders|order-details|pop)|gp\/[rf]\.html)(\/|$)/.test(path(u)),
  stop(answer, u, doc) {
    if (/^\/ap\//.test(path(u)) && !/captcha|cvf/.test(u.pathname) || doc.querySelector('form[name="signIn"], input[name="password"]')) return 'signin';
    if ([429, 503].includes(answer.status) || /captcha|\/cvf/i.test(u.pathname) || doc.querySelector('form[action*="validateCaptcha"], #captchacharacters, script[src*="awswaf"], script[src*="challenge.js"]')) return 'robot';
  },
  async read(ask) {
    let answer = await request(ask.url), u = new URL(answer.url), doc = parse(answer.text);
    const stop = amazon.stop(answer, u, doc); if (stop) return { error: stop };
    if (!amazon.allows(u)) return { error: 'unread' };
    if (answer.status === 404) return { error: 'gone' };
    const [zone, tongues] = SITES[amazon.host.exec(u.hostname)[1]], locales = [...new Set([doc.documentElement.lang, ...tongues.split(' '), 'en-GB', 'en-US'].filter(Boolean))];
    if (/order-history|your-orders\/orders/.test(path(u))) {
      if (doc.querySelector('.csd-encrypted-sensitive')) {
        u.searchParams.set('disableCsd', 'no-js'); answer = await request(u.href); doc = parse(answer.text);
        const again = amazon.stop(answer, new URL(answer.url), doc); if (again) return { error: again };
        if (doc.querySelector('.csd-encrypted-sensitive')) return { error: 'unread' };
      }
      const next = doc.querySelector('ul.a-pagination li.a-last:not(.a-disabled) a')?.getAttribute('href');
      return { list: true, parcels: amazon.parcels(doc, u, true), next: next ? new URL(next, u).href : undefined };
    }
    if (/order-details|\/pop/.test(path(u))) {
      const parcels = amazon.parcels(doc, u); if (parcels.length) return { parcels };
      const order = u.searchParams.get('orderID') || u.searchParams.get('orderId');
      // An order with no parcel yet has its state in words only.
      const status = first(doc, '.od-status-message, .delivery-box__primary-text, .yohtmlc-shipment-status-primaryText, .js-shipment-info-container .a-row, [data-component="shipments"] h4, [data-component="shipments"] .a-size-medium');
      return status ? { stage: /cancel|storniert|annul/i.test(status) ? 'returned' : said(status) || 'registered', code: /cancel|storniert|annul/i.test(status) ? 'CANCELLED' : undefined, scans: [{ text: status }], ...readDue(status, locales, zone), signature: signs(answer.text) || undefined, order, item: amazon.item(doc) } : { error: 'gone' };
    }
    return amazon.track(ask, u, doc, answer.text, zone, locales);
  },
  item: box => short(first(box, '.yohtmlc-product-title, [data-component="itemTitle"], .yohtmlc-item a, .yo-enhanced-title a') || box.querySelector('.product-image img[alt], .product-grid-image img[alt], .promise-card-carousel-container img[alt], a[href*="/dp/"] img[alt], a[href*="/gp/product/"] img[alt]')?.alt?.trim()),
  /** One entry for each parcel an order page links to; from the list only what is not delivered. */
  parcels(doc, base, open) {
    const found = new Map();
    for (const a of doc.querySelectorAll(TRACK)) {
      const u = new URL(a.getAttribute('href'), base), q = n => u.searchParams.get(n);
      if (!amazon.allows(u)) continue;
      const box = a.closest('.delivery-box, .shipment, [data-component="shipments"] .a-box') || a.closest('.order-card, .js-order-card') || a.parentElement;
      const status = first(box, '.delivery-box__primary-text, .yohtmlc-shipment-status-primaryText, .js-shipment-info-container .a-row');
      if (open && (box.matches('.shipment-is-delivered') || said(status) === 'delivered')) continue;
      const id = [q('orderId') || q('orderID'), q('shipmentId') || q('packageIndex') || q('packageId') || q('itemId')].join('/');
      if (!found.has(id)) found.set(id, { url: u.href, item: amazon.item(box) });
    }
    // Ordered and not yet sent: no button for tracking, the order's own page tells the day.
    if (open) for (const card of doc.querySelectorAll('.order-card, .js-order-card')) {
      const a = card.querySelector('a[href*="order-details"]'), status = first(card, '.delivery-box__primary-text, .yohtmlc-shipment-status-primaryText'); if (!a || card.querySelector(TRACK)) continue;
      const u = new URL(a.getAttribute('href'), base); if (amazon.allows(u) && (said(status) === 'registered' || /^(now )?(arriving|expected|estimated|dispatching)/i.test(status))) found.set(u.href, { url: u.href, item: amazon.item(card) });
    }
    return [...found.values()];
  },
  async track(ask, u, doc, html, zone, locales) {
    let state = {}; const q = n => u.searchParams.get(n) || undefined;
    for (const s of doc.querySelectorAll('script[type="a-state"]')) try { if (JSON.parse(s.dataset.aState).key === 'page-state') state = JSON.parse(s.textContent); } catch {}
    const promise = state.promise?.promiseMessage ? text(parse(state.promise.promiseMessage).body) : first(doc, 'h1.pt-promise-main-slot, .pt-delivery-card-primary h1, .pt-status-main-status, #primaryStatus');
    let day = ''; const rows = [];
    for (const e of doc.querySelectorAll('#tracking-events-container .tracking-event-date-header, #tracking-events-container .tracking-event-message')) {
      if (e.matches('.tracking-event-date-header')) { day = text(e); continue; }
      const row = e.closest('.a-spacing-large') || e.parentElement.parentElement, hour = first(row, '.tracking-event-time');
      rows.push({ day, hour, words: text(e), place: first(row, '.tracking-event-location') || undefined });
    }
    // The page names its clock, but a scan can stand in another one: that of the shop's country, or China's for what a seller there sends. A clock that puts a scan into the future is not the scans' own; one found so stays with the parcel (ask.clock).
    const shop = zone, named = [state.timezone, zone, 'UTC'].find(z => { try { return z && dayIn(z); } catch {} });
    const at = zone => rows.map(r => { const d = readDay(r.day, locales, named), t = d && readTime(r.hour, locales), time = t ? instant(d, t, zone) : d; return { time, text: [time ? '' : [r.day, r.hour].filter(Boolean).join(', '), r.words].filter(Boolean).join(': '), place: r.place }; });
    const clocks = [...new Set([ask.clock, named, zone, 'Asia/Shanghai'])].filter(z => { try { return z && dayIn(z); } catch {} });
    zone = clocks.find(z => at(z).every(s => !/T/.test(s.time) || Date.parse(s.time) < Date.now() + 27e5)) ?? named; const scans = at(zone);
    if (!state.orderId && !promise && !scans.length) return { error: 'gone' };
    const codes = [state.exceptionStateIdentifier, state.shortStatus, state.progressTracker?.lastReachedMilestone];
    const stage = codes.map(c => CODES[c]).find(Boolean) || said(promise) || (scans.length ? said(scans[0].text) || 'in_transit' : 'registered');
    const code = codes.find(c => CODES[c]);
    const company = first(doc, '.tracking-event-carrier-header, #carrierRelatedInfo-container h1').replace(/^(shipped|delivered|delivery|carrier|dispatched|fulfilled)( facilitated)?( with| by)?:? |^(exp[ée]di[ée]e?|livr[ée]e?|livraison)( effectuée)? (avec|par) |^(versand|versendet|zustellung|geliefert|lieferung) (mit|durch|von) |^(enviado|entregado|entrega|envío) (con|por) |^(spedito|spedizione|consegnato) (con|tramite|da) |^(verzonden|bezorgd) (met|via|door) /i, '');
    const order = state.orderId || q('orderId') || q('orderID'), shipment = state.shipmentId || q('shipmentId'), index = state.packageIndex ?? q('packageIndex') ?? 0;
    const token = html.match(/\bcsrfToken\s*=\s*['"]([^'"\s]{8,400})['"]/)?.[1];
    let share;
    if (ask.share && stage !== 'delivered' && token && order && shipment) try {
      const r = await request(u.origin + '/progress-tracker/package/actions/share-tracking-url', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, data: String(new URLSearchParams({ csrfToken: token, orderId: order, shipmentId: shipment, packageIndex: index, baseUrl: SHARE })) });
      const link = new URL(JSON.parse(r.text).value); if (link.origin === u.origin && /\/progress-tracker\/package\/share\/?$/.test(link.pathname)) share = link.href;
    } catch {}
    return {
      stage, code, scans: scans.length ? inOrder(scans) : promise ? [{ text: promise }] : [], ...(stage !== 'delivered' && readDue(promise, locales, zone === 'Asia/Shanghai' ? named : zone)), signature: signs(html) || signs(JSON.stringify(state)) || undefined, share,
      clock: zone, clocks: { named: state.timezone, shop, wall: rows[0]?.hour },
      number: numberIn(first(doc, '.pt-delivery-card-trackingId, .tracking-event-trackingId-text')), company: /amazon/i.test(company) ? 'Amazon' : short(company), order, shipment, item: amazon.item(doc.querySelector('#topContent-container, .promise-card-carousel-container') || doc.createElement('p')),
    };
  },
};

// ---- AliExpress: its pages are empty until their script asks for the data; this asks the same, signed the same way ----
/** MD5 (RFC 1321) of an ASCII text: the browser itself has none. */
function md5(s) {
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0), R = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];
  const size = ((s.length + 8 >> 6) + 1) * 16, w = new Int32Array(size), h = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
  for (let i = 0; i < s.length; i++) w[i >> 2] |= s.charCodeAt(i) << i % 4 * 8;
  w[s.length >> 2] |= 0x80 << s.length % 4 * 8; w[size - 2] = s.length * 8;
  for (let at = 0; at < size; at += 16) {
    let [a, b, c, d] = h;
    for (let i = 0; i < 64; i++) {
      const n = i >> 4, f = [b & c | ~b & d, d & b | ~d & c, b ^ c ^ d, c ^ (b | ~d)][n], g = [i, 5 * i + 1, 3 * i + 5, 7 * i][n] % 16, x = a + f + K[i] + w[at + g] | 0, r = R[n][i % 4];
      [a, d, c, b] = [d, c, b, b + (x << r | x >>> 32 - r) | 0];
    }
    [a, b, c, d].forEach((v, i) => { h[i] = h[i] + v | 0; });
  }
  return h.map(v => [0, 8, 16, 24].map(n => (v >>> n & 255).toString(16).padStart(2, '0')).join('')).join('');
}
const aliexpress = {
  host: /^(?:[a-z]{2,3}\.|www\.|m\.|track\.)?aliexpress\.(com|us)$/, token: '',
  allows: u => aliexpress.host.test(u.hostname) && /^\/(p\/tracking|p\/order|s\/ae-tracking|logisticsdetail\.htm|order_detail\.htm)/.test(u.pathname),
  async call(u, api, what) {
    const data = JSON.stringify({ ...what, _lang: 'en_US', _currency: 'USD' }), top = aliexpress.host.exec(u.hostname)[1];
    for (let turn = 0; ; turn++) {
      const t = Date.now(), q = new URLSearchParams({ jsv: '2.5.1', appKey: '12574478', t, sign: md5(`${aliexpress.token}&${t}&12574478&${data}`), api, v: '1.0', type: 'originaljson', dataType: 'json', data });
      const r = await request(`https://acs.aliexpress.${top}/h5/${api}/1.0/?${q}`, { headers: { Referer: u.origin + '/' } });
      let body; try { body = JSON.parse(r.text); } catch { throw r.status === 200 ? 'unread' : 'robot'; }
      const ret = String(body.ret), fresh = r.headers.match(/_m_h5_tk=([0-9a-f]+)_/)?.[1]; if (fresh) aliexpress.token = fresh;
      if (/^SUCCESS/.test(ret)) return body.data;
      if (/SESSION_EXPIRED|NEED_LOGIN|SID_INVALID/.test(ret)) throw 'signin';
      if (/USER_VALIDATE|RGV587|punish/i.test(ret + r.text.slice(0, 500))) throw 'robot';
      // The first call only fetches the token that signs the next one; that is how the page's own script does it.
      if (!/TOKEN|ILLEGAL_ACCESS/.test(ret) || !fresh || turn) throw 'unread';
    }
  },
  async read(ask) {
    const u = new URL(ask.url), order = u.searchParams.get('tradeOrderId') || u.searchParams.get('orderId') || u.searchParams.get('tradeId');
    if (!order) {
      if (!/^\/p\/order\/(index\.html)?$/.test(u.pathname)) return { error: 'unread' };
      const data = await aliexpress.call(u, 'mtop.aliexpress.trade.buyer.order.list', { shipToCountry: 'US', clientPlatform: 'pc' }), found = new Map(); let read = false;
      (function walk(o) {
        if (!o || typeof o !== 'object') return;
        if (o.orderId && o.statusText) { read = true; if (!/^(completed|finished|cancel|closed|expired|awaiting payment|to pay)/i.test(o.statusText)) found.set(String(o.orderId), { url: `${u.origin}/p/tracking/index.html?tradeOrderId=${o.orderId}`, item: short(o.orderLines?.[0]?.itemTitle) }); }
        Object.values(o).forEach(walk);
      })(data);
      return read || !Object.keys(data || {}).length ? { list: true, parcels: [...found.values()] } : { error: 'unread' };
    }
    const m = (await aliexpress.call(u, 'mtop.ae.ld.querydetail', { tradeOrderId: order, terminalType: 'PC', needPageDisplayInfo: true, timeZone: 'GMT+00:00' }))?.module;
    const lines = (m?.trackingDetailLineList || []).filter(l => l.mailNo || l.detailList?.length), want = u.searchParams.get('mailNo');
    if (!lines.length) return m ? { stage: 'registered', scans: [], order } : { error: 'gone' };
    const name = l => short(l.packageItemList?.[0]?.itemTitle);
    if (lines.length > 1 && !want) return { parcels: lines.map(l => ({ url: `${u.origin}/p/tracking/index.html?tradeOrderId=${order}&mailNo=${l.mailNo}`, item: name(l) })) };
    const line = lines.find(l => l.mailNo === want) || lines[0], bare = s => s && text(parse(String(s)).body);
    const scans = (line.detailList || []).map(d => { const ms = Number(d.time); return { time: ms > 1e12 ? new Date(ms).toISOString() : undefined, text: [ms > 1e12 ? '' : d.timeText, bare(d.trackingDetailDesc || d.nodeDescRichTextList?.[0]?.richText || d.trackingName)].filter(Boolean).join(': '), place: d.detailedLocation || undefined, name: d.trackingName }; });
    const top = inOrder(scans)[0], stage = top ? said(top.name) || said(top.text) || 'in_transit' : 'registered';
    // The days it is to come between, in thousandths of a second.
    const day = ms => ms > 1e12 ? new Date(+ms).toLocaleDateString('sv-SE') : undefined, due = stage !== 'delivered' && day(line.etaInfo?.endEtaTime), from = day(line.etaInfo?.beginEtaTime);
    return { stage, ...(due && { due, ...(from < due && { dueFrom: from }) }), signature: signs(JSON.stringify(lines.length > 1 ? line : m)) || undefined, scans: inOrder(scans).map(({ name, ...s }) => s), number: numberIn(line.mailNo), company: short(line.logisticsCarrierName), order, shipment: line.mailNo, item: name(line) };
  },
};

// ---- eBay: an order's page holds its state as one object in a script ----
const ebay = {
  host: /^(?:www\.|order\.|m\.)?ebay\.(com|co\.uk|de|fr|it|es|at|ch|nl|pl|ie|ca|com\.au|be)$/,
  allows: u => ebay.host.test(u.hostname) && /^\/(ord\/show|mye\/myebay\/purchase|vod\/FetchOrderDetails|ship\/trk)/.test(u.pathname),
  async read(ask) {
    const r = await request(ask.url), u = new URL(r.url), doc = parse(r.text);
    if (/^(signin|accounts)\./.test(u.hostname) || /\/signin/.test(u.pathname)) return { error: 'signin' };
    if ([403, 429, 503].includes(r.status) || /captcha|challenge/.test(u.pathname)) return { error: 'robot' };
    if (!ebay.allows(u)) return { error: 'unread' };
    if (/purchase/.test(u.pathname)) {
      const found = new Map(), cards = doc.querySelectorAll('.m-order-card, .m-mweb-item-container');
      for (const card of cards) {
        const a = card.querySelector('a[href*="/ord/show"]'), status = first(card, '.primaryMessage, .item-banner-text'); if (!a || said(status) === 'delivered' || /cancel|refund/i.test(status)) continue;
        const at = new URL(a.getAttribute('href'), u); found.set(at.searchParams.get('orderId'), { url: at.href, item: short(first(card, 'h3.title-heading, h2.item-title')) });
      }
      return cards.length || !doc.querySelector('a[href*="/itm/"]') ? { list: true, parcels: [...found.values()] } : { error: 'unread' };
    }
    const order = u.searchParams.get('orderId') || undefined, parcels = [];
    for (const s of doc.scripts) {
      const at = s.textContent.indexOf('__APP_INITIAL_STATE__'); if (at < 0) continue;
      let state; const body = s.textContent.slice(s.textContent.indexOf('{', at));
      // The object ends at one of the "};" of the script: the first that reads as a whole.
      for (let end = body.indexOf('}'); end >= 0 && !state; end = body.indexOf('}', end + 1)) if (/^}\s*(;|$)/.test(body.slice(end, end + 20))) try { state = JSON.parse(body.slice(0, end + 1)); } catch {}
      const say = o => (o?.textSpans || []).map(t => t.text).join('');
      for (const c of state?.modules?.shipment?.containers || []) for (const card of c.cards || []) {
        const items = (card.trackingSection?.dataItems || []).map(i => say(i.values?.[0])), number = items.map(numberIn).find(Boolean), steps = (card.deliveryStepper?.steps || card.deliveryStepper?.stepper?.steps || []), done = steps.filter(x => x.stepStatus === 'COMPLETED');
        if (number || steps.length) parcels.push({ number, company: short(items.find(i => i && numberIn(i) !== number)), stage: steps.length && done.length === steps.length ? 'delivered' : done.length > 1 || number ? 'in_transit' : 'registered', step: say(done.at(-1)?.title), signature: signs(JSON.stringify([card, { service: items.join(' ') }])) || undefined });
      }
    }
    if (!parcels.length) for (const e of doc.querySelectorAll('.tracking-info-details')) if (numberIn(text(e))) parcels.push({ number: numberIn(text(e)), stage: 'in_transit' });
    if (!parcels.length) return { error: 'unread' };
    const want = u.searchParams.get('trackingNumber'), word = first(doc, '.shipment-status');
    if (parcels.length > 1 && !want) return { parcels: parcels.map(p => { const at = new URL(u); at.searchParams.set('trackingNumber', p.number || ''); return { url: at.href }; }) };
    const p = parcels.find(p => p.number === want) || parcels[0];
    return { stage: parcels.length === 1 && said(word) || p.stage, scans: [word, p.step].filter(Boolean).slice(0, 1).map(text => ({ text })), signature: p.signature || parcels.length === 1 && signs(r.text) || undefined, number: p.number, company: p.company, order, shipment: p.number, item: short(first(doc, '.item-title, h3.title-heading')) };
  },
};

// ---- Brother UK: an order's page names its parcel once a tracking label is made ----
const BROTHER_CARRIERS = [
  [/(?:^|\.)royalmail\.com$/i, 'Royal Mail'], [/(?:^|\.)parcelforce\.com$/i, 'Parcelforce Worldwide'], [/(?:^|\.)dpd\.co\.uk$/i, 'DPD UK'], [/(?:^|\.)dpdlocal\.co\.uk$/i, 'DPD Local'],
  [/(?:^|\.)evri\.com$/i, 'Evri'], [/(?:^|\.)myhermes\.co\.uk$/i, 'Evri'], [/(?:^|\.)yodel\.co\.uk$/i, 'Yodel'], [/(?:^|\.)ups\.com$/i, 'UPS'],
  [/(?:^|\.)fedex\.com$/i, 'FedEx'], [/(?:^|\.)dhl\.(?:com|de|co\.uk)$/i, 'DHL'], [/(?:^|\.)tnt\.com$/i, 'TNT'], [/(?:^|\.)gls-group\.(?:com|eu)$/i, 'GLS'], [/(?:^|\.)inpost\.co\.uk$/i, 'InPost'],
];
const BROTHER_TRACK = /(?:^|\.)(?:royalmail\.com|parcelforce\.com|dpd\.co\.uk|dpdlocal\.co\.uk|evri\.com|myhermes\.co\.uk|yodel\.co\.uk|ups\.com|fedex\.com|dhl\.(?:com|de|co\.uk)|tnt\.com|gls-group\.(?:com|eu)|inpost\.co\.uk|aftership\.com)$/i;
const brother = {
  host: /^store\.brother\.co\.uk$/,
  allows: u => brother.host.test(u.hostname) && /^\/account-management\/my-order\/?$/.test(u.pathname),
  async read(ask) {
    let r = await request(ask.url), u = new URL(r.url), doc = parse(r.text);
    // The shop's own sign-in lasts hours, the one of its sign-in service days: still signed in there, the answer is a form for the shop, which a browser sends off by itself.
    // Violentmonkey sends the shop's cookies along a redirect: the service knows the browser only when it is asked by its own address.
    const service = /\.b2clogin\.com$/i.test(u.hostname); if (service) { r = await request(u.href); doc = parse(r.text); }
    const form = service && [...doc.querySelectorAll('form')].find(f => f.querySelector('[name="id_token"], [name="code"]')), to = form && new URL(form.getAttribute('action') || '', u);
    if (to?.protocol === 'https:' && !to.port && brother.host.test(to.hostname)) {
      r = await request(to.href, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, data: String(new URLSearchParams([...form.querySelectorAll('input[name]')].map(i => [i.getAttribute('name'), i.getAttribute('value') || '']))) });
      if (!brother.allows(new URL(r.url))) r = await request(ask.url);
      u = new URL(r.url); doc = parse(r.text);
    }
    if (u.hostname !== 'store.brother.co.uk' && /(?:^|\.)(?:b2clogin\.com|microsoftonline\.com|microsoft\.com)$/i.test(u.hostname)) return { error: 'signin' };
    if (/^\/(?:user\/)?(?:signin|sign-in|identity(?:\.|$)|externallogin)/i.test(u.pathname) || doc.querySelector('form[name="signIn"], form[action*="/user/signin"], input[name="password"]')) return { error: 'signin' };
    if ([403, 429, 503].includes(r.status)) return { error: 'robot' };
    if (r.status === 404) return { error: 'gone' };
    if (!brother.allows(u)) return { error: 'unread' };
    const words = text(doc.querySelector('.my-order-page') || doc.body || doc.documentElement);
    if (/Could not retrieve order details/i.test(words)) return { error: 'gone' };
    const id = u.searchParams.get('id') || '', orderNo = first(doc, '.order-number .value') || (/Order Number:\s*([A-Za-z0-9-]+)/i.exec(words) || [])[1] || id || undefined;
    if (!orderNo) return { error: 'unread' };
    const item = short(first(doc, '.orderlines-info .product-name, .orderline .product-name')) || undefined;
    // The order's own number on the page or its entity id in the address is no parcel's number.
    const bareNo = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''), orders = [orderNo, id].filter(Boolean).map(bareNo);
    const take = s => {
      const text = String(s ?? '').replace(/%[0-9a-f]{2}/gi, m => { try { return decodeURIComponent(m); } catch { return ' '; } }).toUpperCase(), list = text.match(/[A-Z0-9]{8,40}/g) || [];
      return list.filter(n => /\d/.test(n) && !orders.some(o => o && (n === o || n.endsWith(o) || o.endsWith(n)))).sort((a, b) => b.length - a.length)[0];
    };
    const carrierOf = h => (BROTHER_CARRIERS.find(([re]) => re.test(h)) || [])[1];
    const fromLink = (href, label) => {
      let at; try { at = new URL(href, u); } catch { return; }
      if (!/^https?:$/.test(at.protocol)) return;
      // Firefox 162 gives a script no entries() to walk through.
      const entries = []; at.searchParams.forEach((v, k) => entries.push([k, v]));
      const TRACK_KEY = /^(?:tracking(?:_?(?:number|numbers|no|id|code|ref))?|consignment(?:_?(?:number|numbers|no|id|ref))?|parcel(?:_?(?:number|no|id|ref))?|shipment_?tracking_?(?:number|no|id)|waybill(?:_?(?:number|no))?|awb|tracking_?url)$/i;
      const words = /track|parcel|consignment|shipment|deliver/i.test(label), atCarrier = BROTHER_TRACK.test(at.hostname);
      let number;
      for (const [k, v] of entries) if (TRACK_KEY.test(k)) { number = take(v); if (number) break; }
      if (!number && (atCarrier || words)) for (const [k, v] of entries) if (!/^(?:order|page-name)/i.test(k)) { number = take(v); if (number) break; }
      if (!number) for (const part of (at.pathname + '/' + at.hash).split(/[\/=?#&]+/)) { number = take(part); if (number) break; }
      if (!number) number = take(label);
      if (!number) return;
      const company = carrierOf(at.hostname);
      if (!company && !words && !atCarrier) return;
      return { number, company };
    };
    const found = new Map(), add = f => { if (f?.number && !found.has(f.number)) found.set(f.number, f); };
    for (const a of doc.querySelectorAll('a[href]')) add(fromLink(a.getAttribute('href'), text(a)));
    // A tracking link's words, or its number in a script, as the page writes them.
    const copy = doc.body.cloneNode(true); copy.querySelectorAll('script, style, noscript, template').forEach(e => e.remove());
    const parts = [], walk = doc.createTreeWalker(copy, 4); while (walk.nextNode()) { const s = walk.currentNode.nodeValue.trim(); if (s) parts.push(s); }
    const shown = parts.join(' ').replace(/\s+/g, ' '), names = [[/royal mail/i, 'Royal Mail'], [/parcelforce/i, 'Parcelforce Worldwide'], [/\bdpd local\b/i, 'DPD Local'], [/\bdpd\b/i, 'DPD UK'], [/\bevri\b|\bhermes\b/i, 'Evri'], [/\byodel\b/i, 'Yodel'], [/\bups\b/i, 'UPS'], [/\bfedex\b/i, 'FedEx'], [/\bdhl\b/i, 'DHL'], [/\btnt\b/i, 'TNT'], [/\bgls\b/i, 'GLS'], [/\binpost\b/i, 'InPost']];
    for (const m of shown.matchAll(/\b(?:(?:tracking|consignment|waybill|parcel|shipment)(?:\s+(?:number|no\.?|id|code|ref(?:erence)?))?\s*[:#-]\s*|(?:tracking|consignment|waybill|shipment)\s+(?:number|no\.?|id|code|ref(?:erence)?)\s+)([A-Z0-9][A-Z0-9-]{7,40})\b/gi)) {
      const number = take(m[1]); if (!number) continue;
      const near = shown.slice(Math.max(0, m.index - 120), m.index + m[0].length + 120), company = (names.find(([re]) => re.test(near)) || [])[1];
      add({ number, company });
    }
    for (const m of r.text.matchAll(/"([^"\\]{2,80})"\s*:\s*\\*"([^"\\]{4,300})\\*"/gi)) {
      if (!/^(?:tracking|consignment|waybill|shipment|parcel)(?:_?(?:number|no|id|code|url|link))?$|^(?:tracking(?:Number|No|Id|Code|Url|Link)|consignment(?:Number|No|Id)|waybill(?:Number|No)|shipmentTracking(?:Number|No|Id|Url)|parcel(?:Number|No|Id))$/i.test(m[1])) continue;
      const val = m[2].replace(/\\\//g, '/').replace(/\\"/g, '"');
      if (/^https?:\/\//i.test(val)) add(fromLink(val, 'tracking')); else { const number = take(val); if (number) add({ number, company: undefined }); }
    }
    const list = [...found.values()], want = u.searchParams.get('trackingNumber');
    if (list.length > 1 && !want) return { parcels: list.map(f => { const at = new URL(u); at.searchParams.set('trackingNumber', f.number); return { url: at.href, item }; }) };
    const pick = list.find(f => bareNo(f.number) === bareNo(want)) || list[0];
    if (!pick) return { stage: 'registered', scans: [{ text: 'Order placed' }], order: orderNo, item };
    return { stage: 'in_transit', scans: [], signature: signs(r.text) || undefined, number: pick.number, company: pick.company, order: orderNo, shipment: pick.number, item };
  },
};

// ---- companies that answer only on their own page: opened in a background tab, the answer that page gets is read ----
/** A company's words without the person or the address in them. */
const bare = s => String(s ?? '').replace(/^\d{4,6}\s?-\s?(?=\p{L})/u, '').replace(/\*\*/g, '').replace(/\s*\[?\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b\]?/g, '').replace(/\b([A-Z]{2}),? \d{5}(-\d{4})?\b/g, '$1')
  .replace(/[,.:;\s-]*\bsigned (for )?by\b.*$/i, '').replace(/^(.*\bdelivered\b.*?)[,.:;\s-]*\b(received|accepted|collected|taken) by\b.*$/i, '$1').replace(/\s+/g, ' ').trim().slice(0, 300);
const scan = (time, words, place) => ({ time: time || undefined, text: bare(words), place: bare(place) || undefined });
/** One scan alone is as a rule the order of the parcel; not where the words say that the company has it. */
const HAS = /\b(have your parcel|on its way|in transit|arrived|departed|has left|picked up|collected|accepted|processed|sorted)\b/, NOTYET = /\b(not yet|details|label|waiting for|expect)/;
/** Of what the company says, the stage: by its code, else by the newest scan's words. */
const history = (scans, code, more) => {
  scans = inOrder(scans.filter(s => s.text)); const t = plain(scans[0]?.text);
  const stage = code || (/\bhas been delivered\b/.test(t) ? 'delivered' : said(t)) || (/customs/.test(t) && !/released|cleared|complete|paid/.test(t) ? 'customs' : scans.length > 1 || HAS.test(t) && !NOTYET.test(t) ? 'in_transit' : 'registered');
  return { stage, scans, ...(stage !== 'delivered' && more) };
};
/** The days between which it comes; an empty field may hold null or the year 1. */
const days = (to, from) => { const [last, first] = [to, from].map(v => /^20\d\d-\d\d-\d\d/.exec(v ?? '')?.[0]); return last && { due: last, ...(first < last && { dueFrom: first }) }; };
const listed = v => Array.isArray(v) ? v : [], same = (a, b) => String(a ?? '').replace(/[\s.-]/g, '').toUpperCase() === b;
const codes = o => Object.fromEntries(Object.entries(o).flatMap(([stage, all]) => all.split(' ').map(c => [c, stage])));
const FEDEX = codes({ registered: 'OC', accepted: 'PU DO', in_transit: 'AR DP IT RR HA AS CC', out_for_delivery: 'OD', ready_for_pickup: 'HL HP', delivered: 'DL', failed_attempt: 'DE', exception: 'DY SE CA' });
const ROYAL = codes({ delivered: 'EVKOP EVKDN EVNFS EVNOC EVPLC PSPLC', out_for_delivery: 'EVGPD EVKPD', customs: 'EVJIC EVJBA EVJIN', failed_attempt: 'EVNAR EVKAI EVNDN', ready_for_pickup: 'EVNDA EVNAE PSPLA', in_transit: 'EVKLC EVIMC EVIAV EVDAC EVDAV EVIPP EVGID EVHAC EVHOE EVHOI EVIIS EVBAH EVJOE EVJDU EVJIA EVNSR' });
const INPOST = codes({ registered: 'CRE.1001 INF.1006', in_transit: 'MMD.1001 MMD.1002 MMD.1003 MMD.1004 LMD.1002 LMD.3006 LMD.3009 LMD.3005', accepted: 'FMD.1001 FMD.1002', out_for_delivery: 'LMD.1001', ready_for_pickup: 'LMD.1004 LMD.1005 LMD.9001 LMD.3004 LMD.9012', delivered: 'EOL.1001 EOL.1003 EOL.1004', returned: 'LMD.9014 RTS.1001 RTS.1002', exception: 'LMD.9002', failed_attempt: 'LMD.9004 LMD.9006 LMD.9015 LMD.9016 LMD.9017 LMD.9022 EOL.9001' });
/** "9:20am to 1:20pm" in a sentence, on the day it names: today, tomorrow or a date. */
function hoursIn(words, day) {
  const m = /\b(\d{1,2})(?:[:.](\d\d))? ?([ap]m)? ?(?:to|and|until|-|–) ?(\d{1,2})(?:[:.](\d\d))? ?([ap]m)?\b/i.exec(words ?? ''), on = new Date(), date = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', dateStyle: 'short' }).format(d);
  if (!day) { const d = /\b(\d{1,2})(?:st|nd|rd|th)? (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?: (20\d\d))?/i.exec(words ?? ''); if (/\btomorrow\b/i.test(words)) on.setDate(on.getDate() + 1); else if (!/\btoday\b/i.test(words)) { if (!d) return; on.setTime(Date.parse(`${d[1]} ${d[2]} ${d[3] ?? on.getFullYear()} 12:00 UTC`)); } day = date(on); }
  if (!m || !(m[2] || m[3] || m[6]) || !(m[5] || m[6])) return { due: day };
  const at = (h, min = '00', half) => `${day}T${String(half ? +h % 12 + (/p/i.test(half) ? 12 : 0) : +h).padStart(2, '0')}:${min}`;
  return { due: at(m[4], m[5], m[6]), dueFrom: at(m[1], m[2], m[3] ?? m[6]) };
}
/** page: its address for a number; at: where it goes on to; answer: what the page asks; read(answer, number, kept): undefined while it is not the whole. */
const royal = {
  page: n => 'https://www.royalmail.com/track-your-item#/tracking-results/' + n, at: /^https:\/\/www\.royalmail\.com\/track-your-item/, answer: /^https:\/\/api-web\.royalmail\.com\/mailpieces\/(microsummary\/v1\/summary\/|v3\/[^/]+\/events)/,
  read(d, n, kept) {
    const all = JSON.stringify(d?.errors ?? ''); if (/E1142|E1283/.test(all)) return { error: 'unknown' }; if (d?.errors?.length) return { error: 'refused' };
    const m = d?.mailPieces; if (!m?.summary || !same(m.mailPieceId, n)) return;
    const s = m.summary, one = (at, code, words, place) => ({ ...scan(at, /\s(at|by)$/i.test(words ?? '') ? place ? `${words} ${bare(place)}` : /at$/i.test(words) ? words + ' a Royal Mail office' : words.replace(/\s+by$/i, '') : words, place), code });
    kept.words = [s.statusDescription, s.summaryLine].filter(Boolean).join(' ');
    const top = one(s.lastEventDateTime, s.lastEventCode, s.lastEventName, s.lastEventLocationName), scans = listed(m.events).map(e => one(e.eventDateTime, e.eventCode, e.eventName, e.locationName));
    if (top.text && scans.every(x => Date.parse(x.time) < Date.parse(top.time))) scans.unshift(top);
    const e = m.estimatedDelivery ?? kept.estimate, day = /^\d{4}-\d\d-\d\d/.exec(e?.date)?.[0], hour = t => /^\d\d:\d\d/.test(t ?? '') ? day + 'T' + t : t; kept.estimate = e;
    const to = day && hour(e.endOfEstimatedWindow), newest = inOrder(scans)[0], stage = /^(delivered|collected)$/i.test(s.statusCategory ?? '') ? 'delivered' : ROYAL[newest?.code] || (/customs/i.test(s.statusCategory ?? '') && !/released/i.test(s.statusCategory) ? 'customs' : undefined);
    kept.due = to ? { due: to, dueFrom: hour(e.startOfEstimatedWindow) } : { ...(day && { due: day }), ...hoursIn(kept.words, day) };
    const answer = history(scans.map(({ code, ...x }) => x), stage, kept.due);
    if (listed(m.events).length) return answer;
    // The history is behind the page's own button; without it the newest scan is told.
    if (!kept.answer) { let left = 20; const more = setInterval(() => { const b = document.querySelector('#btn-more-details'); if (b || !left--) clearInterval(more); b?.click(); }, 500); }
    kept.answer = answer; kept.wait = 12;
  },
  /** The same out of what the page shows: "Friday 4 December 2026", "06:41", the words, the place. `whole`: with its history. */
  shown(n, kept) {
    if (!decodeURIComponent(location.href).includes(n)) return;
    const lines = (document.body?.innerText ?? '').split(/\n+/).map(s => s.trim()).filter(Boolean), isDay = s => /^(?:mon|tues|wednes|thurs|fri|satur|sun)day,? (\d{1,2}) ([a-z]+) (\d{4})$/i.exec(s ?? ''), isTime = s => /^(\d\d):(\d\d)$/.exec(s ?? ''), scans = [];
    let day, before = lines.length;
    lines.forEach((s, i) => {
      const d = isDay(s), t = isTime(s); if (d) { day = new Date(`${d[1]} ${d[2]} ${d[3]} UTC`).toISOString().slice(0, 10); before = Math.min(before, i); }
      if (!day || !t || !lines[i + 1]) return;
      // What follows the last scan's words can be the page's own next line.
      const next = lines[i + 2], place = next && !isDay(next) && !isTime(next) && (isDay(lines[i + 3]) || isTime(lines[i + 3])) ? next : '', words = lines[i + 1];
      scans.push(scan(instant(day, [+t[1], +t[2]], 'Europe/London'), / (at|by)$/i.test(words) && place ? `${words} ${place}` : words, place));
    });
    const h2 = text(document.querySelector('.tracking-section h2')); if (!scans.length) return h2 ? { stage: said(h2) || 'in_transit', scans: [{ text: bare(h2) }] } : undefined;
    const t = plain(scans[0].text), stage = /^(delivered|collected)\b/.test(t) ? 'delivered' : /^due to be delivered/.test(t) ? 'out_for_delivery' : /attempted|no answer/.test(t) ? 'failed_attempt' : /(available|ready|awaiting).*collect/.test(t) ? 'ready_for_pickup' : undefined;
    kept.sign ||= signs(lines.slice(0, before).join('. ')); return { whole: true, ...history(scans, stage, kept.due?.due ? kept.due : hoursIn(lines.slice(0, before).join(' '))) };
  },
};
const general = {
  page: n => 'https://parcelsapp.com/en/tracking/' + n, at: /^https:\/\/parcelsapp\.com\/en\/tracking\//, answer: /^https:\/\/parcelsapp\.com\/api\/v2\/parcels/,
  // A browser under remote control is told to load the page anew, each time. The day is the company's (delivered_by) or parcelsapp's own forecast.
  read: d => d?.error ? { error: /NO_DATA/.test(d.error) ? 'unknown' : 'refused' } : listed(d?.states).length ? history(d.states.map(s => { const place = bare(s.location), words = bare(s.status); return { ...scan(s.date, place && words.endsWith(', ' + place) ? words.slice(0, -place.length - 2) : words, place), by: d.carriers?.[s.carrier] }; }), d.status === 'delivered' ? 'delivered' : undefined, { ...(days(d.delivered_by) ?? days(d.eta?.period?.[1], d.eta?.period?.[0])), est: true }) : undefined,
};
const COMPANIES = {
  fedex: {
    page: n => 'https://www.fedex.com/fedextrack/?trknbr=' + n, at: /^https:\/\/www\.fedex\.com\/(fedextrack|wtrk\/track)\//, answer: /^https:\/\/api\.fedex\.com\/track\/v2\/shipments/,
    read(d, n) {
      const p = listed(d?.output?.packages).find(p => same(p.trackingNbr, n) || same(p.displayTrackingNbr, n)); if (!p) return;
      const scans = listed(p.scanEventList).filter(s => s.date).map(s => scan(s.date + (/^\d\d:\d\d/.test(s.time) && s.gmtOffset ? `T${s.time}${s.gmtOffset}` : ''), [s.status, s.scanDetails].filter(Boolean).join('. '), s.scanLocation));
      if (!scans.length) return { error: 'unknown' };
      // The hours are the recipient's clock, whatever zone stands behind them.
      const w = p.estDelTimeWindow ?? {}, day = /^\d{4}-\d\d-\d\d/.exec(p.estDeliveryDt)?.[0], wall = t => /^\d{4}-\d\d-\d\dT\d\d:\d\d/.exec(t)?.[0], to = wall(w.estDelTmWindowEnd), hours = to && (!day || to.startsWith(day));
      return history(scans, FEDEX[p.keyStatusCD], { ...((hours || day) && { due: hours ? to : day }), ...(hours && { dueFrom: wall(w.estDelTmWindowStart) }) });
    },
  },
  'royal-mail': royal, parcelforce: royal, usps: general, 'sf-express': general, parcelsapp: general,
  // Its firewall refuses a visitor without the cookies its page sets a moment after asking: loaded once more, the page is answered.
  yunexpress: {
    again: true, page: n => 'https://www.yuntrack.com/parcelTracking?id=' + n, at: /^https:\/\/www\.yuntrack\.com\/parcelTracking/, answer: /^https:\/\/services\.yuntrack\.com\/Track\/Query/,
    read(d, n) { const r = listed(d?.ResultList).find(r => [r.Id, r.TrackInfo?.WaybillNumber, r.TrackInfo?.TrackingNumber].some(x => same(x, n))), last = r?.TrackInfo?.LastTrackEvent ?? {}, zone = /^GMT([+-]\d\d:\d\d)$/.exec(last.GmtProcessTimezone)?.[1]; return r && (listed(r.TrackInfo?.TrackEventDetails).length ? history(r.TrackInfo.TrackEventDetails.map(e => scan(e.CreatedOn + (e.CreatedOn === last.CreatedOn && zone || ''), e.ProcessContent, e.ProcessLocation)), r.Status === 50 ? 'delivered' : undefined, days(r.TrackInfo.EstimatedDeliveryToDate, r.TrackInfo.EstimatedDeliveryFromDate)) : { error: 'unknown' }); }, 
    /** The number at the company that brings it, and that company's page. */
    next(d, n) { const t = listed(d?.ResultList)[0]?.TrackInfo, number = String(t?.TrackingNumber ?? '').toUpperCase(); return /^[A-Z0-9]{8,40}$/.test(number) && !same(number, n) && !same(t.WaybillNumber, number) ? { number, link: String(t.AdditionalNotes ?? '').match(/https:\/\/[^\s"'<>]+/g)?.find(l => l.toUpperCase().includes(number)) } : undefined; },
  },
  speedy: {
    page: n => `https://myspeedy.speedy.bg/pub/tracking/${n}?language=en`, at: /^https:\/\/myspeedy\.speedy\.bg\/pub\/tracking\//, answer: /^https:\/\/myspeedy\.speedy\.bg\/rest\/public\/track\?/,
    read: (d, n) => listed(d?.events).length ? (!d.barcode || same(d.barcode, n)) && history(d.events.map(e => scan(e.dateTime?.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'), e.description, e.place)), d.info?.phase === 'DELIVERED' ? 'delivered' : [134, 1134].includes(d.events.at(-1).operationCode) ? 'ready_for_pickup' : undefined) || undefined : { error: 'unknown' },
  },
  // The page's own server knows how to read DHL's answer: it gets what the answer says of the parcel, without the recipient and the address.
  dhl: {
    page: n => `https://www.dhl.de/en/privatkunden/dhl-sendungsverfolgung.html?piececode=${/^34043\d{13}$/.test(n) ? '00' : ''}${n}`, at: /^https:\/\/www\.dhl\.de\/(?:de|en)\/privatkunden\/[^?#]*verfolg/, answer: /^https:\/\/www\.dhl\.de\/int-verfolgen\/data\/(?:search|shipment)\?/,
    read(d) {
      const all = listed(d?.sendungen); if (!all.length) return d?.rateLimited || d?.isRateLimited ? { error: 'refused' } : undefined;
      if (all.some(s => s.plzBenoetigt || s.versandDatumBenoetigt)) return { error: 'postcode' };
      const only = (o, names) => o && Object.fromEntries(names.filter(n => o[n] !== undefined).map(n => [n, o[n]]));
      return { said: { sendungen: all.map(s => { const t = s.sendungsdetails; return { ...only(s, ['id', 'shipmentSearchBackendError', 'sendungNichtGefunden']), sendungsinfo: only(s.sendungsinfo, ['gesuchteSendungsnummer']), sendungsdetails: t && { ...only(t, ['istZugestellt', 'ruecksendung', 'zielland', 'international', 'produkt']), sendungsnummern: only(t.sendungsnummern, ['sendungsnummer']), zustellung: only(t.zustellung, ['zustellzeitfensterVon', 'zustellzeitfensterBis']), sendungsverlauf: t.sendungsverlauf && { ...only(t.sendungsverlauf, ['status', 'fortschritt', 'datumAktuellerStatus']), events: listed(t.sendungsverlauf.events).map(e => only(e, ['datum', 'status', 'ort'])) } } }; }) } };
    },
  },
  // Yodel's numbers: its tracker is InPost UK's.
  inpost: {
    page: n => 'https://inpost.co.uk/tracking/result?parcel_code=' + n, at: /^https:\/\/inpost\.co\.uk\/tracking\/result/, answer: /^https:\/\/inpost\.co\.uk\/tracking\/api/,
    read(d, n) { if (d?.status === 'not_found') return { error: 'unknown' }; const p = listed(d?.data).find(p => same(p.mainTrackingNumber, n)), events = listed(p?.events); return p && (events.length ? history(events.map(e => scan(e.timestamp, e.eventTitle, e.location?.city)), INPOST[events.toSorted((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0].eventCode]) : { error: 'unknown' }); },
  },
};
/** Mondial Relay answers the script alone, with a token out of its page and the shop's brand out of the pasted link. */
async function mondial(number, brand) {
  const token = (await request('https://www.mondialrelay.fr/suivi-de-colis/')).text.match(/<div id="tracking"[^>]*\btoken="([^"]+)"/)?.[1]; if (!token) return { error: 'refused' };
  const answer = await request('https://www.mondialrelay.fr/api/tracking?' + new URLSearchParams({ shipment: number, postcode: '', brand, codePays: 'fr' }), { headers: { RequestVerificationToken: token } }), x = JSON.parse(answer.text).Expedition;
  if (!x) return { error: 'unknown' };
  const scans = listed(x.Evenements).map(e => scan(e.Date?.slice(0, 19), e.Libelle)), top = plain(inOrder(scans)[0]?.text);
  return scans.length ? { ...history(scans, /^colis livre/.test(top) ? 'delivered' : /disponible|mis a disposition/.test(top) ? 'ready_for_pickup' : /preparation/.test(top) ? 'registered' : undefined, /^20/.test(x.EstimatedDeliveryDate) && { due: x.EstimatedDeliveryDate.replace(/T00:00.*/, '').slice(0, 19) }), ...(signs(answer.text) && { signature: true }) } : { error: 'unknown' };
}
const TAB_MS = 45e3, JOB_MS = 90e3, WATCH_MS = 600e3;
const pause = ms => new Promise(go => setTimeout(go, ms));
let turn = Promise.resolve();
/** One tab at a time, also with the parcels page open twice: the stored job is the turn. */
const inTab = (company, number) => turn = turn.catch(() => {}).then(async () => {
  const job = { key: crypto.randomUUID(), company, number };
  for (;;) {
    if (!(Date.now() - GM_getValue('job')?.at < TAB_MS + 5000)) { GM_setValue('job', { ...job, at: Date.now() }); await pause(150); if (GM_getValue('job')?.key === job.key) return openTab(job.key, COMPANIES[company].page(number)); }
    await pause(1000);
  }
});
const openTab = (key, url, job = 'job', said = 'answer') => new Promise(done => {
  let tab, over;
  const end = answer => { if (over) return; over = true; clearTimeout(timer); GM_removeValueChangeListener(ear); GM_deleteValue(job); GM_deleteValue(said); const { key, ...rest } = answer, next = () => done({ ...rest, closed: !tab || !!tab.closed }); if (!tab || tab.closed) return next(); tab.onclose = next; setTimeout(next, 2000); tab.close(); };
  const ear = GM_addValueChangeListener(said, (name, old, answer) => { if (answer?.key === key) end(answer); }), timer = setTimeout(() => end({ error: 'slow' }), TAB_MS);
  tab = GM_openInTab(url, { active: false, insert: true }); tab.onclose = () => end({ error: 'slow' });
});
/** On a company's page: nothing at all, unless the parcels page has just asked for this company and number, or its reader has just pressed "Open … page" there: then the tab is the reader's and stays. */
function onCompany() {
  let job = GM_getValue('job'), mine;
  if (!COMPANIES[job?.company]?.at.test(location.href) || !(Date.now() - job.at < JOB_MS) || !decodeURIComponent(location.href).split(/[/?&=#]/).some(x => x === job.number || x === '00' + job.number)) { job = mine = GM_getValue('watch'); if (!COMPANIES[job?.company]?.at.test(location.href) || !(Date.now() - job.at < WATCH_MS)) return; }
  const c = COMPANIES[job.company];
  const kept = {}, page = unsafeWindow, out = typeof exportFunction === 'function' ? f => exportFunction(f, page) : f => f; let given, seen = !document.hidden, turned = 0;
  const give = answer => {
    if (given || !answer || mine && answer.error) return; given = true; clearInterval(watch); const { whole, ...told } = answer; if (kept.sign && !told.error) told.signature = true; if (kept.next && !told.error) told.next = kept.next;
    if (mine) { if (GM_getValue('watch')?.at === job.at) GM_deleteValue('watch'); return GM_setValue('watched', { company: job.company, number: job.number, ...told }); }
    GM_setValue('answer', { key: job.key, ...told });
    // The parcels page closes this tab. With that page gone it closes by itself, but never one that was looked at.
    setTimeout(() => { if (!seen) window.close(); }, 3000);
  };
  const heard = (url, status, body) => { try {
    if (given || !c.answer.test(new URL(url, location.href).href)) return;
    if ([0, 401, 403, 405, 429].includes(status)) { turned ||= Date.now(); return; }
    // Sent on to a page of its own, such as "an error has occurred": no answer for this browser.
    if (/^\s*</.test(body)) { turned ||= Date.now(); return; }
    kept.sign ||= signs(body); const d = JSON.parse(body); kept.next ||= c.next?.(d, job.number); give(c.read(d, job.number, kept)); if (kept.answer) kept.since ??= Date.now();
  } catch {} };
  // The page's own questions go out as they are; only their answers are read along.
  const proto = page.XMLHttpRequest.prototype, open = proto.open, fetched = page.fetch;
  proto.open = out(function (...a) { const url = String(a[1]); this.addEventListener('loadend', () => heard(url, this.status, ['', 'text'].includes(this.responseType) ? this.responseText : this.responseType === 'json' ? JSON.stringify((this.wrappedJSObject || this).response) : '')); return open.apply(this, a); });
  page.fetch = out(function (...a) {
    const url = String(a[0]?.url ?? a[0]), answer = fetched.apply(page, a);
    if (c.answer.test(new URL(url, location.href).href)) answer.then(out(r => { const w = r.wrappedJSObject || r; w.clone().text().then(out(t => heard(url, w.status, t))); }), out(() => heard(url, 0)));
    return answer;
  });
  const big = e => { const r = e.getBoundingClientRect(); return r.width > 200 && r.height > 200 && r.bottom > 0 && r.right > 0 && getComputedStyle(e).visibility !== 'hidden'; }, start = Date.now();
  const watch = setInterval(() => {
    // A page that shows its history is read as it stands, when the answer behind it was not.
    if (Date.now() - start > 6000) { const s = c.shown?.(job.number, kept); if (s?.whole) return give(s); }
    if (mine) { if (kept.answer && Date.now() - kept.since > kept.wait * 1000) give(kept.answer); if (Date.now() - start > WATCH_MS) clearInterval(watch); return; }
    if (turned && c.again && !job.again) { clearInterval(watch); GM_setValue('job', { ...job, again: true }); return setTimeout(() => location.reload(), 3000); }
    const now = Date.now(), last = now - start > TAB_MS - 3000; seen ||= !document.hidden;
    if (kept.answer && (last || now - kept.since > kept.wait * 1000)) return give(kept.answer);
    if ([...document.querySelectorAll('iframe[src*="hcaptcha.com"][src*="frame=challenge"], iframe[src*="recaptcha"][src*="bframe"]')].some(big) || turned && now - turned > 4000 && !(c.again && !job.again) || /^access denied/i.test(document.title)) return give({ error: 'refused' });
    if (last) give(c.shown?.(job.number, kept) || { error: turned || /^just a moment/i.test(document.title) || document.querySelector('[name="cf-turnstile-response"][value=""], .cf-turnstile, #challenge-form') ? 'refused' : 'slow' });
  }, 500);
}

// ---- the driver on the day of delivery: where, how many stops before the user's, when; nothing of it is kept ----
const spot = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon) ? { lat, lon } : undefined;
const asJson = r => { try { return JSON.parse(r.text); } catch { throw 'unread'; } };
/** url → the parcel's id and the token of its tracking page: one light question a minute instead of the whole page. */
const maps = new Map();
async function amazonLive({ url }) {
  const u = new URL(url); if (u.protocol !== 'https:' || u.port || u.username || !amazon.allows(u)) return { error: 'unread' };
  for (let turn = 0; turn < 2; turn++) {
    let m = maps.get(u.href);
    if (!m) {
      const r = await request(u.href), at = new URL(r.url), doc = parse(r.text), stop = amazon.stop(r, at, doc); if (stop) return { error: stop };
      if (!amazon.allows(at)) return { error: 'unread' };
      let state = {}; for (const s of doc.querySelectorAll('script[type="a-state"]')) try { if (JSON.parse(s.dataset.aState).key === 'page-state') state = JSON.parse(s.textContent); } catch {}
      m = { origin: at.origin, id: state.trackingId || numberIn(first(doc, '.pt-delivery-card-trackingId')), token: r.text.match(/\bcsrfToken\s*=\s*['"]([^'"\s]{8,400})['"]/)?.[1], home: spot(state.mapTracking?.destinationLatitude, state.mapTracking?.destinationLongitude) };
      if (!m.id || !m.token) return {};
      maps.set(u.href, m);
    }
    const r = await request(m.origin + '/progress-tracker/package/actions/map-tracking-deans-proxy', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' }, data: String(new URLSearchParams({ trackingId: m.id, csrfToken: m.token })) });
    if ([429, 503].includes(r.status)) return { error: 'robot' };
    const body = asJson(r); if (body.responseCode === 'INVALID_TOKEN') { maps.delete(u.href); continue; }
    const d = body.packageLocationDetails; if (!d) return {};
    if (d.trackingObjectState === 'DELIVERED') return { done: true };
    // Amazon writes the time of a position in seconds or in milliseconds.
    const g = d.transporterDetails?.geoLocation, to = d.destinationAddress?.geoLocation, van = g && spot(g.latitude, g.longitude), t = Number(g?.locationTime) || 0;
    return {
      driver: van && { ...van, time: t ? new Date(t > 1e11 ? t : t * 1000).toISOString() : undefined }, home: to && spot(to.latitude, to.longitude) || m.home,
      stops: /^\d+$/.test(d.stopsRemaining ?? '') ? +d.stopsRemaining : d.trackingObjectState === 'YOU_ARE_NEXT' ? 0 : undefined,
    };
  }
  return { error: 'token' };
}
/** DPD's map is a picture: the van stands only in the picture's address. Where that cannot be read, the picture itself is handed over. */
const picture = url => new Promise((done, fail) => GM_xmlhttpRequest({
  method: 'GET', url, timeout: 30000, responseType: 'arraybuffer', onerror: () => fail('offline'), ontimeout: () => fail('slow'),
  onload: r => {
    let van; try { const m = /\/markers\/driver[^()]*\((-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)\)/.exec(decodeURIComponent(new URL(r.finalUrl).pathname)); van = m && spot(+m[2], +m[1]); } catch {}
    const type = /^content-type:\s*(image\/(?:png|jpeg|webp))/im.exec(r.responseHeaders || '')?.[1], bytes = !van && type && r.response instanceof ArrayBuffer && r.response.byteLength < 1e6 ? new Uint8Array(r.response) : undefined;
    done({ status: r.status, van, picture: bytes && `data:${type};base64,${btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''))}` });
  },
}));
/** number → [address, code]: DPD Local answers at an address of its own. */
const dpdKnown = new Map(), dpdSigned = new Set();
const fine = r => { if (r.status === 429) throw 'busy'; return r.status === 200; };
const get = async url => { const r = await request(url, { headers: { Accept: 'application/json' } }); return fine(r) ? asJson(r).data : undefined; };
/** Where DPD answers for a number, or undefined. */
async function dpdAt(number, postcode = '') {
  for (const name of ['dpd', 'dpdlocal']) if (!dpdKnown.has(number)) { const at = `https://apis.track.${name}.co.uk/v1`, code = (await get(`${at}/reference?${new URLSearchParams({ postcode, referenceNumber: number })}`))?.[0]?.parcelCode; if (code) dpdKnown.set(number, [at, code]); }
  return dpdKnown.get(number);
}
const dpdClock = s => { const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d):(\d\d)/.exec(s ?? ''); return m ? instant(m[1], [+m[2], +m[3]], 'Europe/London') : undefined; };
/** DPD UK's own answer. The day, the depot and the hour stand there only for a browser that DPD's page has signed in: by the link in its email, or by the postcode. */
async function dpdOwn(number) {
  const at = await dpdAt(number); if (!at) return { error: 'unknown' };
  const path = `${at[0]}/parcels/${encodeURIComponent(at[1])}`, [p, events] = await Promise.all([get(path), get(path + '/parcelevents')]); if (!p) return { error: 'unread' };
  const scans = inOrder(listed(events).map(e => scan(dpdClock(e.eventDate), e.eventText, /^dpd$/i.test(e.eventLocation ?? '') ? '' : e.eventLocation)).filter(s => s.text)), now = bare(text(parse(p.parcelStatusHtml || p.trackingStatusCurrent || '').body));
  if (now) { if (scans.length) scans[0].text = now; else scans.push({ text: now }); }
  if (!scans.length) return { error: 'unknown' };
  const kind = { 2: 'delivered', 3: 'ready_for_pickup', 6: 'out_for_delivery', 7: 'exception' }[p.parcelStatusType] || (p.outForDeliveryDetails?.outForDelivery || /on the vehicle for delivery|will be with you today/i.test(now) ? 'out_for_delivery' : /not yet received your parcel/i.test(now) ? 'registered' : undefined);
  const stop = p.deliveryDepot?.route?.stop, hour = [stop?.deliveryWindowFrom, stop?.deliveryWindowTo].map(dpdClock), told = String(p.estimatedDeliveryDate ?? '').replace(/^(\d\d)\/(\d\d)\/(\d{4}).*/, '$3-$2-$1'), clock = s => /^([01]\d|2[0-3]):[0-5]\d/.exec(s ?? '')?.[0], [from, to] = [clock(p.estimatedDeliveryStartTime), clock(p.estimatedDeliveryEndTime)];
  const day = /^20\d\d-\d\d-\d\d/.exec(told)?.[0] || readDue(/\bdue for delivery ([^.]+)/i.exec(p.estimatedInstructions ?? '')?.[1] ?? '', ['en-GB'], 'Europe/London').due;
  // A whole working day is no hour: "07:00 to 22:00" says the day only.
  const due = hour[0] && hour[1] ? { due: hour[1], dueFrom: hour[0] } : day && { due: day, ...(from < to && parseInt(to) - parseInt(from) <= 4 && { due: `${day}T${to}`, dueFrom: `${day}T${from}` }) };
  return { ...history(scans, kind, due), signature: signs(JSON.stringify([p, events])) || undefined, signin: !p.deliveryDetails && !day || undefined };
}
async function dpdLive({ number, postcode = '' }) {
  if (!/^[A-Za-z0-9*]{8,40}$/.test(number ?? '')) return { error: 'unread' };
  const at = await dpdAt(number, postcode); if (!at) return { error: 'unread' };
  const [base, code] = at, parcel = () => get(`${base}/parcels/${encodeURIComponent(code)}`); let p = await parcel();
  if (!p?.deliveryDetails) {
    // Signed out: with the postcode DPD's own page signs the browser in; one try for each postcode.
    if (!postcode) return { error: 'postcode' };
    const once = `${number} ${postcode}`; if (!dpdSigned.has(once)) { dpdSigned.add(once); fine(await request(`${base}/track?${new URLSearchParams({ postcode, parcel: number })}`, { headers: { Accept: 'application/json' } })); p = await parcel(); }
    if (!p?.deliveryDetails) return { error: 'signin' };
  }
  const route = p.deliveryDepot?.route, stop = route?.stop, to = p.deliveryDetails.address?.addressPoint;
  const known = { home: to && spot(to.latitude, to.longitude), from: dpdClock(stop?.deliveryWindowFrom), to: dpdClock(stop?.deliveryWindowTo) };
  if (!p.outForDeliveryDetails?.mapAvailable) return known;
  const [round, map] = await Promise.all([route?.routeCode ? get(`${base}/routes/${encodeURIComponent(route.routeCode)}`) : undefined, picture(`${base}/map/route?${new URLSearchParams({ parcelCode: code, size: '600*400', themeEvent: 'none' })}`)]); fine(map);
  const done = round?.completedDeliveryStops, own = stop?.stopNumber;
  return { ...known, driver: map.van, picture: map.picture, stops: Number.isInteger(done) && Number.isInteger(own) ? Math.max(0, own - done - 1) : undefined, minutes: Number.isFinite(stop?.estimatedMinsToStop) ? stop.estimatedMinsToStop : undefined };
}
document.addEventListener('parcels-live-ask', e => {
  let ask; try { ask = JSON.parse(e.detail); } catch { return; }
  const read = { amazon: amazonLive, dpd: dpdLive }[ask.who]; if (!read) return;
  read(ask).catch(e => ({ error: typeof e === 'string' ? e : 'unread' })).then(answer => tell('parcels-live', { ...answer, id: ask.id, at: new Date().toISOString() }));
});

// ---- the page asks, the script answers ----
const shops = [amazon, aliexpress, ebay, brother], wait = []; let open = 0;
const tell = (name, what) => document.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(what) }));
const hello = () => tell('parcels-shops', { version: VERSION, live: true });
function pump() {
  while (open < AT_ONCE && wait.length) {
    const job = wait.shift(); open++;
    job.shop.read(job).catch(e => ({ error: typeof e === 'string' ? e : 'unread' })).then(answer => {
      open--; tell('parcels-answer', { ...answer, id: job.id });
      // Signed out or turned away once: the shop is not asked for the others that wait.
      if (['signin', 'robot'].includes(answer.error)) for (const other of wait.filter(j => j.host === job.host)) { wait.splice(wait.indexOf(other), 1); tell('parcels-answer', { ...answer, id: other.id }); }
      pump();
    });
  }
}
if (Object.values(COMPANIES).some(c => c.at.test(location.href))) return onCompany();
document.addEventListener('parcels-read', async e => {
  let ask; try { ask = JSON.parse(e.detail); } catch { return; }
  const { id, company, number, brand } = ask, plainNumber = /^[A-Z0-9]{8,40}$/.test(number); let answer = { error: 'unread' };
  try { if (plainNumber && company === 'mondial-relay' && /^\w{1,8}$/.test(brand)) answer = await mondial(number, brand); else if (plainNumber && company === 'dpd-uk') answer = await dpdOwn(number); else if (plainNumber && Object.hasOwn(COMPANIES, company)) answer = await inTab(company, number); } catch (error) { if (['offline', 'slow'].includes(error)) answer = { error }; else if (error === 'busy') answer = { error: 'refused' }; }
  tell('parcels-told', { ...answer, id });
});
document.addEventListener('parcels-watch', e => {
  let ask; try { ask = JSON.parse(e.detail); } catch { return; }
  if (Object.hasOwn(COMPANIES, ask.company) && /^[A-Z0-9]{8,40}$/.test(ask.number)) GM_setValue('watch', { company: ask.company, number: ask.number, at: Date.now() });
});
GM_addValueChangeListener('watched', (name, old, d) => { if (d) { GM_deleteValue('watched'); tell('parcels-watched', d); } });
document.addEventListener('parcels-ask', e => {
  let ask, u; try { ask = JSON.parse(e.detail); u = new URL(ask.url); } catch { return; }
  const shop = u.protocol === 'https:' && !u.port && !u.username && shops.find(s => s.allows(u));
  if (!shop) return tell('parcels-answer', { id: ask.id, error: 'unread' });
  wait.push({ id: ask.id, url: u.href, share: ask.share === true, clock: typeof ask.clock === 'string' ? ask.clock : undefined, host: u.hostname, shop }); pump();
});
document.addEventListener('parcels-page', hello);
hello();
})();
