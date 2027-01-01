/* Reads a team calendar link from OTTO SPORT (formerly Demosphere) into plain games and events. */
const ICAL = require('ical.js');
const { createHash } = require('node:crypto');

const HOSTS = ['ottosport.ai', 'demosphere.com', 'demosphere-secure.com'];
const ZONE = 'America/New_York'; // the league plays in Maryland
const MAX_BYTES = 2e6, MAX_EVENTS = 400;

class LinkError extends Error { constructor(code, message) { super(message); this.code = code; } }

/* Only the provider's own https addresses, so this can't be used to reach anything else. */
function checkLink(text) {
  let u;
  try {
    u = new URL(String(text || '').trim().replace(/^webcals?:/i, 'https:'));
    const inner = u.hostname === 'calendar.google.com' && u.searchParams.get('cid');
    if (inner) u = new URL(inner.replace(/^(webcals?|http):/i, 'https:'));
  } catch { throw new LinkError('bad_link', 'That doesn’t look like a link. Copy the whole address from the OTTO SPORT app.'); }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || !HOSTS.some(h => u.hostname === h || u.hostname.endsWith('.' + h)))
    throw new LinkError('wrong_site', 'That link isn’t from OTTO SPORT. In its app, open your team’s calendar and copy the sync link.');
  return u;
}

async function download(link, get = fetch) {
  let u = checkLink(link);
  const signal = AbortSignal.timeout(12000);
  for (let hop = 0; hop < 4; hop++) {
    const r = await get(u, { redirect: 'manual', signal, headers: { accept: 'text/calendar, text/plain;q=0.5', 'user-agent': 'TeamTracker/1.0 (calendar subscription)' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = checkLink(new URL(r.headers.get('location'), u).href); continue; }
    if ([401, 403, 404, 410].includes(r.status)) throw new LinkError('expired', 'OTTO SPORT no longer accepts this link. Copy a fresh one from its app.');
    if (!r.ok) throw new LinkError('unavailable', 'OTTO SPORT didn’t answer properly. Try again in a few minutes.');
    const parts = []; let size = 0;
    for await (const c of r.body) { size += c.length; if (size > MAX_BYTES) throw new LinkError('not_calendar', 'That calendar is too large to read.'); parts.push(c); }
    return Buffer.concat(parts).toString('utf8');
  }
  throw new LinkError('unavailable', 'OTTO SPORT kept redirecting that link.');
}

const two = n => String(n).padStart(2, '0');
const local = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function wall(t, tzid) {
  const date = `${t.year}-${two(t.month)}-${two(t.day)}`;
  if (t.isDate) return { date, time: '' };
  let ms = null;
  if (t.zone === ICAL.Timezone.utcTimezone || /^(etc\/)?(utc|gmt|z)$/i.test(tzid || '')) ms = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute);
  else if (t.zone?.component) ms = t.toUnixTime() * 1000;
  if (ms === null) return { date, time: `${two(t.hour)}:${two(t.minute)}` };
  const p = Object.fromEntries(local.formatToParts(ms).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const same = s => clean(s).toLowerCase();
const NOT_TEAM = /^(team )?(practi[cs]e|training|meeting|try-?outs?|party|pictures?|photos?|game|match|scrimmage|event|clinic|camp|tournament)\b/i;
/* "A vs B" or "A @ B". A place after "@" is not an opponent. */
function sides(title, place) {
  let m = title.match(/^(.*?)(?:^|\s+)(?:vs?\.?|versus)\s+(.+)$/i);
  if (m && !/^(practi[cs]e|training)\b/i.test(m[1])) return { home: m[1].trim(), away: m[2].trim() };
  m = title.match(/^(.*?)(?:\s*@\s*|\s+at\s+|^at\s+)(.+)$/i);
  if (m && !NOT_TEAM.test(m[1]) && !(place && (same(place).startsWith(same(m[2])) || same(m[2]).startsWith(same(place))))) return { home: m[2].trim(), away: m[1].trim() };
  return null;
}

function parse(text, now = new Date()) {
  let cal;
  try { cal = new ICAL.Component(ICAL.parse(text.slice(text.indexOf('BEGIN:VCALENDAR')))); if (cal.name !== 'vcalendar') throw 0; }
  catch { throw new LinkError('not_calendar', 'That link opened, but it isn’t a calendar. Use the calendar’s sync link rather than the address of a web page.'); }
  const day = n => new Date(now.getTime() + n * 864e5).toISOString().slice(0, 10), from = day(-240), to = day(400);
  const all = cal.getAllSubcomponents('vevent').map(c => new ICAL.Event(c)), moved = all.filter(e => e.isRecurrenceException()), out = [];
  const add = (e, start, key) => {
    const tzid = e.component.getFirstProperty('dtstart')?.getParameter('tzid'), when = wall(start, tzid);
    if (when.date < from || when.date > to || out.length >= MAX_EVENTS) return;
    const raw = clean(e.summary), field = clean(e.location);
    const cancelled = /^cancell?ed$/i.test(clean(e.component.getFirstPropertyValue('status'))) || /\bcancell?ed\b/i.test(raw);
    const title = clean(raw.replace(/[[(*\s-]*\b(cancell?ed|rescheduled|postponed)\b[\])*:\s-]*/ig, ' ').replace(/^(league )?(game|match)\s*[:–-]\s*/i, '')) || 'Event';
    out.push({ id: 'f' + createHash('sha1').update(key).digest('hex').slice(0, 14), title, field, ...when, ...(cancelled && { status: 'cancelled' }), ...sides(title, field) });
  };
  for (const e of all) {
    if (e.isRecurrenceException() || !e.startDate) continue;
    if (!e.isRecurring()) { add(e, e.startDate, e.uid || e.summary + e.startDate); continue; }
    for (const x of moved) if (x.uid === e.uid) e.relateException(x);
    const it = e.iterator(); let t, n = 0;
    while ((t = it.next()) && n++ < 1000 && t.toString().slice(0, 10) <= to) { const o = e.getOccurrenceDetails(t); add(o.item, o.startDate, e.uid + t); }
  }
  /* The followed team is the name that turns up in the most games. */
  const calName = clean(cal.getFirstPropertyValue('x-wr-calname')), count = new Map();
  for (const g of out) for (const s of [g.home, g.away]) if (s) { const k = same(s), c = count.get(k) || { name: s, n: 0 }; c.n++; count.set(k, c); }
  const top = [...count.values()].sort((a, b) => b.n - a.n || same(calName).includes(same(b.name)) - same(calName).includes(same(a.name)))[0];
  const bare = out.some(g => g.home === '' || g.away === ''), us = bare ? '' : top?.name || '';
  const events = out.map(({ home, away, ...g }) => {
    if (home === undefined) return g;
    if (same(home) === same(us)) return { ...g, opp: away, home: true };
    if (same(away) === same(us)) return { ...g, opp: home, home: false };
    return g; // another team's game, kept as a titled event
  }).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  return { name: us || calName || 'My team', events };
}

module.exports = { checkLink, download, parse, LinkError };
