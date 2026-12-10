/**
 * Node server for the HAYAI web app.
 *
 * - Public website (`/en/…`, `/ar/…`, `/preview`) is rendered on the server,
 *   so crawlers that never run JavaScript (Googlebot's first pass, GPTBot,
 *   ClaudeBot, PerplexityBot…) receive the full HTML: H1, price, JSON-LD.
 * - The admin dashboard (`/dashboard`, `/login`) is served as the normal
 *   client-side app from the same process (see app.routes.server.ts).
 * - robots.txt / llms.txt / sitemaps live in the CMS and are proxied here, so
 *   they are served from the website root where crawlers look for them.
 *
 * Environment:
 *   PORT                (default 4000)
 *   API_BASE_URL        (default https://api.hayaihealthcare.com/api/v1)
 *   WEBSITE_SERVER_KEY  sent as `X-Website-Key` on server→API calls; never to browsers
 *   SITE_URL            public origin (default https://hayaihealthcare.com)
 *   NG_ALLOWED_HOSTS    extra comma-separated host names allowed to be rendered
 *   GTM_ID              tag manager container; unset means no container is printed
 *   GTM_ENV_PARAMS      `gtm_auth=…&gtm_preview=…&gtm_cookies_win=x` for staging
 *   AUTH_MODE           `cookie` moves the dashboard session to the API's
 *                       HttpOnly cookie; anything else keeps today's bearer
 *                       token. Default bearer
 *   CSP_REPORT_ONLY     `1` stops enforcing the content policy
 *   FIREBASE_WEB_CONFIG the Firebase web app's config as one line of JSON,
 *                       with `vapidKey` added — turns on browser
 *                       notifications for admins. Unset: the dashboard does
 *                       not offer them. Public by design, not a secret
 *   HSTS_INCLUDE_SUBDOMAINS  `1` extends HSTS to every subdomain
 *   META_PIXEL_ID       the Meta (Facebook) pixel id. Unset: no pixel. It only
 *                       loads after CONSENT_COOKIE grants advertising, so it
 *                       also stays off while CONSENT_COOKIE is unset
 *   GOOGLE_MAPS_BROWSER_KEY  a browser key for Maps JavaScript + Geocoding,
 *                       restricted by HTTP referrer to this site. Turns on
 *                       the dashboard's map picker (pins for doctors and
 *                       clinic branches). Unset: admins type coordinates or
 *                       paste a Google Maps link instead. Public by design
 *   CONTENT_SIGNAL      the `Content-Signal` line added to every group of
 *                       robots.txt that has none. Default
 *                       `search=yes, ai-input=yes, ai-train=yes`; `off` adds none
 */
import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse
} from '@angular/ssr/node';
import express, { NextFunction, Request, Response } from 'express';
import compression from 'compression';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { ATTRIBUTION_PARAMS, careCategoryOf, safePageLocation } from './app/features/site/tracking-params';
import { htmlToMarkdown } from './app/features/site/server/html-to-markdown';
import { Readable } from 'node:stream';

const browserDistFolder = join(import.meta.dirname, '../browser');

const API_BASE_URL = (process.env['API_BASE_URL'] || 'https://api.hayaihealthcare.com/api/v1').replace(/\/+$/, '');
const WEBSITE_KEY = process.env['WEBSITE_SERVER_KEY'] || '';
// A CSP source with a path matches that path and nothing below it, so
// `https://api…/api/v1` would block `/api/v1/admin/users` the moment the
// policy stops being report-only. connect-src takes the origin.
// Enforced by default. A policy nobody enforces protects nobody, and the
// violations the live site reports were measured and fixed rather than left
// to a report endpoint that does not exist. Set CSP_REPORT_ONLY=1 to fall
// back to reporting — one Supervisor line and a restart, no rebuild — if a
// tag added later turns out to need an origin that is not on the list.
// Which session the dashboard should use — see
// docs/backend-contract/auth-session-cookie-2026-10-12.md. It is a server
// setting rather than a build constant on purpose: if the switch to cookies
// goes wrong, every admin is locked out of the dashboard, and the way back
// should be a Supervisor line and a restart, not a rebuild and a redeploy.
const AUTH_MODE = process.env['AUTH_MODE'] === 'cookie' ? 'cookie' : 'bearer';

/**
 * Browser notifications for admins. The JSON is checked here so a typo in a
 * Supervisor line turns the feature off with a log line, instead of
 * printing something the dashboard cannot parse.
 */
const FIREBASE_WEB_CONFIG = (() => {
  const raw = process.env['FIREBASE_WEB_CONFIG'];
  if (!raw) return '';
  try {
    const c = JSON.parse(raw);
    if (c && c.apiKey && c.messagingSenderId && c.appId && c.vapidKey) return JSON.stringify(c);
  } catch { /* reported below */ }
  console.error('FIREBASE_WEB_CONFIG is set but is not JSON with apiKey, messagingSenderId, appId and vapidKey; browser notifications stay off.');
  return '';
})();

/**
 * The dashboard's map picker. Only the shape is checked: a key that is not a
 * Google API key would load a map that only shows an error.
 */
const GOOGLE_MAPS_BROWSER_KEY = (() => {
  const raw = (process.env['GOOGLE_MAPS_BROWSER_KEY'] || '').trim();
  if (!raw) return '';
  if (/^AIza[0-9A-Za-z_-]{30,}$/.test(raw)) return raw;
  console.error('GOOGLE_MAPS_BROWSER_KEY is not a Google API key; the dashboard map picker stays off.');
  return '';
})();
/** Where Maps JavaScript loads its code from and sends its requests to. */
const GOOGLE_MAPS_ORIGINS = 'https://maps.googleapis.com https://maps.gstatic.com';

const CSP_HEADER = process.env['CSP_REPORT_ONLY'] === '1'
  ? 'Content-Security-Policy-Report-Only'
  : 'Content-Security-Policy';

const API_ORIGIN = (() => {
  try { return new URL(API_BASE_URL).origin; } catch { return API_BASE_URL; }
})();
const SITE_URL = (process.env['SITE_URL'] || 'https://hayaihealthcare.com').replace(/\/+$/, '');
// Bare host (without "www."), so both the bare and the www host are allowed.
const siteHost = (() => {
  try {
    return new URL(SITE_URL).hostname.replace(/^www\./, '');
  } catch {
    return 'hayaihealthcare.com';
  }
})();

const app = express();
// Behind a reverse proxy / CDN: trust X-Forwarded-* for protocol and client IP.
app.set('trust proxy', true);
app.disable('x-powered-by');

const angularApp = new AngularNodeAppEngine({
  // SSRF protection: only these Host headers are rendered on the server.
  allowedHosts: [siteHost, `www.${siteHost}`, 'localhost', '127.0.0.1']
});

app.use(compression());

/**
 * The headers BUG-03 found missing. nginx already adds `X-Content-Type-Options`
 * and `Referrer-Policy`, so those are deliberately not repeated here —
 * setting them twice sends them twice.
 *
 * `Strict-Transport-Security` carries no `includeSubDomains`. It would be
 * stronger, and it is a year-long, hard-to-reverse promise about every
 * subdomain of hayaihealthcare.com, including any that does not serve HTTPS
 * today. That is a decision to take deliberately, not a default to inherit:
 * set HSTS_INCLUDE_SUBDOMAINS=1 once every subdomain has been checked.
 *
 * A browser ignores HSTS received over plain HTTP, so sending it
 * unconditionally is safe behind the proxy.
 */
const HSTS = `max-age=31536000${process.env['HSTS_INCLUDE_SUBDOMAINS'] === '1' ? '; includeSubDomains' : ''}`;
// Nothing on the site or in the dashboard asks for a camera, a microphone, a
// location or a payment handler — measured, not assumed. Denying them means a
// script that tries cannot even prompt.
const PERMISSIONS_POLICY = [
  'accelerometer=()', 'autoplay=()', 'camera=()', 'display-capture=()',
  'encrypted-media=()', 'geolocation=()', 'gyroscope=()', 'magnetometer=()',
  'microphone=()', 'midi=()', 'payment=()', 'usb=()', 'xr-spatial-tracking=()'
].join(', ');

app.use((_req, res, next) => {
  res.setHeader('Strict-Transport-Security', HSTS);
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
  // No page on either side is meant to be framed; nothing in the app uses an
  // iframe. `frame-ancestors` says the same to a modern browser, this to the
  // rest.
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});

/* ------------------------------------------------------------------------
 * First-touch attribution, captured by the server.
 *
 * A patient who clicks an ad rarely converts on that page view. By the time
 * they send the form, the campaign parameters are three navigations behind
 * them. This keeps the first set seen for the whole visit, and promotes it to
 * a 90-day cookie once consent allows storage.
 *
 * Why the server and not JavaScript: Safari caps cookies written by scripts
 * at seven days, which loses most iPhone attribution before a patient
 * converts. An HttpOnly cookie written here lasts the full ninety and no
 * third-party tag in the container can read it.
 *
 * Why a session cookie for the first step: before the visitor has answered
 * the consent banner nothing may be stored durably, but the click id must
 * survive the next page or it is lost. A cookie that ends with the browser
 * is the narrowest thing that does that. It holds campaign identifiers only —
 * never anything about the patient.
 * --------------------------------------------------------------------- */

/**
 * The CMP's own cookie, and the value that means storage was allowed.
 *
 * CookieYes is the chosen banner. Once the subscription is live this should
 * be `CONSENT_COOKIE=cookieyes-consent` with a pattern matching its
 * advertisement grant — read the real cookie off the banner before setting
 * it, rather than trusting the shape documented here.
 *
 * Left empty on purpose until then. Unknown means denied, so nothing is
 * stored durably: the wrong guess here would keep a 90-day cookie on a
 * visitor who refused one.
 */
const CONSENT_COOKIE = process.env['CONSENT_COOKIE'] || '';
const CONSENT_GRANTED = process.env['CONSENT_GRANTED_PATTERN'] || 'granted';

const FT_SESSION_COOKIE = 'hayai_ft_s';
const FT_COOKIE = 'hayai_ft';
const FT_MAX_AGE = 90 * 864e5;
/**
 * The LAST campaign visit — the one a lead is credited to (growth decision,
 * 2026-12-03). Same lifetime and consent rules as the first touch, but a new
 * campaign landing replaces it whole: every utm_* and click id, the landing
 * page and the referrer. A visit without campaign parameters leaves it alone
 * ("last non-direct click", as GA4 and Meta count it).
 */
const LC_SESSION_COOKIE = 'hayai_lc_s';
const LC_COOKIE = 'hayai_lc';

function readCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* a malformed cookie is not worth a 500 */
    }
  }
  return out;
}

/**
 * Whether the visitor has allowed storage. Unknown until the CMP is chosen
 * and `CONSENT_COOKIE` names its cookie — and unknown means no, so nothing is
 * stored durably by default.
 */
function consentAllows(cookies: Record<string, string>): boolean {
  if (!CONSENT_COOKIE) return false;
  const raw = cookies[CONSENT_COOKIE];
  return !!raw && new RegExp(CONSENT_GRANTED).test(raw);
}

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();

  const cookies = readCookies(req.headers.cookie);
  const query = new URLSearchParams(req.url.split('?')[1] || '');
  const fresh: Record<string, string> = {};
  for (const key of ATTRIBUTION_PARAMS) {
    const value = query.get(key);
    if (value) fresh[key] = value.slice(0, 200);
  }

  const stored = cookies[FT_COOKIE] || cookies[FT_SESSION_COOKIE];
  let ft: Record<string, unknown> | null = null;
  if (stored) {
    try {
      ft = JSON.parse(stored);
    } catch {
      ft = null;
    }
  }

  // The FIRST touch wins: a visitor who arrives from an ad and later returns
  // through a newsletter is still that ad's patient.
  if (!ft && Object.keys(fresh).length) {
    ft = { ...fresh, landing: req.path.slice(0, 200), ts: Date.now() };
    res.cookie(FT_SESSION_COOKIE, JSON.stringify(ft), {
      httpOnly: true,
      secure: req.secure,
      sameSite: 'lax'
    });
  }

  if (ft && !cookies[FT_COOKIE] && consentAllows(cookies)) {
    res.cookie(FT_COOKIE, JSON.stringify(ft), {
      maxAge: FT_MAX_AGE,
      httpOnly: true,
      secure: req.secure,
      sameSite: 'lax'
    });
    res.clearCookie(FT_SESSION_COOKIE);
  }

  const allowed = consentAllows(cookies);
  let lc: Record<string, unknown> | null = null;
  try {
    const raw = cookies[LC_SESSION_COOKIE] || cookies[LC_COOKIE];
    lc = raw ? JSON.parse(raw) : null;
  } catch {
    lc = null;
  }
  if (Object.keys(fresh).length) {
    // Whole set, never merged with the previous visit: a key this URL lacks is
    // simply absent, so a Meta click cannot inherit a Google gclid.
    lc = {
      ...fresh,
      landing: req.originalUrl.slice(0, 500),
      referrer: (req.get('referer') || '').slice(0, 500) || null,
      ts: Date.now()
    };
  }
  if (lc) {
    const value = JSON.stringify(lc);
    const stored = allowed ? cookies[LC_COOKIE] : cookies[LC_SESSION_COOKIE];
    if (allowed) {
      if (stored !== value) res.cookie(LC_COOKIE, value, { maxAge: FT_MAX_AGE, httpOnly: true, secure: req.secure, sameSite: 'lax' });
      if (cookies[LC_SESSION_COOKIE]) res.clearCookie(LC_SESSION_COOKIE);
    } else {
      // No consent: nothing durable. A 90-day copy from before a withdrawal
      // goes too.
      if (stored !== value) res.cookie(LC_SESSION_COOKIE, value, { httpOnly: true, secure: req.secure, sameSite: 'lax' });
      if (cookies[LC_COOKIE]) res.clearCookie(LC_COOKIE);
    }
  }

  // Read by the page metadata block as ft_source / ft_medium / ft_campaign.
  res.locals['ft'] = ft;
  res.locals['lc'] = lc;
  next();
});

/* ------------------------------------------------------------------------
 * Internal traffic, marked by a cookie rather than by IP.
 *
 * GA4's own exclusion works on IP ranges, which does not survive contact with
 * reality here: Egyptian consumer lines are issued dynamically, and the team
 * is not always in the office. An address list would quietly stop matching
 * and staff visits would be counted as patients.
 *
 * So the team opts in once per device — /ar/?hayai_team=1 — and the flag
 * rides a one-year cookie from there. `?hayai_team=0` clears it, which
 * matters more than it looks: without it, whoever marks their laptop can
 * never again see the site the way a patient sees it.
 *
 * Deliberately not HttpOnly. It holds no personal data, and a reader in the
 * container is a useful second route to the same signal; being able to see it
 * in devtools is also how a team member confirms the opt-in worked.
 * --------------------------------------------------------------------- */
const TEAM_COOKIE = 'hayai_team';
const TEAM_MAX_AGE = 365 * 864e5;

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();

  const flag = new URLSearchParams(req.url.split('?')[1] || '').get('hayai_team');
  if (flag === '1') {
    res.cookie(TEAM_COOKIE, '1', {
      maxAge: TEAM_MAX_AGE,
      secure: req.secure,
      sameSite: 'lax'
    });
    res.locals['internal'] = true;
  } else if (flag === '0') {
    res.clearCookie(TEAM_COOKIE);
    res.locals['internal'] = false;
  } else {
    res.locals['internal'] = readCookies(req.headers.cookie)[TEAM_COOKIE] === '1';
  }
  next();
});

/* ------------------------------------------------------------------------
 * Crawler visibility (Website → Crawlers in the dashboard).
 * Hits are counted in memory and flushed in batches — never awaited by a
 * request, so reporting can not slow down a page a crawler is waiting for.
 * --------------------------------------------------------------------- */
const CRAWLERS: [name: string, pattern: RegExp][] = [
  ['Googlebot', /Googlebot/i],
  ['Bingbot', /bingbot/i],
  ['GPTBot', /GPTBot/i],
  ['ChatGPT-User', /ChatGPT-User/i],
  ['OAI-SearchBot', /OAI-SearchBot/i],
  ['ClaudeBot', /ClaudeBot/i],
  ['Claude-User', /Claude-User/i],
  ['Claude-SearchBot', /Claude-SearchBot/i],
  ['PerplexityBot', /PerplexityBot/i],
  ['Perplexity-User', /Perplexity-User/i],
  ['CCBot', /CCBot/i]
];
type Resource = 'page' | 'robots' | 'sitemap' | 'llms';
const pendingHits = new Map<string, { user_agent: string; path: string; resource: Resource; count: number }>();
let pendingCount = 0;

function recordCrawlerHit(req: Request, resource: Resource): void {
  const ua = req.get('user-agent') || '';
  if (!ua || !CRAWLERS.some(([, re]) => re.test(ua))) return;
  const path = req.path.slice(0, 500);
  const key = `${ua}\n${path}\n${resource}`;
  const row = pendingHits.get(key);
  if (row) row.count++;
  else pendingHits.set(key, { user_agent: ua.slice(0, 500), path, resource, count: 1 });
  if (++pendingCount >= 50) flushCrawlerHits();
}

function flushCrawlerHits(): void {
  if (!pendingHits.size) return;
  const hits = [...pendingHits.values()];
  pendingHits.clear();
  pendingCount = 0;
  fetch(`${API_BASE_URL}/public/crawler-hits`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(WEBSITE_KEY ? { 'X-Website-Key': WEBSITE_KEY } : {}) },
    body: JSON.stringify({ hits }),
    signal: AbortSignal.timeout(10_000)
  }).catch(() => {
    /* Best effort: visibility stats must never affect serving. */
  });
}
setInterval(flushCrawlerHits, 60_000).unref();

/* ------------------------------------------------------------------------
 * Crawler files proxied from the CMS: /robots.txt, /llms.txt,
 * /sitemap_index.xml, /sitemap-*.xml. Streamed through with the API's
 * content type and a short shared cache.
 * --------------------------------------------------------------------- */
const CRAWLER_FILE = /^\/(robots\.txt|llms\.txt|sitemap_index\.xml|sitemap-[a-z0-9_-]+\.xml)$/i;

/**
 * How the site's content may be used (contentsignals.org): appearing in
 * search, being quoted in an AI answer, and training a model. All three
 * allowed by default: the site exists to be found, and an assistant that has
 * learned what HAYAI is will name it. A server setting rather than CMS text so
 * the CMS's robots.txt can stay as editors wrote it; one written there wins.
 */
const CONTENT_SIGNAL = (() => {
  const raw = (process.env['CONTENT_SIGNAL'] ?? 'search=yes, ai-input=yes, ai-train=yes').trim();
  return raw.toLowerCase() === 'off' ? '' : raw.replace(/[\r\n]+/g, ' ');
})();

/**
 * Adds the signal to every user-agent group. A crawler obeys only the group
 * that names it most specifically, so a line under `User-agent: *` alone
 * would not reach GPTBot, which has its own group.
 */
function withContentSignal(robots: string): string {
  if (!CONTENT_SIGNAL || /^\s*content-signal\s*:/im.test(robots)) return robots;
  const lines = robots.split(/\r?\n/);
  const out: string[] = [];
  lines.forEach((line, i) => {
    out.push(line);
    if (/^\s*user-agent\s*:/i.test(line) && !/^\s*user-agent\s*:/i.test(lines[i + 1] ?? '')) {
      out.push(`Content-Signal: ${CONTENT_SIGNAL}`);
    }
  });
  return out.join('\n');
}

app.get(CRAWLER_FILE, async (req: Request, res: Response, next: NextFunction) => {
  const file = req.path.slice(1);
  const resource: Resource = file === 'robots.txt' ? 'robots' : file === 'llms.txt' ? 'llms' : 'sitemap';
  recordCrawlerHit(req, resource);
  try {
    const upstream = await fetch(`${API_BASE_URL}/public/${file}`, {
      headers: { Accept: '*/*', ...(WEBSITE_KEY ? { 'X-Website-Key': WEBSITE_KEY } : {}) },
      signal: AbortSignal.timeout(15_000)
    });
    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || (file.endsWith('.xml') ? 'application/xml; charset=utf-8' : 'text/plain; charset=utf-8'));
    res.setHeader('Cache-Control', upstream.ok ? 'public, max-age=300, s-maxage=300' : 'no-store');
    const lastModified = upstream.headers.get('last-modified');
    if (lastModified) res.setHeader('Last-Modified', lastModified);
    if (file.toLowerCase() === 'robots.txt' && upstream.ok) return void res.send(withContentSignal(await upstream.text()));
    if (!upstream.body) return void res.end();
    Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream).pipe(res);
  } catch (err) {
    // API unreachable: 503 tells crawlers to retry later (a 404 robots.txt
    // would read as "everything allowed", a 5xx as "back off").
    res.status(503).setHeader('Retry-After', '120').type('text/plain').send('Temporarily unavailable');
  }
});

/* ------------------------------------------------------------------------
 * Admin areas are never indexed, whatever robots.txt says.
 * --------------------------------------------------------------------- */
app.use((req, res, next) => {
  if (/^\/(dashboard|login)(\/|$)/i.test(req.path)) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-cache');
  }
  next();
});

/**
 * The visitor's language for an address that does not name one. Arabic unless
 * the browser's first choice is English: our patients search in Arabic, and
 * crawlers send no preference at all, so Google lands on /ar.
 */
function preferredLocale(req: Request): 'ar' | 'en' {
  const first = (req.get('accept-language') || '').toLowerCase().split(',')[0]?.trim() ?? '';
  return first.startsWith('en') ? 'en' : 'ar';
}

/* ------------------------------------------------------------------------
 * `/` → default locale. 302 (not 301): the choice depends on the browser's
 * Accept-Language. The x-default hreflang (built by the API) points at /ar.
 * --------------------------------------------------------------------- */
/**
 * RFC 8288 pointers for agents: the site's llms.txt, and the Markdown copy of
 * this page (same URL, asked for with `Accept: text/markdown`).
 */
function agentLinks(path: string): string {
  const self = path.split('?')[0] || '/';
  return `</llms.txt>; rel="describedby"; type="text/plain", <${self}>; rel="alternate"; type="text/markdown"`;
}

/**
 * Whether the client asked for Markdown over HTML. Browsers never list
 * text/markdown, so an ordinary page view is never affected.
 */
function wantsMarkdown(req: Request): boolean {
  let markdown = -1;
  let html = -1;
  for (const part of (req.get('accept') || '').toLowerCase().split(',')) {
    const [type, ...params] = part.split(';').map(s => s.trim());
    const qParam = params.find(p => p.startsWith('q='));
    const q = qParam ? Number(qParam.slice(2)) : 1;
    if (!Number.isFinite(q)) continue;
    if (type === 'text/markdown' || type === 'text/x-markdown') markdown = Math.max(markdown, q);
    else if (type === 'text/html') html = Math.max(html, q);
  }
  return markdown > 0 && markdown >= html;
}

app.get('/', (req, res) => {
  const locale = preferredLocale(req);
  const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  res.setHeader('Link', `</llms.txt>; rel="describedby"; type="text/plain"`);
  res.setHeader('Vary', 'Accept-Language');
  res.setHeader('Cache-Control', 'private, max-age=0');
  res.redirect(302, `/${locale}${qs}`);
});

/* ------------------------------------------------------------------------
 * `/go/`: the SMS campaign landing page (public/go). One static HTML file,
 * served here rather than by express.static so it gets what every site page
 * gets: the tracking install (consent defaults, page metadata, container),
 * a CSP nonce on its inline scripts, and the policy itself.
 *
 * The SMS links are short (`/go?c=vf`). The alias is expanded into UTMs by a
 * redirect, so the attribution cookies above and GA4's page_location both
 * see the campaign. A Linktree-style hop off the domain is what this page
 * replaces, so the redirect stays on it.
 * --------------------------------------------------------------------- */
const GO_SOURCES: Record<string, string> = {
  vf: 'vodafone', vodafone: 'vodafone', we: 'we', et: 'etisalat', etisalat: 'etisalat', eand: 'etisalat',
  or: 'orange', orange: 'orange'
};
const GO_CAMPAIGN = 'telecom_acquisition';
let goTemplate: string | null | undefined;

app.get(/^\/go(\/|\/index\.html)?$/i, (req, res, next) => {
  const query = new URLSearchParams(req.url.split('?')[1] || '');
  const source = GO_SOURCES[(query.get('c') || '').toLowerCase()];
  if (source) {
    query.delete('c');
    if (!query.get('utm_source')) query.set('utm_source', source);
    if (!query.get('utm_medium')) query.set('utm_medium', 'sms');
    if (!query.get('utm_campaign')) query.set('utm_campaign', GO_CAMPAIGN);
  }
  if (source || req.path !== '/go/') {
    const qs = query.toString();
    res.setHeader('Cache-Control', 'no-cache');
    return res.redirect(302, `/go/${qs ? `?${qs}` : ''}`);
  }

  if (goTemplate === undefined) {
    try {
      goTemplate = readFileSync(join(browserDistFolder, 'go', 'index.html'), 'utf8');
    } catch {
      goTemplate = null;
    }
  }
  if (!goTemplate) return next();

  const nonce = randomBytes(16).toString('base64');
  const html = withNonce(
    goTemplate
      .replaceAll('{{TRACKING_HEAD}}', trackingHead(res, goTemplate, 200))
      .replaceAll('{{TRACKING_BODY}}', trackingBody(res)),
    nonce
  );
  res.setHeader(CSP_HEADER, contentSecurityPolicy(nonce));
  res.setHeader('Cache-Control', 'no-cache');
  // A campaign page: reached from the SMS, not from search.
  res.setHeader('X-Robots-Tag', 'noindex, follow');
  res.type('html').send(html);
});

/* ------------------------------------------------------------------------
 * Static build output. Hashed bundles are immutable for a year; everything
 * else is revalidated so a deploy shows up immediately.
 *
 * The i18n dictionaries are the one interesting case. Their URL is fixed
 * while their contents change every release, so they used to be sent
 * `no-cache` — correct, but it costs a revalidation round trip on every
 * single page load. They now carry `?v=<i18nVersion()>`, a hash of the files
 * themselves, and a request presenting the current token can be cached for a
 * year: if a string changes the token changes and the URL is new. A request
 * with no token, or an old one, still revalidates — so a stale bookmark, a
 * direct fetch or an older tab cannot be pinned to yesterday's strings.
 * --------------------------------------------------------------------- */
app.use(
  express.static(browserDistFolder, {
    index: false,
    redirect: false,
    setHeaders: (res, filePath) => {
      if (/-[A-Z0-9]{8}\.(js|css|mjs)$/i.test(filePath) || /[\\/]media[\\/]/.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (/[\\/]firebase-messaging-sw\.js$/.test(filePath)) {
        // A service worker. Its URL never changes, so a cached copy would
        // keep an old one running; browsers check it on every navigation.
        res.setHeader('Cache-Control', 'no-cache');
      } else if (/[\\/]i18n[\\/].+\.json$/.test(filePath)) {
        const token = i18nVersion();
        const asked = new URL(res.req.url ?? '/', 'http://x').searchParams.get('v');
        res.setHeader(
          'Cache-Control',
          token && asked === token ? 'public, max-age=31536000, immutable' : 'no-cache'
        );
      } else {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
    }
  })
);

/* ------------------------------------------------------------------------
 * Any other URL (`/sitemap.xml`, `/landing`, typos, old links): the CMS
 * redirect list first, then a real 404.
 *
 * These used to get the admin client shell with a 200, which Google counts as
 * a soft 404 and keeps crawling. The website's own redirects were never
 * consulted for them either, so `/sitemap.xml` → `/sitemap_index.xml` sat in
 * the CMS doing nothing. Prefixed paths already answer both properly through
 * `resolve`; this is the same for the rest.
 *
 * The admin app only lives at /login and /dashboard, which never reach here.
 * --------------------------------------------------------------------- */
type RedirectHit = { location: string; status: number } | null;
const redirectCache = new Map<string, { value: RedirectHit; until: number }>();
const REDIRECT_TTL = 60_000;

async function cmsRedirect(path: string): Promise<RedirectHit> {
  const key = path.toLowerCase();
  const cached = redirectCache.get(key);
  if (cached && cached.until > Date.now()) return cached.value;
  const upstream = await fetch(`${API_BASE_URL}/public/redirects/resolve?path=${encodeURIComponent(path)}`, {
    headers: { Accept: 'application/json', ...(WEBSITE_KEY ? { 'X-Website-Key': WEBSITE_KEY } : {}) },
    signal: AbortSignal.timeout(5_000)
  });
  let value: RedirectHit = null;
  if (upstream.ok) {
    const data = (await upstream.json())?.data;
    const status = Number(data?.status_code);
    // A relative destination stays relative, so staging redirects to staging.
    const target = typeof data?.destination === 'string' && data.destination.startsWith('/') ? data.destination : data?.location;
    if (typeof target === 'string' && target && [301, 302, 307, 308].includes(status)) value = { location: target, status };
  } else if (upstream.status !== 404) {
    throw new Error(`redirects/resolve answered ${upstream.status}`);
  }
  // Bounded: every typo a bot tries would otherwise stay in memory.
  if (redirectCache.size > 2000) redirectCache.clear();
  redirectCache.set(key, { value, until: Date.now() + REDIRECT_TTL });
  return value;
}

app.use(async (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (/^\/(en|ar|preview|login|dashboard)(\/|$)/i.test(req.path)) return next();
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  let hit: RedirectHit;
  try {
    hit = await cmsRedirect(req.path);
  } catch {
    // The API is down. A 404 now could drop a redirected URL from the index;
    // a 503 tells crawlers to come back.
    res.status(503).setHeader('Retry-After', '120');
    return void res.type('text/plain').send('Temporarily unavailable');
  }
  if (hit) {
    const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.redirect(hit.status, hit.location.includes('?') || !qs ? hit.location : hit.location + qs);
  }
  const nonce = randomBytes(16).toString('base64');
  res.status(404);
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader(CSP_HEADER, contentSecurityPolicy(nonce));
  res.type('text/html').send(notFoundPage(preferredLocale(req), nonce));
});

/**
 * The page for an address outside /ar and /en that matches nothing. Plain
 * HTML on purpose: booting the app here would hand the address to the
 * client router, whose wildcard sends visitors elsewhere.
 */
function notFoundPage(locale: 'ar' | 'en', nonce: string): string {
  const ar = locale === 'ar';
  const t = ar
    ? { title: 'الصفحة غير موجودة', body: 'الرابط ده مش موجود أو اتنقل.', home: 'الصفحة الرئيسية', other: 'English', otherHref: '/en', otherLang: 'en' }
    : { title: 'Page not found', body: 'This address does not exist or has moved.', home: 'Home page', other: 'العربية', otherHref: '/ar', otherLang: 'ar' };
  return (
    `<!doctype html><html lang="${locale}" dir="${ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow">` +
    `<title>${t.title} | HAYAI</title><style nonce="${nonce}">` +
    `body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;background:#f7f9fa;color:#14232b}` +
    `main{padding:24px 16px;text-align:center;max-width:32rem}h1{font-size:1.75rem;margin:0 0 .5rem}p{margin:0 0 1.5rem;color:#4a5a63}` +
    `a{display:inline-block;margin:.25rem;padding:.7rem 1.4rem;border-radius:.6rem;text-decoration:none;font-weight:600}` +
    `.p{background:#0f766e;color:#fff}.s{color:#0f766e;border:1px solid #0f766e}</style></head>` +
    `<body><main><h1>${t.title}</h1><p>${t.body}</p>` +
    `<a class="p" href="/${locale}">${t.home}</a><a class="s" href="${t.otherHref}" lang="${t.otherLang}">${t.other}</a>` +
    `</main></body></html>`
  );
}

/* ------------------------------------------------------------------------
 * Everything else: Angular. Public pages are rendered; dashboard routes get
 * the client shell.
 * --------------------------------------------------------------------- */
app.use((req, res, next) => {
  const isSite = /^\/(en|ar)(\/|$)/.test(req.path);
  if (isSite) recordCrawlerHit(req, 'page');
  const nonce = randomBytes(16).toString('base64');
  angularApp
    .handle(req)
    .then(async response => {
      if (!response) return next();
      // (try: headers of some Response objects are immutable)
      try {
      if (!response.headers.has('Cache-Control')) {
        if (/^\/(en|ar)\/requests\//.test(req.path) || req.path.startsWith('/preview')) {
          // Tokenised pages (order tracking, draft previews): never stored.
          response.headers.set('Cache-Control', 'no-store');
        } else if (isSite && response.status < 400) {
          // Short shared cache: the CMS publishes instantly, a CDN may hold a
          // page for a minute and serve stale while it refreshes.
          response.headers.set('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300');
        } else {
          response.headers.set('Cache-Control', 'no-cache');
        }
      }
      } catch {}

      const html = response.headers.get('Content-Type')?.includes('text/html');
      if (!html) return writeResponseToNodeResponse(response, res);

      if (isSite && wantsMarkdown(req)) {
        // The same page as Markdown: no tracking install, no scripts, about a
        // twelfth of the bytes. Not stored by shared caches (the HTML is,
        // under the same URL) and not indexed as a second copy.
        const rendered = await response.text();
        res.status(response.status);
        res.setHeader('Link', agentLinks(req.originalUrl));
        res.vary('Accept');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Robots-Tag', 'noindex');
        const location = response.headers.get('Location');
        if (location) res.setHeader('Location', location);
        return void res.type('text/markdown; charset=utf-8').send(htmlToMarkdown(rendered, `${SITE_URL}${req.path}`));
      }

      // Buffered so the nonce can be stamped into the markup. A page is tens
      // of kilobytes; nothing here is worth streaming.
      //
      // The install goes in before the nonce pass, so its inline scripts are
      // stamped with the same nonce as everything else. The dashboard is an
      // internal tool and is not measured, so there the placeholders are just
      // removed — leaving them would print the literal text into the page.
      const rendered = await response.text();
      const body = withNonce(
        rendered
          .replaceAll('{{TRACKING_HEAD}}', isSite ? trackingHead(res, rendered, response.status) : '')
          .replaceAll('{{TRACKING_BODY}}', isSite ? trackingBody(res) : '')
          .replaceAll('{{I18N_VERSION}}', i18nVersion()),
        nonce
      );
      res.status(response.status);
      response.headers.forEach((v, k) => {
        if (k.toLowerCase() !== 'content-length') res.setHeader(k, v);
      });
      if (isSite) {
        res.setHeader('Link', agentLinks(req.originalUrl));
        res.vary('Accept');
      }
      const admin = isAdminShell(req.path);
      if (admin) {
        applyAdminHeaders(res, nonce);
      } else {
        res.setHeader(CSP_HEADER, contentSecurityPolicy(nonce));
      }
      const out = deferCssWithNonce(body, nonce);
      return res.send(admin ? withAuthMode(out) : out);
    })
    .catch(next);
});

/* ------------------------------------------------------------------------
 * The tracking install — section 1 of the measurement spec.
 *
 * Three blocks, and the order between them is the whole point:
 *
 *   1. Consent defaults, everything denied. Consent Mode only works if the
 *      default state is already set when the first Google tag reads it. A
 *      container that loads first has already decided it may store things.
 *   2. Page metadata. The rules that stop ad tags firing on sensitive pages
 *      are read from the dataLayer, so the values have to be there before
 *      any tag can fire — not pushed by the app after hydration.
 *   3. The container.
 *
 * Built here rather than written into index.html so the order cannot be
 * broken by an edit to the template, and so the per-request values are
 * server-rendered: a tag that waits for Angular to push them has already
 * missed the page view.
 *
 * With no GTM_ID nothing of the container is printed at all — not an empty
 * loader, not a placeholder id. The consent and metadata blocks still go out,
 * because they are correct on their own and the staging container needs them.
 * --------------------------------------------------------------------- */
const GTM_ID = (process.env['GTM_ID'] || '').trim();
const GTM_ENV_PARAMS = (process.env['GTM_ENV_PARAMS'] || '').trim().replace(/^[?&]+/, '');

/**
 * The editorial fields, read back out of the render.
 *
 * They arrive with the page as `measurement` on the resolve payload, so by
 * the time Angular has rendered they are already sitting in the hydration
 * state. Reading them from there costs nothing; asking the API again would
 * cost a second round trip on every page view.
 *
 * Not derived from the URL, deliberately. The SEO spec allows transliterated
 * and Arabic-script slugs, and a URL pattern that silently stops matching a
 * renamed emergency page is exactly how ad tags end up firing on one.
 */
function measurementFields(html: string, status: number): Record<string, string | null> {
  // A 404 carries no payload by design, and the contract fixes its values
  // rather than leaving them to the fallback below. It is not an unclassified
  // page; it is a page that does not exist.
  if (status === 404) {
    return { page_sensitivity: 'standard', content_group: 'other', journey_stage: 'know' };
  }

  const match = /"measurement":(\{[^{}]{0,400}\})/.exec(html);
  const out: Record<string, string | null> = {};
  if (match) {
    try {
      const parsed = JSON.parse(match[1]) as Record<string, unknown>;
      for (const key of ['page_sensitivity', 'content_group', 'journey_stage', 'care_category']) {
        const value = parsed[key];
        if (typeof value === 'string' && value) out[key] = value;
        // An explicit null is an answer (an editor cleared it), not a gap.
        else if (value === null && key === 'care_category') out[key] = null;
      }
    } catch {
      /* fall through to the safe default below */
    }
  }
  // Unknown is treated as sensitive, never as standard. A page whose
  // classification did not arrive is a page nobody has judged, and the cost
  // of the two mistakes is not symmetric: suppressing ads on an ordinary
  // page loses a little attribution, firing them on an ICU page is the
  // failure the whole section exists to prevent. Analytics still runs.
  if (!out['page_sensitivity']) out['page_sensitivity'] = 'sensitive';
  return out;
}

/** What goes into the dataLayer before any tag can read it. */
function pageMetadata(res: Response, html: string, status: number): Record<string, unknown> {
  const out: Record<string, unknown> = {
    page_type: pageTypeIn(html),
    page_language: /<html[^>]*\blang="([a-z]{2})/i.exec(html)?.[1] ?? null,
    ...measurementFields(html, status)
  };
  // Fallback only for a payload that has no key at all; null is kept.
  if (!('care_category' in out)) out['care_category'] = careCategoryOf(out['content_group']);
  // GA4 records the URL of every hit. Without this, the search page reports
  // what the patient searched for and order tracking reports its private
  // token. The container sets the Google tag's page_location from this key.
  const host = res.req.get('host');
  const proto = host && host.replace(/^www\./, '') === siteHost ? new URL(SITE_URL).protocol : `${res.req.protocol}:`;
  out['page_location'] = safePageLocation(`${host ? `${proto}//${host}` : SITE_URL}${res.req.originalUrl}`);
  const ft = res.locals['ft'] as Record<string, unknown> | null;
  if (ft) {
    if (ft['utm_source']) out['ft_source'] = ft['utm_source'];
    if (ft['utm_medium']) out['ft_medium'] = ft['utm_medium'];
    if (ft['utm_campaign']) out['ft_campaign'] = ft['utm_campaign'];
  }
  out['clarity_allowed'] = clarityAllowed(html, out['page_sensitivity']);
  // GA4 excludes this with its own Internal traffic filter — no custom
  // JavaScript in the container, nothing to keep in step.
  if (res.locals['internal']) out['traffic_type'] = 'internal';
  return out;
}

/**
 * Whether session recording (Clarity) may load on this page.
 *
 * Clarity's terms forbid using it with health data, so the client asked for it
 * to stay off sensitive pages, booking and purchase pages and provider
 * profiles. The rule is an allow-list: only an editorial CMS page (kind
 * `page`) classified `standard`. Products (buy box), doctor and hospital
 * profiles, listings and search, order tracking and anything unclassified are
 * all off. Forms on an allowed page (the home page's contact form) are masked
 * with `data-clarity-mask` instead, so the page stays measurable and nothing a
 * patient types is recorded. The container's Clarity tag fires only when this
 * is true; TagLayerService applies the same rule on in-app navigation.
 */
function clarityAllowed(html: string, sensitivity: unknown): boolean {
  if (sensitivity !== 'standard') return false;
  return /<site-view[^>]*\bdata-page-kind="page"/.test(html);
}

/**
 * The template the page was rendered from, as the page component declared it
 * (`data-page-type` on its host). Never derived from the URL: a renamed slug
 * must not change what the page reports itself as.
 */
function pageTypeIn(html: string): string {
  return /\bdata-page-type="([a-z_]+)"/.exec(html)?.[1] ?? 'unknown';
}

/** `</script>` inside a JSON string would end the block early. */
function inlineJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function trackingHead(res: Response, html: string, status: number): string {
  const consent =
    `<script>window.dataLayer=window.dataLayer||[];` +
    `function gtag(){dataLayer.push(arguments)}` +
    `gtag('consent','default',{` +
    `'ad_storage':'denied','ad_user_data':'denied','ad_personalization':'denied',` +
    `'analytics_storage':'denied','functionality_storage':'denied',` +
    `'personalization_storage':'denied','security_storage':'granted',` +
    `'wait_for_update':500});` +
    // Ads without cookies until consent arrives, and the click id carried in
    // the URL instead of a cookie so a conversion is still attributable.
    `gtag('set','ads_data_redaction',true);gtag('set','url_passthrough',true);</script>`;

  const metadata = `<script>dataLayer.push(${inlineJson(pageMetadata(res, html, status))});</script>`;

  if (!GTM_ID) return consent + metadata + metaPixelTag();

  // Custom JavaScript variables run arbitrary code inside every tag that
  // reads them; the container may not have any.
  //
  // Not 'customScripts', and not 'html', although the spec names the first:
  // tested against the live container, either one also blocks every Gallery
  // template that loads a script — the CookieYes banner never appeared, and
  // Clarity would not load either. Custom HTML tags are kept out by
  // scripts/check-tracking.sh instead, which fails when the *published*
  // container contains one.
  const blocklist = `<script>dataLayer.push({'gtm.blocklist':['jsm']});</script>`;

  const env = GTM_ENV_PARAMS ? `+'&${GTM_ENV_PARAMS}'` : '';
  const loader =
    `<script>(function(w,d,s,l,i){w[l]=w[l]||[];` +
    `w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});` +
    `var f=d.getElementsByTagName(s)[0],j=d.createElement(s),` +
    `dl=l!='dataLayer'?'&l='+l:'';j.async=true;` +
    `j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl${env};` +
    // The container loads its own tags; without this they inherit no nonce
    // and the policy rejects every one of them.
    `j.setAttribute('nonce','{{CSP_NONCE}}');` +
    `f.parentNode.insertBefore(j,f);` +
    `})(window,document,'script','dataLayer','${GTM_ID}');</script>`;

  return consent + metadata + blocklist + loader + metaPixelTag();
}

/**
 * The Meta pixel's settings, for MetaPixelService. Not a loader: the app
 * loads `fbevents.js` itself, and only once the consent cookie named here
 * grants advertising. Public pages only — this function is never called for
 * the dashboard. No id, or no consent cookie to read: no tag, so no pixel.
 */
const META_PIXEL_ID = (process.env['META_PIXEL_ID'] || '').trim();
const META_PIXEL_OK = /^\d{5,20}$/.test(META_PIXEL_ID);
if (META_PIXEL_ID && !META_PIXEL_OK) {
  console.error('META_PIXEL_ID is not a numeric pixel id; the Meta pixel stays off.');
}
if (META_PIXEL_OK && !CONSENT_COOKIE) {
  console.error('META_PIXEL_ID is set but CONSENT_COOKIE is not; the Meta pixel stays off until consent can be read.');
}
function metaPixelTag(): string {
  if (!META_PIXEL_OK || !CONSENT_COOKIE) return '';
  const attr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return (
    `<meta name="hayai-meta-pixel" content="${META_PIXEL_ID}"` +
    ` data-consent-cookie="${attr(CONSENT_COOKIE)}" data-consent-pattern="${attr(CONSENT_GRANTED)}">`
  );
}

/**
 * The first touch, handed to the browser so a submission can carry it.
 *
 * The capture lives in an HttpOnly cookie, which is what makes it survive —
 * Safari caps script-written cookies at seven days and most patients convert
 * later than that. But HttpOnly also means the app cannot read it, and the
 * form posts to the API from the browser. Without this the click id reaches
 * our server and stops there: the lead is stored with no `gclid`, and the
 * weekly upload back to Google Ads has nothing to match a click on.
 *
 * A JSON island rather than a global: nothing is executed, and the value
 * cannot escape into the surrounding script.
 */
function firstTouchIsland(res: Response): string {
  const ft = res.locals['ft'] as Record<string, unknown> | null;
  const lc = res.locals['lc'] as Record<string, unknown> | null;
  return (
    (ft ? `<script type="application/json" id="hayai-ft">${inlineJson(ft)}</script>` : '') +
    // The last campaign visit, which is what a lead's attribution carries.
    (lc ? `<script type="application/json" id="hayai-lc">${inlineJson(lc)}</script>` : '')
  );
}

function trackingBody(res: Response): string {
  const island = firstTouchIsland(res);
  if (!GTM_ID) return island;
  const env = GTM_ENV_PARAMS ? `&amp;${GTM_ENV_PARAMS}` : '';
  return (
    `<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=${GTM_ID}${env}"` +
    ` height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>` +
    island
  );
}

/**
 * The tracking spec requires every inline script to carry a nonce, so the
 * policy can allow exactly what this server rendered and nothing a tag
 * manager, an injected extension or a stored-XSS payload adds later.
 *
 * Three things need stamping: the inline scripts and styles Angular emits
 * (hydration state, critical CSS), `ngCspNonce` so Angular reuses the same
 * nonce for styles it injects in the browser, and the `{{CSP_NONCE}}`
 * placeholder the spec's consent and container blocks will use.
 */
function withNonce(html: string, nonce: string): string {
  return html
    .replaceAll('{{CSP_NONCE}}', nonce)
    .replace(/<style(?![^>]*\bnonce=)/g, `<style nonce="${nonce}"`)
    .replace(/<script(?![^>]*\b(?:src|nonce)=)/g, `<script nonce="${nonce}"`)
    .replace(/<app-root(?![^>]*\bngCspNonce=)/g, `<app-root ngCspNonce="${nonce}"`);
}

/**
 * Report-Only for now, deliberately. The spec asks for a week of violation
 * reports before enforcing, because Google adds regional ad domains without
 * warning and a missing host under enforcement is a blank page rather than a
 * line in a log. Switch the header name to `Content-Security-Policy` once the
 * reports are quiet.
 */
/**
 * The policy for the admin shell — `/login`, `/dashboard` and the client
 * fallback. Sent **enforced**, not report-only.
 *
 * The session token lives in localStorage, which any script on the page can
 * read. Until it moves into an HttpOnly cookie (an API change), the thing
 * standing between an injected string and an admin session is whether a
 * script can run at all. So this policy differs from the public one in the
 * way that matters: no third-party script origin is allowed. Measured first —
 * the built shell loads two first-party modules and nothing else, and carries
 * no inline script.
 *
 * `style-src` keeps `'unsafe-inline'` on purpose: 39 dashboard templates use
 * plain `style="…"` attributes, and a nonce in this directive would make the
 * browser ignore `'unsafe-inline'` and strip the layout. Inline styles are
 * not the route to a stolen token; inline scripts are.
 */
function adminSecurityPolicy(nonce: string): string {
  return [
    `default-src 'self'`,
    `base-uri 'self'`,
    `object-src 'none'`,
    `frame-ancestors 'none'`,
    `frame-src 'none'`,
    `form-action 'self'`,
    // The map picker's script is added only while a Maps key is configured.
    `script-src 'self' 'nonce-${nonce}'${GOOGLE_MAPS_BROWSER_KEY ? ' ' + GOOGLE_MAPS_ORIGINS : ''}`,
    `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`,
    `font-src 'self' https://fonts.gstatic.com data:`,
    // Uploaded media is served from wherever the CMS points; an image is not
    // a way to run code, and narrowing this would blank the media library.
    `img-src 'self' data: blob: https:`,
    // The two Firebase hosts are browser notifications for admins: getting
    // this browser's push token. Firebase itself is bundled, not loaded.
    `connect-src 'self' ${API_ORIGIN} https://fcmregistrations.googleapis.com https://firebaseinstallations.googleapis.com` +
      (GOOGLE_MAPS_BROWSER_KEY ? ' ' + GOOGLE_MAPS_ORIGINS : ''),
    `upgrade-insecure-requests`
  ].join('; ');
}

/**
 * Angular defers the main stylesheet behind `media="print" onload="this.media='all'"`
 * so the inlined critical CSS paints first. That `onload` is an inline event
 * handler, and the admin policy blocks those — which would leave the
 * page with critical CSS only and nothing else. Measured on the live site:
 * every page reports `script-src-attr | blocked=inline` on exactly this tag.
 *
 * The optimisation is worth keeping, so the handler moves into a nonced
 * script rather than being dropped. Same behaviour, nothing inline, and it
 * works everywhere instead of only where `'unsafe-hashes'` is understood.
 */
function deferCssWithNonce(html: string, nonce: string): string {
  let found = false;
  const out = html.replace(
    /<link([^>]*?)\s+media="print"\s+onload="this\.media='all'"([^>]*)>/g,
    (_m, a, b) => { found = true; return `<link${a} media="print" data-hayai-defer${b}>`; }
  );
  if (!found) return out;
  const flip =
    `<script nonce="${nonce}">(function(){` +
    `var l=document.querySelectorAll('link[data-hayai-defer]');` +
    `for(var i=0;i<l.length;i++){(function(e){` +
    `if(e.sheet){e.media='all';}else{e.addEventListener('load',function(){e.media='all';});}` +
    `})(l[i]);}})();</script>`;
  return out.includes('</body>') ? out.replace('</body>', flip + '</body>') : out + flip;
}

/**
 * One token covering every translation dictionary, from their contents.
 *
 * `assets/i18n/*.json` is copied verbatim out of `public/`, so unlike the
 * bundles its URL never changes while its contents change every release. The
 * files are fetched by XHR after bootstrap, which means a browser holding a
 * cached copy keeps serving the old strings and a hard reload does not shift
 * it. Until now the answer was `Cache-Control: no-cache`, which is correct but
 * costs a revalidation round trip on every page load for a file that changes
 * a few times a month.
 *
 * Hashing the files instead gives a token that moves if and only if a string
 * changed, so the dictionaries can be cached for a year under `?v=<token>`.
 *
 * Read from disk at startup rather than written by a build step on purpose: a
 * build step can be skipped, and a stale token here would pin browsers to old
 * translations for a year. This cannot be stale — it is the file.
 */
let i18nVersionValue: string | null = null;
function i18nVersion(): string {
  if (i18nVersionValue === null) {
    try {
      const dir = join(browserDistFolder, 'assets', 'i18n');
      const hash = createHash('sha256');
      // Sorted, so the token does not depend on the order the directory
      // happens to be read in.
      for (const name of readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
        hash.update(name);
        hash.update(readFileSync(join(dir, name)));
      }
      i18nVersionValue = hash.digest('hex').slice(0, 16);
    } catch {
      // No dictionaries on disk (dev server, or a build that did not copy
      // them). An empty token makes the client fall back and the server keep
      // revalidating, which is the behaviour this replaced.
      i18nVersionValue = '';
    }
  }
  return i18nVersionValue;
}

/**
 * Prints the session mode into the admin shell.
 *
 * A meta tag rather than a JSON island: these pages carry an enforced policy
 * with `script-src 'self'` and a nonce, and a meta tag is simply not a script,
 * so there is nothing to argue about. The shell is cached, so the tag is
 * stamped per response.
 */
function withAuthMode(html: string): string {
  // The Firebase config rides along: an admin-shell setting, in a meta tag
  // for the same reason as the auth mode. Attribute-escaped JSON.
  const firebase = FIREBASE_WEB_CONFIG
    ? `<meta name="hayai-firebase" content="${FIREBASE_WEB_CONFIG.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">`
    : '';
  // The Maps key is checked against a strict pattern at startup, so it needs
  // no escaping.
  const maps = GOOGLE_MAPS_BROWSER_KEY ? `<meta name="hayai-google-maps-key" content="${GOOGLE_MAPS_BROWSER_KEY}">` : '';
  const tag = `<meta name="hayai-auth-mode" content="${AUTH_MODE}">${firebase}${maps}`;
  return html.includes('</head>') ? html.replace('</head>', `${tag}</head>`) : tag + html;
}

/** True for the pages that make up the admin app rather than the website. */
function isAdminShell(path: string): boolean {
  return /^\/(login|dashboard)(\/|$)/i.test(path);
}

/**
 * Headers for an admin page, on top of the ones every response carries.
 */
function applyAdminHeaders(res: Response, nonce: string): void {
  res.setHeader(CSP_HEADER, adminSecurityPolicy(nonce));
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
}

function contentSecurityPolicy(nonce: string): string {
  const google = 'https://www.googletagmanager.com https://*.googletagmanager.com';
  // The chosen CMP. Its banner has to load before anything it gates, so a
  // policy that blocked it would leave the whole site measuring nothing.
  const cookieyes = 'https://cdn-cookieyes.com https://*.cookieyes.com';
  // The Meta pixel: fbevents.js and its config from connect.facebook.net,
  // events to www.facebook.com/tr. Loaded by the app after consent, never on
  // the dashboard (whose policy does not list it).
  const meta = 'https://connect.facebook.net';
  return [
    `default-src 'self'`,
    `base-uri 'self'`,
    `object-src 'none'`,
    `frame-ancestors 'none'`,
    `form-action 'self'`,
    `script-src 'self' 'nonce-${nonce}' ${google} https://www.google-analytics.com ` +
      `https://googleads.g.doubleclick.net https://www.googleadservices.com https://www.google.com ` +
      `https://*.clarity.ms ${cookieyes} ${meta}`,
    // Nothing legitimately uses an inline handler any more — the one that
    // did is now a nonced script. Saying so explicitly means an injected
    // `onclick` has nowhere to land.
    `script-src-attr 'none'`,
    // `'unsafe-inline'` and no nonce, deliberately, and this was learned the
    // hard way: a nonce in this directive makes the browser ignore
    // `'unsafe-inline'` and demand one on every `<style>` element. CookieYes
    // injects its banner's entire stylesheet as a `<style>` element from its
    // own script and has no way to be handed our per-request nonce, so the
    // consent banner rendered with no CSS at all — unstyled markup pushing
    // the page down. Measured live: every cookieyes request returned 200
    // while `document.styleSheets` held none of them, the banner computed
    // `position: static`, and the console read "Applying inline style
    // violates … style-src".
    //
    // The trade is worth naming: an injected `<style>` can restyle the page,
    // it cannot run code. `script-src` is where an XSS becomes a stolen
    // session, and that keeps its nonce and its closed list of origins.
    `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com ${cookieyes} https://*.clarity.ms`,
    // Server-rendered style bindings land as real `style="…"` attributes —
    // `<site-block style="display: contents">`, `<div style="--cols: 3">`.
    `style-src-attr 'unsafe-inline'`,
    `font-src 'self' https://fonts.gstatic.com data: ${cookieyes}`,
    `img-src 'self' data: blob: https: https://*.google-analytics.com ${google} ` +
      `https://googleads.g.doubleclick.net https://www.google.com https://www.google.com.eg ` +
      `https://*.clarity.ms ${cookieyes}`,
    `connect-src 'self' ${API_ORIGIN} https://*.google-analytics.com https://*.analytics.google.com ` +
      `https://*.googletagmanager.com https://*.g.doubleclick.net https://www.google.com ` +
      `https://www.google.com.eg https://pagead2.googlesyndication.com https://*.clarity.ms ${cookieyes} ` +
      `${meta} https://www.facebook.com`,
    // The video block: a self-hosted file comes from the API origin (media-src
    // would otherwise fall back to default-src 'self' and refuse it), and a
    // YouTube / Vimeo player is an iframe from these two hosts only.
    `media-src 'self' ${API_ORIGIN}`,
    `frame-src 'self' https://www.googletagmanager.com https://td.doubleclick.net https://www.youtube-nocookie.com https://player.vimeo.com`,
    `upgrade-insecure-requests`
  ].join('; ');
}

/**
 * The last word on errors. Express's built-in handler prints the stack trace
 * into the response unless `NODE_ENV=production`, which makes "did someone
 * remember an environment variable" the thing standing between a crash and
 * our source code on a public page. It should not be. This answers a plain
 * 500 whatever the environment, and the detail goes to the log where it
 * belongs.
 */
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  if (res.headersSent) return;
  res.status(500).type('text/plain').send('Internal Server Error');
});

/**
 * Start the server if this module is the main entry point, or it is run via PM2.
 */
if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['PORT'] || 4000;
  app.listen(port, error => {
    if (error) {
      throw error;
    }
    console.log(`HAYAI web server listening on http://localhost:${port} (API ${API_BASE_URL})`);
    void checkSiteOrigin();
  });
}

/**
 * Canonicals, hreflang, sitemap URLs and JSON-LD `@id`s are all built by the
 * API from its own `base_url` setting, not by this server. If that setting
 * points at a different domain than the one this server answers on, every
 * page tells Google and AI crawlers that the real copy lives elsewhere — the
 * tags are present and look fine, only the host is wrong. Shout about it at
 * startup instead of finding out from Search Console weeks later.
 */
async function checkSiteOrigin(): Promise<void> {
  try {
    const res = await fetch(`${API_BASE_URL}/public/en/site`, {
      headers: { Accept: 'application/json', ...(WEBSITE_KEY ? { 'X-Website-Key': WEBSITE_KEY } : {}) }
    });
    const baseUrl: string | undefined = (await res.json())?.data?.base_url;
    if (!baseUrl) return;
    if (new URL(baseUrl).origin !== new URL(SITE_URL).origin) {
      console.warn(
        `[seo] WARNING: the API builds canonical/hreflang/sitemap URLs on ${new URL(baseUrl).origin}, ` +
        `but this site is SITE_URL=${new URL(SITE_URL).origin}. Fix the API's site URL setting (or SITE_URL) ` +
        `before launch — otherwise every page canonicalises to the wrong domain.`
      );
    }
  } catch (err) {
    console.warn(`[seo] Could not verify the API base_url against SITE_URL: ${(err as Error).message}`);
  }
}

/**
 * Request handler used by the Angular CLI (for dev-server and during build).
 */
export const reqHandler = createNodeRequestHandler(app);
