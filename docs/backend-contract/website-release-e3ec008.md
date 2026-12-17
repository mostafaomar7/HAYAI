# Website release `e3ec008`: deploy guide (2026-12-17)

Follows `40101b9`. Same package shape. **No new environment variable is
required.** Replace two folders and restart.

**This replaces the `hayai-web-40101b9` package** (and every package before
it). It has everything `40101b9` had, plus:

- the **HAYAI Doctors** section of the dashboard: 19 new screens (section 5).
- one new switch in **AI → AI Suggestions** (section 5).

If you already deployed `40101b9`, deploy this one over it the same way. If
you have not, deploy this one instead: every older guide's after-deploy steps
still apply.

**The public site is unchanged.** Every change in this package is in the
dashboard (`/dashboard/...`). `/ar`, `/en`, `/go/`, robots.txt and the
Markdown copies behave exactly as in `40101b9`.

**Backend that must be live first.** All of it was live on production when
this package was tested (read-only checks, 2026-12-17):

| Backend | Used by |
|---|---|
| HAYAI Doctors admin API, phases 1A–2 (`/api/v1/admin/hayai-doctors/...`) | every HAYAI Doctors screen |
| `memberships?awaiting_activation=` (live since 2026-12-16) | Members → "Awaiting activation" filter |
| `needs_attachment` on `/api/v1/admin/ai/suggestions` (live; 65 patient questions return it, 5 set to true) | the AI Suggestions switch |

The site is server-side rendered: a Node process under Supervisor, with nginx
in front. It is not a folder of static files, so never put it in
`public_html`.

---

## 1. The package

`hayai-web-e3ec008.tar.gz` (also as `.zip`, same content):

```
hayai-web/
  browser/     static files
  server/      server.mjs and its chunks
  RELEASE      e3ec008…
  DEPLOY.md    this file
```

Self-contained: no `npm install`, no `node_modules`. Needs Node 20 or newer.

## 2. Environment

Nothing to add or change. `/etc/hayai-web/env` stays as it is.

## 3. Deploy

```bash
cd /tmp && rm -rf /tmp/hayai-web && tar -xzf hayai-web-e3ec008.tar.gz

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
cat /var/www/hayai-web/RELEASE                                          # e3ec008…
for p in /ar /en /go/ /robots.txt /dashboard /dashboard/hayai-doctors/specialties; do
  curl -s -o /dev/null -w "%{http_code} $p\n" "$S$p"; done              # 200 for each
curl -s -o /dev/null -w "%{http_code}\n" "$S/zz-not-a-page"             # 404
```

**In the browser** (signed in as a super admin). These checks only open
screens and read. Do not save anything on the HAYAI Doctors screens unless
you mean to: they act on the live system.

1. **The menu** has a new group, **HAYAI Doctors** («أطباء حياي»), with the
   screens listed in section 5.
2. **HAYAI Doctors → Specialties** («التخصصات») lists the specialties (about 40).
   Open one: its tabs load, including the assistant settings and plan settings.
3. **HAYAI Doctors → Analytics** («التحليلات»): the three tabs (Doctors,
   Chatbot, Platform) load, and hovering ⓘ shows a definition.
4. **HAYAI Doctors → Food items** («الأصناف الغذائية») and **Tracking
   parameters** («مؤشرات المتابعة») open. Tracking shows the 4 system parameters.
5. **AI → AI Suggestions** («اقتراحات الذكاء الاصطناعي»), patient tab:
   - 5 questions show a 📎 "Photo or file" chip. Hovering one shows the help text.
     The 5 are "Check my teeth and gums from a photo" and the four "report"
     questions.
   - Open any patient question: the "Needs a photo or file" switch is under the
     hidden prompt. Close without saving.
   - On the doctor tab, the form has no such switch.
6. Switch the dashboard to Arabic and repeat 1 and 5: labels are Arabic and
   the layout reads right to left.

**Admins other than super admins** see a HAYAI Doctors screen only if their
role has its area. That is set on the backend, not in this package:

| Area | Screens |
|---|---|
| `hayai_doctors` | Specialties, Applications, Members, Message templates, Follow-up rules, Care plans, Ratings, Packages, Subscriptions, Finance, Analytics |
| `hayai_doctors_content` | Urgent pathways, Plan templates, Forms, Food items, Tracking parameters |
| `hayai_doctors_support` | Customer service |
| `hayai_doctors_coordination` | Coordination |
| super admin only | Read an AI answer (emergency) |

## 5. What changed

### AI Suggestions: "Needs a photo or file": `e3ec008` (backend 2026-12-17)

Some patient questions only work with a photo or a file. Patients who chose
"review my file without my personal data" cannot attach anything, so the
server hides those questions from them only. Everyone else still sees them.

- **Form:** a switch "Needs a photo or file" («يحتاج صورة أو ملف») under the
  hidden prompt, with the help text "Hidden from patients who chose the
  review without personal data, because they cannot attach files." It is off
  for new questions. Editing sends it only when it changed, and the change is
  recorded in the admin audit log like the other fields.
- **List:** a 📎 chip next to the title when it is on. Its tooltip is the
  help text.
- **Patient questions only.** For doctor questions the switch is hidden and
  never sent.

### HAYAI Doctors: `0ab246e`, `67e1cae`, `885a9e1`, `8ee1874`, `f82c95e`

A new dashboard group for the HAYAI Doctors service, Arabic and English.

| Screen | Arabic | What it does |
|---|---|---|
| Specialties | التخصصات | Specialties and their teams; per specialty: the assistant, the doctor assistant's prompts and AI modules, plan settings, registration open or closed |
| Applications | طلبات الانضمام | Doctors applying to join: review, approve, reject |
| Members | الأعضاء | Doctors in the service: limits, shifts, leave, activation, audit trail. Filter "Awaiting activation" |
| Coordination | التنسيق | Patient requests: open, unassigned, waiting, closed, appointments, late replies, urgent. Transfer or reject a request (who and when only, never medical content) |
| Message templates | قوالب الرسائل | Ready replies doctors use |
| Follow-up rules | قواعد المتابعة | Automatic follow-ups and their run history |
| Urgent pathways | مسارات الحالات العاجلة | What the assistant does with urgent cases |
| Customer service | خدمة العملاء | Patient support chats: claim, reply, resolve |
| Plan templates | قوالب الخطط | Draft, approve, archive |
| Forms | النماذج | Intake and follow-up forms: draft, approve, archive. A banner lists the three nutrition forms waiting for approval |
| Food items | الأصناف الغذائية | The food list for nutrition plans, with nutrients per 100 g. A second person must approve an item (four eyes) |
| Tracking parameters | مؤشرات المتابعة | What patients measure (weight, waist…). System parameters keep their key and unit |
| Care plans | خطط الرعاية | Plans doctors sent: metadata only |
| Ratings | التقييمات | Patient ratings and what is asked |
| Packages | الباقات | Packages on sale and doctors' custom proposals |
| Subscriptions | الاشتراكات | Who subscribed; record a payment or waive it. Badge counts the ones waiting for payment |
| Finance | المالية | Doctor earnings and payouts |
| Analytics | التحليلات | Doctors, chatbot and platform numbers for a period. Each number has a tooltip explaining it (our own Arabic and English) |
| Read an AI answer (emergency) | قراءة إجابة ذكاء اصطناعي (طارئ) | Super admin only: read one AI answer hidden from the doctor, with a written reason that is logged |

Also new:

- **Notifications:** the bell routes the HAYAI Doctors alerts to their
  screen:
  - a doctor's custom package proposal → Packages, proposal open
  - a doctor no-show → Coordination, appointment open
  - a support request → that support chat
  - an overdue reply → Coordination, late tab, the request open
- **Platform settings** («إعدادات المنصة»): the HAYAI Doctors settings have
  readable names and descriptions in both languages.
- **Plan settings:** a warning when every ticked package type is one that cannot be
  sold yet. Saving it that way would block every package on sale today.

## 6. Acceptance results (before release)

Run in Chrome on this build, against a local server, with **every API call
answered by a local mock**. Nothing was written to production. Google, Meta
and Clarity were blocked. Each suite was run in English and in Arabic.

| Suite | English | Arabic |
|---|---|---|
| HAYAI Doctors 1A (specialties, applications, members, coordination) | 87/87 | 87/87 |
| HAYAI Doctors 1B (assistant, templates, rules, pathways, support, alerts) | 79/79 | 79/79 |
| HAYAI Doctors 1C (appointments, plans, forms, ratings, packages, subscriptions, finance, analytics, notifications) | 89/89 | 89/89 |
| HAYAI Doctors 2 (food items, tracking, doctor assistant, day types, break-glass, analytics tips, package warning, new notification routes) | 79/79 | 79/79 |
| AI Suggestions "Needs a photo or file" (chip, toggle on/off sends only that field, reopen keeps it, doctor form has none and never sends it, new patient question sends `false`) | 15/15 | 15/15 |

Also checked on this build: `/ar`, `/en`, `/go/`, `/robots.txt` and
`/dashboard` return 200, and an unknown page returns 404.

Read-only checks on production (GET only): the HAYAI Doctors endpoints answer
with the shapes the screens expect, and `/admin/ai/suggestions` returns
`needs_attachment` on all 65 patient questions, `true` on the five listed in
section 4.

Not tested on production: any save on the new screens. The tests above cover
saves against the mock only.
