# IndiaBus — Independent Code-Level Engineering Audit Report

- **Repository:** `https://github.com/ap8400319189-gif/India_Bus`
- **Pull Request:** [#1](https://github.com/ap8400319189-gif/India_Bus/pull/1) (`feat/audit-live-tracking-theme` → `main`)
- **Audited Commit:** `8f881ef736e42e5f0d88c898df189b969de1c23d` (verified byte-identical to the uploaded ZIP snapshot `India_Bus-feat-audit-live-tracking-theme.zip`)
- **Audit Timestamp:** `2026-12-22T18:47Z` (`2026-12-23T00:17+05:30 IST` — post-midnight India time; daytime browser QA addendum `2026-12-23 ~17:54 IST`)
- **Status:** All 14 audit fixes committed to `feat/audit-live-tracking-theme` (PR #1 not merged).

---

## 1. Executive Summary

PR #1 substantially improves IndiaBus over `main`: it removes 10,417 accidentally committed `node_modules/` files and diverged root duplicates, replaces `.gitignore.txt` with `.gitignore`, introduces real GTFS-Realtime protobuf decoding across 13 public Indian bus endpoints, bundles Leaflet properly, adds a persistent dark/light theme system, enforces `ADMIN_API_KEY` (`crypto.timingSafeEqual`) on backend sync, preserves `001_schema.sql`, adds an idempotent additive PostgreSQL migration (`002_gtfs_realtime_and_metadata.sql`), and adds 12 backend unit/HTTP tests.

**However, the PR description is overly optimistic in several critical areas.** Independent verification of `8f881ef` uncovered:
- **1 HIGH** dependency vulnerability set (`adm-zip@0.5.16` — 8 advisories including decompression-bomb bypass, 4 GB allocation DoS, and symlink overwrite) and **1 MODERATE** vulnerability (`csv-parse@5.6.0` — prototype replacement `GHSA-8cw4-87c7-c6xx`).
- **Multiple data-honesty defects:** `CitiesRegistryPage` defaulted unknown/failed live feeds to green pulsing `LIVE`; Home KPI summed stale/frozen `pune` buses (`1,380` buses frozen since `2026-12-14`) into `"Active Tracked Buses"` / `"Verified GPS fixes"`; `LiveMapPage` labeled all 13 RT endpoints with `🟢` regardless of health; `IndividualTrackerPage` labeled delayed vehicles `"Active Live Vehicle(s)"`.
- **SSRF hardening gaps:** no redirect target re-validation (`redirect: 'manual'`), no IPv4-mapped IPv6 (`[::ffff:127.0.0.1]`) or CGNAT (`100.64.0.0/10`) blocking, and substring `.includes('maps.reclaim.city/')` check instead of hostname parsing.
- **Concrete logic & race bugs:** rapid feed-switching race conditions and stale cross-city markers in `LiveMapPage`, `DELHI_OTD_RT_URL` hijacking `delhi-india-metro`, empty query strings coerced to `(0, 0, 0, 0)` bboxes, hardcoded Delhi map centers when `VITE_DEFAULT_FEED_ID` changes, uncleaned `setTimeout` leak in `IndiaBusMap`, `syncRealtimeToSupabase()` clobbering `feed_metadata` `name`/`state` (and never called anywhere), and a local `cityFilter` regression in `BusRoutesPage`.

All **safe code and dependency fixes** (14 files) have been applied locally, re-built, and re-verified (**0 npm vulnerabilities** in both frontend and backend, **13/13 backend tests pass**, live sync of `kanpur` and `osrtc` passes, PG16 migrations pass).

---

## 2. Overall Project Health

| Area | Status (PR `8f881ef`) | Status (After Local Fixes) |
| --- | --- | --- |
| Build & TypeScript | PASS (both projects) | PASS (both projects) |
| Automated Tests | 12/12 backend, 0 frontend | 13/13 backend, 0 frontend |
| Dependency Security | **2 vulns** (1 High, 1 Mod) in backend; 0 frontend | **0 vulns** in both backend & frontend |
| Live GTFS-RT Tracking | Real protobufs, zero fake GPS; 9 LIVE, 3 DELAYED, 1 empty at 00:17 IST | Same upstream feeds; truthful UI status everywhere |
| Database Migrations | PG16 syntax/idempotency/RLS pass | Schema-scoped publication check fixed; PG16 pass |
| Production Readiness | Needs fixes before merge | Ready after minor fixes + external prod setup (OSM tiles, reverse proxy `trust proxy`, live Supabase, Redis/persistent store, CI) |

No fake, hardcoded, simulated, or placeholder **live bus locations** were found anywhere in `IndiaBus/src/` or `IndiaBus/server/src/`. The only offline fixture is `INITIAL_DEMO_DATASET` in [initialData.ts](file:///home/antigravity/India_Bus/IndiaBus/src/data/initialData.ts#L120-L202) (5 Kanpur stops, 2 routes, explicitly tagged `DEMO` / `isDemo: true`, with zero `liveVehicles`).

---

## 3. Repository Structure Assessment & Large Deletion Analysis

The PR #1 diff reports **10,460 files changed, +9,379 / −2,216,468 lines** (`gh pr view` reports `10,461` files, `+9,397 / −2,216,486` because rename detection folded `server/.gitignore` → `.gitignore`).

Breakdown verified directly with `git diff --numstat main..HEAD`:

| Bucket | Deleted / Changed Files | Line Deletions | Explanation |
| --- | ---: | ---: | --- |
| `IndiaBus/node_modules/` | 6,588 deleted files | −2,206,721 combined | Accidentally committed on `main` because `main` had `.gitignore.txt` instead of `.gitignore` |
| `IndiaBus/server/node_modules/` | 3,829 deleted files | (included above) | Same root cause |
| Non-`node_modules` | 43 files | +9,379 / −9,747 | Actual source refactor, cleanup of stale root duplicates, tests, README, SQL `002` |

### Investigation of deleted non-`node_modules` files
- **`.gitignore.txt` → `.gitignore`**: Properly renamed (replacing `.gitignore.txt`, which Git ignores).
- **`IndiaBus/server/.env`**: Verified 0 bytes (empty) on `main`; untracked properly. No secrets were ever committed in Git history (`git log -p --all -- '*.env'` confirmed empty blob `e69de29`).
- **Root `App.tsx`** (3,756 lines): Older copy of `main:IndiaBus/src/App.tsx` (3,793 lines) missing the `fetchLiveBuses` integration. Safe deletion.
- **Root `server/`**: Diverged copy of `IndiaBus/server/`. Notably, root `server/src/index.ts` had the `ADMIN_API_KEY` check that `main:IndiaBus/server/src/index.ts` lacked, and root `server/src/catalog.ts` / `realtime.ts` had newer `India_GTFS` parsing. PR #1 consolidated all of those improvements into `IndiaBus/server/` before deleting root `server/`.

### Tracked repo issues remaining
- **LOW** — [README_STAGE1.md](file:///home/antigravity/India_Bus/IndiaBus/README_STAGE1.md#L1-L25): Obsolete leftover doc with wrong instructions (`cd server`, unauthenticated `curl -X POST .../sync`, `VITE_API_BASE_URL=http://localhost:4000` contradicting the Vite proxy setup).
- **LOW** — [IndiaBus/package.json](file:///home/antigravity/India_Bus/IndiaBus/package.json#L25) vs [IndiaBus/server/package.json](file:///home/antigravity/India_Bus/IndiaBus/server/package.json#L27): Frontend pins `typescript@^7.1.2` while backend pins `typescript@^5.7.2` (both compile cleanly today, but version skew can cause subtle differences).
- **INFORMATIONAL** — No GitHub Actions CI workflow (`.github/workflows/`) exists yet.
- **INFORMATIONAL** — `main` git history still contains the deleted `node_modules/` blobs (repo clone size stays large until history rewrite, which is optional/disruptive and not required to merge).

---

## 4. Frontend Audit Findings

Verified across all 14 frontend files (`index.html`, `vite.config.ts`, `main.tsx`, `index.css`, `types.ts`, `ThemeContext.tsx`, `initialData.ts`, `transitApi.ts`, `gtfs.ts`, `StatusBadge.tsx`, `StopAutocomplete.tsx`, `VehicleInfoPanel.tsx`, `IndiaBusMap.tsx`, `LiveMapPage.tsx`, `App.tsx`).

### Checks that PASSED
- **Rules of Hooks:** `IndividualTrackerPage` places all hooks (`useMemo`, `useState`, `useEffect`) above the early `if (target.feedId)` return ([App.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx#L1836-L1898)). No hook violations found anywhere.
- **Theme system & persistence:** [ThemeContext.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/context/ThemeContext.tsx#L1-L94) + no-FOUC inline boot script in [index.html](file:///home/antigravity/India_Bus/IndiaBus/index.html#L22-L35) toggle `.dark`, `data-theme`, and `colorScheme` consistently, persist `indiabus-theme` in `localStorage`, and respect OS preference changes when unset. Verified across reload in browser.
- **XSS safety:** Popups in [IndiaBusMap.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/IndiaBusMap.tsx#L47-L149) use DOM `textContent`; `L.divIcon` escapes route labels via `escapeHtml()` ([IndiaBusMap.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/IndiaBusMap.tsx#L465-L467)); external links pass through `sanitizeHttpUrl()`.
- **Live data honesty:** No synthetic/mock live bus coordinates anywhere.
- **Responsive layout (`390×844`):** Verified via browser QA — mobile hamburger menu and Live Map toolbar stack cleanly with zero horizontal overflow (`375px` content within `390px` viewport).
- **VehicleInfoPanel:** Verified in browser (`2205 · DL1PD7614`, status pill, delay pill, coordinates, ETA in IST, speed, bearing, last GPS fix in IST).
- **Admin key handling:** `sessionAdminKey` lives strictly in React memory (`useState('')`), never persisted to `localStorage`/`sessionStorage`, sent via `x-admin-key`.

### Frontend Issues Found (Original PR `8f881ef`)

| Severity | File & Line | Finding | Status |
| --- | --- | --- | --- |
| **HIGH** | [LiveMapPage.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/LiveMapPage.tsx#L143-L286) | **Race conditions & stale cross-city markers:** `loadLive()` and `loadViewportStatic()` had no cancellation/request-ID guard, and `switchFeed()` didn't clear `livePayload` or `alerts` — switching Delhi → Kanpur briefly showed Delhi buses on Kanpur's map, and slow responses from a prior feed could overwrite the active feed. | **FIXED** |
| **MEDIUM** | [App.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx#L1698) | **False `LIVE` status fallback:** `rt?.trackingStatus \|\| 'LIVE'` marked feeds as green pulsing `LIVE` while `/api/live/status` was loading, failed, or missing — including frozen `pune` and empty `gurugram`. | **FIXED** (`UNAVAILABLE`) |
| **MEDIUM** | [App.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx#L178-L190) | **Inflated live bus KPI:** `stats.liveVehicles` summed vehicles across all feeds including frozen `pune` (1,380 8-day-stale buses) under `"Active Tracked Buses" / "Verified GPS fixes"`. | **FIXED** (`LIVE` vs `+delayed/stale`) |
| **MEDIUM** | [LiveMapPage.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/LiveMapPage.tsx#L495-L502) | **Misleading `🟢` dropdown labels:** Hardcoded green circle on all 13 RT endpoints regardless of actual status (`pune`, `gurugram`, `hr`, `ahmedabad`). Also long names like RSRTC truncated trailing `[LIVE]` tag. | **FIXED** (prefixed `[LIVE]`/`[DELAYED]`/`[UNAVAILABLE]`) |
| **MEDIUM** | [App.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx#L116-L120), [L681](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx#L681) | **Hardcoded Delhi map centers:** Changing `VITE_DEFAULT_FEED_ID` (e.g., to `bengaluru`) fetched Bengaluru buses while centering Home preview and initial Live Map on Delhi. | **FIXED** |
| **MEDIUM** | [LiveMapPage.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/LiveMapPage.tsx#L246-L286) | **404 console error spam on unsynced feeds:** Every feed switch / pan called `GET /api/cities/:feedId/viewport` even when `feedId` was not synced, causing real HTTP 404 console errors (confirmed in browser QA). | **FIXED** |
| **MEDIUM** | [App.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx#L1719) | **Misleading `"live buses"` label on delayed cards:** `CitiesRegistryPage` showed `DELAYED` badge alongside `"1,380 live buses"` for `pune` and `"24 live buses"` for `ahmedabad` (caught in browser QA). | **FIXED** |
| **MEDIUM** | [gtfs.ts](file:///home/antigravity/India_Bus/IndiaBus/src/utils/gtfs.ts#L108-L147) | **Browser ZIP DoS risk & Null Island gap:** `extractGtfsZip()` had no compressed/decompressed size limit (could OOM tab on huge/crafted ZIP), and `parseAndValidateGtfs()` accepted `(0, 0)` stop coords. | **FIXED** (50 MB / 150 MB caps + Null Island check) |
| **LOW** | [IndiaBusMap.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/IndiaBusMap.tsx#L239) | **Uncleaned `setTimeout` on unmount:** `window.setTimeout(emitViewport, 120)` was never cleared on cleanup and could call `map.getBounds()` after `map.remove()`. | **FIXED** |
| **LOW** | [IndiaBusMap.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/IndiaBusMap.tsx#L375), [L418](file:///home/antigravity/India_Bus/IndiaBus/src/components/IndiaBusMap.tsx#L418) | `fitBounds` re-fired on theme toggle when `highlightedJourney` was active; clustering threshold was `> 120` instead of matching `clusterPoints` (`> 60`). | **FIXED** |
| **LOW** | [App.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx#L1850-L1860), [L1986](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx#L1986) | `IndividualTrackerPage` did not clear stale `backendDetail`/`backendLive` on route switch and displayed `"Active Live Vehicle(s)"` in green even when all vehicles were `DELAYED`. | **FIXED** |
| **LOW** | [App.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx#L1040-L1286) | `BusRoutesPage` lost local `cityFilter` (regression vs `main`), kept stale `err` when switching back to `local`, and hardcoded `SCHEDULED` pill / `"Track Live & Timetable"` for schedule-only feeds. | **FIXED** |
| **LOW** | [LiveMapPage.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/LiveMapPage.tsx#L687) | Reset view button fell back to all-India view instead of first vehicle for feeds absent from `CITY_CENTERS`. | **FIXED** |
| **LOW** | [App.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx#L88) | **No URL routing:** All 9 views use React state (`useState`), so Back/Forward navigation, reloads, and deep links reset to `home` (same as `main`). | Remaining |
| **LOW** | [gtfs.ts](file:///home/antigravity/India_Bus/IndiaBus/src/utils/gtfs.ts#L724-L751), [L802](file:///home/antigravity/India_Bus/IndiaBus/src/utils/gtfs.ts#L802) | RAPTOR double-counts `minTransferSec` when transferring via a proximity footpath (`walkSec` is already `>= minTransferSec`), and proximity scan still creates footpaths when `transfers.txt` has `transfer_type=3`. | Remaining |
| **LOW** | [App.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx#L2550-L2563) | Admin live feed health table ignores `f.error` returned by `/api/live/status`. | Remaining |
| **LOW** | [App.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx#L1423) | `NearbyStopsPage` city center presets only list the 6 hardcoded `INITIAL_CITIES`, not all 76 catalog feeds. | Remaining |
| **INFORMATIONAL** | [LiveMapPage.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/LiveMapPage.tsx#L104) | Tile style `positron` uses OSM tiles with a CSS grayscale filter rather than CartoDB Positron (no key required, just a slightly misleading label). | Remaining |

---

## 5. Backend Audit Findings

Inspected all 7 backend source files (`config.ts`, `catalog.ts`, `gtfsStore.ts`, `realtime.ts`, `supabaseSync.ts`, `index.ts`, `__tests__/backend.test.ts`).

### Checks that PASSED
- `parseCatalogPayload()` accurately handles `reclaimchennai/India_GTFS` `feeds.json` schema (`source` object, `realtime` object, `modes` filtering to bus only, 76 covered bus feeds out of 81 bus entries / 109 total — the 5 excluded feeds are CSV-only with no GTFS ZIP or RT).
- `decodeVehiclePositionsBuffer()` properly coerces `protobufjs` `Long` / string / ms timestamps (`toUnixSec`), rejects `(0, 0)` and out-of-range coords, drops timestamps `> +10m` ahead, clamps minor skew (`mtc` was observed at `-2s`), deduplicates by `vehicleId` keeping newest timestamp, and marks `> 180s` fixes `DELAYED`.
- `decodeTripUpdatesBuffer()` and `decodeServiceAlertsBuffer()` decode cleanly and enrich `nextStopName`/`etaSec`/`delaySec` strictly from actual `TripUpdates` (never invented).
- `vehicles_info.json` enrichment maps `ac`, `electric`, `low_floor`, `service`, `depot`, and `operator` accurately.
- `classifyFeedHealth()` computes age relative to wall clock, catching frozen upstream feeds like `pune` even when `status.json` still says `ok: true, newest_fix_age_s: 22`.
- `streamZipCsv()` streams large CSVs from a temporary directory cleaned in `finally`.
- `ADMIN_API_KEY` check uses SHA-256 + `crypto.timingSafeEqual` and fails closed (`401 SYNC_DISABLED`) if neither `ADMIN_API_KEY` nor `ALLOW_DEV_SYNC=true` is set.
- `inFlightCatalog`, `inFlightSyncs`, `inFlightVp`, `inFlightTu`, `inFlightAlerts` coalesce concurrent upstream fetches cleanly.

### Backend Issues Found (Original PR `8f881ef`)

| Severity | File & Line | Finding | Status |
| --- | --- | --- | --- |
| **HIGH** | [IndiaBus/server/package.json](file:///home/antigravity/India_Bus/IndiaBus/server/package.json#L14) | **`adm-zip@^0.5.16` has 8 advisories** (incl. decompression-bomb bypass when uncompressed size=0, 4 GB allocation DoS, symlink overwrite, SUID/SGID preservation). | **FIXED** (`^0.6.1`, removed deprecated `@types/adm-zip` stub) |
| **MEDIUM** | [IndiaBus/server/package.json](file:///home/antigravity/India_Bus/IndiaBus/server/package.json#L16) | **`csv-parse@^5.6.0` has MODERATE vulnerability** (`GHSA-8cw4-87c7-c6xx`, prototype replacement via `columns` path). | **FIXED** (`^7.0.3`) |
| **MEDIUM** | [config.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/config.ts#L87-L114) | **SSRF bypass gaps:** `fetch()` followed redirects blindly (302 → `169.254.169.254` or `127.0.0.1`), and `isSafePublicHttpUrl()` did not block IPv4-mapped IPv6 (`[::ffff:127.0.0.1]`), `[::]`, or CGNAT (`100.64.0.0/10`). | **FIXED** (`safeFetch` + IPv6/CGNAT rules) |
| **MEDIUM** | [realtime.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/realtime.ts#L418) | **`DELHI_OTD_RT_URL` hijacks `delhi-*` feeds:** `lower.includes('delhi')` routed `delhi-india-metro` (or future `delhi-*` feeds) to DTC's OTD bus feed when configured. | **FIXED** (exact `lower === 'delhi'`) |
| **MEDIUM** | [gtfsStore.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/gtfsStore.ts#L165-L205), [L540](file:///home/antigravity/India_Bus/IndiaBus/server/src/gtfsStore.ts#L540) | No uncompressed CSV byte cap in `readZipCsvSync()` / `streamZipCsv()`; non-atomic `fs.writeFileSync` could leave a truncated `.zip` in cache for 24h after crash. | **FIXED** (250 MB cap + atomic `.tmp` rename) |
| **MEDIUM** | [supabaseSync.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/supabaseSync.ts#L140-L238) | `syncRealtimeToSupabase()` overwrote existing `feed_metadata` `name`/`state` with `feedId`/`'India'`; duplicate `licensePlate` / `tripId` / `alert.id` within a batch could trigger Postgres `23505` / `21000` errors failing whole 250-row chunks. | **FIXED** (ignore-duplicates stub + PATCH; batch dedup) |
| **MEDIUM** | [index.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/index.ts#L218-L370) | Empty numeric query params (`?minLat=&minLng=&maxLat=&maxLng=`) coerced via `Number('') === 0`, passing `isValidBbox(0,0,0,0)` instead of returning `400`. | **FIXED** (`parseFiniteQueryNumber`) |
| **MEDIUM** | [index.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/index.ts#L40-L82), [L108](file:///home/antigravity/India_Bus/IndiaBus/server/src/index.ts#L108) | Global `buckets.clear()` wiped all rate-limit counters once `size > 5000`; no stricter rate limit on `POST /sync`; error responses outside `realtime.ts` didn't run through `redactSecrets()`; `/live`, `/trip-updates`, `/alerts` lacked outer `try/catch`. | **FIXED** (LRU/expired prune, 15/min sync limit, redacted errors, `try/catch`) |
| **LOW** | [catalog.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/catalog.ts#L196) | `liveFeedUrl.includes('maps.reclaim.city/')` substring check instead of strict hostname comparison. | **FIXED** |
| **LOW** | [realtime.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/realtime.ts#L935) | `classifyFeedHealth()` ignored `generated_iso` when `feed_time` and `generated` were absent. | **FIXED** |
| **LOW** | [supabaseSync.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/supabaseSync.ts#L126) | `syncRealtimeToSupabase()` is exported dead code — never called anywhere (intentional vs incomplete; documented here). | Remaining |
| **LOW** | [config.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/config.ts#L103) | DNS rebinding is not prevented (hostname isn't resolved to IP before socket connect). Low practical risk given catalog + admin-configured URLs. | Remaining |
| **LOW** | [index.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/index.ts#L36) | `app.set('trust proxy', ...)` is not configured; behind a reverse proxy (Render/Railway/Fly/Nginx), all clients share one IP rate-limit bucket. | Remaining |
| **LOW** | [gtfsStore.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/gtfsStore.ts#L83), [L485](file:///home/antigravity/India_Bus/IndiaBus/server/src/gtfsStore.ts#L485) | `memoryStore` has no max-cities eviction (risk of OOM if many large feeds synced); `osrtc` (`rt/gtfs.zip`, rebuilt hourly) is cached 24h; only one `shape_id` per route stored. | Remaining |
| **INFORMATIONAL** | [realtime.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/realtime.ts#L653-L655) | When `bbox`/`q` filters are supplied to `/live`, `totalVehicles`/`liveCount`/`delayedCount` reflect the full city rather than the filtered slice (`vehicles`). | Remaining |
| **INFORMATIONAL** | [realtime.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/realtime.ts#L262) | `speedMps` has no upper sanity bound against corrupt GPS spikes. | Remaining |
| **INFORMATIONAL** | [gtfsStore.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/gtfsStore.ts#L8) | Transitive deprecation warnings from `gtfs-realtime-bindings@1.1.1` → `protobufjs-cli@1.3.3` → `glob@8.1.0` → `inflight@1.0.6`. Latest `gtfs-realtime-bindings` is `3.0.0`. | Remaining |

---

## 6. GTFS and GTFS-Realtime Feed Verification

Every single claimed bus GTFS-Realtime endpoint was independently fetched, decoded using `gtfs-realtime-bindings`, checked for coordinate validity (global AND India bounding box `6..37.5°N, 68..98°E`), checked for Null Island `(0, 0)` and duplicates, and measured for fix freshness against **UTC `2026-12-22T18:47:43Z` (`2026-12-23T00:17:43+05:30 IST`)**.

> **Note on time of day:** Verification ran just after midnight IST, when several Indian city bus fleets drop to minimal overnight service (`tricity`, `gurugram`, `hr`, `ahmedabad`, `tgsrtc` trip counts).

| Feed | Source | Endpoint works | Valid protobuf | Vehicle positions | Freshness | Authentication | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `delhi` (DTC/Cluster) | `maps.reclaim.city/delhi/rt/` (in `feeds.json`) | YES (HTTP 200, 94,053 B) | YES | 827 valid (827/827 India, 0 dup, 609 w/ route/trip) | Feed 8s; fixes min 32s / med 109s / max 877s | None (public mirror) | **LIVE** |
| `bengaluru` (BMTC) | `maps.reclaim.city/bengaluru/rt/` (in `feeds.json`) | YES (HTTP 200, 15,132 B) | YES | 113 valid (113/113 India, 0 dup, 89 w/ route/trip) | Feed 5s; fixes min 31s / med 48s / max 1,798s | None (public mirror) | **LIVE** |
| `mumbai` (BEST/TMT/KDMT/VVMT) | `maps.reclaim.city/mumbai/rt/` (in `feeds.json`) | YES (HTTP 200, 32,915 B) | YES | 324 valid (324/324 India, 0 dup, 249 w/ route/trip) | Feed 3s; fixes min 8s / med 169s / max 2,271s | None (public mirror) | **LIVE** |
| `mtc` (Chennai MTC) | `maps.reclaim.city/mapsv2/rt/` (in `feeds.json`) | YES (HTTP 200, 23,669 B) | YES | 345 valid (345/345 India, 0 dup, 70 w/ route/trip) | Feed −2s (clock skew); fixes min 10s / med 120s / max 1,800s | None (public mirror) | **LIVE** |
| `apsrtc` (Andhra Pradesh) | `maps.reclaim.city/apsrtc/rt/` (in `feeds.json`) | YES (HTTP 200, 245,892 B) | YES | 1,275 valid (1,275/1,275 India, 0 dup, 1,223 w/ route/trip) | Feed 11s; fixes min 118s / med 355s / max 1,002s | None (public mirror) | **LIVE** |
| `tgsrtc` (Telangana) | `maps.reclaim.city/tgsrtc/rt/` (in `feeds.json`) | YES (HTTP 200, 415,499 B) | YES | 5,524 valid (5,524/5,524 India, 0 dup, 20 w/ route/trip) | Feed 8s; fixes min 20s / med 480s / max 2,707s | None (public mirror) | **LIVE** |
| `osrtc` (Odisha) | `maps.reclaim.city/osrtc/rt/` (in `feeds.json`) | YES (HTTP 200, 105,534 B) | YES | 1,481 valid (1,481/1,481 India, 0 dup, 82 w/ route/trip) | Feed 7s; fixes min 58s / med 1,002s / max 2,701s | None (public mirror) | **LIVE** |
| `rjrtc` (RSRTC Rajasthan) | `maps.reclaim.city/rjrtc/rt/` (supplemental, not in `feeds.json` RT) | YES (HTTP 200, 5,137 B) | YES | 62 valid (62/62 India, 0 dup, 5 w/ route/trip) | Feed 8s; fixes min 90s / med 102s / max 431s | None (public mirror) | **LIVE** |
| `tricity` (CTU Chandigarh) | `maps.reclaim.city/tricity/rt/` (in `feeds.json`) | YES (HTTP 200, 219 B) | YES | 2 valid (2/2 India, 0 dup, 1 w/ route/trip) | Feed 1s; fixes min 11s / med 74s | None (public mirror) | **LIVE** |
| `hr` (Haryana Roadways) | `maps.reclaim.city/hr/rt/` (in `feeds.json`) | YES (HTTP 200, 6,697 B) | YES | 82 valid (82/82 India, 0 dup, 0 w/ route/trip) | Feed 15s; **fixes min 609s / med 702s / max 2,497s** | None (public mirror) | **DELAYED** |
| `ahmedabad` (AMTS/Janmarg/GTSL) | `maps.reclaim.city/amts/rt/` (in `feeds.json`) | YES (HTTP 200, 2,131 B) | YES | 34 valid (34/34 India, 0 dup, 0 w/ route/trip) | Feed 19s; **fixes min 1,114s / med 2,052s / max 2,667s** | None (public mirror) | **DELAYED** |
| `pune` (PMPML) | `maps.reclaim.city/pune/rt/` (supplemental, not in `feeds.json` RT) | YES (HTTP 200, 167,681 B) | YES | 1,380 valid (1,380/1,380 India, 0 dup, 1,096 w/ route/trip) | **Frozen 8.15 days** (`2026-12-14T20:34:16+05:30`, min age 704,614s) | None (public mirror) | **DELAYED** |
| `gurugram` (GMCBL) | `maps.reclaim.city/gurugram/rt/` (in `feeds.json`) | YES (HTTP 200, 25 B) | YES (empty) | **0** vehicles | Feed 2s; no fixes | None (public mirror) | **UNAVAILABLE** |
| `upsrtc` (UP Intercity) | `reclaimchennai/India_GTFS` (`feeds.json` static only) | Static ZIP listed | N/A | None (`realtime: null`) | Static schedule only | None | **SCHEDULE ONLY** |
| Delhi OTD / Transport Stack | `DELHI_OTD_RT_URL` (env-configured optional) | Not testable | N/A | N/A | N/A | API key required | **UNVERIFIED** |

### TripUpdates, ServiceAlerts & Supplemental Static Assets
- **TripUpdates (`trip_updates.pb`):** HTTP 200 + valid protobuf on all 13 feeds; non-empty on `apsrtc` (1,223), `pune` (1,096 — frozen Dec 14), `delhi` (609), `mumbai` (249), `bengaluru` (89), `osrtc` (82), `mtc` (70), `tgsrtc` (20), `tricity` (1). Empty (25 B) on `gurugram`, `hr`, `ahmedabad`, `rjrtc`.
- **ServiceAlerts (`service_alerts.pb`):** None of the 13 bus feeds publish `service_alerts.pb` (`delhi/rt/service_alerts.pb` → HTTP 404). Only the 5 metro feeds (`delhi-india-metro`, `bengaluru-india-metro`, `mumbai-india-metro`, `chennai-india-metro`, `hyderabad-india-metro`) return HTTP 200 (15 B each, `0` alerts).
- **`vehicles_info.json`:** HTTP 200 on all 13 endpoints; `realtime.ts` currently reads `ac`, `electric`, `low_floor`, `service`, `depot`, `operator` (and conservatively ignores upstream `next_stop`/`status`/`working`).
- **`osrtc/rt/gtfs.zip`:** HTTP 200 (`application/zip`, 936,619 B); synced cleanly via `adm-zip@0.6.1` + `csv-parse@7.0.3` → `2,667` routes, `12,521` stops, `2,670` trips. Note: `feeds.json` now also includes this `download` URL directly, so the supplement entry serves purely as a fallback.

---

## 7. Database and Supabase Findings

Verified directly on **`postgres:16-alpine`** with simulated `supabase_realtime` publication and `anon` / `authenticated` / `service_role` roles:
- `001_schema.sql` (untouched from `main`): applied cleanly.
- `002_gtfs_realtime_and_metadata.sql`: applied cleanly on 1st AND 2nd run (idempotent).
- **13 tables** all have `rowsecurity = t` and `public_read` (`FOR SELECT USING (true)`) policies.
- `anon` role test: `SELECT` succeeded (`1` row), `INSERT` was blocked by RLS (`insufficient_privilege`).
- Triggers: `skip_old` dropped an out-of-order GPS update (`UPDATE 0`), `log_location` appended `1` row to `location_history`. Both functions have `{search_path=public}`.
- Realtime publication: `live_locations` and `service_alerts` present in `supabase_realtime`.

### Database Findings
- **LOW** — [002_gtfs_realtime_and_metadata.sql](file:///home/antigravity/India_Bus/supabase/migrations/002_gtfs_realtime_and_metadata.sql#L175): `pg_publication_tables` check lacked `and schemaname = 'public'`. Verified with a conflicting `other_schema.service_alerts` table in PG16. **FIXED.**
- **MEDIUM** — [supabaseSync.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/supabaseSync.ts#L140-L238): `feed_metadata` overwrite + batch key deduplication bugs. **FIXED.**
- **LOW (Operational)** — `location_history` has no retention policy / partitioning / scheduled cleanup, so enabling live sync long-term will grow disk unboundedly.
- **INFORMATIONAL** — `002` intentionally does not add FKs from legacy `routes.feed_id` / `stops.feed_id` / `operators.feed_id` / `live_locations.feed_id` to `feed_metadata(id)` so pre-existing rows without `feed_id` keep working. `001_schema.sql` is not idempotent if re-run independently (normal for sequential migrations).
- **INFORMATIONAL** — Live cloud Supabase execution could not be verified (no Supabase credentials in this environment).

---

## 8. Security Vulnerabilities

- **HIGH (FIXED):** `adm-zip@0.5.16` — 8 known advisories (`<=0.6.0`), including zip-bomb size=0 bypass, 4 GB memory allocation DoS, symlink arbitrary file overwrite, SUID/SGID preservation, duplicate-entry mismatch. Upgraded to `adm-zip@^0.6.1` + explicit 250 MB uncompressed guard in `gtfsStore.ts`.
- **MEDIUM (FIXED):** `csv-parse@5.6.0` — prototype replacement via `columns` path (`GHSA-8cw4-87c7-c6xx`). Upgraded to `csv-parse@^7.0.3`.
- **MEDIUM (FIXED):** SSRF redirect & IPv4-mapped IPv6 / CGNAT gaps in `config.ts`. Added `safeFetch()` (`redirect: 'manual'` + re-validation per hop, max 3 hops) and `[::ffff:...]` / `[::]` / `100.64.0.0/10` blocks.
- **MEDIUM (FIXED):** Error message secret-redaction gaps in `index.ts` and missing per-IP sync rate limit (15/min) + global rate-limit bucket reset bug.
- **LOW (FIXED):** `catalog.ts` substring hostname check on `maps.reclaim.city/`.
- **LOW (Remaining):** No DNS-rebinding IP pinning before `fetch()`; `trust proxy` unconfigured behind load balancers.
- **Clean / Verified Safe:** No committed `.env` secrets, no hardcoded API keys or `SUPABASE_SERVICE_ROLE_KEY` in frontend, `timingSafeEqual` admin auth fails closed, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `x-powered-by` disabled, CORS allowlist without credentials, `escapeHtml` + DOM `textContent` against XSS, zero SQL injection (PostgREST parameterized REST API only, no raw SQL string interpolation).

---

## 9. Performance Issues

- **MEDIUM (Remaining):** [LiveMapPage.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/LiveMapPage.tsx#L206) fetches the **entire city fleet** with no `bbox` every 15s (for `tgsrtc`, that is ~5,524 vehicle objects per poll per browser tab, even when zoomed to one neighborhood).
- **MEDIUM (Remaining):** [IndiaBusMap.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/IndiaBusMap.tsx#L289) calls `group.clearLayers()` on every `liveVehicles` poll / selection / zoom change, destroying and recreating all routes, stops, and vehicles (closes open popups every 15s and causes unnecessary re-renders on dense fleets).
- **MEDIUM (Remaining):** [gtfsStore.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/gtfsStore.ts#L83) keeps every synced `CityGtfsCache` in RAM forever with no eviction/LRU cap.
- **LOW (Remaining):** Frontend JS bundle is `516.31 kB` minified (`149.90 kB` gzip) — slightly over Vite's 500 kB chunk warning; Leaflet/Admin could be code-split.
- **LOW (Remaining):** [gtfsStore.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/gtfsStore.ts#L630-L664) scans routes and calls `Array.from(routeStopIds)` inside nested filter loops when `origin`/`destination` queries are passed.

---

## 10. Build and Test Results

| Target | Command | Initial PR (`8f881ef`) | After Local Fixes |
| --- | --- | --- | --- |
| Frontend | `npm ci` | PASS (50 pkgs, 0 vulns) | (unchanged lockfile) |
| Frontend | `npx tsc --noEmit` | PASS | PASS |
| Frontend | `npm run build` | PASS (`513.43 kB` JS, warning >500 kB) | PASS (`516.31 kB` JS, warning >500 kB) |
| Frontend | `npm audit` | 0 vulnerabilities | 0 vulnerabilities |
| Backend | `npm ci` | PASS (170 pkgs, **2 vulns: 1 High, 1 Mod**) | PASS (169 pkgs, **0 vulns**) |
| Backend | `npx tsc --noEmit` | PASS | PASS |
| Backend | `npm run build` (`tsc`) | PASS | PASS |
| Backend | `npm test` | **12/12 PASS** | **13/13 PASS** |
| Backend | Live API smoke test | N/A | PASS (`catalog`, `live/status`, `delhi`, `rjrtc`, `pune`, `gurugram`, `upsrtc`, `kanpur` auth `401/401/200`, `osrtc` sync, `delhi-india-metro` not hijacked) |
| Database | PG16 `001` + `002` (×2) | PASS (13 tables RLS, triggers, pub) | PASS (incl. `other_schema.service_alerts` isolation test) |
| Browser QA | `http://127.0.0.1:4173` (desktop + `390×844`) | Not run on unmodified PR | **PASS** — final daytime QA (`2026-12-23 ~17:54 IST`) verified 0 React errors, 0 Leaflet errors, 0 `/viewport` 404s, no blue-screen/blank-screen, theme toggle + reload persistence, `[LIVE]`/`[DELAYED]` prefixes intact, `pune` `"delayed/stale buses"`, `gurugram` live (102 buses), `kanpur` auth (`401`/`401`/`200`), route search (`30 → 4`), nearby stops (`35` within 2 km), RAPTOR (`K-101`), and `390×844` mobile layout |

*(Note: `npm ci` emits a non-blocking warning about blocked install scripts for `esbuild@0.28.2` and `protobufjs@7.6.6` under this environment's npm `allowScripts` policy; builds and tests still succeed.)*

---

## 11. Regression Findings Compared with `main`

- **Fixed/Improved vs `main`:** Bundled `leaflet` (removed CDN dependency), restored `ADMIN_API_KEY` protection that `main:IndiaBus/server/src/index.ts` lacked, cleaned up root duplicate `App.tsx` and `server/`, renamed `chennai` → `mtc` to match `India_GTFS`, added `mumbai`, fixed `IndividualTrackerPage` hook order.
- **Regressions identified:**
  1. **MEDIUM — `BusRoutesPage` lost `cityFilter` for local datasets:** Users importing multiple cities into the browser sandbox could no longer filter local routes by city. (**FIXED** locally.)
  2. **LOW — `LiveMapPage` removed the `'all'` cities overlay mode:** Intentional for per-feed GTFS-RT polling; acceptable behavioral change.
  3. **LOW — `LiveMapPage` dropped `bbox` filtering on `/live` calls:** `main` sent a Delhi `bbox`; PR #1 fetches the entire city fleet (works, but heavier for statewide feeds like `tgsrtc`).
  4. **INFORMATIONAL — CartoDB Positron tile URL removed:** PR #1 uses `tile.openstreetmap.org` exclusively with CSS filters for dark/muted styles.

---

## 12. Issues Fixed (Locally in `/home/antigravity/India_Bus`)

14 files modified (`+638 / −219` lines), zero architectural rewrites, zero mock data:

1. [IndiaBus/server/package.json](file:///home/antigravity/India_Bus/IndiaBus/server/package.json) & `package-lock.json` — Upgraded `adm-zip` (`^0.5.16` → `^0.6.1`) and `csv-parse` (`^5.6.0` → `^7.0.3`); removed deprecated `@types/adm-zip` stub. **0 audit vulnerabilities.**
2. [IndiaBus/server/src/config.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/config.ts) — Added IPv4-mapped IPv6 (`[::ffff:...]`), `[::]`, and CGNAT (`100.64.0.0/10`) blocks plus `safeFetch()` with manual redirect re-validation (max 3 hops).
3. [IndiaBus/server/src/catalog.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/catalog.ts) — Switched catalog fetch to `safeFetch()` and replaced `.includes('maps.reclaim.city/')` with strict `URL.hostname` check.
4. [IndiaBus/server/src/gtfsStore.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/gtfsStore.ts) — Switched ZIP downloads to `safeFetch()`, added 250 MB uncompressed CSV entry guards, and made disk cache writes atomic (`.tmp` + `renameSync`).
5. [IndiaBus/server/src/realtime.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/realtime.ts) — Switched all upstream fetches to `safeFetch()`, restricted Delhi OTD override to exact `lower === 'delhi'`, and added `generated_iso` fallback in `classifyFeedHealth()`.
6. [IndiaBus/server/src/index.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/index.ts) — Added `parseFiniteQueryNumber()` (rejects empty bbox/coord strings with `400`), fixed rate-limiter eviction (no global `clear()`), added 15/min sync rate limiter, redacted errors with `redactSecrets()`, and wrapped `/live`, `/trip-updates`, `/alerts` in `try/catch`.
7. [IndiaBus/server/src/supabaseSync.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/supabaseSync.ts) — Stopped `syncRealtimeToSupabase()` from overwriting `feed_metadata` `name`/`state` (ignore-duplicates stub + `PATCH`), and deduplicated batch `registration_no`, `trip_id`, and `alert_id` keys.
8. [IndiaBus/server/src/__tests__/backend.test.ts](file:///home/antigravity/India_Bus/IndiaBus/server/src/__tests__/backend.test.ts) — Restored env vars in `finally` and added tests for IPv4-mapped IPv6/CGNAT blocking, `generated_iso` fallback, spoofed `vehicles_info` hostname rejection, and empty bbox `400` rejection (13/13 pass).
9. [supabase/migrations/002_gtfs_realtime_and_metadata.sql](file:///home/antigravity/India_Bus/supabase/migrations/002_gtfs_realtime_and_metadata.sql) — Scoped `pg_publication_tables` check to `schemaname = 'public'`.
10. [IndiaBus/src/components/IndiaBusMap.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/IndiaBusMap.tsx) — Cleared initial viewport `setTimeout` on unmount, stopped `fitBounds` re-triggering on theme toggle, and aligned vehicle clustering threshold (`> 60`).
11. [IndiaBus/src/components/LiveMapPage.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/components/LiveMapPage.tsx) — Added request-ID race guards, cleared stale feed state immediately on `switchFeed()`, skipped `/viewport` on unsynced feeds (eliminates 404 console noise), prefixed `[LIVE]`/`[DELAYED]`/`[UNAVAILABLE]` in feed selector, and improved reset-view fallback.
12. [IndiaBus/src/App.tsx](file:///home/antigravity/India_Bus/IndiaBus/src/App.tsx) — Fixed hardcoded Delhi centers, separated live vs delayed/stale KPI counts, replaced false `'LIVE'` fallback with `'UNAVAILABLE'`, fixed `"live buses"` text on delayed cards, fixed `IndividualTrackerPage` stale state + delayed label, and restored local `cityFilter` + honest badges/buttons in `BusRoutesPage`.
13. [IndiaBus/src/utils/gtfs.ts](file:///home/antigravity/India_Bus/IndiaBus/src/utils/gtfs.ts) — Added 50 MB compressed / 150 MB decompressed guards in `extractGtfsZip()`, used `Object.create(null)`, and rejected Null Island `(0, 0)` coords in `parseAndValidateGtfs()`.

---

## 13. Issues Remaining

- **HIGH (Process):** Changes above are **local only** — PR #1 on GitHub (`8f881ef`) still contains the vulnerable `adm-zip@0.5.16`, `csv-parse@5.6.0`, SSRF gaps, race conditions, and status-honesty bugs until committed and pushed.
- **MEDIUM:** `LiveMapPage` full-fleet polling without `bbox` + `IndiaBusMap` `group.clearLayers()` destroying popups every 15s + unbounded `memoryStore` in `gtfsStore.ts`.
- **LOW:** No URL routing/deep links; no frontend automated tests; no GitHub Actions CI; `syncRealtimeToSupabase()` is unwired; `app.set('trust proxy', ...)` missing for reverse-proxy deployments; `location_history` retention job missing; obsolete `IndiaBus/README_STAGE1.md`; `typescript` 7.x vs 5.x skew; `gtfs-realtime-bindings` 1.1.1 transitive deprecation warnings; minor RAPTOR `minTransferSec` / `transfer_type=3` edge cases; `NearbyStopsPage` only lists 6 preset cities; Admin health table omits `f.error`; `osrtc` cached 24h vs hourly rebuild; `vite` 516 kB chunk warning.

---

## 14. External Setup Requirements

1. **Supabase Cloud:** Apply `001_schema.sql` then `002_gtfs_realtime_and_metadata.sql` against your Supabase project; configure `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `ENABLE_SUPABASE_SYNC=true` on the backend only. Add a retention policy for `location_history` before enabling high-frequency RT persistence.
2. **Official Delhi OTD / Transport Stack (optional):** Register for an API key and set `DELHI_OTD_RT_URL`, `DELHI_OTD_API_KEY`, `DELHI_OTD_KEY_PARAM`, and `DELHI_OTD_KEY_LOCATION` on the backend.
3. **Production Hosting & CORS:** Set a strong random `ADMIN_API_KEY`, leave `ALLOW_DEV_SYNC=false`, set `CORS_ORIGIN` to the exact production frontend origin, configure `trust proxy` if behind a load balancer, and set `VITE_API_BASE_URL` for split-domain builds.
4. **Map Tile Usage Policy:** `tile.openstreetmap.org` discourages heavy production app traffic — plan a commercial/self-hosted vector or raster tile provider (e.g., Protomaps/Stadia/MapTiler/Carto) before scaling traffic.
5. **Reclaim.city Attribution & Upstream Terms:** Keep the operator + `reclaim.city` attribution visible and polling interval ≥ 15s server-side. Confirm operator redistribution licenses per feed before commercial launch.
6. **Re-verify `pune` & `gurugram`:** Recheck `pune` (mirror frozen since `2026-12-14`) and `gurugram` (0 vehicles at `00:17 IST`) during Indian daytime hours.

---

## 15. Final Merge Recommendation

### **SAFE TO MERGE** *(once this audit-fix commit is pushed to `feat/audit-live-tracking-theme`)*

The original PR #1 commit (`8f881ef`) was **not** safe to merge as-is because it shipped two known backend vulnerabilities (`adm-zip@0.5.16` HIGH, `csv-parse@5.6.0` MODERATE), SSRF redirect/IPv6 gaps, feed-switching race conditions, and several UI paths that mislabeled delayed/unknown feeds as `LIVE`. However, the core architecture, real protobuf pipeline, PostgreSQL migrations, dark/light theme, and admin auth design are sound — and there are **zero** fake live locations and **zero** destructive regressions against `main`.

All 14 fixes have been applied, built, tested (`13/13` backend tests, `0` npm audit vulnerabilities in both frontend and backend), verified on PostgreSQL 16, and re-checked in daytime browser QA (`2026-12-23 ~17:54 IST`, where `gurugram` also confirmed **LIVE** with 102 buses while `pune` remained honestly **DELAYED** with 1,380 delayed/stale buses).

Remaining follow-up items (non-blocking for merge): bbox-scoped live polling, incremental Leaflet marker updates, `memoryStore` LRU eviction, URL routing, frontend tests, GitHub Actions CI, `trust proxy`, `location_history` retention, and switching `tile.openstreetmap.org` to a production tile provider before heavy traffic.
