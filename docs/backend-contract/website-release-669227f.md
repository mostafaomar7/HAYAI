# Website release `669227f` — deploy guide (2026-12-01)

Follows `a27df97`. Same package shape, **no environment change**: replace the
two folders and restart. Section 2 is the whole job.

**If `a27df97` (or anything older) is not deployed yet, deploy this one
instead:** it contains everything before it, and the after-deploy steps of
`website-release-a27df97.md` (section 4) still apply.

The site is server-side rendered: a Node process under Supervisor with nginx
in front, not a folder of static files. Never put it in `public_html`.

**Dashboard only.** Nothing on the public site changes.

- **AI → grant tokens:** the account is searched and picked, not typed
  (backend brief 2026-11-30). **Doctor token requests** in the queue.
- **iPhone notifications:** the dashboard can be added to the Home Screen as
  an app, which is the only way iOS delivers its notifications.

---

## 1. The package

`hayai-web-669227f.tar.gz` (also as `.zip`, with identical content):

```
hayai-web/
  browser/     static files
  server/      server.mjs and its chunks
  RELEASE      669227f…
  DEPLOY.md    this file
```

Self-contained: no `npm install`, no `node_modules`. Node 20 or newer.

## 2. Deploy

```bash
cd /tmp && tar -xzf hayai-web-669227f.tar.gz

sudo rm -rf /var/www/hayai-web.prev
sudo cp -r /var/www/hayai-web /var/www/hayai-web.prev

sudo rm -rf /var/www/hayai-web/browser /var/www/hayai-web/server
sudo cp -r /tmp/hayai-web/browser /tmp/hayai-web/server /var/www/hayai-web/
sudo cp /tmp/hayai-web/RELEASE /var/www/hayai-web/RELEASE
sudo chown -R www-data:www-data /var/www/hayai-web

sudo supervisorctl restart hayai-web
sudo supervisorctl status hayai-web          # RUNNING
```

Do **not** extract over the running tree: delete the two folders first.

**Rollback:** copy `browser/` and `server/` back from `/var/www/hayai-web.prev`,
run `chown`, and restart.

## 3. Check

```bash
S=https://hayaihealthcare.com
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4000/ar     # 200
cat /var/www/hayai-web/RELEASE                                       # 669227f…
curl -s "$S/dashboard.webmanifest" | grep -c '"HAYAI Admin"'          # 1
curl -s -o /dev/null -w '%{http_code}\n' "$S/brand/app-icon-512.png"  # 200
curl -s "$S/assets/i18n/ar.json" | grep -c '"ai.grants.search_placeholder"'   # 1
```

If nginx serves static files itself, make sure `.webmanifest` goes out as
`application/manifest+json` (nginx's default `mime.types` already has it).

**Click checks**

- **الذكاء الاصطناعي → الأرصدة الممنوحة → منح رصيد:** a search box instead of
  «رقم الحساب». Type a phone number or a name, pick the account, enter the
  tokens: a line «هيتمنح … لـ … (طبيب، رصيده دلوقتي …)» appears and «منح» is
  enabled. After granting, the toast shows the new balance.
- **طلبات التوكنز:** a doctor's request shows a «طبيب» badge and «من باقته»;
  its page hides the monthly limit and usage, and the amount starts empty.
- **iPhone (Safari):** the user menu shows «تفعيل الإشعارات»; tapping it
  explains how to add the dashboard to the Home Screen. Added and opened from
  there (iOS 16.4+), the same item asks for permission like on a computer.

## 4. What changed since `a27df97`

Two code commits, `d81a014` and `669227f`.

**AI grants and requests**
- Grant form: search by phone (any shape), name, email or account number
  (`GET /admin/ai/accounts`), rows «name · type · phone · balance», a
  confirmation line before «منح», the balance after the grant in the toast,
  and `AI_GRANT_ACCOUNT_ERASED` / `AI_GRANT_ACCOUNT_NOT_ELIGIBLE` shown under
  the picker. Arriving from a request or an account picks that account.
- Token requests: doctor badge; no monthly limit / usage for doctors; the
  amount starts empty with a guide (about 7,000–10,000 tokens per doctor
  question) and the current balance.

**iPhone notifications**
- The «تفعيل الإشعارات» item is no longer hidden on iPhone / iPad; it explains
  the Home Screen steps.
- New `/dashboard.webmanifest` (standalone, opens `/dashboard`) and app icons
  `/brand/app-icon-192.png`, `/brand/app-icon-512.png`, linked from dashboard
  pages only. The public site has no manifest.

Tested in the browser in Arabic and English. The account search ran against
production; every grant was intercepted, so no tokens were granted. The
iPhone flow was tested with Safari's behaviour simulated in Chrome; a real
iPhone added to the Home Screen still has to be tried once after the deploy.
