import { LatLng } from '../../core/services/map-pins.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Maps JavaScript, loaded once and only when a picker opens.
 *
 * The key comes from the server (`<meta name="hayai-google-maps-key">`,
 * printed on dashboard pages when GOOGLE_MAPS_BROWSER_KEY is set), never from
 * the build. No meta: `null`, and the picker falls back to typed coordinates.
 * The CSP allows the Maps origins only while that key is set, so the two
 * always agree.
 */
let loading: Promise<any | null> | null = null;

export function mapsKey(): string | null {
  if (typeof document === 'undefined') return null;
  const key = document.querySelector<HTMLMetaElement>('meta[name="hayai-google-maps-key"]')?.content?.trim();
  return key || null;
}

/**
 * A key Google refuses (wrong referrer, API not enabled, billing off) still
 * loads the script; Google then calls `gm_authFailure` and the map never
 * draws. Pickers listen so they can switch to typed coordinates.
 */
let authFailed = false;
const authListeners = new Set<() => void>();

export function onMapsAuthFailure(cb: () => void): () => void {
  if (authFailed) {
    cb();
    return () => undefined;
  }
  authListeners.add(cb);
  return () => authListeners.delete(cb);
}

export function loadGoogleMaps(lang: string): Promise<any | null> {
  const key = mapsKey();
  if (!key || authFailed) return Promise.resolve(null);
  if (loading) return loading;
  loading = new Promise<any | null>(resolve => {
    const w = window as any;
    if (w.google?.maps?.importLibrary) return resolve(w.google.maps);
    const cb = '__hayaiMapsReady';
    w.gm_authFailure = () => {
      console.error('Google Maps refused the key (referrer, API or billing restrictions).');
      authFailed = true;
      authListeners.forEach(l => l());
      authListeners.clear();
    };
    w[cb] = () => resolve(w.google.maps);
    const s = document.createElement('script');
    s.async = true;
    s.src =
      `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}` +
      `&v=weekly&loading=async&callback=${cb}&language=${lang === 'ar' ? 'ar' : 'en'}&region=EG`;
    s.onerror = () => {
      loading = null; // a network blip: the next picker tries again
      resolve(null);
    };
    document.head.appendChild(s);
  });
  return loading;
}

const NUM = String.raw`(-?\d{1,3}(?:\.\d+)?)`;

/**
 * Coordinates out of whatever an admin pastes: `30.0891, 31.3104`, or a full
 * Google Maps link (`@lat,lng,17z`, `!3dlat!4dlng`, `?q=lat,lng`, `ll=`).
 * Short links (`maps.app.goo.gl/…`) carry no coordinates and give `null`.
 */
export function parseCoordinates(text: string | null | undefined): LatLng | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  const patterns = [
    // The place itself, when the link names one: more exact than the view.
    new RegExp(String.raw`!3d${NUM}!4d${NUM}`),
    new RegExp(String.raw`[?&](?:q|query|ll|destination|center)=${NUM}\s*(?:,|%2C)\s*${NUM}`, 'i'),
    new RegExp(String.raw`@${NUM},${NUM}`),
    new RegExp(String.raw`^${NUM}\s*[,\s]\s*${NUM}$`)
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (!m) continue;
    const pin = { latitude: Number(m[1]), longitude: Number(m[2]) };
    if (validPin(pin)) return pin;
  }
  return null;
}

/**
 * Where the map opens with nothing better to show. The API refuses it (and
 * 0,0) as "the map's default point, not a place", so the picker does too.
 */
export const DEFAULT_POINT: LatLng = { latitude: 30.0444, longitude: 31.2357 };

export function isDefaultPoint(p: LatLng): boolean {
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-7;
  return (
    (same(p.latitude, DEFAULT_POINT.latitude) && same(p.longitude, DEFAULT_POINT.longitude)) ||
    (p.latitude === 0 && p.longitude === 0)
  );
}

export function validPin(p: Partial<LatLng> | null | undefined): p is LatLng {
  return (
    !!p &&
    typeof p.latitude === 'number' &&
    typeof p.longitude === 'number' &&
    Number.isFinite(p.latitude) &&
    Number.isFinite(p.longitude) &&
    Math.abs(p.latitude) <= 90 &&
    Math.abs(p.longitude) <= 180 &&
    // A default that slipped through is never a clinic.
    !isDefaultPoint(p as LatLng)
  );
}

/** Seven decimals is about a centimetre, what the apps send. */
export function roundPin(p: LatLng): LatLng {
  const r = (n: number) => Math.round(n * 1e7) / 1e7;
  return { latitude: r(p.latitude), longitude: r(p.longitude) };
}
