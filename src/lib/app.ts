import express from 'express';
import type { Request, Response, NextFunction, Express } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchHiscores } from './hiscores.js';
import { upstreamFetch } from './http.js';
import { wikiPriceFeed } from './priceFeed.js';
import type { PriceFeed } from './priceFeed.js';
import { getMovers, searchItems, getItemDetail, getFlipCandidates, normalizeRange, openMarket } from './prices.js';
import { SECTION_KEYS, SECTIONS } from './sections.js';
import { acceptSync, openSyncStore, readSection } from './sync.js';
import { extractBearerToken } from './auth.js';
import { accountRoutes, authRoutes } from './authRoutes.js';
import { openPlayerAccess } from './playerAccess.js';
import { portfolioRoutes } from './portfolio.js';
import type { Settings } from './settings.js';
import { openAccounts } from './accounts.js';
import { loadWatchlist, openWatchlists, saveWatchlist } from './watchlist.js';
import { httpError, isHttpError } from './errors.js';
import { readFlipsQuery } from '../shared/flipsQuery.js';
import { readMoversQuery } from '../shared/moversQuery.js';
import { clamp, membersFilter, num, queryString } from '../shared/queryValues.js';
import { securityHeaders } from './securityHeaders.js';
import { loadJsonAsset } from './jsonStore.js';
import { authRateLimit, rateLimit } from './rateLimit.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COVERAGE_DIR = path.join(__dirname, '..', '..', 'coverage');

// package.json sits two levels up from dist/lib at runtime and from src/lib in
// the tree, so the same relative path works either way.
const APP_VERSION: string = loadJsonAsset<{ version?: string }>(
  import.meta.url,
  path.join('..', '..', 'package.json'),
/* c8 ignore next - package.json always has a version */
).version ?? 'unknown';

// body-parser tags its own failures; without this they reach the client as
// whatever JSON.parse said, which is internal parser detail.
function bodyParserError(err: unknown): { status: number; message: string } | null {
  const type = (err as { type?: unknown } | null)?.type;
  if (type === 'entity.parse.failed') return { status: 400, message: 'Invalid JSON body' };
  if (type === 'entity.too.large') return { status: 413, message: 'Request body too large' };
  return null;
}

// The single place an error becomes a response. Registered last, so it also
// catches middleware that throws before any route runs - Express's own
// fallback would answer those with an HTML page carrying a stack trace.
// Express 5 passes a rejected async handler's error here too.
export function jsonErrors(err: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  const parseError = bodyParserError(err);
  if (parseError) {
    res.status(parseError.status).json({ error: parseError.message });
    return;
  }

  // Anything not tagged with httpError() is a crash: log it in full and tell
  // the client nothing, because its message is a filesystem path or a parser
  // internal. A tagged error carries a sentence written for the caller,
  // whatever its status - "Hiscores lookup failed" (502) is the answer to the
  // request, not a leak.
  if (!isHttpError(err)) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
    return;
  }

  if (err.statusCode >= 500) {
    console.error(err);
  }
  res.status(err.statusCode).json({ error: err.message });
}

function notFound(_req: Request, res: Response): void {
  res.status(404).json({ error: 'Not found' });
}

export interface AppOptions {
  coverageDir?: string;
  /** Where prices come from. The OSRS Wiki unless a test hands in its own. */
  priceFeed?: PriceFeed;
}

export function createApp(settings: Settings, { coverageDir = COVERAGE_DIR, priceFeed }: AppOptions = {}): Express {
  const fetchUpstream = upstreamFetch(settings.wikiContact);
  const market = openMarket(priceFeed ?? wikiPriceFeed(fetchUpstream));
  const synced = openSyncStore(settings.syncDir);
  const watchlists = openWatchlists(settings.watchlistDir);
  const accounts = openAccounts(settings.usersDir);
  const access = openPlayerAccess(settings, accounts.records, [synced, watchlists]);
  const auth = authRoutes(settings, accounts, access);
  const account = accountRoutes(settings, accounts);
  const portfolio = portfolioRoutes(settings, accounts);

  const app = express();
  app.disable('x-powered-by');

  // Only trust X-Forwarded-* when a proxy is actually in front of us - set
  // TRUST_PROXY=1 (hop count) or a preset like "loopback" for the documented
  // reverse-proxy deployment. Left unset, req.ip stays the socket address and
  // req.secure stays false, which is correct for a direct LAN host.
  if (settings.trustProxy !== null) {
    app.set('trust proxy', settings.trustProxy);
  }

  // The test coverage reports. Their pages run inline scripts, so they are served ahead of the client's CSP.
  app.use('/coverage', express.static(coverageDir));

  app.use(securityHeaders(settings.posture === 'public' && settings.portfolio ? settings.portfolio.url : null));
  app.use(express.json({ limit: '1mb' }));

  // Ahead of the rate limiter so uptime checks are never throttled. The version
  // shows which build is running.
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version: APP_VERSION });
  });

  app.use('/api', rateLimit(settings.rateLimit));

  const authLimiter = authRateLimit(settings.authRateLimit);
  app.get('/api/auth/status', auth.authStatus);
  app.post('/api/auth/register', authLimiter, account.authRegister);
  app.post('/api/auth/login', authLimiter, account.authLogin);
  app.post('/api/auth/token', authLimiter, auth.authMintToken);
  app.get('/api/auth/me', auth.authMe);
  app.post('/api/auth/release', auth.authRelease);
  app.post('/api/auth/bankrolls', auth.authBankrolls);
  app.post('/api/auth/reset-question', authLimiter, account.authResetQuestion);
  app.post('/api/auth/reset-password', authLimiter, account.authResetPassword);
  if (portfolio) {
    app.post('/api/auth/portfolio', authLimiter, portfolio.authPortfolio);
    app.post('/api/auth/portfolio/pending', authLimiter, portfolio.authPortfolioPending);
    app.post('/api/auth/portfolio/link', authLimiter, portfolio.authPortfolioLink);
    app.post('/api/auth/portfolio/new', authLimiter, portfolio.authPortfolioNew);
    app.get('/sso/login', portfolio.ssoLogin);
    app.post('/sso/callback', express.urlencoded({ extended: false, limit: '16kb' }), portfolio.ssoCallback);
  } else {
    app.use('/sso', notFound);
  }

  app.get('/api/hiscores/:username', async (req, res) => {
    const data = await fetchHiscores(fetchUpstream, String(req.params.username));
    res.json(data);
  });

  app.get('/api/ge/movers', async (req, res) => {
    res.json(await getMovers(market, readMoversQuery(req.query)));
  });

  app.get('/api/ge/item/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      throw httpError('Invalid item id', 400);
    }
    const data = await getItemDetail(market, id, normalizeRange(req.query.range));
    res.json(data);
  });

  app.get('/api/ge/search', async (req, res) => {
    const results = await searchItems(market, queryString(req.query.q), membersFilter(req.query.membersOnly),
      clamp(num(req.query.limit, 25), 1, 50));
    res.json(results);
  });

  app.post('/api/sync/leagues', async (req, res) => {
    await acceptSync(synced, access, extractBearerToken(req), req.body);
    res.status(200).json({ ok: true });
  });

  // Each section has a route the plugin posts it to alone, and one its tab reads it from.
  for (const key of SECTION_KEYS) {
    app.post(SECTIONS[key].syncPath, async (req, res) => {
      await acceptSync(synced, access, extractBearerToken(req), req.body, [key]);
      res.status(200).json({ ok: true });
    });
    app.get(SECTIONS[key].readPath, async (req, res) => {
      const username = String(req.params.username);
      await access.mayRead(extractBearerToken(req), username);
      res.json(await readSection(synced, key, username));
    });
  }

  app.get('/api/ge/flips', async (req, res) => {
    res.json(await getFlipCandidates(market, readFlipsQuery(req.query)));
  });

  // Flip Helper watchlist, keyed by character name. Same bearer token as the
  // player GETs above: required once JWT_SECRET is set, open on a guest host.
  app.get('/api/watchlist/:username', async (req, res) => {
    const username = String(req.params.username);
    await access.mayRead(extractBearerToken(req), username);
    const itemIds = await loadWatchlist(watchlists, username);
    res.json({ itemIds });
  });

  app.put('/api/watchlist/:username', async (req, res) => {
    const username = String(req.params.username);
    await access.mayRead(extractBearerToken(req), username);
    const itemIds = await saveWatchlist(watchlists, username, req.body?.itemIds);
    res.json({ itemIds });
  });

  // Anything under /api that no route above matched is a client error, not a
  // static file. Without this it falls through to express.static, misses, and
  // Express answers with an HTML 404 - which the browser client reports as
  // "Server returned HTML instead of JSON. Stop the running tracker...".
  app.use('/api', notFound);

  app.use(express.static(path.join(__dirname, '..', '..', 'public')));

  app.use(jsonErrors);

  return app;
}
