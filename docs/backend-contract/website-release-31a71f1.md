# Website release `31a71f1`: deploy guide (2026-12-06)

Follows `df7ef8a`. Same package shape. **One new environment variable**,
`GOOGLE_MAPS_BROWSER_KEY` (section 2). Everything else is: replace two folders,
restart.

**If `df7ef8a` (or anything older) is not deployed yet, deploy this one
instead.** It contains everything before it. The after-deploy steps of the
older guides still apply.

**Before you deploy: the 2026-12-06 backend contract must be live.** This
release also ships three dashboard screens built against it (section 5,
second part). If those endpoints are not on production yet, deploy the backend
first. Otherwise those three screens show errors. Map pins do not depend on
it: their endpoints have been live since 2026-12-04.

The site is server-side rendered: a Node process under Supervisor, with nginx
in front. It is not a folder of static files, so never put it in `public_html`.

**Dashboard only.** The public site does not change.

---

## 1. The package

`hayai-web-31a71f1.tar.gz` (also as `.zip`, same content):

```
hayai-web/
  browser/     static files
  server/      server.mjs and its chunks
  RELEASE      31a71f1…
  DEPLOY.md    this file
```

Self-contained: no `npm install`, no `node_modules`. Needs Node 20 or newer.

## 2. Environment

The variables go in **`/etc/hayai-web/env`** (read by `node --env-file`), not in
Supervisor's `environment=` line.

| Variable | Value | |
|---|---|---|
| `GOOGLE_MAPS_BROWSER_KEY` | the browser key (`AIza…`) | **New.** Turns on the map in the dashboard's pin picker. It is restricted to `hayaihealthcare.com` and to Maps JavaScript API and Geocoding API |

- **Public by design.** It ends up in the page, and the restrictions are what protect it.
- **Empty or missing:** no map. Admins type the coordinates or paste a Google Maps link instead. Turning it off needs no release.
- **Malformed:** the server log says so at startup: `GOOGLE_MAPS_BROWSER_KEY is not a Google API key`.

## 3. Deploy

```bash
cd /tmp && tar -xzf hayai-web-31a71f1.tar.gz

sudo rm -rf /var/www/hayai-web.prev
sudo cp -r /var/www/hayai-web /var/www/hayai-web.prev

sudo rm -rf /var/www/hayai-web/browser /var/www/hayai-web/server
sudo cp -r /tmp/hayai-web/browser /tmp/hayai-web/server /var/www/hayai-web/
sudo cp /tmp/hayai-web/RELEASE /var/www/hayai-web/RELEASE
sudo chown -R www-data:www-data /var/www/hayai-web

# Put the real key in place of AIza... (once):
grep -q '^GOOGLE_MAPS_BROWSER_KEY=' /etc/hayai-web/env || echo 'GOOGLE_MAPS_BROWSER_KEY=AIza...' | sudo tee -a /etc/hayai-web/env
grep -E '^GOOGLE_MAPS_BROWSER_KEY=' /etc/hayai-web/env | cut -c1-34

sudo supervisorctl restart hayai-web
sudo supervisorctl status hayai-web          # RUNNING
```

Do **not** extract over the running tree. Delete the two folders first.

**Rollback:** copy `browser/` and `server/` back from `/var/www/hayai-web.prev`,
run `chown`, and restart. To turn **only the map** off, empty
`GOOGLE_MAPS_BROWSER_KEY` and restart.

## 4. Check

```bash
S=https://hayaihealthcare.com
cat /var/www/hayai-web/RELEASE                                              # 31a71f1…
curl -s "$S/login" | grep -o '<meta name="hayai-google-maps-key"[^>]*>'     # one tag with the key
curl -sI "$S/login" | grep -io 'maps.googleapis.com' | head -1              # maps.googleapis.com
curl -s "$S/ar" | grep -c 'hayai-google-maps-key'                           # 0: public site untouched
curl -sI "$S/ar" | grep -ic 'maps.googleapis.com'                           # 0
```

**In the browser (dashboard):**

1. **Doctors → Filter → "Map pin: No map pin":** the list shows only doctors
   marked "No pin".
2. **⋮ → "Location on the map" → "Set pin":**
   - The map loads, and the address search finds a place.
   - Save. The card shows the coordinates, then "Finding the place on Google
     Maps" until your 15-minute lookup runs.
3. **Clinics → ⋮ → "Branches and map pins":** the same checks for a branch.
4. **No CSP errors** in the console on `/dashboard`.

If the map shows Google's error tile or the picker switches to "The map could
not load", Google refused the key. Check the referrer and API restrictions,
and that billing is on.

## 5. What changed

**Map pins: `c16a0bc`** (backend contract 2026-12-04)

- **Doctors list:**
  - A filter "Map pin: Any / No map pin / With a pin" (`has_pin=0|1`).
  - A "No pin" mark under the name.
  - A new ⋮ action, "Location on the map". It opens these dialogs:
    - **Own doctor:** the doctor's pin, and one row per place (`GET doctors/{id}/locations`).
    - **Clinic doctor** (`pin_editable: false`): no doctor pin. The clinic's branches are listed instead, each with the branch picker.
- **Clinics list:** a new ⋮ action, "Branches and map pins" (`GET clinics/{id}/branches`).
  - Branches without a pin come first.
  - Saving warns that every doctor of that branch moves with it.
- **Picker:**
  - The pin stays in the middle and the map moves under it.
  - Address search (Geocoding).
  - The coordinates can be typed, or a Google Maps link (or "lat, lng") pasted. A doctor place's `map_url` is pre-filled in the paste field.
  - The map's default point (30.0444, 31.2357) and 0,0 are refused before any request, with your 422 message.
  - The 422 `errors.latitude` / `errors.longitude` errors show under their field. `PIN_FROM_BRANCH` is explained.
- **After saving:** the card is re-read from the PATCH answer.
- **The Google link** is `google_maps_url` exactly as given, shown only when it is present. With `google_place_status: "pending"`, the card says the place is being looked up.
- **Server:**
  - `GOOGLE_MAPS_BROWSER_KEY` is printed as `<meta name="hayai-google-maps-key">` on dashboard pages only.
  - With the key set, the dashboard CSP adds `https://maps.googleapis.com https://maps.gstatic.com` to `script-src` and `connect-src`. The public site's CSP does not change.

**Doctor page, sign-up reminders, scheduled broadcasts: `31a71f1`** (backend
contract 2026-12-06)

- **Doctor page** `/dashboard/doctor/:id`: tabs Overview, Requests (with
  "Upcoming bookings"), Patients and Papers.
  - Papers can be uploaded, replaced, verified or rejected, and deleted.
  - It opens from the doctor's name in the list and from ⋮.
  - Uses:
    - `GET admin/doctors/{id}`, `…/overview`, `…/requests`, `…/patients`
    - `GET|POST admin/doctors/{id}/documents`
    - `PATCH|DELETE …/documents/{documentId}`
- **Not signed up** `/dashboard/notification/signup-reminders`: summary, installs and unfinished
  sign-ups, and a send dialog.
  - Uses:
    - `GET admin/notifications/signup-reminders/summary`, `/installs`, `/unfinished-signups`
    - `POST …/send`
- **Scheduled broadcasts:** "Send now" or "Schedule" (Cairo time). The history has status tabs, and a broadcast can be edited or cancelled while it is still scheduled.
  - Uses:
    - `GET|PATCH admin/notifications/broadcast/{id}`
    - `POST …/{id}/cancel`
  - "Send now" is unchanged.

## 6. Acceptance results (map pins; Playwright, before release)

Run on a local server against production data. **Every write was
intercepted:** PATCH requests were answered locally, so no pin was changed.
The map was tested with a well-formed **fake** key, which Google refuses, so
the real map and search are checked after deploy (section 4).

| Test | Result |
|---|---|
| Filter `has_pin=0`: request and "No pin" on every row (15/15) | ✅ |
| `GET doctors/{id}/locations` and `GET clinics/{id}/branches` read from prod | ✅ |
| PATCH body exactly `{"latitude":30.0890979,"longitude":31.3104001}`, right path for doctor / branch | ✅ |
| 422 `errors.latitude` under the field; `PIN_FROM_BRANCH` explained | ✅ |
| Clinic doctor: no doctor pin; branch saved through `clinics/44/branches/12/pin` | ✅ |
| Default point refused before any request | ✅ |
| Card re-read from the PATCH answer; "pending" shown; `google_maps_url` used as given; `map_url` pre-filled | ✅ |
| Google Maps loads under the dashboard CSP; a refused key falls back to typed coordinates | ✅ |
| No key: no meta tag, no Maps origin in the CSP, picker works with typed coordinates | ✅ |
| No CSP violations; public pages have no Maps origin | ✅ |

The `31a71f1` screens were built by another session and were not acceptance-tested in this run.
