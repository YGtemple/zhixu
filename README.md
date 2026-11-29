<div align="right">

**[English](README.md)** · [简体中文](README.zh-CN.md)

</div>

# zhixu (智序)

A local-first schedule and to-do assistant: multiple calendar views, recurring tasks, a local-rule natural-language entry, a pomodoro timer, statistics and export. **No backend, no account, no third-party runtime dependency.** Data stays on the device by default; an optional OpenAI-compatible endpoint can be configured by the user.

- Web / PWA: opens in the browser, installable to the home screen, offline shell cache
- Android: a Capacitor 8 shell wrapping the same web bundle; a debug APK can be built
- This is the restructured version, rebuilt from the original 263 KB single-file app into a layered codebase; the directory layout matches the real code

## Features

- **Views**: Today, List, Kanban, Week, Day, Month calendar, Focus (pomodoro), Statistics
- **Task model**: title, date, time, status (todo / doing / done), priority, category, scene, tags, note (rendered as lightweight markdown), estimated duration, reminder minutes, subtasks with toggleable checkboxes
- **Recurrence**: daily / weekly / monthly / yearly, plus custom weekday repeats; month-end dates are clamped rather than skipped
- **Local natural-language entry**: relative dates (tomorrow / next week), weekday names, month-day across year boundaries, AM/PM, priority, category, duration; unclear input is reported honestly instead of guessed
- **Natural-language edit**: plain rules can batch-set matched tasks' status or reschedule by title keyword only; generic pronouns do not count as keywords, and there is no date-based guessing fallback; unmatched phrasing changes nothing
- **Scene templates**: four built-in packs (student / college / dev / creator) load a starter checklist; reloading a pack dedupes by title + date + time instead of duplicating
- **Pomodoro**: focus records, daily minutes and count; remaining time is recomputed from an absolute end timestamp so background throttling does not drift the timer; records dated other than today (imported or backfilled) are archived but are not added to today's minutes
- **Statistics**: completion trend, heatmap, category and scene distribution
- **Import / export**: JSON backup (restorable), CSV import/export (repeat rules and subtask done-state round-trip), ICS calendar export, Markdown export; incoming data is sanitized and merged by task ID with duplicates skipped. On native, the latest exported file can be attached to the Share sheet through FileProvider; the Web fallback shares text only (Web Share mostly cannot carry files)
- **Native capabilities**: Local Notifications, Filesystem and Share plugins wired in the Android shell; browser / PWA falls back to browser equivalents, with the channel labeled honestly. When a task is deleted, completed, rescheduled or its reminder changes, the prior scheduled notification is cancelled before the next sync
- **Scalable list**: the todo list, all three kanban columns, and the today / overdue lists render one page at a time (100 cards per page); "load more" appends the next batch to the cards already shown instead of repainting the whole list, and the control reports loaded / remaining / total count. Leaving a panel clears its dynamic containers so inactive view nodes unload; the week view caps each day column at 24 entries and the day view at one page, with an "+N more" overflow note
- **Optional AI**: calls the remote endpoint only after the user fills in the URL and key; the config bucket never persists the plaintext key on any channel (single-bucket save, quota increment, and full-state flush on exit all strip it through one shared export). In the native shell, opting in stores the key through the SecureStore plugin, encrypted with an AES-256/GCM key wrapped by the AndroidKeyStore; Web / PWA has no secure enclave and never writes the key to the browser sandbox — it lives only in page session memory and is gone on refresh, with the "remember" option disabled on Web. With no configuration, "parse" and "batch" fall back to local rules. **Model results are never fabricated.**
- **Theme**: auto / light / dark; responsive layout; `prefers-reduced-motion` and high-contrast fallbacks; print styles

## Layout

```
zhixu/
├── web/                          # Web / PWA source (zero runtime dependency)
│   ├── index.html                 # app entry skeleton
│   ├── manifest.webmanifest       # PWA manifest
│   ├── sw.js                     # offline shell-cache service worker
│   ├── assets/                   # icon.svg source; 192/512 any + maskable PNG icons
│   ├── css/
│   │   ├── base.css              # theme variables, reset, typography
│   │   ├── components.css         # buttons, cards, modals, forms
│   │   ├── views.css              # view layouts
│   │   └── responsive.css         # breakpoints, reduced motion, contrast, print
│   └── js/
│       ├── app.js                 # orchestration: bindings, pane routing, import/export, pomodoro, reminder tick
│       ├── core/
│       │   ├── constants.js       # storage keys, schema version, priorities/status, scenes, AI presets, repeat rules
│       │   ├── date.js            # pure date functions (parse, format, add, boundary checks)
│       │   ├── escape.js           # HTML escaping, search highlight, lightweight markdown, URL allowlist
│       │   ├── focus.js            # pomodoro timestamp correction helpers (pure)
│       │   ├── bridge.js           # native plugin ↔ web fallback adapter (notifications/files/share/secure store)
│       │   ├── reminder-ids.js     # notification id registry: key ↔ stable integer mapping, collision avoidance, release
│       │   └── seed.js             # demo data, scene packs and pack dedupe
│       ├── logic/
│       │   ├── recurrence.js        # recurrence expansion (month-end clamp, custom weekdays)
│       │   ├── nlp.js             # local-rule NL parser
│       │   ├── tasks.js            # sanitize, merge/dedupe, filter, sort, stats
│       │   └── io.js               # CSV / JSON backup / ICS / Markdown
│       ├── state/
│       │   ├── persistence.js       # storage adapter, defaults, v3→v4 migration, bucketed writes
│       │   └── store.js            # action container and change notifications
│       ├── ai/
│       │   └── client.js           # isolated AI client (injectable fetch, error taxonomy)
│       └── views/
│           ├── dom.js              # DOM helpers and task card HTML
│           ├── render.js           # per-view rendering
│           └── ui.js               # toast, modal, confirm dialog, theme
├── test/                         # Node built-in node:test, pure logic and key-flow cases
├── scripts/
│   ├── audit.js                  # static audit: secret scan, module resolution, assets, external deps
│   ├── smoke.mjs                 # static smoke gate, runs without CDP: assets, manifest icons, JS syntax
│   ├── ci.mjs                    # unified gate: smoke + unit tests + audit required; E2E/perf attached when CDP reachable
│   ├── serve.js                  # minimal static server for local verification
│   ├── e2e.mjs                   # CDP end-to-end checks (self-contained static server, running Chromium)
│   ├── perf.mjs                  # perf baseline: ready/re-render time, per-view pagination card caps, long-task observation, backup + 3000-task stress, CI thresholds
│   ├── supply-chain.mjs          # supply-chain static scan: direct-dep allowlist, lockfile integrity, install-script inventory
│   └── gen-icons.mjs             # rasterize icon.svg into 192/512 any + maskable PNG (npm run gen-icons)
├── android/                      # Capacitor Android shell (applicationId=app.zhixu)
├── capacitor.config.json
├── www/                          # generated copy of web/ for the Capacitor bundle
├── package.json
├── CHANGELOG.md
└── SECURITY.md
```

## Getting started

**First launch**

1. On the welcome screen, load the demo pack to explore the views, or start directly with the Today pane.
2. New task: click "New task", fill in title, date, time, priority and category; note and subtasks are optional; pick a repeat rule for recurring tasks (daily / weekly / monthly / yearly / custom weekdays).
3. Quick entry: type a natural-language phrase in the quick box, e.g. "report due tomorrow 3pm, high priority, work"; unclear input is reported honestly instead of guessed.
4. Switch panes via the top tabs: Today, List, Kanban, Week, Day, Calendar, Focus, Statistics. Lists render 100 cards per page; "load more" appends the next batch.

**Optional AI (bring your own OpenAI-compatible endpoint and key)**

1. Open the API panel and fill in endpoint URL, model name and key; presets can fill URL and model quickly.
2. In the native shell you may opt in to "save on device": the key goes into the SecureStore enclave; the plaintext copy is never written to the regular config bucket. On Web / PWA the checkbox is disabled and the key stays in session memory only.
3. Click "Test connection" to verify reachability. Without configuration, "parse" and "batch" fall back to local rules; "suggest / breakdown / review" ask for configuration instead of returning fabricated model content.

**Backup and restore**

1. Export a JSON backup regularly (tasks and pomodoro records only; no API credentials). The last export time is tracked; a reminder appears after 7 days without a backup.
2. Restore: click "Import" and pick the same JSON file; tasks merge by ID and duplicates are skipped. CSV / ICS / Markdown are one-way exports; CSV can be imported back.

**Reminders and focus**

1. When a task has a reminder offset, the native shell schedules a local notification ahead of the due time; Web / PWA only notify while the page is open and permission is granted, and delivery after close is not guaranteed.
2. In the Focus pane pick a task and start the pomodoro timer; records are corrected against the absolute end timestamp to absorb background throttling.

## Troubleshooting

- **Backup / restore**
  - "Corrupt backup" on import: check the JSON was not truncated or altered by an editor; only the structure exported by this app (top-level `tasks` array) is accepted.
  - Fewer tasks after restore: import merges by ID and never clears existing data; mixed imports of older backups skip duplicate IDs.
- **Notifications not showing**
  - Web / PWA: check the site notification permission is "allowed"; delivery after the page closes is a browser limitation, not an app fault.
  - Android shell: first confirm notification permission is granted (System settings → Apps → zhixu → Notifications).
  - OEM ROM background restrictions (common on domestic ROMs; labels vary by system version):
    - Auto-start / background activity: System settings → Apps → App management → zhixu → allow "Auto-start" and "Background activity / run in background";
    - Battery / power saving: set zhixu to "Unrestricted / no battery optimization", disable background cleanup and one-tap lock-screen cleanup;
    - Exact alarms: in settings for zhixu, allow "Alarms & reminders / exact alarm" where present;
    - Notification channels: confirm the channel is not muted separately, and lock-screen / banner toggles are on.
  - Known limitation: some OEM ROMs kill the app after lock-screen or long standby, so background-scheduled local notifications may be delayed or missed; the app cannot bypass vendor power policies. Background / lock-screen delivery was not verified on a device in this environment (see SECURITY.md boundaries).
  - A stale reminder after reschedule / completion / deletion: on launch the app reconciles against the plugin's pending notifications and revokes stale schedules; if the plugin read fails, that reconciliation keeps the current state and retries on the next launch or sync.
- **Endpoint unreachable**
  - Click "Test connection" in the API panel first; verify the URL has no extra path beyond the endpoint and the model name is correct.
  - Direct browser calls are subject to the other party's CORS and certificate policy; if the endpoint disallows cross-origin requests, the capability is unavailable and the app does not bypass it.
  - Once the daily / session client-side quota is reached, calls stop; the counter is maintained on-device, can be reset by clearing config, and is not a server-side quota.
- **Secure store reads empty / key must be re-entered**
  - On Web / PWA the key expires on refresh by design (session memory only); re-enter it.
  - In the native shell, a read failure (corrupted ciphertext / plugin error) falls back to empty without crashing; re-enter and save in the API panel.
- **Legacy plaintext residue**
  - Older versions may have left a plaintext key in the browser sandbox or config bucket; the current version clears the plaintext key from the config bucket on load, and the legacy v3 API bucket is removed as soon as it is read during migration. To fully clear Web residue, delete the site data in browser settings; on Android, uninstall the app or clear app data.

## Run locally

Node.js ≥ 20 is required only for tests, audit and the local static server; the app itself does not depend on npm packages.

```bash
# static smoke gate, runs without a browser: assets, manifest icons, JS syntax
npm run smoke

# tests (Node built-in runner, no framework)
npm test            # same as npm run test:unit

# static audit: secrets, module refs, assets, external CDN deps
npm run audit

# supply-chain static scan: dep allowlist, lockfile integrity, install-script inventory
npm run supply-chain

# CDP end-to-end (Chrome on debug port 9222; exits SKIP code 2 when unreachable)
npm run test:e2e

# perf baseline (also requires CDP)
npm run perf

# unified gate: unit + audit + supply-chain required; E2E and perf attached when CDP is reachable
npm run test:all

# regenerate PWA icons (sharp is a devDependency; falls back to a globally installed sharp offline)
npm run gen-icons

# local static server (default 8080, override with PORT)
npm run serve
```

The web bundle lives under `web/` and can be hosted by any static host. The service worker registers under `localhost` or HTTPS.

## Android build

The shell is Capacitor 8.6.3 and reuses the same `web/` bundle. Wired native plugins: `@capacitor/local-notifications@8.3.1`, `@capacitor/filesystem@8.1.6`, `@capacitor/share@8.0.3`; the plugin manifest is generated by `cap sync`. Run `npm install` first to restore dependencies:

```bash
# 1. sync web assets into www/ and sync plugins/assets into the Android project
cp -r web/. www/
npx cap sync android

# 2. load the toolchain environment (JDK 21 / Android SDK 36 / Gradle 8.14.3)
source /path/to/android-toolchain/env.sh

# 3. build the debug APK
cd android
gradle assembleDebug
# output: android/app/build/outputs/apk/debug/app-debug.apk
```

Build constraints (verified on the template): JDK 21, Gradle 8.14.3, AGP 8.13.0, compile/targetSdk 36, minSdk 24. Only the debug build is verified here; a release signed build needs a keystore you provide. APK permissions: `INTERNET`, `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK`, `SCHEDULE_EXACT_ALARM` (the latter three come from the Local Notifications plugin); no broad storage permission is requested, files write to the app sandbox. **No device or emulator was available in this environment; on-device installation was not verified.**

## Data and storage

- Buckets: tasks, API config, UI preferences, pomodoro records, welcome state, meta, and a `zhixu_lastBackup` timestamp written on each JSON backup export; each read/written independently. One corrupted bucket cannot take the app down; bad data falls back to defaults.
- The schema version is centralized; a one-time migration from legacy v3 keys runs on first launch. The legacy v3 API plaintext bucket is removed as soon as its config is read; legacy task / UI / pomodoro / welcome buckets are cleaned up after their v4 counterparts are written successfully (the old copy is kept as fallback if a write fails), so stale data and old keys do not linger.
- If `localStorage` is unavailable, an in-memory adapter keeps the app open (data does not survive refresh).
- Storage ceiling: data lives in the browser / WebView localStorage sandbox (a few MB in practice); the todo list is paginated at 100 cards per page, and large collections should be backed up regularly.
- Backup: the side-action JSON export excludes API credentials. Restore: pick the same JSON file through the import button; tasks merge by ID and duplicates are skipped.
- Exported JSON backups **exclude** API keys and other credentials.
- The API key lives in session memory by default and is wiped on refresh. In the native shell, opting in stores it through the SecureStore plugin, encrypted with an AES-256/GCM key wrapped by the AndroidKeyStore; the regular config bucket keeps no plaintext copy on any write path (single-bucket save, quota increment, full-state flush on exit). This is Keystore software-key wrapping, not StrongBox hardware-backed protection. Web / PWA has no secure enclave and does not persist the key: it stays in page session memory only, never entering localStorage, backups or logs, and the remember checkbox is disabled there. **It must not be described as Keystore encryption.**
- Legacy plaintext residue: if an older version left a plaintext key in the config bucket or browser sandbox, the current version clears the plaintext key from the config bucket on load, and the legacy v3 API bucket is removed on migration read. To fully clear Web residue, delete the site data in browser settings; on Android, uninstall the app or clear app data.
- Reminders: in the native shell, the Local Notifications plugin schedules notifications ahead of the due time; browser / PWA only notify while the page is open and permission is granted, and delivery after the page closes is not guaranteed. Deleting, completing, rescheduling or changing a reminder cancels the previously scheduled notification before resync.
- Keyboard: cards are Tab-focusable; Enter / Space opens the edit dialog; tabs, filters and modal buttons are keyboard reachable; Esc closes modals.

## Scope

Deliberately out of scope for this version: team collaboration and task assignment, calendar subscriptions and large third-party integrations, cloud attachments, theme/skin stores, and heavyweight project management (kanban/Gantt). These are revisited later on demand.

What is not implemented is labeled in the UI rather than faked: there is no cross-device sync; the native notification / file / share / secure-store plugins and bridge code are wired, but on-device delivery, file placement, share sheet and Keystore encrypt/decrypt behavior were not verified in this environment (no device or emulator).
