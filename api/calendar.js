const { download, parse, LinkError } = require('../lib/calendar');

/* The link is private, so it arrives in the request body (never the address), and is not logged, stored or cached. */
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const site = req.headers['sec-fetch-site'];
  if (req.method !== 'POST') return res.status(405).json({ error: 'method', message: 'Use POST.' });
  if (site && site !== 'same-origin') return res.status(403).json({ error: 'origin', message: 'Not allowed from another site.' });
  let link; try { link = req.body?.link; } catch {}
  if (typeof link !== 'string' || link.length > 2000) return res.status(400).json({ error: 'bad_link', message: 'Paste the calendar link from the OTTO SPORT app.' });
  try { res.status(200).json(parse(await download(link))); }
  catch (e) {
    if (e instanceof LinkError) return res.status(e.code === 'unavailable' ? 502 : 422).json({ error: e.code, message: e.message });
    console.error('calendar read failed:', e.name);
    res.status(502).json({ error: 'unavailable', message: 'Couldn’t reach OTTO SPORT. Try again in a few minutes.' });
  }
};
