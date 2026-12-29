// What both handlers share. A parcel's number stands in no address and no log.
/** The JSON a page of this server posted, or null after the refusal is written. */
export async function posted(request, response, most = 4_000_000) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  const refuse = (code, error) => { response.statusCode = code; response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ error })); return null; };
  if (request.method !== 'POST') return refuse(405, 'POST only');
  // Another site's page cannot send this type without asking first, and is never allowed to.
  if (!/^application\/json\b/.test(request.headers['content-type'] ?? '')) return refuse(415, 'JSON only');
  try {
    let body = request.body;
    if (body === undefined) {
      const chunks = []; let size = 0;
      for await (const chunk of request) { if ((size += chunk.length) > most) return refuse(413, 'Too long'); chunks.push(chunk); }
      body = Buffer.concat(chunks).toString();
    }
    if (typeof body === 'string') body = JSON.parse(body);
    return body && typeof body === 'object' ? body : refuse(400, 'Not readable');
  } catch { return refuse(400, 'Not readable'); }
}
