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
│           ├── config.ts         # Validation, SSRF guards, secret redaction, limits
│           ├── catalog.ts        # Dynamic India_GTFS catalog parser (bus-only)
│           ├── gtfsStore.ts      # Streaming ZIP/CSV parser, route/stop/nearby queries
│           ├── realtime.ts       # GTFS-RT VehiclePositions, TripUpdates & ServiceAlerts decoder
│           ├── supabaseSync.ts   # Optional server-side Supabase PostgREST sync
│           ├── index.ts          # Express API server
│           └── __tests__/        # Automated unit & HTTP API test suite
└── supabase/
    └── migrations/
        ├── 001_schema.sql
        └── 002_gtfs_realtime_and_metadata.sql
```

## Public Data Sources & Attribution

IndiaBus discovers verified public Indian bus datasets from [`reclaimchennai/India_GTFS`](https://github.com/reclaimchennai/India_GTFS) (`feeds.json`):

- **11 verified live GTFS-Realtime bus networks** (VehiclePositions + TripUpdates): Delhi (DTC/Cluster), Bengaluru (BMTC), Mumbai (BEST/TMT/KDMT/VVMT), Chennai (MTC), Telangana (TGSRTC), Andhra Pradesh (APSRTC), Ahmedabad (AMTS/Janmarg/GTSL), Gurugram (GMCBL), Haryana Roadways, Chandigarh Tricity (CTU), and Odisha (OSRTC).
- **76+ static GTFS bus feeds** including Kanpur, Lucknow, Jaipur, Pune (PMPML), Hyderabad, UPSRTC, MSRTC, KSRTC, Kerala KSRTC, UTC, WBTC, and more.
- **Official Delhi Transport Stack / OTD** support via server-side environment variables (`DELHI_OTD_RT_URL`, `DELHI_OTD_API_KEY`, `DELHI_OTD_KEY_PARAM`, `DELHI_OTD_KEY_LOCATION`).

> **Live Feed Attribution & Terms:** Live bus data mirrors are polled server-side every 15 seconds and cached for users in accordance with reclaim.city terms. Credit operators and reclaim.city (`Live bus data: <Operator>, via reclaim.city`). Raw vehicle positions belong to their respective transit operators.

## Running Locally

### 1. Start the Backend

```bash
cd IndiaBus/server
cp .env.example .env
# For local development sync testing, set ALLOW_DEV_SYNC=true (or set ADMIN_API_KEY for production)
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

The frontend runs on `http://localhost:5173`.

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

## Database (Supabase)

Apply migrations in order inside your Supabase project:
1. `supabase/migrations/001_schema.sql`
2. `supabase/migrations/002_gtfs_realtime_and_metadata.sql`

To enable optional backend persistence, set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `ENABLE_SUPABASE_SYNC=true` in `IndiaBus/server/.env` (never expose the service role key to frontend code).
