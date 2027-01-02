import type { Request, Response, NextFunction } from 'express';

// Wiki item icons and the portfolio's /sso/me are the only cross-origin
// resources the UI loads. Scripts and styles stay same-origin; innerHTML is
// used for markup, not inline JS.

function csp(portfolioUrl: string | null): string {
  const connectSrc = portfolioUrl === null ? "'self'" : `'self' ${new URL(portfolioUrl).origin}`;
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' https://oldschool.runescape.wiki data:",
    "font-src 'self'",
    `connect-src ${connectSrc}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/** portfolioUrl is the portfolio's address when portfolio login is on. */
export function securityHeaders(portfolioUrl: string | null): (req: Request, res: Response, next: NextFunction) => void {
  const policy = csp(portfolioUrl);
  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', policy);
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    // Only advertise HSTS to clients that reached us over HTTPS - req.secure is
    // true for direct TLS, or behind a proxy when TRUST_PROXY is set and
    // X-Forwarded-Proto is https. A plain-HTTP LAN host never sends it.
    if (req.secure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  };
}
