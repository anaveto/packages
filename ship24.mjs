// Companies that turn programs away, asked through Ship24's official interface with the reader's own free key.
// https://docs.ship24.com : a number costs one of the plan's parcels once; the very same question again costs nothing.
export const COURIERS = { 'royal-mail': 'gb-post', usps: 'us-post', 'sf-express': 'sf-express', 'mondial-relay': 'mondialrelay' };
const STAGES = { pending: 'pending', info_received: 'registered', in_transit: 'in_transit', out_for_delivery: 'out_for_delivery', failed_attempt: 'failed_attempt', available_for_pickup: 'ready_for_pickup', delivered: 'delivered', exception: 'exception' };
const WHY = { auth_invalid_api_key: 'key', auth_missing_header: 'key', auth_invalid_header: 'key', no_active_subscription: 'plan', quota_limit_reached: 'quota' };

export const isKey = key => typeof key === 'string' && /^apik_[\w-]{10,200}$/.test(key);

/** The answer as the engine words one: { carrier, result }. Throws { why } when there is none. */
export function read(carrier, tracking) {
  const { shipment, events = [] } = tracking ?? {};
  if (!events.length) throw Object.assign(new Error('no scans'), { why: 'new' });
  const stageOf = milestone => STAGES[milestone] ?? 'in_transit';
  // `datetime` ends in Z but holds the local hour; `occurrenceDatetime` carries the real offset.
  const scans = events.map(e => ({ time: e.hasNoTime ? String(e.occurrenceDatetime).slice(0, 10) : e.occurrenceDatetime, location: e.location, description: e.status, stage: stageOf(e.statusMilestone) }));
  // Who wrote each scan, in the shape of the website's answer: one parcel's answer holds the scans of every company on its way, whichever was asked for.
  const raw = events.map(e => ({ status: e.status, timestamp: e.occurrenceDatetime, courier: { translation: { name: [e.sourceCode?.replace(/-tracking$/, ''), e.courierCode] } } }));
  return { carrier, raw, result: { current_stage: stageOf(shipment?.statusMilestone ?? events[0].statusMilestone), expected_delivery: shipment?.delivery?.estimatedDeliveryDate ?? null, events: scans } };
}

export async function official({ number, carrier, postcode, key }, signal, at = 'https://api.ship24.com', ask = fetch) {
  const response = await ask(`${at}/public/v1/trackers/track`, {
    method: 'POST', signal, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    // Every field counts as part of the question: one that comes and goes would cost a second parcel.
    body: JSON.stringify({ trackingNumber: number, courierCode: [COURIERS[carrier]], ...(carrier === 'mondial-relay' && postcode ? { destinationPostCode: String(postcode) } : {}) }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error('Ship24'), { why: WHY[body.errors?.[0]?.code] ?? (response.status === 429 ? 'slow' : 'offline') });
  return read(carrier, body.data?.trackings?.[0]);
}
