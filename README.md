# OSRS Tracker

A lightweight LAN dashboard for Old School RuneScape. It combines character
hiscores, quest, achievement diary, combat achievement, and collection log
progress synced from RuneLite, Grand Exchange market views, item charts, and
a Flip Helper in one responsive app.

The server and browser code are TypeScript compiled with `tsc`. The backend uses
Node/Express; the frontend is framework-free HTML, CSS, and ES modules.

Project page: <https://ronovo.github.io/projects/personal-runescape-tracker/>

## Features

### Character

Look up a player's Jagex hiscores by username:

- Combat level, total level, and total XP
- Skill levels, XP, and ranks
- Boss kill counts, minigame scores, and other ranked activities

The **Quests**, **Diaries**, **Combat Achievements**, and **Collection Log**
tabs are the exception: Jagex's hiscores don't expose any of them, so all four
read the state the Ronovo's Sync Tool RuneLite plugin syncs instead.

- **Hiscores**
- **Boss Kills**
- **Quests**
- **Achievement Diaries**
- **Combat Achievements**
- **Collection Log**

See [Plugin sync](#plugin-sync) if any of those tabs have no data.

### Leagues Tasks

Browse a player's completed tasks from the Leagues Task Plugin, sent to the
tracker by Ronovo's Sync Tool the same way as Quests and the Collection Log above.

The Leagues Task Plugin is a fun way to spice up your OSRS journey by completing tasks from a list compiled from all the previous OSRS Leagues events.
See [Plugin sync](#plugin-sync) if the page has no data.

### Grand Exchange

Browse and filter Wiki market data.

- 24-hour risers and fallers with clearly labeled price changes
- High Volume and Random quick views
- F2P toggle on the view toolbar, plus a collapsible filter drawer with price, daily-volume, freshness (incl. max trade age), membership, and sorting controls
- Item-name search with direct links into the Flip Helper
- Responsive item-count choices for desktop and mobile

Each item page includes current high/low prices, a range-aware SVG history
chart, daily volume, trade freshness, after-tax margin, ROI, buy-limit profit,
capital requirements, and alchemy values.

### Flip Helper

Scan the market for buy-low/sell-high opportunities, and star items to keep them on your watchlist. Every scan
method here ranks by profit, so this is where the more specific searching happens:

- After-tax profit, ROI, buy-limit profit, GP/hr, capital, volume, age, and confidence
- Penny Arcade, High Margin, Best ROI, GP / Hour, Best Overall, Fits My Bankroll, and Watchlist presets
- F2P toggle on the preset toolbar, and a collapsible filter drawer
  - Bankroll, Price, Volume, Profit, ROI, Margin Vs. 24h Average, Trade Age and Membership
- A calculator that can load any result and return to its original page

GE tax is 2% of the sale price, floored and capped at 5,000,000 gp. Known
tax-exempt items and charged/dosed variants are handled server-side.

Confidence flags combine volume, trade age, and how unusual the current margin
is compared with its 24-hour average.

> The Wiki API reports completed trades, not live offers. Always verify the
> actual in-game GE offer box before committing money.

## Plugin sync

Jagex publishes skills and kill counts, but not which quests you have finished,
what achievement diary tiers you've completed, your combat achievement tasks,
or what is in your collection log. All of those come from the
[Ronovo's Sync Tool](https://github.com/Ronovo/Ronovos-Sync-Tool) RuneLite
plugin, which posts to dedicated `/api/sync/*` endpoints. Completed Leagues
tasks are tracked in the [Leagues Tasks](https://github.com/Ronovo/Leagues-Task-Plugin)
plugin; the Sync Tool reads them from it and sends them, and the Leagues Tasks
start menu's **Sync Progress** button asks the Sync Tool to do that. **Sync
Everything** uses `/api/sync/leagues` and may include every section; each
other sync button posts to its own route and carries only that section.
Whichever sections a full-sync request omits are left untouched, keeping
whatever that player last synced for them.

Configure the URL and token first, in the Sync Tool's **Sync Settings** card
(see [Authentication](#authentication-three-postures-one-token-type)), then from the Sync Tool's sidebar:

- **Sync Tasks** - posts to `/api/sync/tasks` with only your completed league tasks, read from the Leagues Tasks plugin.
- **Sync Quests** - posts to `/api/sync/quests` with only your quest states.
- **Sync Collection Log** - there is no sidebar Collection Log button. Open
  the in-game **Collection Log** and click **Sync** in its top-right corner.
  That posts to `/api/sync/collectionlog`. If the log is not open and nothing
  has ever been captured, the Sync Tool tells you to open it first.
- **Sync Achievement Diary** - posts to `/api/sync/diaries` with only achievement diary tier completion.
- **Sync Combat Achievements** - posts to `/api/sync/combatachievements` with only combat achievement task completion
  and total CA points.
- **Sync Everything** - posts to `/api/sync/leagues` with every section in one request. Collection log
  is included only if it was already captured (open the log and use its Sync
  button first); otherwise that section is omitted so the server keeps the last dump.

A section a player has never synced answers 404, and its tab shows the
plugin's setup steps. A section that was synced with nothing in it is not the
same thing: it answers 200 and its tab shows it as empty (`Synced, with no
combat achievements.`), so a skilling account with no boss kills reads as
synced, not as missing.

No sync ever wipes a section by leaving it out. The same protection covers a
list section (completed tasks, quests, diaries) sent as an explicit **empty**
array when something is already stored: that is treated as "nothing to
update," not as "clear what's stored." Today's plugin leaves an empty list out
of the request instead of sending it, so this guards against other callers. A
stored section the server can no longer read (say RuneLite added a quest
state) is dropped with a warning in the log instead of blocking that player's
reads and syncs.

## Run locally

```bash
npm ci      # or: npm install
npm start
```

Node 24+ (see `.nvmrc`; `nvm use` picks it up). Open `http://localhost:4123`.

The server binds to `0.0.0.0`, so another device on the same network
can open `http://<computer-address>:4123`.

`npm start` builds both TypeScript targets and then runs `dist/server.js`. Set
the `PORT` environment variable to override port 4123.

### Authentication (three postures, one token type)

Every credential is a JWT signed with `JWT_SECRET`. There is no separate shared-secret
path. `LAN_MODE` picks the deployment posture:

| Env | Posture | Behaviour |
|---|---|---|
| `JWT_SECRET` + `LAN_MODE=1` | **LAN** | Server mints one stable LAN token (any player, no account) and prints it on startup. |
| `JWT_SECRET` only | **Public** | Per-player accounts; each personal token is scoped to that player's RSNs. |
| neither | **Guest** | Hiscores + Grand Exchange only. Sync POSTs fail closed with 401. |

#### LAN / friend group

```powershell
$env:JWT_SECRET = "a-long-random-secret"
$env:LAN_MODE = "1"
npm start
```

```bash
JWT_SECRET=a-long-random-secret LAN_MODE=1 npm start
```

The server prints the token on startup:

```
LAN mode - stable plugin/browser API token:
  eyJhbGciOiJIUzI1NiJ9...
```

- **Browser** - open the tracker on the LAN host; it stores the token automatically.
- **RuneLite** - paste the printed token (or click **Copy plugin token** in the header) into Ronovo's Sync Tool's **Sync Settings → API Token**.

The token is the same every restart as long as `JWT_SECRET` is unchanged.
`SYNC_ALLOWED_USERS=zezima, other` still limits which RSNs it can sync or read.

**Never set `LAN_MODE` on an internet-exposed host** - `GET /api/auth/status`
returns the LAN token to any caller. Use public posture there.

#### Public website

```powershell
$env:JWT_SECRET = "a-long-random-secret"
npm start
```

Use HTTPS in production. Registration and sign-in are enabled; the LAN token
is not mintable. Sign in stores an account token in the browser automatically. The
app emits `Strict-Transport-Security` on HTTPS responses automatically - set
`TRUST_PROXY=1` so it fires when TLS is terminated at a reverse proxy.

Each player:

1. Opens the tracker and uses **Sign in** / **Register** in the header (Playing as is hidden until then). Accounts are a username (3-20 letters, numbers, `_` or `-`) and password (8-128 characters with at least one symbol), plus a security question picked when registering; **Forgot password?** resets the password with its answer, and a reset stops every token issued before it. Usernames are public: registering says when one is taken, and **Forgot password?** says when there is no such account.
2. Clicks **Copy plugin token** and pastes it into Ronovo's Sync Tool's **Sync Settings → API Token** in RuneLite
3. Logs into OSRS and syncs. The first sync as a character claims its name for the login, and the first sync from a Jagex account binds that Jagex account to the login. Every character you sync with the same token is claimed by the same login, and one login can hold several Jagex accounts. A Jagex account already bound to another login is refused.

With `PORTFOLIO_SSO_URL` (the portfolio's address) and `PORTFOLIO_SSO_PUBLIC_KEY`
(printed by the portfolio's `python sso.py`) set, the header offers to log in with a portfolio account. It reads
**Log in as** and the portfolio username when this browser is logged in to the portfolio. The first portfolio
login here asks whether to link a tracker account the player already has, by logging in to it once, or to make a
new one named after the portfolio username, with a number added if that name is taken. Every later portfolio
login from any device opens the linked account. A new account has no password of its own, so the portfolio is
the only way into it. Without those two settings the app runs on its own.

That JWT is scoped to the RSNs claimed this way - syncing or reading another player's data returns 403. Tokens last ~90 days; sign in again and copy a fresh one from **Copy plugin token**. Playing as only chooses whose data you are viewing; it does not grab a name.

To give a name up, play as it and click **Release** beside **Claimed** in the header, then click again to confirm. Releasing deletes that player's synced data and Flip watchlist from the server. Bankrolls stay, and so does the login's tie to the Jagex account. Whoever syncs as that name next claims it.

**RSN ownership is first-come-first-served.** Sync binds a character name using
the `accountHash` in the request body, which the RuneLite plugin derives from
the logged-in Jagex account - but the server has no Jagex-side proof of
ownership. A direct API caller could bind an *unclaimed* name to their own
login; the real owner would then get a 403 until that login releases the
name, or an admin deletes `data/users/rsn-claims/<rsn>.json`, the file that
decides who holds it. Claimed names are safe. If you run a public instance, know this
tradeoff; a future version may cross-check the name against Jagex hiscores.

#### Ronovo's Sync Tool settings (both postures)

- **Server URL** - base URL only (`http://localhost:4123` or `https://your-host`). Only `http://` and `https://` are accepted.
- **API Token** - the value from **Copy plugin token** in the tracker header (the printed token on a LAN host; a personal token after sign-in on a public host)

Hiscores and Grand Exchange stay public. Character plugin tabs, Leagues Tasks, and Flip watchlist require auth when `JWT_SECRET` is configured.

On a server without accounts (guest or LAN), registering, logging in and both password reset steps answer 404 `Accounts are not enabled on this server`.

Two limits guard accounts, both counted in memory by the running server. Five wrong passwords in a row lock that username for a minute, whoever sends the sixth: `Too many wrong passwords. Wait a minute and try again.` (429). And the server makes at most 20 new accounts in any 10 minutes: `Too many new accounts right now. Try again in a few minutes.` (429). Accounts made by a portfolio login do not count toward that.

Optional hardening:

- `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` - in-process cap on `/api/*` (default 120/min per IP). Set `RATE_LIMIT_MAX=0` to disable.
- `AUTH_RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_WINDOW_MS` - stricter cap on every `/api/auth/*` credential route (default 10/min). Each request counts once per IP, route and submitted username, and once per route and username alone, so guesses at one account spread over many addresses still hit the cap.
- `TRUST_PROXY` - set to `1` (or a preset like `loopback`) **only** when a reverse proxy actually terminates connections in front of the app. It makes rate limiting key on the real client IP and lets HSTS fire behind the proxy. Leave it unset for a direct LAN host - trusting `X-Forwarded-For` when nothing sets it lets clients spoof their IP.
- `WIKI_API_CONTACT` - contact string added to the outbound User-Agent on OSRS Wiki API calls. Defaults to the project repo URL.
- `SYNC_DATA_DIR` / `WATCHLIST_DATA_DIR` / `USERS_DATA_DIR`: where synced player files, Flip Helper watchlists and accounts are kept. Default to `data/sync`, `data/watchlist` and `data/users`.
- Security headers: `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-DNS-Prefetch-Control: off`, a CSP that allows wiki icons and, with portfolio login on, the portfolio's origin for `/sso/me`, and `Strict-Transport-Security` on any response served over HTTPS.

## API

Player GETs and watchlist writes require Bearer auth when `JWT_SECRET` is
configured. Sync POSTs always require it.

Every `/api` response is JSON, including errors: `{ "error": "..." }` with the
status code. An unexpected server error sends the generic `Internal error`, so internal text
(filesystem paths, parser messages) never reaches a client; a failed call to the Wiki or Jagex
says which upstream request failed (502).

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | none | Uptime check; ahead of the rate limiter, used by the Docker `HEALTHCHECK` |
| GET | `/api/auth/status` | none | Posture (`guest`/`public`/`lan`) + the LAN token |
| POST | `/api/auth/register` | none | Create account (public posture only) |
| POST | `/api/auth/login` | none | Sign in, returns an account token (public posture only) |
| POST | `/api/auth/token` | JWT bearer (public) / none (LAN) | Mint a plugin token |
| GET | `/api/auth/me` | JWT bearer | Current account + claimed RSNs |
| POST | `/api/auth/release` | JWT bearer | Give up the claim on `{ "rsn": ... }` and delete that player's synced data and watchlist |
| POST | `/api/auth/reset-question` | none | The security question for a username |
| POST | `/api/auth/reset-password` | none | New password, given the security answer |
| POST | `/api/auth/portfolio` | none | Trade the one-time code from a portfolio login for a JWT |
| POST | `/api/auth/portfolio/pending` | none | The portfolio username of a first portfolio login waiting for a choice |
| POST | `/api/auth/portfolio/link` | none | Link an existing account to that portfolio login, given its password, and sign in |
| POST | `/api/auth/portfolio/new` | none | Make a new account for that portfolio login and sign in |
| POST | `/api/auth/bankrolls` | JWT bearer | Merge this browser's Flip bankrolls with the account's |
| GET | `/sso/login` | none | Start a portfolio login (only when portfolio login is set up) |
| POST | `/sso/callback` | none | Where the portfolio posts its signed login token back |
| GET | `/api/hiscores/:username` | none | Jagex hiscores lookup |
| GET | `/api/collectionlog/:username` | bearer if auth configured | Collection log from the last plugin sync |
| GET | `/api/ge/movers` | none | 24h GE risers/fallers |
| GET | `/api/ge/item/:id` | none | Item detail + price history |
| GET | `/api/ge/search` | none | Item name search |
| POST | `/api/sync/leagues` | bearer | Full plugin sync (all sections) |
| POST | `/api/sync/tasks` | bearer | Completed league tasks only |
| POST | `/api/sync/quests` | bearer | Quest progress only |
| POST | `/api/sync/collectionlog` | bearer | Collection log only |
| POST | `/api/sync/diaries` | bearer | Achievement diary tiers only |
| POST | `/api/sync/combatachievements` | bearer | Combat achievements only |
| GET | `/api/quests/:username` | bearer if auth configured | Quest progress from the last plugin sync |
| GET | `/api/diaries/:username` | bearer if auth configured | Achievement diary tier progress from the last plugin sync |
| GET | `/api/combatachievements/:username` | bearer if auth configured | Combat achievement progress from the last plugin sync |
| GET | `/api/leagues/:username` | bearer if auth configured | Leagues task progress from the last plugin sync |
| GET | `/api/ge/flips` | none | Flip Helper scanner |
| GET | `/api/watchlist/:username` | bearer if auth configured | Flip Helper watchlist for this character |
| PUT | `/api/watchlist/:username` | bearer if auth configured | Replace this character's Flip Helper watchlist |

## Run it with Docker

```bash
docker build -t osrs-tracker .
docker run -d \
  --name osrs-tracker \
  --restart unless-stopped \
  -p 4123:4123 \
  -e JWT_SECRET=a-long-random-secret \
  -e LAN_MODE=1 \
  -e SYNC_ALLOWED_USERS= \
  -v osrs-tracker-data:/app/data \
  osrs-tracker
```

### Updates in Docker

On every start the container runs `docker/git-sync.sh` before the app. It fetches the latest
commit on GitHub `main`, so a pushed commit goes live on the next restart without rebuilding the
image. When that commit hasn't been built yet it runs `npm ci` and `npm run build` first, and a
failed build is tried again on the next start. If GitHub can't be reached the app starts on the
code it already has.

| Variable | What it does | Default in the image |
|---|---|---|
| `REPO_URL` | The repo to pull. Set it empty to run exactly what is in the image. | This repo on GitHub |
| `REPO_BRANCH` | Branch to pull | `main` |
| `SYNC_DIR` | Folder the code is pulled into | The app folder |
| `BUILD_CMD` | Runs after pulling a commit that hasn't been built yet | `npm ci`, `npm run build`, test files removed |

The image sets `NODE_ENV=production`. Outside Docker, set it too on any host
that is not a local dev box - the app has its own JSON error handler, but
`NODE_ENV` is what stops Express's fallback from ever adding a stack trace.

`docker logs osrs-tracker` shows the printed LAN token. Drop `LAN_MODE=1` for a
public host (accounts instead of a shared token).

The `-v` flag keeps player data - synced tasks, quests, collection log, and
Flip Helper watchlists - in a named Docker volume, outside the container.
Without it, all of it lives only inside the container and is lost the next
time it's removed - including by the update steps below.

To rebuild a checked-out copy after pulling updates:

```bash
git pull origin main
docker build -t osrs-tracker .
docker rm -f osrs-tracker
docker run -d --name osrs-tracker --restart unless-stopped -p 4123:4123 -e JWT_SECRET=a-long-random-secret -e LAN_MODE=1 -v osrs-tracker-data:/app/data osrs-tracker
```


## Development

```bash
npm run typecheck      # Check server and client without writing output
npm run lint           # ESLint, type-aware (see eslint.config.mjs)
npm run build          # Build dist/ and browser JavaScript
npm run build:server   # Build the Express server and copy its JSON asset
npm run build:client   # Compile src/client and src/shared into public/client and public/shared
npm test               # Build server and client, run both node:test suites
npm run test:coverage  # Same, measured with c8: an HTML report in coverage/ts that fails below 100%
npm start              # Build, then run the server (see npm run stop below)
npm run stop           # Free the port by killing whatever is listening on it
npm run restart        # stop, then start - for picking up a fresh build/config
npm run scrape:quests  # Refresh src/lib/quest-metadata.json from the wiki
npm run scrape:combatachievements  # Refresh combat achievement metadata from the wiki
npm run import:leagues -- <path>   # Refresh leagues-task-metadata.json from the plugin's leagues_tasks.json
npm run import:account-rules       # Read the account rules again from the installed ronovo_portfolio_auth (needs Python)
```

### Coverage

`npm run test:coverage` builds with source maps so c8 reports against the TypeScript in `src/`, and counts every
file, including the ones no test loads (`.c8rc.json`). The Docker image builds the report and serves it at
`/coverage/`, under the landing page in `coverage-index/`, the `ronovos-coverage-index` submodule, with this repo's
`coverage-reports.json`. The coverage pages are served ahead of the app's Content Security Policy because they run inline
scripts. Failing tests or low coverage don't stop the image build; the report shows what is missing.

## Data sources

- [Jagex Hiscores](https://secure.runescape.com/m=hiscore_oldschool/) for character data
- The Ronovo's Sync Tool RuneLite plugin for quests, achievement diaries, combat achievements and the collection log, and for league tasks completed in the Leagues Task Plugin
- [OSRS Wiki Real-time Prices](https://oldschool.runescape.wiki/w/RuneScape:Real-time_Prices) for Grand Exchange data
- [OSRS Wiki](https://oldschool.runescape.wiki/) for collection log item icons

These services are public and keyless; no API keys are required.

The two bundled fonts (Cinzel and Rubik, subset to latin) are self-hosted under
SIL OFL 1.1 - see [public/fonts/README.md](public/fonts/README.md) and the
`OFL-*.txt` licence files beside them.

## Security

Report vulnerabilities privately - see [SECURITY.md](SECURITY.md).

## License

BSD 2-Clause - see [LICENSE](LICENSE).

