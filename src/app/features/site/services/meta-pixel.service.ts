import { DOCUMENT, Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { TagLayerService } from './tag-layer.service';

const LEADS_KEY = 'hayai_px_leads';
const LEADS_KEPT = 50;
const FBEVENTS = 'https://connect.facebook.net/en_US/fbevents.js';

/**
 * Pages Meta never hears about. Every pixel request carries the full page
 * URL and the referrer, so a tracking page would hand Meta the token that
 * opens a patient's request.
 */
const BLOCKED_PATH = /^\/(?:(?:en|ar)\/(?:requests|account|my-requests)|login|dashboard|preview)(?:\/|$)/i;
/** The only query keys a page may carry and still be reported: no search text. */
const ALLOWED_QUERY = /^(?:utm_[a-z_]+|gclid|gbraid|wbraid|fbclid|ttclid|page)$/i;

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push: unknown;
  loaded: boolean;
  version: string;
  disablePushState?: boolean;
  allowDuplicatePageViews?: boolean;
};

/** Forms whose confirmed request is a Meta `Lead` (growth brief 2026-12-02). */
export function isLeadForm(formKey: string | null | undefined): boolean {
  return !!formKey && (formKey.startsWith('surgery-') || formKey === 'care-request');
}

/**
 * The Meta pixel: PageView and Lead, nothing else.
 *
 * Loaded here rather than from GTM or index.html so there is exactly one
 * loader, it never runs during SSR or on the dashboard, and it waits for
 * CookieYes to grant `advertisement`. The id and the consent cookie come from
 * the server (`<meta name="hayai-meta-pixel">`, printed only on public pages
 * when META_PIXEL_ID is set) — no meta, no pixel: the kill switch.
 *
 * Every call goes through `allowed()`.
 */
@Injectable({ providedIn: 'root' })
export class MetaPixelService {
  private document = inject(DOCUMENT);
  private tags = inject(TagLayerService);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private started = false;
  private id: string | null = null;
  private consentCookie = '';
  private consentPattern: RegExp | null = null;
  private granted = false;
  private loaded = false;

  /** A route the visitor has just landed on (the shell calls this once per new URL). */
  pageView(): void {
    if (!this.isBrowser) return;
    // The first page is sent by start() itself, once consent is known, so it
    // is never counted twice.
    if (!this.started) return this.start();
    this.send('track', 'PageView');
  }

  /**
   * A confirmed request: once per reference, ever, on this browser. The
   * dataLayer gets `hayai_lead_success` at the same moment (for GTM, never
   * Meta). Call it before any navigation to the tracking page — the guard
   * blocks that page.
   */
  lead(formKey: string | null | undefined, reference: string | null | undefined): void {
    if (!this.isBrowser || !reference || !isLeadForm(formKey)) return;
    const fired = this.firedLeads();
    if (fired.includes(reference)) return;
    try {
      localStorage.setItem(LEADS_KEY, JSON.stringify([...fired, reference].slice(-LEADS_KEPT)));
    } catch {
      /* storage blocked: the API still de-duplicates the request itself */
    }
    this.tags.event('hayai_lead_success', { form_key: formKey });
    if (!this.started) this.start();
    // No custom data at all; the reference only as the de-duplication id.
    this.send('track', 'Lead', {}, { eventID: reference });
  }

  private firedLeads(): string[] {
    try {
      const list = JSON.parse(localStorage.getItem(LEADS_KEY) || '[]');
      return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  }

  private start(): void {
    this.started = true;
    const meta = this.document.querySelector<HTMLMetaElement>('meta[name="hayai-meta-pixel"]');
    const id = meta?.content?.trim() ?? '';
    const cookie = meta?.dataset['consentCookie'] ?? '';
    if (!/^\d{5,20}$/.test(id) || !cookie) return;
    this.id = id;
    this.consentCookie = cookie;
    try {
      this.consentPattern = new RegExp(meta?.dataset['consentPattern'] || 'advertisement:yes');
    } catch {
      return;
    }
    // CookieYes says so on every save; the detail lists the categories.
    this.document.addEventListener('cookieyes_consent_update', (e: Event) => {
      const detail = (e as CustomEvent<{ accepted?: string[]; rejected?: string[] }>).detail;
      if (Array.isArray(detail?.accepted) && detail.accepted.includes('advertisement')) this.consent(true);
      else if (Array.isArray(detail?.rejected) && detail.rejected.includes('advertisement')) this.consent(false);
      else this.consent(this.consentGiven());
    });
    this.consent(this.consentGiven());
  }

  /** The same check the server makes: the CMP cookie matches the granted pattern. */
  private consentGiven(): boolean {
    if (!this.consentCookie || !this.consentPattern) return false;
    for (const part of this.document.cookie.split(';')) {
      const i = part.indexOf('=');
      if (i < 1 || part.slice(0, i).trim() !== this.consentCookie) continue;
      let value = part.slice(i + 1).trim();
      try {
        value = decodeURIComponent(value);
      } catch {}
      return this.consentPattern.test(value);
    }
    return false;
  }

  private consent(yes: boolean): void {
    if (yes === this.granted) return;
    this.granted = yes;
    if (!yes) {
      // Withdrawn: tell the library, and send() stops everything after this.
      if (this.loaded) this.fbq()?.('consent', 'revoke');
      return;
    }
    if (!this.loaded) this.load();
    else this.fbq()?.('consent', 'grant');
    // Consent can arrive mid-visit: the page the visitor is on counts once.
    this.send('track', 'PageView');
  }

  /** The standard queue stub, then the library. */
  private load(): void {
    const w = window as unknown as { fbq?: Fbq; _fbq?: Fbq };
    const id = this.id!;
    if (!w.fbq) {
      const n = function (this: unknown) {
        // eslint-disable-next-line prefer-rest-params
        n.callMethod ? n.callMethod.apply(n, arguments as unknown as unknown[]) : n.queue.push(arguments);
      } as unknown as Fbq;
      w.fbq = n;
      if (!w._fbq) w._fbq = n;
      n.push = n;
      n.loaded = true;
      n.version = '2.0';
      n.queue = [];
    }
    const fbq = w.fbq;
    // In this order, before init. We send SPA PageViews ourselves; without
    // this the library adds its own on every pushState and each one counts
    // twice. autoConfig off: no automatic button clicks or page metadata.
    fbq.disablePushState = true;
    // The other half of that: the library otherwise drops every PageView
    // after the first one of a page load as a duplicate, so in-app routes
    // would never count. This is the flag its own SPA PageViews carry; ours
    // already go out once per route, through the guard.
    fbq.allowDuplicatePageViews = true;
    fbq('set', 'autoConfig', false, id);
    // No third argument: no advanced-matching data, ever.
    fbq('init', id);
    const s = this.document.createElement('script');
    s.async = true;
    s.src = FBEVENTS;
    this.document.head.appendChild(s);
    this.loaded = true;
  }

  private fbq(): Fbq | undefined {
    return (window as unknown as { fbq?: Fbq }).fbq;
  }

  private send(...args: unknown[]): void {
    if (!this.granted || !this.loaded || !this.allowed()) return;
    try {
      this.fbq()?.(...args);
    } catch {
      /* the pixel is optional; it never breaks the page */
    }
  }

  /** The guard in front of every call: no private page, no search text. */
  private allowed(): boolean {
    if (BLOCKED_PATH.test(location.pathname)) return false;
    for (const key of new URLSearchParams(location.search).keys()) {
      if (!ALLOWED_QUERY.test(key)) return false;
    }
    return true;
  }
}
