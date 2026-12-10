# Website release `97e13cf`: deploy guide (2026-12-11)

Follows `31a71f1`. Same package shape. **No new environment variable is
required.** Replace two folders and restart.

**This replaces the `hayai-web-3a3470a` package sent earlier today.** Its only
addition is the Orange short link (`/go?c=or`). If you already deployed
`3a3470a`, deploy this one over it the same way.

**If `31a71f1` (or anything older) is not deployed yet, deploy this one
instead.** It contains everything before it. The after-deploy steps of the
older guides still apply. That includes the 2026-12-06 backend contract,
which `31a71f1`'s dashboard screens need.

The site is server-side rendered: a Node process under Supervisor, with nginx
in front. It is not a folder of static files, so never put it in
`public_html`. That includes the new `/go/` page: **do not** upload it
separately. It is in this package, and the Node server serves it.

**Public site only.** The dashboard does not change.

---

## 1. The package

`hayai-web-97e13cf.tar.gz` (also as `.zip`, same content):

```
hayai-web/
  browser/     static files (now includes browser/go/)
  server/      server.mjs and its chunks
  RELEASE      97e13cf…
  DEPLOY.md    this file
```

Self-contained: no `npm install`, no `node_modules`. Needs Node 20 or newer.

## 2. Environment

Nothing to add. One **optional** variable is new. It goes in
**`/etc/hayai-web/env`**, like the others:

| Variable | Default | |
|---|---|---|
| `CONTENT_SIGNAL` | `search=yes, ai-input=yes, ai-train=yes` | The `Content-Signal` line the server adds to robots.txt (section 5). `off` adds none. Leave it unset unless told otherwise |

## 3. Deploy

```bash
cd /tmp && tar -xzf hayai-web-97e13cf.tar.gz

sudo rm -rf /var/www/hayai-web.prev
sudo cp -r /var/www/hayai-web /var/www/hayai-web.prev

sudo rm -rf /var/www/hayai-web/browser /var/www/hayai-web/server
sudo cp -r /tmp/hayai-web/browser /tmp/hayai-web/server /var/www/hayai-web/
sudo cp /tmp/hayai-web/RELEASE /var/www/hayai-web/RELEASE
sudo chown -R www-data:www-data /var/www/hayai-web

sudo supervisorctl restart hayai-web
sudo supervisorctl status hayai-web          # RUNNING
```

Do **not** extract over the running tree. Delete the two folders first.

**Rollback:** copy `browser/` and `server/` back from `/var/www/hayai-web.prev`,
run `chown`, and restart.

## 4. Check

```bash
S=https://hayaihealthcare.com
cat /var/www/hayai-web/RELEASE                                          # 97e13cf…

# SMS landing page
for c in vf we et or; do curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" "$S/go?c=$c"; done
#   302 …/go/?utm_source=vodafone&utm_medium=sms&utm_campaign=telecom_acquisition
#   302 …/go/?utm_source=we&…   …etisalat&…   …orange&…
curl -s -o /dev/null -w "%{http_code}\n" "$S/go/"                       # 200
curl -s "$S/go/" | grep -c 'TRACKING_'                                  # 0  (placeholders replaced)
curl -s "$S/go/" | grep -c 'GTM-5VKC5CMT'                               # 2 or more
curl -sI "$S/go/" | grep -i 'x-robots-tag'                              # noindex, follow

# Agent readiness
curl -s "$S/robots.txt" | grep -c '^Content-Signal:'                    # one per User-agent group (14 today)
curl -sI "$S/ar" | grep -i '^link:'                                     # </llms.txt>; rel="describedby"… </ar>; rel="alternate"; type="text/markdown"
curl -s -H 'Accept: text/markdown' "$S/ar" | head -3                    # ---  /  title: "حياي | …"
curl -sI -H 'Accept: text/markdown' "$S/ar" | grep -iE 'content-type|x-robots'   # text/markdown; noindex
curl -s "$S/ar" | grep -c '<!doctype html>\|<!DOCTYPE html>'           # 1: browsers still get HTML
```

If a CDN or an nginx cache sits in front, `/ar` must still return HTML to a
normal browser right after someone fetched the Markdown copy. The Markdown is
sent `no-store` and the HTML with `Vary: Accept`, so this works unless a cache
ignores `Vary`.

**In the browser:**

1. **On a phone,** open `https://hayaihealthcare.com/go?c=vf`:
   - The page is in Arabic.
   - On Android, the store button opens Google Play. On iPhone, it opens the App Store.
   - The language switch changes the page to English.
2. **On a laptop,** open the same link. The page uses the full width (two
   columns, no sticky bottom bar).
3. **No CSP errors** in the console on `/go/` and `/ar`.

**After deploy (marketing):** they add the GTM tags for the `lp_*` events
themselves (their deploy note, step 3). Variables must be Data Layer
Variables: Custom JavaScript variables are blocked on this site.

## 5. What changed

**SMS campaign landing page: `85f0310`, `1a35808`, `97e13cf`**

- **New page `/go/`:** a page for the telecom SMS campaign (Vodafone, WE,
  Etisalat, Orange). It has:
  - App Store and Google Play buttons that match the visitor's phone
  - a features section, WhatsApp support, and an Arabic/English switch
  - a download bar that stays at the bottom on phones
- **Short links:** `/go?c=vf|we|et|or` redirect (302) to `/go/` with
  `utm_source=vodafone|we|etisalat|orange`, `utm_medium=sms` and
  `utm_campaign=telecom_acquisition`. UTMs already in the link are kept.
  `/go` and `/go/index.html` also land on `/go/`.
- **Tracking:**
  - The same GTM install, consent defaults and CSP nonce as the rest of the
    site. The page's own GTM snippet was removed, so tags never load before
    consent.
  - The Google Play link carries the UTMs as an install referrer.
  - Events: `lp_view`, store clicks, WhatsApp clicks.
- **`noindex, follow`:** the page is for campaign traffic only, so it does
  not compete with the home page in search.
- **Responsive:**
  - Phone: single column.
  - Tablet: centred.
  - From 1000px: two columns, the features in a grid, no sticky bar.

**Agent readiness: `3a3470a`** (from the client's AI-visibility scan)

- **robots.txt:** the server adds a `Content-Signal` line under every
  `User-agent` group of the robots.txt written in the dashboard.
  - A `Content-Signal` line written in the dashboard wins, and none is added.
  - The default, and how to change it, are in section 2.
- **Markdown copy:** every site page (`/ar…`, `/en…`) answers
  `Accept: text/markdown` with a Markdown copy of its content.
  - About 14 KB instead of 180 KB for the home page.
  - Sent `no-store` and `noindex`.
  - Browsers never ask for it, so visitors are not affected.
- **`Link` header** on `/` and every site page. It points to `llms.txt` and to the page's Markdown copy.
- **JSON-LD:** the `MedicalOrganization` node is also typed `Organization`.
- **Footer:** the terms link gets `rel="terms-of-service"` and the privacy link `rel="privacy-policy"`.

## 6. Acceptance results (before release)

Run on this package, on a local server, against production data, using GET
requests only. Google, Meta and Clarity were blocked, so no hits were sent.

| Test | Result |
|---|---|
| `/go?c=vf|we|et|or` → 302 to `/go/` with the three UTMs; `/go/` 200, `noindex, follow`, CSP with nonce | ✅ |
| `/go/` on Android (Pixel 7) and iPhone 14: 14 checks each — Arabic and font, images, GTM requested, `lp_view` and page metadata in the dataLayer, consent defaults before GTM, store link per OS (Play referrer with UTMs), click tracked, English switch keeps UTMs, sticky bar, no CSP violations, no console errors | ✅ 28/28 |
| `/go/` at 800, 1366 and 1920px: layout fits, no horizontal overflow | ✅ |
| robots.txt: `Content-Signal` under each of the 14 groups, rest unchanged | ✅ |
| `/ar` HTML: `Link` and `Vary: Accept` headers, `["MedicalOrganization","Organization"]`, `rel="terms-of-service"` and `rel="privacy-policy"` | ✅ |
| `/ar` and `/en` with `Accept: text/markdown`: 200, Markdown, `no-store`, `noindex` (14 KB / 10 KB) | ✅ |
| A browser `Accept` header still gets HTML; unknown page → 404 for both | ✅ |
| `/ar` and `/en` in Chrome: no console or CSP errors | ✅ |
| `llms.txt` and `sitemap_index.xml`: 200 | ✅ |
