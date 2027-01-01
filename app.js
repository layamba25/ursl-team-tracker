{
const $ = (s, r = document) => r.querySelector(s), view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const web = u => /^https:\/\//.test(u || '') ? esc(u) : '';
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17.2 6.4 20.3l1.2-6.3L3 9.6l6.3-.8z"/></svg>';
const LENS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>';
const PITCH = '<svg viewBox="0 0 900 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d="M450 -50V450M-20 90H110V310H-20M920 90H790V310H920M110 150a62 62 0 0 1 0 100M790 150a62 62 0 0 0 0 100"/><circle cx="450" cy="200" r="105"/><circle cx="450" cy="200" r="4" fill="#ffffff38"/></svg>';
const SITE = 'https://www.ursl-soccer.com/', SCHEDULES = SITE + 'division-schedules';
const ui = { q: '', f: '', form: null };
let L, raw, downloads = null;

/* Followed teams, each with an optional tag. A team the parent added also carries its own name and games.
   Shown at once from this device, then kept privately with the person's account where the page can.
   "dirty" remembers changes the account has not confirmed, so a failed save is sent again next time. */
const KEY = 'ursl-follows', follows = new Map(), dirty = new Set();
try { for (const [k, v] of JSON.parse(localStorage.getItem(KEY) || '[]')) follows.set(k, v); for (const k of JSON.parse(localStorage.getItem(KEY + '-dirty') || '[]')) dirty.add(k); } catch {}
const cache = () => { try { localStorage.setItem(KEY, JSON.stringify([...follows])); localStorage.setItem(KEY + '-dirty', JSON.stringify([...dirty])); } catch {} };
let db = null, path = '', writing = Promise.resolve();
const send = id => {
  writing = writing.then(async () => {
    const v = follows.get(id), ref = db.doc(path + '/' + id);
    await (v ? ref.set(v) : ref.delete());
    if (follows.get(id) === v) { dirty.delete(id); cache(); }
  }).catch(() => say('Saved on this device only for now'));
};
function change(id, value, message) {
  const before = follows.get(id);
  const put = v => { v ? follows.set(id, v) : follows.delete(id); dirty.add(id); build(); cache(); if (db) send(id); };
  put(value); say(message, () => { put(before); draw(); });
}
const typing = () => view.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName);
let stale = false;
const refresh = () => { if (typing()) stale = true; else draw(); };
view.addEventListener('focusout', () => setTimeout(() => { if (stale && !typing()) { stale = false; draw(); } }, 250));
async function connect() {
  const use = n => window.claude?.use ? window.claude.use(n).catch(() => null) : null;
  use('downloads')?.then(d => { downloads = d; if (d) refresh(); });
  const [store, user] = await Promise.all([use('db'), use('user')]);
  const me = store && user ? await user.id().catch(() => null) : null;
  if (!me) return;
  path = 'data/users/' + me;
  store.collection(path).onSnapshot(s => {
    if (s.metadata?.fromCache) return;
    for (const id of [...follows.keys()]) if (!dirty.has(id)) follows.delete(id);
    for (const d of s.docs) if (!dirty.has(d.id)) follows.set(d.id, d.data());
    if (!db) { db = store; for (const id of dirty) send(id); }
    build(); cache(); refresh();
  }, () => {});
}
/* One league made of the league's own list plus the teams this person added. */
function build() {
  const d = { ...raw, divisions: [...raw.divisions], teams: [...raw.teams], games: [...raw.games] };
  for (const [id, v] of follows) if (v.team) {
    d.divisions.push({ id, name: v.team.division || '' });
    d.teams.push({ id, name: v.team.name, divisionId: id, own: true });
    for (const e of v.feed?.events || []) {
      const g = { id: e.id, divisionId: id, date: e.date, time: e.time, field: e.field, status: e.status, was: e.was, feed: true, homeScore: null, awayScore: null }, sc = v.scores?.[e.id];
      if (!e.opp) d.games.push({ ...g, title: e.title, homeId: id });
      else d.games.push(e.home ? { ...g, homeId: id, awayName: e.opp, ...(sc && { homeScore: +sc.us, awayScore: +sc.them }) } : { ...g, awayId: id, homeName: e.opp, ...(sc && { homeScore: +sc.them, awayScore: +sc.us }) });
    }
    for (const g of v.games || []) {
      const n = x => x === '' || x == null ? null : +x, us = n(g.us), them = n(g.them);
      d.games.push(g.home ? { id: g.id, divisionId: id, date: g.date, time: g.time, field: g.field, homeId: id, awayName: g.opp, homeScore: us, awayScore: them }
        : { id: g.id, divisionId: id, date: g.date, time: g.time, field: g.field, awayId: id, homeName: g.opp, homeScore: them, awayScore: us });
    }
  }
  L = new League(d);
}
/* Calendar links from OTTO SPORT. They need our small server to read them, so not inside Claude. */
const canFeed = !window.claude, EVERY = 5 * 6e4, syncing = new Set(), problem = new Map();
async function readLink(link) {
  let r, d;
  try { r = await fetch('api/calendar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ link }) }); d = await r.json(); }
  catch { throw Error(navigator.onLine === false ? 'You’re offline.' : 'Couldn’t reach the schedule. Try again in a few minutes.'); }
  if (!r.ok) throw Object.assign(Error(d.message || 'Couldn’t read the schedule.'), { dead: r.status === 422 });
  return d;
}
/* Keeps games that have passed even if the calendar drops them, and notes what moved. */
function merge(old = [], fresh) {
  const before = new Map(old.map(e => [e.id, e])), ids = new Set(fresh.map(e => e.id)); let moved = 0;
  const events = fresh.map(e => {
    const o = before.get(e.id); if (!o) return e;
    if (o.date !== e.date || o.time !== e.time || o.field !== e.field) { if (e.date >= today()) moved++; return { ...e, was: { date: o.date, time: o.time, field: o.field } }; }
    return o.was ? { ...e, was: o.was } : e;
  });
  return { events: [...old.filter(e => !ids.has(e.id) && e.date < today()), ...events], moved, added: old.length ? fresh.filter(e => !before.has(e.id) && e.date >= today()).length : 0 };
}
async function sync(id, asked) {
  const v = follows.get(id); if (!v?.feed || syncing.has(id)) return;
  syncing.add(id); if (asked) refresh();
  try {
    const d = await readLink(v.feed.link), now = follows.get(id); if (!now?.feed) return;
    const m = merge(now.feed.events, d.events);
    follows.set(id, { ...now, feed: { ...now.feed, events: m.events, at: Date.now() } }); problem.delete(id); dirty.add(id);
    build(); cache();
    const bits = [m.moved && `${m.moved} ${m.moved > 1 ? 'events' : 'event'} changed`, m.added && `${m.added} new`].filter(Boolean);
    if (bits.length) say(`${now.team.name}: ${bits.join(', ')}`); else if (asked) say('Schedule is up to date');
  } catch (e) { problem.set(id, e); if (asked) say(e.message); }
  finally { syncing.delete(id); refresh(); }
}
const syncAll = () => { if (canFeed && L && document.visibilityState === 'visible') for (const [id, v] of follows) if (v.feed && Date.now() - (v.feed.at || 0) > EVERY - 5e3) sync(id); };
document.addEventListener('visibilitychange', syncAll); addEventListener('online', syncAll); setInterval(syncAll, EVERY);
const linkForm = team => `<form id="link" data-team="${esc(team)}" class="panel"><p class="meta">In the OTTO SPORT app, open your team’s calendar, tap <b>Sync</b>, then <b>Copy URL</b>. Paste it here and games will fill in and stay up to date.</p>
  <div class="paste"><input id="feed" name="link" type="text" inputmode="url" required autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="2000" aria-label="Calendar link" placeholder="Paste calendar link"><button class="btn">Connect</button></div>
  <p id="linkerr" role="alert"></p><p class="small">The link is private to your family. It’s kept only on this device and sent only to read the schedule.</p></form>`;
/* The same two boxes start a team on the first screen and on the Add a team page. */
const addForm = (panel, head) => `<form id="add"${panel ? ' class="panel"' : ''}>${head}
  <div class="grid"><label>Team name<input id="aname" name="name" maxlength="60" required autocomplete="off" placeholder="BUSA 7v7"></label><label>Division or age <small>(optional)</small><input id="adiv" name="division" maxlength="60" autocomplete="off" placeholder="3/4th grade boys"></label></div>
  <div class="acts"><button class="btn">Follow this team</button></div></form>`;
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function toggle(id) {
  const n = L.teams.get(id)?.name || 'team';
  follows.has(id) ? change(id, null, `Removed ${n} from your teams`) : change(id, { tag: '', at: Date.now() }, `Following ${n}`);
}
let timer; const say = (m, undo) => {
  const t = $('#toast'); t.textContent = m;
  if (undo) { const b = document.createElement('button'); b.textContent = 'Undo'; b.onclick = () => { t.textContent = ''; undo(); }; t.append(' ', b); }
  clearTimeout(timer); timer = setTimeout(() => t.textContent = '', undo ? 7000 : 2600);
};

const name = id => L.teams.get(id)?.name || 'To be decided';
const div = t => L.divisions.get(t.divisionId) || {};
const day = (d, o = { weekday: 'short', month: 'short', day: 'numeric' }) => new Date(d + 'T12:00').toLocaleDateString('en-US', o);
const clock = t => t ? new Date('2000-01-01T' + t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : 'Time to be set';
const away = d => { const n = new Date(); n.setHours(12, 0, 0, 0); const k = Math.round((new Date(d + 'T12:00') - n) / 864e5); return k === 0 ? 'Today' : k === 1 ? 'Tomorrow' : k > 1 ? `In ${k} days` : 'Earlier'; };
const place = g => { const f = L.fields.get(g.fieldId); return { name: f?.name || g.field || '', url: web(f?.mapUrl) || (f?.address ? 'https://www.google.com/maps/search/?api=1&amp;query=' + encodeURIComponent(f.address) : g.field ? 'https://www.google.com/maps/search/?api=1&amp;query=' + encodeURIComponent(g.field) : '') }; };
const tagOf = id => follows.get(id)?.tag ? `<span class="tag">${esc(follows.get(id).tag)}</span>` : '';
const star = t => `<button class="star" data-follow="${esc(t.id)}" aria-pressed="${follows.has(t.id)}" aria-label="Follow ${esc(t.name)}">${STAR}</button>`;
const row = (t, extra = '') => `<li><a class="go" href="#team-${esc(t.id)}"><h3>${esc(t.name)} ${tagOf(t.id)}</h3><span>${extra || esc(div(t).name || '')}</span></a>${star(t)}</li>`;
const hero = html => `<section class="hero">${PITCH}<div>${html}</div></section>`;
const moved = g => { if (!g.was || g.date < today()) return ''; const w = g.was; return `<span class="tag">Changed</span> was ${w.date !== g.date || w.time !== g.time ? `${day(w.date)}, ${clock(w.time)}` : esc(w.field || 'no field')}`; };
const nextCard = (g, acts = '') => { const p = place(g); return `
  ${g.title ? `<p class="num" style="font-size:clamp(26px,6vw,44px);margin:16px 0">${esc(g.title)}</p>` : `  <div class="sides"><p class="num">${esc(L.side(g, 'home'))}</p><span class="num mid">v</span><p class="num">${esc(L.side(g, 'away'))}</p></div>`}
  <div class="facts"><span>${away(g.date)}, ${day(g.date, { weekday: 'long', month: 'long', day: 'numeric' })}</span><span>${clock(g.time)}</span><span>${esc(p.name || 'Field to be set')}</span></div>
  ${g.was ? `<p style="margin-top:10px">${moved(g)}</p>` : ''}
  <div class="acts">${p.url ? `<a class="btn" href="${p.url}" target="_blank" rel="noopener">Directions</a>` : ''}${acts}</div>`; };

function my() {
  const mine = [...follows.keys()].filter(id => L.teams.has(id));
  if (!mine.length && !raw.teams.length) return hero(`<h1>Follow your child’s team</h1>${addForm(false, '<p style="margin:10px 0 18px;font-size:18px">Type the team’s name, then add its games from the league’s schedule. The next one will be waiting here every time you open this page.</p>')}`);
  if (!mine.length) return hero(`<h1>Find your child’s team</h1><p style="margin:10px 0 18px;font-size:18px">Search for the team, tap the star, and its next game will be waiting here every time you open this page.</p>
    <form id="start" class="search">${LENS}<input id="q0" type="search" placeholder="Try “BUSA 7v7”" aria-label="Team, club, age or format" autocomplete="off"></form>
    <div class="acts"><button class="btn" form="start">Search teams</button></div>`);
  const nexts = mine.map(id => ({ id, g: L.next(id) })).filter(x => x.g).sort((a, b) => (a.g.date + a.g.time).localeCompare(b.g.date + b.g.time));
  const n = nexts[0];
  return hero(n ? `<h1>${n.g.title ? 'Next up' : 'Next game'} ${tagOf(n.id)}</h1>${nextCard(n.g, `<a class="btn ghost" href="#team-${esc(n.id)}">Full schedule</a>`)}`
    : `<h1>No upcoming games</h1><p style="margin-top:10px;font-size:18px">There’s no upcoming game for ${mine.length > 1 ? 'your teams' : esc(name(mine[0]))} yet.${mine.some(id => L.teams.get(id).own) ? ' Open the team to add one.' : ''}</p>`) +
    `<section class="wrap sec"><h2>My teams</h2><ul class="rows">${mine.map(id => { const t = L.teams.get(id), g = L.next(id);
      return row(t, [esc(div(t).name || ''), g && `Next: ${day(g.date)}, ${clock(g.time)}`].filter(Boolean).join('<br>')); }).join('')}</ul></section>`;
}

const filters = () => { const s = new Set(); for (const v of L.divisions.values()) { if (v.format) s.add(v.format); if (v.age) s.add(v.age); } return [...s].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })); };
function find() {
  const f = filters();
  if (!raw.teams.length) return `<section class="wrap sec"><h1>Add a team</h1>${addForm(true, '<p class="meta">The league has no team list online right now, so type the name as you know it.</p>')}</section>`;
  return `<section class="wrap sec"><h1 style="margin-bottom:16px">Find a team</h1>
    <div class="search">${LENS}<input id="q" type="search" value="${esc(ui.q)}" placeholder="Team, club, age or format" aria-label="Search teams" autocomplete="off"></div>
    ${f.length > 1 ? `<div class="chips" role="group" aria-label="Filter">${['', ...f].map(x => `<button data-f="${esc(x)}" aria-pressed="${ui.f === x}">${esc(x || 'All')}</button>`).join('')}</div>` : ''}
    <div id="hits"></div>
    ${addForm(true, '<h2>Add a team yourself</h2><p class="meta">Not in the list? Add it and enter its games as you get them.</p>')}</section>`;
}
function hits() {
  const box = $('#hits'); if (!box) return;
  const r = L.search(ui.q, ui.f ? v => v.age === ui.f || v.format === ui.f : null);
  const n = $('#aname'); if (n && !r.length && document.activeElement !== n && !n.dataset.edited) n.value = ui.q.trim();
  if (!L.teams.size) return box.innerHTML = '';
  box.innerHTML = `<p class="note" role="status">${r.length} ${r.length === 1 ? 'team' : 'teams'}</p>` +
    (r.length ? `<ul class="rows">${r.slice(0, 150).map(t => row(t)).join('')}</ul>${r.length > 150 ? '<p class="note">Showing the first 150. Add a word to narrow it down.</p>' : ''}`
      : '<p class="empty">No team matches that. Try just the club name, or add the team below.</p>');
}

const today = () => new Date().toLocaleDateString('en-CA');
const field = (id, key, label, value, hint = '') => `<label>${label}<input id="d-${key}" data-id="${esc(id)}" data-key="${key}" maxlength="${key === 'tag' ? 24 : 60}" value="${esc(value)}" placeholder="${hint}" autocomplete="off"></label>`;
const ago = t => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} hr ago` : day(new Date(t).toLocaleDateString('en-CA')); };
function feedBar(id) {
  const v = follows.get(id), bad = problem.get(id);
  if (!v?.team) return '';
  if (!canFeed || !v.feed) return `<div class="bar"><span>Games can move, so check the league’s page before you travel.</span><a class="edit sched" href="${SCHEDULES}" target="_blank" rel="noopener">League schedule</a></div>`;
  return `<div class="bar" role="status"><span>${syncing.has(id) ? 'Checking the calendar…' : bad ? `${esc(bad.message)} Showing the schedule from ${ago(v.feed.at)}.` : `From the OTTO SPORT calendar, checked ${ago(v.feed.at)}`}</span><button class="edit" data-sync${syncing.has(id) ? ' disabled' : ''}>Refresh</button></div>${bad?.dead ? linkForm(id) : ''}`;
}
function gameForm(id) {
  const g = ui.form; if (!g || g.team !== id) return '';
  const i = (key, label, type, more = '') => `<label>${label}<input id="g-${key}" name="${key}" type="${type}" value="${esc(g[key] ?? '')}" ${more}></label>`;
  const scores = `<div class="two">${i('us', 'Our score', 'number', 'min="0" max="99" inputmode="numeric"')}${i('them', 'Their score', 'number', 'min="0" max="99" inputmode="numeric"')}</div>`;
  if (g.feed) return `<form id="game" class="panel" autocomplete="off"><h2>Score against ${esc(g.opp)}</h2><div class="grid">${scores}</div><div class="acts"><button class="btn">Save score</button><button type="button" class="btn quiet" data-cancel>Cancel</button></div></form>`;
  return `<form id="game" class="panel" autocomplete="off"><h2>${g.id ? 'Edit game' : 'Add a game'}</h2><div class="grid">
    ${i('opp', 'Opponent', 'text', 'required maxlength="60"')}${i('date', 'Date', 'date', 'required')}${i('time', 'Kick-off', 'time')}${i('field', 'Field', 'text', 'maxlength="100" placeholder="Name or address"')}
    <label>Home or away<select id="g-home" name="home"><option value="1">Home</option><option value=""${g.home ? '' : ' selected'}>Away</option></select></label>
    ${scores}</div>
    <div class="acts"><button class="btn">Save game</button>${g.id ? '' : '<button class="btn quiet" name="more">Save and add another</button>'}<button type="button" class="btn quiet" data-cancel>Cancel</button>${g.id ? '<button type="button" class="btn quiet" data-drop>Delete game</button>' : ''}</div></form>`;
}
function team(id) {
  const t = L.teams.get(id);
  if (!t) return `<section class="wrap sec"><h1>Team not listed</h1><p class="note">This team isn’t in the current season’s list.</p><a class="btn quiet" href="#find">Find a team</a></section>`;
  const v = div(t), on = follows.has(id), all = L.gamesFor(id), n = L.next(id), st = L.standings(t.divisionId);
  const line = g => {
    if (g.title) { const p = place(g); return `<li class="game"><div class="d">${day(g.date)}<small>${g.time ? clock(g.time) : 'All day'}</small></div><div><b>${esc(g.title)}</b><span class="meta">${p.url ? `<a href="${p.url}" target="_blank" rel="noopener">${esc(p.name)}</a>` : ''}</span>${g.was ? `<span class="meta">${moved(g)}</span>` : ''}</div><div class="res num">${g.status === 'cancelled' ? '<small class="L">Cancelled</small>' : ''}</div></li>`; }
    const home = g.homeId === id, done = League.played(g), us = home ? g.homeScore : g.awayScore, them = home ? g.awayScore : g.homeScore, k = us > them ? 'W' : us < them ? 'L' : 'D', p = place(g), opp = home ? g.awayId : g.homeId, them_ = L.side(g, home ? 'away' : 'home');
    return `<li class="game"><div class="d">${day(g.date)}<small>${clock(g.time)}</small></div><div><b>${home ? 'v' : 'at'} ${L.teams.has(opp) ? `<a href="#team-${esc(opp)}" style="color:inherit">${esc(them_)}</a>` : esc(them_)}</b><span class="meta">${p.url ? `<a href="${p.url}" target="_blank" rel="noopener">${esc(p.name)}</a>` : esc(p.name)}</span>${g.was ? `<span class="meta">${moved(g)}</span>` : ''}</div>
      <div class="res num">${g.status === 'cancelled' ? '<small class="L">Cancelled</small>' : done ? `${us}–${them}<small class="${k}">${{ W: 'Won', L: 'Lost', D: 'Drew' }[k]}</small>` : ''}${t.own && !(g.feed && (g.date > today() || g.status === 'cancelled')) ? `<button class="edit" data-edit="${esc(g.id)}" aria-label="${done ? 'Edit' : 'Edit or add score for'} game on ${day(g.date)}">${done ? 'Edit' : g.date <= today() ? 'Add score' : 'Edit'}</button>` : ''}</div></li>`;
  };
  const up = all.filter(g => !League.played(g) && g.date >= today()), past = all.filter(g => !up.includes(g) && !g.title).reverse(), rec = L.record(id), f = follows.get(id);
  return hero(`<p style="font-weight:600">${esc([v.name, t.coach && 'Coach ' + t.coach].filter(Boolean).join(', '))}</p><h1>${esc(t.name)}</h1>
      ${n ? nextCard(n, '') : '<p style="margin-top:12px;font-size:18px">No upcoming game posted.</p>'}
      <div class="acts"><button class="btn${on ? ' ghost' : ''}" data-follow="${esc(id)}" aria-pressed="${on}">${STAR}${on ? 'Following' : 'Follow team'}</button>
      ${t.own ? '<button class="btn" data-edit="">Add a game</button>' : ''}
      ${up.length && (downloads || !window.claude) ? '<button class="btn ghost" id="cal">Add games to calendar</button>' : ''}</div>`) +
    `<div class="wrap">${feedBar(id)}${t.own ? gameForm(id) : ''}
    ${up.length ? `<section class="sec"><h2>Coming up</h2><ul>${up.map(line).join('')}</ul></section>` : ''}
    ${past.length ? `<section class="sec"><h2>Results</h2>${rec.w + rec.d + rec.l ? `<p class="meta">Won ${rec.w}, drew ${rec.d}, lost ${rec.l}</p>` : ''}<ul>${past.map(line).join('')}</ul></section>` : ''}
    ${all.length ? '' : `<p class="empty">${f?.feed ? 'The calendar is connected, but the league hasn’t posted any games to it yet. They’ll appear here when it does.' : t.own ? 'No games yet. Open the league schedule, then add each game with the button above.' : 'No games have been posted for this team yet.'}</p>`}
    ${st.rows.length > 1 ? `<section class="sec"><h2>${esc(v.name || 'Division')} standings</h2><table><thead><tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>D</th><th>L</th><th class="opt">GF</th><th class="opt">GA</th><th>Pts</th></tr></thead><tbody>
      ${st.rows.map((r, i) => `<tr${r.teamId === id ? ' class="me"' : ''}><td>${i + 1}</td><td><a href="#team-${esc(r.teamId)}">${esc(name(r.teamId))}</a></td>${['p', 'w', 'd', 'l'].map(k => `<td>${esc(r[k] ?? '')}</td>`).join('')}<td class="opt">${esc(r.gf ?? '')}</td><td class="opt">${esc(r.ga ?? '')}</td><td>${esc(r.pts ?? '')}</td></tr>`).join('')}
      </tbody></table>${st.posted ? '' : '<p class="note">Worked out here from posted scores, 3 points for a win and 1 for a draw. The league’s own table decides.</p>'}</section>` : ''}
    ${on ? `<section class="sec"><h2>Team details</h2><div class="grid">${t.own ? field(id, 'name', 'Team name', t.name) + field(id, 'division', 'Division or age', f.team.division) : ''}${field(id, 'tag', 'Your tag', f.tag, 'A nickname, or “Saturday team”')}</div>${canFeed && t.own && !f.feed ? `<details><summary>Have an OTTO SPORT calendar link?</summary>${linkForm(id)}</details>` : ''}</section>` : ''}</div>`;
}

let shown = '';
function draw() {
  if (!L) return;
  const h = decodeURIComponent(location.hash.slice(1)) || 'my', tab = h === 'find' || h.startsWith('team-') && !follows.has(h.slice(5)) ? 'find' : 'my';
  document.querySelectorAll('nav a').forEach(a => a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (h === 'find' && shown === 'find' && $('#q')) return hits();
  const f = document.activeElement?.dataset?.follow;
  view.innerHTML = h === 'find' ? find() : h.startsWith('team-') ? team(h.slice(5)) : my();
  hits();
  if (h !== shown) { if (shown) scrollTo(0, 0); shown = h; } else if (f) view.querySelector(`[data-follow="${CSS.escape(f)}"]`)?.focus();
}
addEventListener('hashchange', draw);
view.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const own = follows.get(ui.form?.team);
  if ('edit' in b.dataset) {
    const team = location.hash.slice(6), v = follows.get(team), e_ = v.feed?.events.find(x => x.id === b.dataset.edit), g = e_ ? { ...e_, ...v.scores?.[e_.id], feed: true } : (v.games || []).find(x => x.id === b.dataset.edit);
    ui.form = { home: '1', ...g, team }; draw(); $('#game').scrollIntoView({ block: 'center' }); $(g && g.date <= today() ? '#g-us' : '#g-opp').focus();
  } else if ('sync' in b.dataset) sync(location.hash.slice(6), true);
  else if ('cancel' in b.dataset) { ui.form = null; draw(); }
  else if ('drop' in b.dataset) { const { team, id } = ui.form; ui.form = null; change(team, { ...own, games: own.games.filter(x => x.id !== id) }, 'Game deleted'); draw(); }
  else if (b.dataset.follow) { toggle(b.dataset.follow); const k = b.dataset.follow; draw(); view.querySelector(`[data-follow="${CSS.escape(k)}"]`)?.focus(); }
  else if ('f' in b.dataset) { ui.f = b.dataset.f; view.querySelectorAll('[data-f]').forEach(x => x.setAttribute('aria-pressed', x === b)); hits(); }
  else if (b.id === 'cal') {
    const id = location.hash.slice(6), filename = id + '.ics', data = L.ics(id);
    try {
      if (downloads) await downloads.save({ filename, data });
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'text/calendar' })); a.download = filename; a.click(); }
    } catch { say('The calendar file wasn’t saved'); }
  }
});
view.addEventListener('input', e => {
  if (e.target.id === 'q') { ui.q = e.target.value; hits(); }
  else if (e.target.id === 'aname') e.target.dataset.edited = 1;
  else if (e.target.form?.id === 'game') ui.form[e.target.name] = e.target.value;
});
view.addEventListener('change', e => {
  const { id, key } = e.target.dataset, v = follows.get(id), x = e.target.value.trim(); if (!key || !v) return;
  if (key === 'name' && !x) { e.target.value = v.team.name; return; }
  change(id, key === 'tag' ? { ...v, tag: x } : { ...v, team: { ...v.team, [key]: x } }, 'Saved'); stale = true;
});
view.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target;
  if (f.id === 'start') { ui.q = $('#q0').value; ui.f = ''; location.hash = 'find'; }
  else if (f.id === 'link') {
    const b = $('button', f), err = $('#linkerr', f), link = f.elements.link.value.trim(), old = f.dataset.team; if (b.disabled) return;
    for (const [k, v] of follows) if (v.feed?.link === link && k !== old) { err.textContent = `That calendar is already connected to ${v.team.name}.`; return; }
    b.disabled = true; b.textContent = 'Connecting…'; err.textContent = '';
    readLink(link).then(d => {
      const v = follows.get(old), id = v ? old : uid('my-'), m = merge(v?.feed?.events, d.events);
      problem.delete(id); document.activeElement?.blur();
      change(id, { tag: '', at: Date.now(), games: [], ...v, team: v?.team || { name: d.name, division: '' }, feed: { link, events: m.events, at: Date.now() } }, `Connected ${v?.team.name || d.name}`);
      if (v) draw(); else location.hash = 'team-' + id;
    }, e2 => { b.disabled = false; b.textContent = 'Connect'; err.textContent = e2.message; });
  }
  else if (f.id === 'add') {
    const n = f.elements.name.value.trim(); if (!n) return;
    const id = uid('my-'); ui.q = '';
    change(id, { tag: '', at: Date.now(), team: { name: n, division: f.elements.division.value.trim() }, games: [] }, `Following ${n}`);
    navigator.storage?.persist?.().catch(() => {}); location.hash = 'team-' + id;
  } else if (f.id === 'game') {
    const { team, ...g } = ui.form, v = follows.get(team); if (!v) return;
    const one = s => String(s ?? '').trim();
    if ((one(g.us) === '') !== (one(g.them) === '')) return say('Enter both scores, or leave both empty');
    const game = { id: g.id || uid('g'), opp: one(g.opp), date: g.date, time: g.time || '', field: one(g.field), home: !!g.home, us: one(g.us), them: one(g.them) };
    if (g.feed) {
      const scores = { ...v.scores }; if (game.us === '') delete scores[g.id]; else scores[g.id] = { us: game.us, them: game.them };
      ui.form = null; change(team, { ...v, scores }, 'Score saved'); return draw();
    }
    ui.form = null; change(team, { ...v, games: [...(v.games || []).filter(x => x.id !== game.id), game] }, 'Game saved');
    if (e.submitter?.name === 'more') ui.form = { home: '1', team };
    draw(); if (ui.form) $('#g-opp').focus();
  }
});

async function start(kept) {
  Object.assign(ui, kept || {});
  try {
    const r = await fetch('data/league.json'); if (!r.ok) throw 0;
    raw = await r.json(); build(); if (!raw.teams.length) $('nav a[data-tab=find] span').textContent = 'Add a team';
  } catch {
    view.innerHTML = `<section class="wrap sec"><h1>Schedule not loaded</h1><p class="note">The team list couldn’t be read. Reload the page, or check the league site.</p><a class="btn quiet" href="${SITE}" target="_blank" rel="noopener">Open ursl-soccer.com</a></section>`; return;
  }
  const d = raw;
  $('#foot').innerHTML = `${d.sample ? '<strong>Made-up sample teams and games.</strong> ' : ''}${d.updated ? `Schedule copied from the league site on ${esc(day(d.updated, { month: 'long', day: 'numeric', year: 'numeric' }))}. ` : ''}${d.teams.length ? '' : `The league’s schedule page was empty on ${esc(day(d.checked, { month: 'long', day: 'numeric', year: 'numeric' }))}, so the games here are the ones you add. `}Check <a href="${SITE}" target="_blank" rel="noopener">ursl-soccer.com</a> before you travel, as games can move. Not an official league app.`;
  draw(); connect(); syncAll();
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ ...ui }));
hot?.ready ? hot.ready(start) : start(hot?.data);
}
