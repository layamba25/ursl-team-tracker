const test = require('node:test'), A = require('node:assert/strict'), { checkLink, download, parse } = require('../lib/calendar');
const now = new Date('2027-04-01T12:00:00Z');
const cal = (...ev) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:BUSA 7v7', ...ev.flatMap((e, i) => ['BEGIN:VEVENT', 'UID:u' + i, ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
test('links: provider only', () => {
  A.equal(checkLink(' webcal://app.ottosport.ai/x/y.ics ').href, 'https://app.ottosport.ai/x/y.ics');
  A.equal(checkLink('https://calendar.google.com/calendar/r?cid=webcal%3A%2F%2Fapp.ottosport.ai%2Fx.ics').hostname, 'app.ottosport.ai');
  for (const bad of ['', 'hello', 'http://app.ottosport.ai/x', 'https://evil.com/ottosport.ai', 'https://evilottosport.ai/', 'https://ottosport.ai.evil.com/', 'https://a@ottosport.ai/', 'https://ottosport.ai:8080/', 'https://169.254.169.254/', 'file:///etc/passwd'])
    A.throws(() => checkLink(bad), e => !!e.code, bad);
});
test('redirects are checked too', async () => {
  const to = l => async () => new Response(null, { status: 302, headers: { location: l } });
  await A.rejects(download('https://app.ottosport.ai/a', to('http://127.0.0.1/')), { code: 'wrong_site' });
  await A.rejects(download('https://app.ottosport.ai/a', async () => new Response('', { status: 404 })), { code: 'expired' });
  await A.rejects(download('https://app.ottosport.ai/a', async () => new Response('x'.repeat(2e6 + 1))), { code: 'not_calendar' });
});
test('games, practices, time zones', () => {
  const r = parse(cal(['SUMMARY:BUSA 7v7 vs Thurmont Blue', 'DTSTART:20270411T133000Z', 'LOCATION:Field 3\\, Utica Park'],
    ['SUMMARY:Game: Walkersville @ BUSA 7v7', 'DTSTART;TZID=America/New_York:20270418T110000'],
    ['SUMMARY:BUSA 7v7 at Middletown Red', 'DTSTART:20270425T140000', 'STATUS:CANCELLED'],
    ['SUMMARY:Practice @ Utica Park', 'DTSTART:20270413T213000Z', 'LOCATION:Utica Park'],
    ['SUMMARY:BUSA 7v7 picture day', 'DTSTART;VALUE=DATE:20270414']), now);
  A.equal(r.name, 'BUSA 7v7'); const [a, b, c, d, e] = r.events;
  A.deepEqual([a.opp, a.home, a.date, a.time, a.field], ['Thurmont Blue', true, '2027-04-11', '09:30', 'Field 3, Utica Park']);
  A.deepEqual([b.opp, b.time], [undefined, '17:30']); A.equal(b.title, 'Practice @ Utica Park');
  A.deepEqual([c.title, c.time], ['BUSA 7v7 picture day', '']);
  A.deepEqual([d.opp, d.home, d.time], ['Walkersville', true, '11:00']);
  A.deepEqual([e.opp, e.home, e.status], ['Middletown Red', false, 'cancelled']);
});
test('opponent-only titles and winter time', () => {
  const r = parse(cal(['SUMMARY:vs Thurmont', 'DTSTART:20270110T140000Z'], ['SUMMARY:@ Urbana', 'DTSTART:20270117T140000Z']), now);
  A.equal(r.name, 'BUSA 7v7'); A.deepEqual(r.events.map(g => [g.opp, g.home, g.time]), [['Thurmont', true, '09:00'], ['Urbana', false, '09:00']]);
});
test('weekly practice with one moved', () => {
  const r = parse(cal(['SUMMARY:Practice', 'DTSTART:20270406T180000', 'RRULE:FREQ=WEEKLY;COUNT=3']).replace('END:VCALENDAR', 'BEGIN:VEVENT\r\nUID:u0\r\nRECURRENCE-ID:20270413T180000\r\nDTSTART:20270414T183000\r\nSUMMARY:Practice\r\nEND:VEVENT\r\nEND:VCALENDAR'), now);
  A.deepEqual(r.events.map(g => g.date + ' ' + g.time), ['2027-04-06 18:00', '2027-04-14 18:30', '2027-04-20 18:00']);
  A.equal(new Set(r.events.map(g => g.id)).size, 3);
});
test('a web page is not a calendar; an empty calendar is fine', () => {
  A.throws(() => parse('<html>'), { code: 'not_calendar' }); A.deepEqual(parse(cal(), now), { name: 'BUSA 7v7', events: [] });
});
