# Changelog

## Unreleased

- GitHub Pages project page under `docs/`
- The `SYNC_TOKEN` startup check from 1.0.0 is gone: the setting is simply ignored now.
- Usernames are public: password reset says when there is no such account, and login usernames are capped at 20
  characters like registration.
- An account can hold more than one Jagex account: each sync with a new `accountHash` binds it, and each RSN is
  claimed on its own. `POST /api/auth/release` gives up an RSN and deletes that player's synced data and watchlist.
- A section that was synced empty reads as empty, not as never synced.
- Account rules follow `ronovo_portfolio_auth` 2.0.0: the username, password and security answer rules, the scrypt
  cost of a new password hash, a one-minute lock after five wrong passwords in a row, and at most 20 new accounts in
  any 10 minutes. `npm run import:account-rules` reads them from the package, and a test holds the tracker to them.
- `LAN_MODE` takes `1` or `true` for on and `0`, `false` or blank for off, and the server refuses to start on
  anything else. Before, any value turned LAN mode on, `0` included.
- The server refuses to start when `PORTFOLIO_SSO_URL` is not a URL.
- An account token is no longer accepted on a LAN server.
- Movers and flip rows are worked out again whenever the price feed has new prices, so they are at most about
  5 minutes old, not 10.
- A server without `JWT_SECRET` says so when it starts, not on the first sync it refuses.
- Fixed: two accounts syncing one unclaimed RSN at the same moment could both be listed as holding it; a sync under
  way could write a player's data back after a release deleted it; the login lock could be dodged by padding the
  username with a zero-width character; a portfolio link that stopped half way left the account unable to link;
  `?range=constructor` on an item page asked the Wiki for a timestep that does not exist; a blank part in
  `?ids=4151,` was read as item 0.
- Fixed in the browser: Grand Exchange cards showed a stray code comment; Release could give up a different name
  than the one the header asked about; a watchlist answer that arrived after switching player landed on the new
  player; a slow header draw could put an old sign-in back; a page that failed while drawing said the load failed;
  one failed status read left the page a guest until a reload. A watchlist read the server refuses now blanks the
  list, and the release message gets its own row in a narrow header.

## 1.0.0 - 2026-08-29

- Single JWT auth: `JWT_SECRET` signs every token. `LAN_MODE=1` mints one stable
  wildcard token (any player, no account) that the server prints on startup and
  the browser adopts automatically - replaces `SYNC_TOKEN`.
- **BREAKING:** `SYNC_TOKEN` removed; the server refuses to start if it is still
  set. Use `JWT_SECRET` + `LAN_MODE=1` for a LAN host. The token value changes.
  Existing ~90-day personal JWTs keep working.
- JWT plugin sync auto-claims the in-game RSN and binds one Jagex `accountHash` per site login (alts share that hash).
  Claiming happens only through that sync - the `POST /api/auth/claim-rsn` endpoint is gone, since a browser
  cannot prove ownership of a character name. The session bar now shows claim state as a readout, not a button.
- Require a Bearer token for player GETs and Flip watchlist writes when `JWT_SECRET` is configured
- Optional `SYNC_ALLOWED_USERS` allowlist (applies to the LAN wildcard token), security headers, and `/api` rate limiting
- Session-bar sign-in for public hosts; LAN hosts show a one-click copy-plugin-token button
- Hardening: stricter per-account rate limit on `/api/auth/{login,register,token}`
  (`AUTH_RATE_LIMIT_MAX`, default 10/min), email/password length caps, `TRUST_PROXY`
  opt-in for reverse-proxy deployments, HSTS on HTTPS responses, `WIKI_API_CONTACT`
  in the outbound User-Agent, and 5xx responses no longer echo internal error text
- `GET /api/health` for uptime checks and the Docker `HEALTHCHECK`; `SIGTERM`/`SIGINT`
  graceful shutdown
