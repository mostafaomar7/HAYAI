# Website release `d07a33d`: deploy guide (2026-12-29)

Follows `e3ec008`. Same package shape. **No new environment variable is
required.** Replace two folders and restart.

**This replaces the `hayai-web-e3ec008` package** (and every package before
it). It has everything `e3ec008` had, plus:

- **HAYAI Doctors phases 3, 4 and 5** in the dashboard: 7 new screens, plus
  new tabs and fields on existing ones (section 5).
- **"Remove listing"** on the 11 provider lists (section 5).
- **Plans and renewals:** the `patient_transport` switch, a safe save of plan
  modules, months on renewals, end dates on a plan change, and the job salary
  currency (section 5).

If you already deployed `e3ec008`, deploy this one over it the same way. If
you have not, deploy this one instead: every older guide's after-deploy steps
still apply.

**The public site is unchanged.** Every change in this package is in the
dashboard (`/dashboard/...`). `/ar`, `/en`, `/go/`, robots.txt and the
Markdown copies behave exactly as in `e3ec008`.

**Backend status.** The screens need these backend parts. The package can go
out before all of them are live: a screen whose backend is not live yet
opens, then shows an empty list or an error message. Nothing else breaks.

| Backend | Status at handoff | Used by |
|---|---|---|
| HAYAI Doctors admin API, phase 3 | live (except the section M 403 change) | Report templates, Drug catalogue, Reviews, Handovers, coordination lab / referrals tabs, break-glass types |
| HAYAI Doctors admin API, phase 4 | **not live yet** | Clinical lists, Exercise library, Smart devices, 11 settings |
| HAYAI Doctors admin API, phase 5 | **not live yet** | Hospital lists, Hospital discharges tab, Sponsors, sponsored packages, 13 settings |
| `/admin/{area}/{id}/listings` ("Remove listing") | **not live yet** | "Listings in the app" on the provider lists |
| Plan modules `patient_transport`, renewals `months`, `PATCH /admin/{type}/{id}/plan`, jobs `salary_currency` | live (backend note 2026-12-29) | Plan editor, Renewals, Change plan, Jobs |

The site is server-side rendered: a Node process under Supervisor, with nginx
in front. It is not a folder of static files, so never put it in
`public_html`.

---

## 1. The package

`hayai-web-d07a33d.tar.gz` (also as `.zip`, same content):

```
hayai-web/
  browser/     static files
  server/      server.mjs and its chunks
  RELEASE      d07a33d…
  DEPLOY.md    this file
```

Self-contained: no `npm install`, no `node_modules`. Needs Node 20 or newer.

## 2. Environment

Nothing to add or change. `/etc/hayai-web/env` stays as it is.

## 3. Deploy

```bash
cd /tmp && rm -rf /tmp/hayai-web && tar -xzf hayai-web-d07a33d.tar.gz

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
cat /var/www/hayai-web/RELEASE                                          # d07a33d…
for p in /ar /en /go/ /robots.txt /dashboard /dashboard/hayai-doctors/specialties /dashboard/hayai-doctors/sponsors; do
  curl -s -o /dev/null -w "%{http_code} $p\n" "$S$p"; done              # 200 for each
curl -s -o /dev/null -w "%{http_code}\n" "$S/zz-not-a-page"             # 404
```

**In the browser** (signed in as a super admin). These checks only open
screens and read. **Do not save anything** unless you mean to: there is no
staging, every save acts on the live system.

1. **HAYAI Doctors** («أطباء حياي») menu has the new entries: Report templates
   («قوالب التقارير»), Drug catalogue («دليل الأدوية»), Medical reports and
   reviews («التقارير والمراجعات الطبية»), Medical handovers («التسليم الطبي»),
   Clinical lists («القوائم الطبية»), Exercise library («مكتبة التمارين»), Smart
   devices («الأجهزة الذكية»), Sponsors («الجهات الراعية»).
2. **Report templates**, **Drug catalogue**, **Reviews** and **Handovers** open
   and list data (phase 3 is live).
3. **Coordination** has the tabs «نتائج تحاليل حرجة», «الإحالات» and «ملفات
   الخروج من المستشفيات». The last one shows an error or nothing until phase 5
   is live.
4. **Plans → edit a patient plan** (open only, do not save): the switches
   «الإسعاف» and «نقل المرضى» both show, each with a description and the
   yellow note about the new patient app.
5. **Renewal users** («تجديد المستخدمين»): a «عدد الشهور» field next to the
   renew button. Selecting rows changes the button to «تجديد المحدد (N)».
   Do not confirm a renewal.
6. **Users → Hospitals** (or any provider list), ⋮ on a row: the menu has
   «الظهور في التطبيق». It opens a window that shows an error until the
   listings API is live. Close it.
7. **Records → Jobs**: a Salary column with each job's currency.
8. Switch the dashboard to Arabic and English and repeat 1: labels follow the
   language, the layout follows its direction.

**Admins other than super admins** see a HAYAI Doctors screen only if their
role has its area (set on the backend):

| Area | New screens in this package |
|---|---|
| `hayai_doctors` | Reviews, Handovers, Smart devices, Sponsors |
| `hayai_doctors_content` | Report templates, Drug catalogue, Clinical lists, Exercise library |
| `hayai_doctors_coordination` | Coordination tabs: critical labs, referrals, hospital discharges |

"Listings in the app" follows the provider list's own area (`hospitals`,
`doctors`, `pharmacies`, …). Admins with view only see the list without the
Remove / Restore buttons.

## 5. What changed

### HAYAI Doctors phase 3: `428ade8`

- **Prices:** a price sent as a decimal string ("350.00") shows its amount
  instead of "— EGP".
- **Report templates** (content): sections editor with preview. A template goes
  draft → approved → archived, and a second content admin approves it. Editing
  an approved template makes a new version.
- **Drug catalogue** (content): active ingredients, products and interactions.
  There is one interaction per pair of drugs; adding a pair that already exists
  opens the existing entry.
- **Medical reports and reviews:** reports, file reviews and medication reviews
  (metadata and counts), and the "may authorise changes" switch.
- **Handovers:** list and drawer (metadata only), and the lead physician card.
- **Coordination:** two new tabs, critical lab alerts and referrals. You can
  close a safety event (the note goes to the audit log). "Medical handover"
  sits next to Transfer, and both dialogs show the 48-hour history.
- **Break-glass:** six snapshot types, with a reason hint, a patient notice and
  a read-only record. On 429 it shows how long to wait.
- **Notifications:** each alert opens its dashboard page. Alerts the admin
  cannot open are hidden.
- **Settings:** five new settings labelled; plan settings read
  `choices.package_types[].creatable`.

### HAYAI Doctors phase 4: `4dc3e31`

- **Clinical lists:** follow-up checks, symptoms and milestones. An item goes
  draft → approved by a second content admin → archived. Each kind has its own
  fields.
- **Exercise library:** an exercise has a photo and a video (multipart),
  previewed in the dashboard. Missing fields are highlighted, and a second
  content admin approves.
- **Smart devices:** connected devices, phones without Google services, and
  readings in the last 7 and 30 days.
- **Settings and hints:** 11 settings labelled, capability hints, data-sharing
  types greyed out until they are available, and a review badge on plan
  templates.

### HAYAI Doctors phase 5: `00c16b6`

- **Clinical lists** gain five hospital kinds: problems after discharge,
  pre-op items, wound types, dressing types and assessment scales. Each has its
  own groups and contexts, and an item whose reference still needs the medical
  team's check carries a badge.
- **Coordination → Hospital discharges:** metadata only. You can filter by
  hospital, status, kind and dates, and open the linked request.
- **Sponsors:**
  - list and create (hospital, insurer or company);
  - details, suspend and activate;
  - the sponsor's packages;
  - codes: issue them (shown once, with copy and download) and revoke them;
  - the monthly report, where small counts are hidden, with a CSV for the
    sponsor and a separate "HAYAI only" panel;
  - the unpaid packages to settle, and the settlement history.
- **Packages:** three sponsored types. Each needs an active sponsor and a price
  above zero.
- **Subscriptions and finance:** sponsor-paid rows are marked, and their
  payment actions are hidden.
- **Report types, ratings and specialties:** four new report types, a day-30
  rating occasion and capability hints.
- **Settings:** 13 settings labelled. The discharge schedule is checked before
  saving, because a wrong value makes the server ignore the whole setting.

### "Remove listing": `6f55044`

On the 11 provider lists (doctors, hospitals, senior care, clinics,
pharmacies, labs, medical issuance, home care, physical therapy, employment
offices, medical devices), ⋮ → «الظهور في التطبيق» opens a window:

- One row per listing, with its state, the reason it is hidden and its open
  requests.
- «إخفاء من التطبيق» or «إرجاع» on each row, both confirmed first. The account,
  plan and data stay as they are.
- If the plan hides the listing, a warning says that Restore alone will not
  show it.
- A clinic warns that its own doctors are hidden with it.
- On 409 (open requests) or 404, the server's message is shown.

### Plans, renewals, plan change, jobs: `d07a33d`

- **Plan editor:**
  - **Switches:** the list comes from the modules API. Modules that are always
    on have no switch, and each switch shows the API description. A note next
    to «الإسعاف» and «نقل المرضى» says to change them only after the new patient
    app is in the stores.
  - **Save:** it sends every module by `module_key`. A switched-off module keeps
    its limit, and saved keys that the catalog no longer lists go back
    unchanged. If only the name, price or status changed, `modules` is left out.
- **Renewals:**
  - a months field; empty means each plan's own length;
  - the buttons are disabled while a call runs, so the months are never added
    twice;
  - a warning, with the reasons, when fewer accounts were renewed than were
    selected.
- **Change plan:** only active plans of the account's own type are offered.
  The confirmation shows the old and new end dates (months 0 means no end
  date). Inactive plans are no longer offered.
- **Jobs:** a Salary column in the job's `salary_currency`.

## 6. Acceptance results (before release)

Run in Chrome on this build, against a local server, with **every API call
answered by a local mock**. Nothing was written to production. Google, Meta
and Clarity were blocked. Each suite was run in English and in Arabic.

| Suite | English | Arabic |
|---|---|---|
| HAYAI Doctors 3 (+ a smoke pass over every HAYAI Doctors screen) | 95/95 | 95/95 |
| HAYAI Doctors 4 (clinical lists, exercises, devices, settings, hints, permissions) | 86/86 | 86/86 |
| HAYAI Doctors 5 (hospital lists, discharges, sponsors / codes / report / settle, sponsored packages, settings, permissions) | 132/132 | 132/132 |
| "Remove listing" (11 areas, remove / restore, 409, 404, view-only, 403) | 35/35 | 35/35 |
| Plans and renewals (both switches, save keeps every switch and limit, name-only save, old "Ambulance & Transfers" plan, renewal months / count / one call / partial warning, change plan, job currency) | 37/37 | 37/37 |

Also checked on this build: `/ar`, `/en`, `/go/`, `/robots.txt`,
`/dashboard`, `/dashboard/hayai-doctors/specialties` and
`/dashboard/hayai-doctors/sponsors` return 200, and an unknown page returns 404.

Not tested on production: any save, any renewal, any plan change. Phases 4
and 5 and "Remove listing" were built from the backend contract while not
live; when they go live, a read-only check on production is still to do.
