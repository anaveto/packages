// The driver on the day of delivery, from the companies that tell it to a plain request. Nothing of it is kept or logged.
const place = (lat, lon) => Number.isFinite(+lat) && Number.isFinite(+lon) && (+lat || +lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? { lat: +lat, lon: +lon } : undefined;
const count = n => /^\d{1,3}$/.test(n ?? '') ? +n : undefined;

const COMPANIES = {
  /** On the day ArrowXL's tracking page is that of the crew: its drop, the user's drop, the hours, the two markers of the map. */
  'arrow-xl': {
    url: q => `https://askaxl.co.uk/tracking?${q({ upi: 1, postcode: 1 })}`,
    read(html) {
      const top = html.match(/class="hismo-top"[^]*?<\/div>/)?.[0]; if (!top || !/Your delivery crew/.test(top.replace(/\s+/g, ' '))) return {};
      const [crew, own] = [...top.matchAll(/class="delivery-number">\s*(\d+)/g)].map(m => +m[1]);
      const marker = name => { const m = html.match(new RegExp(`marker${name}\\s*=\\s*new google\\.maps\\.LatLng\\((-?[\\d.]+),\\s*(-?[\\d.]+)\\)`)); return m && place(m[1], m[2]); };
      const hours = ['accurate', 'inaccurate'].map(kind => [...html.matchAll(new RegExp(`class=['"]${kind}-drop-window['"]>\\s*((?:[01]\\d|2[0-3]):[0-5]\\d)`, 'g'))].map(m => m[1])).find(h => h.length === 2);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      return { driver: marker('Us'), home: marker('You'), stops: own >= crew ? own - crew : undefined, ...(hours && { from: `${today}T${hours[0]}`, to: `${today}T${hours[1]}` }) };
    },
  },
  /** bpost puts each value into a list of one; the names of a place's parts differ between the projects that read it. */
  bpost: {
    url: q => `https://track.bpost.cloud/track/itemonroundstatus?${q({ itemIdentifier: 1, postalCode: 1 })}`,
    read(text) {
      const round = JSON.parse(text).itemOnRoundStatus ?? {}, one = v => Array.isArray(v) ? v[0] : v, at = o => o ? place(o.latitude ?? o.lat, o.longitude ?? o.long ?? o.lng ?? o.lon) : undefined;
      return { driver: at(one(round.lastKnownLocation)), home: at(one(round.targetLocation)), stops: count(one(round.nrOfStopsUntilTarget)) };
    },
  },
};

/** { at, driver, home, stops, from, to }, each part only where the company gives it, or { error }. */
export async function live({ company, number, postcode } = {}, signal) {
  const c = Object.hasOwn(COMPANIES, String(company)) && COMPANIES[company];
  if (!c || !/^[A-Za-z0-9]{8,40}$/.test(number ?? '')) return { error: 'unread' };
  if (!/^[A-Za-z0-9][A-Za-z0-9 -]{2,9}$/.test(postcode ?? '')) return { error: 'postcode' };
  const url = c.url(names => { const [n, p] = Object.keys(names); return new URLSearchParams({ [n]: number.toUpperCase(), [p]: postcode.trim().toUpperCase() }); });
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])]) });
    if (response.status === 429) return { error: 'busy' };
    if (!response.ok) return { error: 'offline' };
    return { at: new Date().toISOString(), ...c.read((await response.text()).slice(0, 600_000)) };
  } catch (error) { return { error: error instanceof SyntaxError ? 'unread' : 'offline' }; }
}
