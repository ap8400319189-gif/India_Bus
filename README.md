# IndiaBus

Public bus route discovery, GTFS timetable inspection, RAPTOR multi-transfer journey planning, and verified live **GTFS-Realtime** tracking across India.

## Repository Structure

```text
India_Bus/
├── IndiaBus/                     # Vite + React 19 + TypeScript + Tailwind v4 frontend
│   ├── src/
│   │   ├── components/           # IndiaBusMap (Leaflet), LiveMapPage, VehicleInfoPanel, StatusBadge, StopAutocomplete
│   │   ├── context/ThemeContext.tsx
│   │   ├── data/initialData.ts   # City registry & explicitly labeled DEMO Kanpur offline fixture
│   │   ├── services/transitApi.ts
│   │   ├── utils/gtfs.ts         # Browser GTFS ZIP validator & RAPTOR routing engine
│   │   └── App.tsx
│   └── server/                   # Node.js + Express + TypeScript GTFS & GTFS-RT backend
│       └── src/
│           ├── config.ts         # Validation, SSRF guards, timing-safe auth, secret redaction
│           ├── catalog.ts        # Dynamic India_GTFS catalog parser + verified supplements
│           ├── gtfsStore.ts      # Streaming ZIP/CSV parser, route/stop/nearby queries
│           ├── realtime.ts       # GTFS-RT VehiclePositions, TripUpdates, ServiceAlerts, vehicles_info
│           ├── supabaseSync.ts   # Optional server-side Supabase PostgREST sync
│           ├── index.ts          # Express API server
│           └── __tests__/        # Automated unit & HTTP API test suite
└── supabase/
    └── migrations/
        ├── 001_schema.sql
        └── 002_gtfs_realtime_and_metadata.sql
```

## Public Data Sources & Attribution

IndiaBus discovers verified public Indian bus datasets from [`reclaimchennai/India_GTFS`](https://github.com/reclaimchennai/India_GTFS) (`feeds.json`) and [`api.reclaim.city/docs`](https://api.reclaim.city/docs):

- **12 active verified live GTFS-Realtime bus networks** (`VehiclePositions`, `TripUpdates`, and optional `vehicles_info.json` metadata):
  - Delhi (DTC/Cluster), Bengaluru (BMTC), Mumbai (BEST/TMT/KDMT/VVMT), Chennai (MTC), Telangana (TGSRTC), Andhra Pradesh (APSRTC), Ahmedabad (AMTS/Janmarg/GTSL), Gurugram (GMCBL), Haryana Roadways (`hr`), Chandigarh Tricity (CTU), Odisha (OSRTC — including `rt/gtfs.zip`), and Rajasthan (`rjrtc` / RSRTC intercity).
- **1 additional mirror endpoint (`pune` / PMPML):** Endpoint exists at `maps.reclaim.city/pune/rt/`, currently lagging upstream (`2026-12-14`) — automatically classified `DELAYED` by wall-clock freshness checks rather than misrepresented as live.
- **Schedule-only static GTFS feeds (76 total bus feeds indexed):** Kanpur, Lucknow, Jaipur, Hyderabad, **UPSRTC** (7,230 routes / 7,936 stops), MSRTC, Karnataka KSRTC, Kerala KSRTC, UTC, WBTC, and more. Note: UPSRTC operates VLTD GPS via its official Margdarshi portal (`margdarshi.upsrtcvlt.com`), which does **not** expose an open public GTFS-Realtime API or license, so UPSRTC stays honestly labeled `SCHEDULED`.
- **Official Delhi Transport Stack / OTD:** Supported natively on the backend via `DELHI_OTD_RT_URL`, `DELHI_OTD_API_KEY`, `DELHI_OTD_KEY_PARAM`, and `DELHI_OTD_KEY_LOCATION=header|query`.

> **Live Feed Attribution & Terms:** Live bus data mirrors are polled server-side every 15 seconds and cached for users in accordance with reclaim.city terms. Credit operators and reclaim.city (`Live bus data: <Operator>, via reclaim.city`). Raw vehicle positions belong to their respective transit operators.

## Running Locally

### 1. Start the Backend

```bash
cd IndiaBus/server
cp .env.example .env
# Local dev only (no key required): set ALLOW_DEV_SYNC=true
# Production: set ADMIN_API_KEY=<strong-random-secret>
npm install
npm run dev
```

The backend runs on `http://localhost:4000`.

### 2. Start the Frontend

```bash
cd IndiaBus
cp .env.example .env
npm install
npm run dev
```

The frontend runs on `http://localhost:5173` and automatically proxies `/api` to `http://127.0.0.1:4000` (zero CORS configuration needed in dev/preview). For split-domain production hosting, set `VITE_API_BASE_URL=https://api.yourdomain.com` and add your frontend origin to `CORS_ORIGIN` on the backend.

### 3. Admin GTFS Synchronization

- **Never put `ADMIN_API_KEY` in frontend code or `VITE_*` variables.**
- When `ADMIN_API_KEY` is set on the backend, open **Admin & GTFS Data Pipeline** (gear icon) and paste your key into **Admin Key (memory-only, shared across tabs)**. It is kept strictly in React memory (never persisted to `localStorage`), sent via `x-admin-key` header across **Admin**, **Cities**, and **Live Map**, and cleared on reload or via the **Clear** button.
- Backend verifies keys with `crypto.timingSafeEqual` and returns structured `401` JSON errors (`ADMIN_KEY_REQUIRED`, `INVALID_ADMIN_KEY`, `SYNC_DISABLED`).

## Build & Test Commands

```bash
# Backend typecheck, build, and automated tests
npm --prefix IndiaBus/server run typecheck
npm --prefix IndiaBus/server run build
npm --prefix IndiaBus/server test

# Frontend typecheck and production build
npm --prefix IndiaBus run typecheck
npm --prefix IndiaBus run build
```

## Supabase Database Migrations

Migrations have been verified for syntax, idempotency, RLS, triggers, FK constraints, and Realtime publication on PostgreSQL 16.

Apply them in order using any of the three methods below:

### Option A: Supabase Dashboard SQL Editor
1. Open your Supabase project → **SQL Editor**.
2. Paste and run [`supabase/migrations/001_schema.sql`](supabase/migrations/001_schema.sql).
3. Paste and run [`supabase/migrations/002_gtfs_realtime_and_metadata.sql`](supabase/migrations/002_gtfs_realtime_and_metadata.sql).

### Option B: Supabase CLI
```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

### Option C: Direct `psql`
```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/001_schema.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/002_gtfs_realtime_and_metadata.sql
```

### Verify Applied Schema
```sql
SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;
SELECT tablename, policyname, cmd FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename;
SELECT pubname, tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime';
```
Expect **13 tables** with `rowsecurity = t` and `public_read` (`SELECT`) policies, plus `live_locations` and `service_alerts` in `supabase_realtime`.

To enable optional server-side persistence, set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `ENABLE_SUPABASE_SYNC=true` in `IndiaBus/server/.env` (never expose the service role key to frontend code).

## Kanpur Timetable Simulation (`SIMULATED` — No GPS)

An isolated sample-timetable simulation for Kanpur intercity corridors is available under **Live Map → Kanpur (Simulated)** (and `/api/sim/kanpur/*`).

> **Important disclosure:** Positions are calculated solely from the **Asia/Kolkata (IST)** wall clock and **sample** timetable data (`IndiaBus/server/data/kanpur/bus_data.json`: 31 routes, 39 cities, 970 daily trips). These are **not** official UPSRTC or private operator timetables, **not** GPS fixes, and **not** live vehicle counts. Every response and UI surface carries `"Simulated from sample timetable. Not a real bus position."` with the distinct `SIMULATED` status badge.

- **Complete isolation:** Served exclusively under `/api/sim/kanpur/{stops,routes,vehicles,buses/:busNo,search}` — never mixed into GTFS-Realtime payloads, live KPI counters, or Supabase `live_locations`.
- **How to tell Kanpur entries apart:**
  1. **Kanpur (Simulated)** (`kanpur-sim` optgroup): sample intercity simulation, labeled `SIMULATED`.
  2. **Kanpur static GTFS** (`kanpur` KCTSL catalog feed): real static GTFS routes/stops when synced, labeled `SCHEDULED`.
  3. **Kanpur offline demo fixture** (5 stops / `K-101`, `K-102` when backend static GTFS is unsynced): explicitly labeled `DEMO`.
  4. **UPSRTC static GTFS** (`upsrtc`): state-wide static GTFS routes/stops, no public GTFS-RT API, labeled `SCHEDULED`.
- **Calculation rules & validation:**
  - Startup validation enforces unique `bus_no`, valid `route_no`, strictly increasing offsets starting at `0`, valid coordinates, and consistent `duration_min` / `arrive` formulas.
  - Speed factors: Janrath (`J`) `0.90`, Government (`G`) `1.05`, Private (`P`) `1.00`. Return trips reverse the stop order (`total - forward_offset`) **before** multiplying by the factor.
  - Trips run across midnight (`shift ∈ {0, -1440, +1440}`) when `0 <= e <= duration_min`, with linear interpolation clamped to the unrounded duration (`totalBase × factor`).
  - Nearest-bus search projects `From` / optional `To` onto straight-line city segments (`cos(latitude)` scaling) within `15 km`, excluding passed and wrong-direction trips, and always returns the next 3 not-yet-departed services across midnight (ordered by boarding time) in a separate `"Departing later"` list alongside running matches.
- **Known limits:** Straight-line segments between cities (all distances are approximate), sample schedules only, generated service numbers (`Service no.`, not vehicle registrations), and **no** fares, seats, delays, or real-time speeds. Place geocoding via OpenStreetMap Nominatim runs only on submit (known stops matched first), throttled to 1 req/sec, cached in memory, restricted to India.
- **Swapping in real data later:** Backed by the `TimetableSimProvider` interface in `IndiaBus/server/src/sim/types.ts` so an authorised timetable or GPS provider can replace the sample JSON without rewriting the UI.

