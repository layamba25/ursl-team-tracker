/* League logic with no page code: search, schedule and standings. Also loaded by the tests. */
{
const norm = s => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/(\d+)\s*(?:v|vs|x)\s*(\d+)/g, '$1v$2').replace(/\bu[\s-]+(\d+)/g, 'u$1').replace(/[^a-z0-9]+/g, ' ').trim();
const two = n => String(n).padStart(2, '0');
const stamp = d => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
const played = g => Number.isFinite(g.homeScore) && Number.isFinite(g.awayScore);

class League {
  constructor(d) {
    this.raw = d;
    this.divisions = new Map(d.divisions.map(x => [x.id, x]));
    this.teams = new Map(d.teams.map(x => [x.id, x]));
    this.fields = new Map((d.fields || []).map(x => [x.id, x]));
    this.games = [...d.games].sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')));
    this.index = d.teams.map(t => {
      const v = this.divisions.get(t.divisionId) || {};
      return { t, name: norm(t.name), all: ' ' + norm([t.name, t.club, t.coach, v.name, v.age, v.format].join(' ')) };
    });
  }
  /* A side is a listed team, or just a name when a parent typed the opponent in. */
  side(g, which) { return this.teams.get(g[which + 'Id'])?.name || g[which + 'Name'] || 'To be decided'; }
  record(id) {
    const n = { w: 0, d: 0, l: 0 };
    for (const g of this.gamesFor(id)) if (played(g)) { const k = (g.homeScore - g.awayScore) * (g.homeId === id ? 1 : -1); n[k > 0 ? 'w' : k ? 'l' : 'd']++; }
    return n;
  }
  /* Every word must match the start of a word, in any order: "7v7 busa" finds BUSA in a 7v7 division. */
  search(q, divisionFilter) {
    const words = norm(q).split(' ').filter(Boolean);
    return this.index.filter(x => (!divisionFilter || divisionFilter(this.divisions.get(x.t.divisionId) || {})) && words.every(w => x.all.includes(' ' + w)))
      .sort((a, b) => (b.name.startsWith(words[0] || '') - a.name.startsWith(words[0] || '')) || a.name.localeCompare(b.name, 'en', { numeric: true })).map(x => x.t);
  }
  gamesFor(id) { return this.games.filter(g => g.homeId === id || g.awayId === id); }
  /* A game stays "next" until 90 minutes after kick-off, so it is still there at the field. */
  next(id, now = new Date()) {
    const cut = stamp(new Date(now - 90 * 6e4));
    const open = this.gamesFor(id).filter(g => !played(g) && g.status !== 'cancelled' && g.date + 'T' + (g.time || '23:59') >= cut);
    return open.find(g => !g.title) || open[0]; // a titled event (practice, pictures) only when no game is left
  }
  last(id) { return this.gamesFor(id).filter(played).pop(); }
  standings(divisionId) {
    const v = this.divisions.get(divisionId);
    if (v?.standings?.length) return { posted: true, rows: v.standings };
    const rows = new Map(this.raw.teams.filter(t => t.divisionId === divisionId).map(t => [t.id, { teamId: t.id, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 }]));
    for (const g of this.games) {
      if (g.divisionId !== divisionId || !played(g)) continue;
      for (const [id, f, a] of [[g.homeId, g.homeScore, g.awayScore], [g.awayId, g.awayScore, g.homeScore]]) {
        const r = rows.get(id); if (!r) continue;
        r.p++; r.gf += f; r.ga += a;
        if (f > a) { r.w++; r.pts += 3; } else if (f === a) { r.d++; r.pts++; } else r.l++;
      }
    }
    return { posted: false, rows: [...rows.values()].sort((a, b) => b.pts - a.pts || (b.gf - b.ga) - (a.gf - a.ga) || b.gf - a.gf) };
  }
  ics(id) {
    const x = s => String(s ?? '').replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n'), c = s => s.replace(/[-:]/g, '');
    const fold = s => s.match(/.{1,60}/gu).join('\r\n ');
    const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//URSL team tracker//EN'];
    for (const g of this.gamesFor(id)) {
      if (g.status === 'cancelled' || played(g)) continue;
      const day = new Date(g.date + 'T12:00'); day.setDate(day.getDate() + 1);
      const f = this.fields.get(g.fieldId);
      out.push('BEGIN:VEVENT', `UID:${g.id}@ursl-team-tracker`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`);
      /* Floating local time: kick-off shows as the league posts it. */
      if (g.time) out.push(`DTSTART:${c(g.date)}T${c(g.time)}00`, 'DURATION:PT1H');
      else out.push(`DTSTART;VALUE=DATE:${c(g.date)}`, `DTEND;VALUE=DATE:${c(stamp(day).slice(0, 10))}`);
      out.push(`SUMMARY:${x(g.title || this.side(g, 'home') + ' v ' + this.side(g, 'away'))}`);
      if (f || g.field) out.push(`LOCATION:${x([f?.name || g.field, f?.address].filter(Boolean).join(', '))}`);
      out.push('END:VEVENT');
    }
    return [...out, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
  }
}
League.played = played; League.norm = norm;
if (typeof module === 'object') module.exports = League; else window.League = League;
}
