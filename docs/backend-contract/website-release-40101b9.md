# Website release `40101b9`: deploy guide (2026-12-16)

Follows `31a71f1`. Same package shape. **No new environment variable is
required.** Replace two folders and restart.

**This replaces the `hayai-web-5daedca` package** (and every package before
it: `26295f9`, `dfe67c4`, `97e13cf`, `3a3470a`). It has everything they
had, plus one new dashboard screen: **Doctor request types** (section 5). If
you already deployed one of them, deploy this one over it the same way. If
you have not, deploy this one instead: everything in the `dfe67c4` guide
applies unchanged.

**Before you deploy: the 2026-12-16 doctor request types backend must be
live** (`/api/v1/admin/doctor-request-types`). It was live on production
when this package was tested: the public list returned the six built-in
types.

**Before you deploy: the 2026-12-09 papers contract must be live** (several
files per paper, the clinic licence). It was live on production when this
package was tested. Without it, the papers card still works, one file per
paper, but adding files fails.

**If `31a71f1` (or anything older) is not deployed yet, deploy this one
instead.** It contains everything before it. The after-deploy steps of the
older guides still apply. That includes the 2026-12-06 backend contract,
which `31a71f1`'s dashboard screens need.

The site is server-side rendered: a Node process under Supervisor, with nginx
in front. It is not a folder of static files, so never put it in
`public_html`. That includes the new `/go/` page: **do not** upload it
separately. It is in this package, and the Node server serves it.

**Public site and dashboard.** On the dashboard: the doctor page, and the new Doctor request types screen.

---

## 1. The package

`hayai-web-40101b9.tar.gz` (also as `.zip`, same content):

```
hayai-web/
  browser/     static files (now includes browser/go/)
  server/      server.mjs and its chunks
  RELEASE      40101b9…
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
cd /tmp && tar -xzf hayai-web-40101b9.tar.gz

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
cat /var/www/hayai-web/RELEASE                                          # 40101b9…

# SMS landing page
for c in vf we et or; do curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" "$S/go?c=$c"; done
#   302 …/go/?utm_source=vodafone&utm_medium=sms&utm_campaign=telecom_acquisition
#   302 …/go/?utm_source=we&…   …etisalat&…   …orange&…
curl -s -o /dev/null -w "%{http_code}\n" "$S/go/"                       # 200
curl -s "$S/go/" | grep -c 'TRACKING_'                                  # 0  (placeholders replaced)
curl -s "$S/go/" | grep -c 'GTM-5VKC5CMT'                               # 2 or more
curl -sI "$S/go/" | grep -i 'x-robots-tag'                              # noindex, follow
curl -s "$S/go/" | grep -o '<meta property="og:title"[^>]*>'           # …ودّع فايلات التحاليل والروشتات
curl -s "$S/go/" | grep -c 'كيس'                                        # 0  (old wording gone)

# Agent readiness
curl -s "$S/robots.txt" | grep -c '^Content-Signal:'                    # one per User-agent group (13 today)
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
4. **Dashboard → Lists → Doctor request types** («القوائم ← أنواع طلبات الأطباء»):
   - Six rows marked "Built-in" («أساسي»), with no Delete.
   - Opening one shows its key read-only.
   - Add a test type (e.g. "ZZ Test" / «تجربة»). It shows in the list, and
     `curl -s https://api.hayaihealthcare.com/api/v1/doctor-request-types`
     returns it. Then delete it.
5. **Dashboard → Doctors → a doctor → Papers:**
   - Four cards: syndicate card, certificates, national ID, and clinic licence (marked optional).
   - Each card shows a count like "1 / 10", and every file is listed.
   - The header shows the doctor's name and specialty, not `[object Object]`.
   - To test adding files, use a test doctor only: add two images to Certificates in one go. Both appear, and the count goes up by two. Then delete them.

**After deploy (marketing):** they add the GTM tags for the `lp_*` events
themselves (their deploy note, step 3). Variables must be Data Layer
Variables: Custom JavaScript variables are blocked on this site.

## 5. What changed

**Doctor request types: `40101b9`** (new in this package; backend 2026-12-16)

The request types a doctor can accept (Home Visit, Appointment, Medical
Report, Procedure / Surgery / Intervention, Video Consultation, Patient
Transfer) were fixed in code. They are now managed from the dashboard.

- **Where:** Lists → **Doctor request types** («أنواع طلبات الأطباء»),
  `/dashboard/lists/doctor-request-types`. Same permission as the doctors
  screens (area `doctors`).
- **The list:** every type, on or off, in display order, with search and a
  status filter.
- **Built-in types** (the six above): marked "Built-in". They can be renamed
  and switched off. There is no delete, and the key is shown read-only.
- **Add:** English and Arabic names (short, without "Request"), order,
  active. The server makes the key from the English name. A name already in
  the list is refused before sending.
- **Switch off / on** from the row. Switched off, a type leaves Partner, the
  patient app and new requests. Doctors who had ticked it keep it.
- **Delete** (added types only): a type patients have already used is
  refused by the server. The screen shows the server's message and offers
  "Deactivate instead".
- Arabic and English.

**Already in `5daedca`:**

**`/go/` wording: `26295f9`, `5daedca`** (new since `dfe67c4`)

"ودّع كيس التحاليل" now reads "ودّع **فايلات** التحاليل" everywhere on `/go/`:

- the share title (`og:title`, what WhatsApp and Facebook show when the link
  is shared): "حياي | ودّع فايلات التحاليل والروشتات"
- the browser-tab title (also the title the page sets back when switching from
  English to Arabic)
- the page heading (H1)

Nothing else on the page changes.
- WhatsApp and Facebook cache link previews. A link shared before the deploy
  can keep the old title for a while. Facebook's Sharing Debugger
  ("Scrape Again") refreshes it there.

**Already in `dfe67c4`:**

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

**Doctor papers, several files per paper: `dfe67c4`** (backend contract 2026-12-09)

- **Four paper types:** syndicate card (2 files), certificates (10), national ID (2), and clinic licence (2).
  - The clinic licence is marked optional and is never counted as missing.
- **Each file is listed on its own,** with its own:
  - preview (or a PDF tile)
  - status and source
  - Open / Download / Verify / Reject / Back to review / Delete (same endpoints, the file's `id`)
- **Count against the limit** ("3 / 10"). A full type disables "Add files".
- **Add files:**
  - Several files are sent in one request: `files[]`, `mode=add`, and `status` (default `verified`).
  - The 201 slot is swapped in place.
  - Wrong types and files over 10 MB are refused before sending. Nothing past the type's room is sent.
  - A 422 under `files` or `files.N` shows under the picker.
- **"Replace the current file?" is gone:** adding never replaces.
- **Overview:** the papers tile also shows `documents.files`.
- **Doctor header fixes:**
  - The name is read from `full_name`. It was blank.
  - Specialty, subspecialty and role are read from their objects' `name`. They printed `[object Object]`.

## 6. Acceptance results (before release)

On `40101b9`: the Doctor request types screen was run end to end in Chrome
against the built server, with every API call answered by a local mock (no
write reached production). 28/28 checks passed:
- the list
- the built-in mark and no delete
- adding "Second Opinion" (body: both names and `is_active`, no key)
- a duplicate name refused before sending
- renaming a built-in type (no key sent)
- switch off and on (`PATCH {is_active}`)
- the status filter and search
- a used type's delete refused, with the server message and a switch-off
  offer that works
- an unused type deleted
- the screen in Arabic
- no page errors

Not tested on production: a real add showing up in the public list (the
browser check in section 4 covers it after deploy).


On `5daedca`, on a local server against production data: `/go/` returns 200
with the new tab title, `og:title` and heading, no "كيس" and no `TRACKING_`
placeholders left, `/go?c=vf` and
`/go?c=or` redirect with their UTMs, `/ar` returns HTML to a browser and
Markdown to `Accept: text/markdown`, robots.txt has 13 `Content-Signal`
lines, `/dashboard` returns 200, and an unknown page returns 404. The
full run below was on `dfe67c4`, and nothing else has changed since.

Run on this package, on a local server, against production data. Google,
Meta and Clarity were blocked, so no hits were sent. On the dashboard,
**every write was intercepted** and answered locally: no file was uploaded,
reviewed or deleted on production.

| Test | Result |
|---|---|
| `/go?c=vf|we|et|or` → 302 to `/go/` with the three UTMs; `/go/` 200, `noindex, follow`, CSP with nonce | ✅ |
| `/go/` on Android (Pixel 7) and iPhone 14: 14 checks each — Arabic and font, images, GTM requested, `lp_view` and page metadata in the dataLayer, consent defaults before GTM, store link per OS (Play referrer with UTMs), click tracked, English switch keeps UTMs, sticky bar, no CSP violations, no console errors | ✅ 28/28 |
| `/go/` at 800, 1366 and 1920px: layout fits, no horizontal overflow | ✅ |
| robots.txt: `Content-Signal` under each of the 13 groups, rest unchanged | ✅ |
| `/ar` HTML: `Link` and `Vary: Accept` headers, `["MedicalOrganization","Organization"]`, `rel="terms-of-service"` and `rel="privacy-policy"` | ✅ |
| `/ar` and `/en` with `Accept: text/markdown`: 200, Markdown, `no-store`, `noindex` (14 KB / 10 KB) | ✅ |
| A browser `Accept` header still gets HTML; unknown page → 404 for both | ✅ |
| `/ar` and `/en` in Chrome: no console or CSP errors | ✅ |
| `llms.txt` and `sitemap_index.xml`: 200 | ✅ |
| Papers, production doctor: 4 slots in order, counts match `max_files`, every file listed, only the clinic licence optional, no Replace button | ✅ |
| Papers, several files: own badge per file, rejection reason under its file, PDF tile, a full type disables Add files | ✅ |
| Verify one file → `PATCH …/documents/{that id}`; delete one → `DELETE …/documents/{that id}`; the others stay | ✅ |
| Add 3 files (+ a `.txt`): the `.txt` refused by name; one POST with `files[]` ×3, `mode=add`, `status=verified`, no `file` field; slot swapped from the 201 | ✅ |
| Picking more than the room keeps only what fits; 422 `files` and `files.1` shown under the picker | ✅ |
| Header: name and "النساء والتوليد · استشاري" shown; Overview tile shows the file count | ✅ |
| Doctor page at 390px: no card overflows; no CSP violations, no console errors (Arabic and English) | ✅ 31/31 per language |
