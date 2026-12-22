# IndiaBus — Stage 1 (Delhi-First Real Bus Data & Live Tracking)

## Quick Start

1. Extract this ZIP into the root of your existing IndiaBus Vite project.
2. Configure and start the Node/TypeScript backend:
   ```bash
   cd server
   cp .env.example .env
   # Add DELHI_OTD_RT_URL and DELHI_OTD_API_KEY (or DELHI_FALLBACK_RT_URL)
   npm install
   npm run dev
   ```
3. Verify the bus-only catalog and sync Delhi:
   ```bash
   curl http://localhost:4000/api/catalog
   curl -X POST http://localhost:4000/api/cities/<delhi-bus-feed-id>/sync
   ```
4. Point your Vite frontend to the backend:
   ```bash
   cd ..
   echo "VITE_API_BASE_URL=http://localhost:4000" >> .env
   npm run dev
   ```
