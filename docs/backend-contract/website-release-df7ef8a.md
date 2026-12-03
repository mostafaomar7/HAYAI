# Website release `df7ef8a`: deploy guide (2026-12-03)

Follows `669227f`. Same package shape. **One new environment variable**,
`META_PIXEL_ID` (section 2). Everything else is: replace two folders, restart.

**If `669227f` (or anything older) is not deployed yet, deploy this one
instead.** It contains everything before it. The after-deploy steps of the
older guides still apply.

The site is server-side rendered: a Node process under Supervisor, with nginx
in front. It is not a folder of static files, so never put it in `public_html`.

**Public site only:** the Meta pixel (PageView + Lead) and lead attribution.
The dashboard does not change.

---

## 1. The package

`hayai-web-df7ef8a.tar.gz` (also as `.zip`, same content):

```
hayai-web/
  browser/     static files
  server/      server.mjs and its chunks
  RELEASE      df7ef8a…
  DEPLOY.md    this file
```

Self-contained: no `npm install`, no `node_modules`. Needs Node 20 or newer.

## 2. Environment

The variables go in **`/etc/hayai-web/env`** (read by `node --env-file`), not in
Supervisor's `environment=` line.

| Variable | Value | |
|---|---|---|
| `META_PIXEL_ID` | `1118578597844244` | **New.** Turns the Meta pixel on. Empty or missing: no pixel at all (kill switch, no release needed) |
| `CONSENT_COOKIE` | `cookieyes-consent` | Already set. **Required**: without it the pixel stays off |
| `CONSENT_GRANTED_PATTERN` | `advertisement:yes` | Already set. The pixel loads only when this matches |

If `CONSENT_COOKIE` is missing, the server log says so at startup:
`META_PIXEL_ID is set but CONSENT_COOKIE is not`.

**Growth:** do not add a Meta tag in GTM. The site loads the pixel itself, so a
second loader in GTM would count every event twice.

## 3. Deploy

```bash
cd /tmp && tar -xzf hayai-web-df7ef8a.tar.gz

sudo rm -rf /var/www/hayai-web.prev
sudo cp -r /var/www/hayai-web /var/www/hayai-web.prev

sudo rm -rf /var/www/hayai-web/browser /var/www/hayai-web/server
sudo cp -r /tmp/hayai-web/browser /tmp/hayai-web/server /var/www/hayai-web/
sudo cp /tmp/hayai-web/RELEASE /var/www/hayai-web/RELEASE
sudo chown -R www-data:www-data /var/www/hayai-web

grep -q '^META_PIXEL_ID=' /etc/hayai-web/env || echo 'META_PIXEL_ID=1118578597844244' | sudo tee -a /etc/hayai-web/env
grep -E '^(META_PIXEL_ID|CONSENT_COOKIE|CONSENT_GRANTED_PATTERN)=' /etc/hayai-web/env

sudo supervisorctl restart hayai-web
sudo supervisorctl status hayai-web          # RUNNING
```

Do **not** extract over the running tree. Delete the two folders first.

**Rollback:** copy `browser/` and `server/` back from `/var/www/hayai-web.prev`,
run `chown`, and restart. To turn **only the pixel** off, empty
`META_PIXEL_ID` and restart.

## 4. Check

```bash
S=https://hayaihealthcare.com
cat /var/www/hayai-web/RELEASE                                              # df7ef8a…
curl -s "$S/ar" | grep -o '<meta name="hayai-meta-pixel"[^>]*>'             # the id and advertisement:yes
curl -sI "$S/ar" | grep -io 'connect.facebook.net' | head -1                # connect.facebook.net
curl -s "$S/login" | grep -c 'hayai-meta-pixel'                             # 0
curl -sI "$S/login" | grep -ic 'facebook'                                   # 0
```

**In the browser (growth, with Meta Events Manager → Test events):**

1. `/ar/<surgery page>?utm_source=meta`: before accepting cookies, there is no
   request to `connect.facebook.net` in the Network tab. After accepting
   "advertisement", there is exactly 1 PageView.
2. Three in-app pages give exactly 3 more PageViews.
3. `/ar/find-a-doctor?q=test`: nothing goes to Meta. `/ar/requests/LD-…?token=…`:
   nothing goes to Meta, and `?token=` disappears from the address bar.
4. Submit `care-request` with a real test phone: exactly 1 Lead, with event ID
   = the reference and no custom data. A reload adds nothing.
5. `/login` and `/dashboard`: no `fbevents.js`, and no CSP errors in the console.

## 5. What changed

**Meta pixel** (growth brief 2026-12-02, backend prompt 2026-12-03)
- Loaded by the app, **only after CookieYes grants "advertisement"**. If the
  visitor accepts mid-visit, the current page counts once. If they withdraw
  consent, the site calls `fbq('consent','revoke')` and sends nothing more.
- Set up in this order: `disablePushState`, `autoConfig false`, then `init`
  with no advanced matching. That means no automatic events and no personal data.
- **PageView:** once per page, including in-app navigation.
- **Lead:** only for `surgery-*` and `care-request` forms, once per request
  number (`eventID` = the reference). The visitor confirms the phone before or
  after submitting, depending on the form:
  - **Before submitting:** the Lead fires when the request is created.
  - **After submitting:** the Lead fires once the code is confirmed, using
    `linked_request`.
- **One guard before every call.** Nothing goes to Meta from:
  - **Request-tracking pages:** `/requests/…`.
  - **Admin pages:** `/login`, `/dashboard` and `/preview`.
  - **Any page whose address carries other query parameters,** such as search
    text. Only `utm_*`, click ids and `page` are allowed.
- **dataLayer, for GTM only:**
  - `hayai_lead_success` (with `form_key`), at the same moment as the Lead.
  - `hayai_sms_code_requested` (with `form_key`), when the code is sent.
- **CSP, public pages only:**
  - `script-src` adds `https://connect.facebook.net`.
  - `connect-src` adds `https://connect.facebook.net https://www.facebook.com`.
  - The dashboard policy is unchanged.

**Request-tracking page:** the `?token=` is moved into the tab's storage and
removed from the address bar as soon as the page reads it. Otherwise later
pages would pass it on as their referrer, to GA4, Clarity or Meta. Reloading
the page still works.

**Lead attribution: the last campaign visit** (growth decision 2026-12-03)
- **New cookie `hayai_lc`** (`hayai_lc_s` before consent). It follows the same
  rules as `hayai_ft`: a session cookie before consent, 90 days after.
- **When it changes:** only on a visit whose URL has `utm_*` or a click id. It
  is replaced **as a whole**, so a key missing from the new URL becomes empty.
  A direct visit does not touch it.
- **The `attribution` object** sent with forms, purchases and WhatsApp carries
  that visit's values: UTMs, click ids, landing page and referrer.
  `first_seen_at` still comes from the first visit.
- **A visitor who never came from a campaign** sends only the session's
  landing page and referrer.
- **The backend does not change.** The keys and shape of the object are the same.

## 6. Acceptance results (Playwright, before release)

Run on a local server with `META_PIXEL_ID` set. Page data came from production.
**Every write was intercepted:** form submissions, OTP and events. Every request
to `www.facebook.com/tr` was answered locally, so nothing reached Meta and no
lead was created.

| # | Test | Result |
|---|---|---|
| 1 | Before consent: requests to Meta | 0 ✅ |
| 1 | After accepting "advertisement" | `fbevents.js` + exactly 1 PageView ✅ |
| 2 | 3 in-app pages | exactly 3 PageViews, each with a different URL ✅ |
| 3 | `/ar/find-a-doctor?q=test` | 0 requests to Meta ✅ |
| 3 | `/ar/requests/LD-TEST1?token=…` | 0 to Meta; the token leaves the address bar; kept for reload; never seen in any Meta request ✅ |
| 4 | `care-request` submit (before_submit) | exactly 1 Lead, `eid` = reference, no `cd[...]` ✅ |
| 4 | Reload | still 1 Lead ✅ |
| 4 | `duplicate: true` replay of the same reference | no second Lead ✅ |
| 4 | after_submit form | no Lead on submit; 1 Lead after verify, `eid` = `linked_request` ✅ |
| 4 | dataLayer | `hayai_sms_code_requested` and `hayai_lead_success` with `form_key: care-request` ✅ |
| – | Consent withdrawn | no PageView after it ✅ |
| 5 | `/login`, `/dashboard` | 0 Meta requests, no pixel meta tag, no CSP violations ✅ |
| 5 | Public pages | no CSP violations ✅ |
| 6 | Empty `META_PIXEL_ID` | no meta tag, 0 Meta requests even after consent ✅ |
| 7 | Google `gclid=TEST1` → new tab Meta `fbclid=TEST2` → submit | `utm_source=meta`, `utm_content=B`, `fbclid=TEST2`, no `gclid`, landing = the second URL, `first_seen_at` kept ✅ |
| 7 | Then `/ar` with no parameters → submit again | still meta / B / TEST2 ✅ |
| – | Visitor with no campaign ever | no UTM or click ids; landing = the session's page ✅ |
| – | Cookies | no consent: `hayai_lc_s` (session); consent: `hayai_lc` (90 days); a direct visit rewrites nothing ✅ |

**Still to do once after the deploy (growth):** steps 1–4 of section 4 with
Events Manager → Test events and a real test phone. That cannot be done here
without creating a real lead on production.

**Note for whoever maintains this:** with `disablePushState`, `fbevents.js`
drops every PageView after the first one of a page load as a duplicate. The
service therefore sets `fbq.allowDuplicatePageViews = true`, the same flag the
library sets on its own SPA PageViews. Without it, in-app pages never reach
Meta. If a future `fbevents.js` stops honouring the flag, the result is too
few PageViews, never double counting.
