import { DOCUMENT, Injectable, NgZone, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { apiUrl } from './site-api.service';
import { SiteStateService } from './site-state.service';
import { Dict } from '../models/site.models';
import { uuid } from '../site-utils';

const SESSION_KEY = 'hayai_site_session';
const ATTR_KEY = 'hayai_site_attribution';
/** The last campaign visit seen by this tab's app (an in-app link with utm_*). */
const LC_KEY = 'hayai_site_last_campaign';
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;
/** Kept out of UTM_KEYS: these never come from storage, only from the server. */
const CLICK_ID_KEYS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'ttclid'] as const;

/**
 * Visitor attribution + analytics events. Browser-only by construction: every
 * public method is a no-op on the server, so a server render can never emit an
 * event (it would count every crawler fetch as a visit) or touch storage.
 *
 * Conversions (`contact_submitted`, `purchase_submitted`, …) are recorded by
 * the API when the submission arrives (contract §14), so the client only sends
 * the funnel events leading up to them — sending them too would double count.
 */
@Injectable({ providedIn: 'root' })
export class SiteAnalyticsService {
  private state = inject(SiteStateService);
  private document = inject(DOCUMENT);
  private zone = inject(NgZone);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private queue: Dict[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listening = false;
  private memorySession: string | null = null;
  private serverFt: Dict | undefined;
  private serverLc: Dict | undefined;

  /** Session id shared by events and form/purchase attribution. */
  sessionId(): string {
    if (!this.isBrowser) return '';
    try {
      let id = sessionStorage.getItem(SESSION_KEY);
      if (!id) {
        id = uuid();
        sessionStorage.setItem(SESSION_KEY, id);
      }
      return id;
    } catch {
      return (this.memorySession ??= uuid());
    }
  }

  /**
   * Remembers how the visitor arrived: the first landing page and referrer of
   * the session, and the latest utm_* set (a new campaign click mid-session
   * should win). Called on every navigation; cheap when nothing changed.
   */
  captureLanding(): void {
    if (!this.isBrowser) return;
    try {
      const params = new URLSearchParams(location.search);
      const stored: Dict = JSON.parse(sessionStorage.getItem(ATTR_KEY) || 'null') ?? {};
      let changed = false;
      if (!stored['landing_page']) {
        stored['landing_page'] = location.pathname + location.search;
        stored['referrer'] = this.document.referrer || null;
        changed = true;
      }
      if (UTM_KEYS.some(k => params.has(k))) {
        UTM_KEYS.forEach(k => (stored[k] = params.get(k) || null));
        changed = true;
      }
      if (changed) sessionStorage.setItem(ATTR_KEY, JSON.stringify(stored));
      // A campaign visit, as the server records it on a full page load; this
      // covers one reached by an in-app link. The whole set, never merged.
      if ([...UTM_KEYS, ...CLICK_ID_KEYS].some(k => params.get(k))) {
        const lc: Dict = { landing: location.pathname + location.search, referrer: this.document.referrer || null, ts: Date.now() };
        [...UTM_KEYS, ...CLICK_ID_KEYS].forEach(k => {
          const v = params.get(k);
          if (v) lc[k] = v.slice(0, 200);
        });
        const prev: Dict | null = JSON.parse(sessionStorage.getItem(LC_KEY) || 'null');
        if (prev?.['landing'] !== lc['landing']) sessionStorage.setItem(LC_KEY, JSON.stringify(lc));
      }
    } catch {
      /* storage blocked: attribution is best-effort */
    }
  }

  /**
   * What the server captured on the first page of this visit.
   *
   * It holds the click ids, which nothing in the browser can supply: they
   * arrive on the landing URL and are gone by the time a patient reaches the
   * form, and the cookie that keeps them is HttpOnly so that Safari does not
   * expire it after seven days. Without reading this the lead is stored with
   * no `gclid` and the conversion can never be matched back to its ad.
   *
   * Read once — the island is server-rendered and does not change while the
   * app is running.
   */
  private firstTouch(): Dict {
    if (this.serverFt !== undefined) return this.serverFt;
    this.serverFt = {};
    try {
      const raw = this.document.getElementById('hayai-ft')?.textContent;
      if (raw) this.serverFt = JSON.parse(raw) as Dict;
    } catch {
      /* best-effort: a visit with no campaign has no island at all */
    }
    return this.serverFt;
  }

  /** The server's last campaign visit (`#hayai-lc`), read once like the first touch. */
  private serverLastCampaign(): Dict {
    if (this.serverLc !== undefined) return this.serverLc;
    this.serverLc = {};
    try {
      const raw = this.document.getElementById('hayai-lc')?.textContent;
      if (raw) this.serverLc = JSON.parse(raw) as Dict;
    } catch {}
    return this.serverLc;
  }

  /**
   * The last campaign visit — what a lead is credited to (growth decision,
   * 2026-12-03). The newer of the server's record (full page loads, kept 90
   * days with consent) and this tab's (in-app links). Null when the browser
   * never arrived from a campaign.
   */
  private lastCampaign(): Dict | null {
    let tab: Dict | null = null;
    try {
      tab = JSON.parse(sessionStorage.getItem(LC_KEY) || 'null');
    } catch {}
    const server = this.serverLastCampaign();
    const has = (d: Dict | null) => !!d && [...UTM_KEYS, ...CLICK_ID_KEYS].some(k => d[k]);
    if (has(server) && has(tab)) return Number(tab!['ts']) > Number(server['ts']) ? tab : server;
    return has(server) ? server : has(tab) ? tab : null;
  }

  /**
   * The visit's campaign, for the app store links: the last campaign visit,
   * the three keys as one set.
   */
  campaign(): { utm_source?: string; utm_medium?: string; utm_campaign?: string } {
    if (!this.isBrowser) return {};
    const from = this.lastCampaign() ?? {};
    const out: { utm_source?: string; utm_medium?: string; utm_campaign?: string } = {};
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign'] as const) {
      const v = from[k];
      if (typeof v === 'string' && v) out[k] = v;
    }
    return out;
  }

  /** The `attribution` object forms and purchases send (contract §18.3). */
  attribution(extra: Dict = {}): Dict {
    if (!this.isBrowser) return {};
    let stored: Dict = {};
    try {
      stored = JSON.parse(sessionStorage.getItem(ATTR_KEY) || 'null') ?? {};
    } catch {}
    const ft = this.firstTouch();
    const out: Dict = { session_id: this.sessionId() };
    // The last campaign visit gets the credit, all of it from that one visit:
    // its utm_*, its click ids, its landing page and referrer. A key it lacks
    // stays empty rather than being filled from another visit, so one lead can
    // never mix two ads. No campaign ever: this session's landing and referrer.
    const lc = this.lastCampaign();
    if (lc) {
      [...UTM_KEYS, ...CLICK_ID_KEYS].forEach(k => lc[k] && (out[k] = lc[k]));
      out['landing_page'] = lc['landing'] ?? stored['landing_page'] ?? location.pathname + location.search;
      if (lc['referrer']) out['referrer'] = lc['referrer'];
    } else {
      out['landing_page'] = stored['landing_page'] ?? location.pathname + location.search;
      if (stored['referrer']) out['referrer'] = stored['referrer'];
    }
    // "First time we saw this browser" — still the first touch.
    if (ft['ts']) out['first_seen_at'] = ft['ts'];
    const pageId = this.state.page()?.id;
    if (pageId) out['page_id'] = pageId;
    for (const [k, v] of Object.entries(extra)) if (v !== null && v !== undefined && v !== '') out[k] = v;
    return out;
  }

  track(event: string, extra: Dict = {}): void {
    if (!this.isBrowser) return;
    const cfg = this.state.site()?.analytics;
    if (!cfg?.enabled) return;
    if (Array.isArray(cfg.events) && cfg.events.length && !cfg.events.includes(event)) return;

    let utm: Dict = {};
    try {
      utm = JSON.parse(sessionStorage.getItem(ATTR_KEY) || 'null') ?? {};
    } catch {}
    const row: Dict = { event, session_id: this.sessionId(), path: location.pathname, locale: this.state.locale() };
    UTM_KEYS.forEach(k => utm[k] && (row[k] = utm[k]));
    const pageId = this.state.page()?.id;
    if (pageId) row['page_id'] = pageId;
    for (const [k, v] of Object.entries(extra)) if (v !== null && v !== undefined && v !== '') row[k] = v;

    this.queue.push(row);
    this.listen();
    if (this.queue.length >= 25) this.flush(false);
    // Outside the zone: a pending analytics timer must not keep the app
    // "unstable" (that would delay hydration clean-up and change detection).
    else if (!this.timer) this.timer = this.zone.runOutsideAngular(() => setTimeout(() => this.flush(false), 4000));
  }

  private sentOnce = new Set<string>();

  /** `track`, at most once per page load for the same event and key. */
  trackOnce(event: string, key: string, extra: Dict = {}): void {
    if (!this.isBrowser) return;
    const id = `${event}:${key}`;
    if (this.sentOnce.has(id)) return;
    this.sentOnce.add(id);
    this.track(event, extra);
  }

  private listen(): void {
    if (this.listening) return;
    this.listening = true;
    // `pagehide` / hidden is the last reliable moment on mobile (no `unload`).
    const onHide = () => this.flush(true);
    addEventListener('pagehide', onHide);
    this.document.addEventListener('visibilitychange', () => {
      if (this.document.visibilityState === 'hidden') onHide();
    });
  }

  private flush(leaving: boolean): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const endpoint = apiUrl(this.state.site()?.analytics?.endpoint || '/api/v1/public/events');
    while (this.queue.length) {
      const body = JSON.stringify({ events: this.queue.splice(0, 25) });
      let sent = false;
      if (leaving && typeof navigator.sendBeacon === 'function') {
        try {
          sent = navigator.sendBeacon(endpoint, new Blob([body], { type: 'application/json' }));
        } catch {
          sent = false;
        }
      }
      if (!sent) {
        fetch(endpoint, {
          method: 'POST',
          keepalive: true,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body
        }).catch(() => {});
      }
    }
  }
}
