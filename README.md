# Kicktipp Viewer

A statistics page for your [Kicktipp](https://www.kicktipp.de) prediction league. It scrapes your league's matches,
results, everybody's tips and (optionally) the betting odds, and turns them into standings history, player profiles,
awards, a matchday "newspaper" and a "what if we had bet real money" ranking.

Runs as a single Docker container that serves the page and keeps the data up to date by itself.
No database, no build step, no npm dependencies. The page itself is in German, just like Kicktipp.

![Standings history](docs/verlauf.png)

| | |
|---|---|
| ![Matchday news](docs/rundschau.png) | ![Awards](docs/awards.png) |
| ![Player profile](docs/spielerprofil.png) | |

## Features

- **Verlauf**: standings and points over the season, per player
- **News**: a generated "Tipp-Rundschau" for every matchday (also shown as a pop-up on each visit)
- **Spieltagspunkte / Spieltag**: points per matchday, everybody's tips per match
- **Was wäre wenn**: the table under other rules (classic 4/3/2, tendency only, exact results only), for any range of
  matchdays, with or without bonus points, and how many places each player would gain or lose
- **Bonus**: public bonus questions, answers, results and points, included in overall standings but not match statistics or matchday wins
- **Statistik / Spielerprofil**: hit rates, favourite results, contrarian tips, points per team, …
- **Awards**: from "Volltreffer-König" to "Durststrecke", with changes since the last matchday highlighted
- **Wettgewinn**: profit/loss if everybody had bet €1 on the outcome of each tip
- **Quoten**: odds vs. how the league tipped
- **Quotenbot**: a reference player that always tips the odds favourite (2:1, 1:1 or 1:2)

The odds-based parts need a Kicktipp login (see below); without it they're simply hidden.

## Try it

```bash
docker build -t kicktipp-viewer .
docker run --rm -p 8080:8080 -e DEMO=true kicktipp-viewer
```

Open http://localhost:8080. `DEMO=true` serves a made-up league (`demo/data.json`) and never contacts Kicktipp.

## Run it for your league

```bash
cp .env.example .env        # set at least KICKTIPP_SLUG
docker compose up -d        # http://localhost:8080
```

or with a published image:

```bash
docker run -d --name kicktipp -p 8080:8080 -v kicktipp-data:/data \
  -e KICKTIPP_SLUG=my-league ghcr.io/knaufk/kicktipp-viewer:latest
```

| Variable | Required | Meaning |
|---|---|---|
| `KICKTIPP_SLUG` | yes | Your league, from the URL `https://www.kicktipp.de/<slug>/` |
| `KICKTIPP_EMAIL`, `KICKTIPP_PASSWORD` | no | Login of a league member, only needed for the betting odds |
| `KICKTIPP_LOGIN_HOST` | no | Kicktipp site the account belongs to, e.g. `www.kicktipp.co.uk` (default `www.kicktipp.de`) |
| `BASIC_AUTH_USER`, `BASIC_AUTH_PASSWORD` | no | Password-protect the page (empty = no protection) |
| `PORT` | no | Port inside the container (default `8080`) |
| `HOST` | no | Bind address (default `0.0.0.0`); use `127.0.0.1` for local Node runs, not inside Docker |
| `ODDS_HOUR` | no | Hour (Berlin time) of the daily full update (default `6`) |
| `DEMO` | no | `true` serves the demo data instead of your league |

Data is stored in the volume `/data` (`data.json`, `odds.json`). Keep the volume: Kicktipp shows bookmaker odds only for the
last and next few matchdays, so older odds can't be fetched again.

### Updates

- **On start:** full update (odds if a login is set, then matches, results and tips).
- **Every 15 minutes:** if a match has ended (kick-off + 2 h) and has no result yet, fetch the public tip overview
  again. Gives up 6 h after the expected end (e.g. postponed matches).
- **Daily from `ODDS_HOUR`:** full update. Odds of matches that have kicked off are frozen at their last value.

Logs go to stdout (`docker logs kicktipp`). Health check: `GET /healthz`.

### Azure Container Apps (with CI/CD)

`infra/azure-setup.sh` creates a cost-optimized setup (one 0.25 vCPU / 0.5 GiB replica, no Log Analytics, a 1 GiB
Azure Files share for `/data`, optional Basic Auth) and connects GitHub Actions via OIDC. After that, every push to `main` runs
the tests, publishes `ghcr.io/<owner>/kicktipp-viewer:sha-<commit>` and rolls it out. Make the GHCR package public (or
add registry credentials to the app) so Azure can pull it. `infra/azure-domain.sh` adds a custom domain with a free
managed certificate. For odds, put the Kicktipp login in `~/.kicktipp-login` (line 1 e-mail, line 2 password,
`chmod 600`) or set `KICKTIPP_EMAIL`/`KICKTIPP_PASSWORD` (plus `KICKTIPP_LOGIN_HOST` if needed); the script stores them as
Container Apps secrets.

```bash
KICKTIPP_SLUG=my-league GITHUB_REPO=me/kicktipp-viewer infra/azure-setup.sh
DOMAIN=tipps.example.de infra/azure-domain.sh          # prints the DNS records
DOMAIN=tipps.example.de infra/azure-domain.sh --bind   # after DNS is set
```

### Exposing it to the internet

The page shows your league members' names and tips. That is the same data a public Kicktipp round already shows, but
on your own domain it is easier to find and you are responsible for publishing it. To protect it, either set
`BASIC_AUTH_USER`/`BASIC_AUTH_PASSWORD` (and put a TLS-terminating reverse proxy in front), or let the reverse proxy
handle authentication. `infra/azure-setup.sh` creates the app without a password unless `BASIC_AUTH_USER` is set; then
it generates a password into `~/.kicktipp-viewer-site-password`. The Kicktipp password is stored in the container's
environment, so don't reuse it anywhere else.

## Development

Requires Node ≥ 22, nothing else.

```bash
export KICKTIPP_SLUG=<slug>
npm run update              # odds (asks for e-mail/password unless set) + export
node export/export.mjs      # matches, results and tips only, no login
npm run serve               # serve the page without updating: http://localhost:8080
npm start                   # serve + update, like the container
npm run demo                # serve the demo data
npm test                    # synthetic parser/scoring regression tests, no network
npm run validate            # compare imported goal-deduction round with fresh Kicktipp standings
```

Data goes to `data/` (or `DATA_DIR`).

For a localhost-only demo without Docker: `HOST=127.0.0.1 npm run demo`.
For your league, create `.env` from `.env.example`, set `KICKTIPP_SLUG` and
`HOST=127.0.0.1`, then run `node --env-file=.env server.mjs`. Node loads the
configuration explicitly with `--env-file`; the npm scripts do not load `.env`.

| Path | Purpose |
|---|---|
| `public/index.html` | The whole page: one file, inline CSS and vanilla JS, reads `data.json` |
| `public/vendor/` | Chart.js and fonts, served locally (no requests to third parties) |
| `server.mjs` | Static file server, optional Basic Auth, update scheduler (container entry point) |
| `auto-update.mjs` | Decides whether an update is needed and runs it |
| `export/export.mjs` | Scrapes the public tip overview → `data.json` (no login) |
| `export/parse.mjs` | Parses matchdays, bonus questions, official standings and scoring rules |
| `public/model.mjs` | Shared scoring and standings calculations for the page and tests |
| `export/fetch-odds.mjs` | Logs in and scrapes the odds of all matchdays → `odds.json` |
| `export/odds-snippet.js` | Alternative: paste into the browser console on the tip submission page to download `odds.json` |
| `export/import-odds-csv.mjs` | Fills missing odds of played matches from a [football-data.co.uk](https://www.football-data.co.uk/germanym.php) CSV (bwin closing odds); never overwrites Kicktipp odds |
| `demo/generate.mjs` | Generates the made-up demo data |

Kicktipp is parsed with regular expressions on its HTML, so a redesign on their side will break the scraper. Kick-off
times are Berlin local time.

## Limitations

- Tested with regular leagues that have matchdays (e.g. Bundesliga), including separate bonus questions. Tournaments, questions embedded in regular matchdays, team standings and other scoring modes may not be parsed correctly.
- Match points come directly from Kicktipp. Goal-deduction scoring (maximum minus the error in home and away goals, with a minimum for the correct tendency) is read from the league's rules and used for the reference bot. Unsupported rules do not generate a reference bot. Legacy/demo data without rules retains category-based scoring.
- Standings include bonus totals and fractional matchday wins reported by Kicktipp for each matchday. Bonus snapshots are not a reconstruction of award dates; Kicktipp may apply the current bonus balance to historical views.
- Odds are the value at the last fetch before kick-off, not necessarily the closing odds.

## Disclaimer

This is an unofficial hobby project, not affiliated with or endorsed by Kicktipp. It reads pages that every league
member can see, with a pause between requests. Check Kicktipp's terms of use and your league's consent before
publishing anything, and use it at your own risk.

## License

[MIT](LICENSE). Bundled third-party files: [Chart.js](https://www.chartjs.org) (MIT), fonts
[Barlow](https://github.com/jpt/barlow) and [Big Shoulders Display](https://github.com/xotypeco/big_shoulders)
(SIL Open Font License 1.1); licenses in `public/vendor/`.
