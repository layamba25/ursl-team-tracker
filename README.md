# URSL team tracker

Follow a youth soccer team: next game, field, schedule, results and changes.

- `index.html`, `app.js`, `app.css`, `league.js`: the app. No build step; followed teams are kept in the browser.
- `api/calendar.js`, `lib/calendar.js`: optional, for families who have one. Reads an OTTO SPORT calendar link (sent in the request body, never stored or logged) and returns games and events. Only OTTO SPORT / Demosphere addresses are accepted.
- `data/league.json`: optional league-wide teams, games and standings. Empty while the league publishes none.

`npm test` runs the calendar tests. After changing a file listed in `sums.txt`, regenerate it with
`sha1sum index.html app.css app.js league.js api/calendar.js lib/calendar.js icon-180.png > sums.txt`; the build checks it.

## Put it online

Import this repository in Vercel (Add New, Project) and keep the suggested settings; `vercel.json` holds the rest. Every push to `main` then updates the app. Or run `npx vercel --prod` in this folder.

Not an official league or OTTO SPORT app.
