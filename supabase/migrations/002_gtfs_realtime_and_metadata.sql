-- 002_gtfs_realtime_and_metadata.sql
-- Additive migration preserving all tables and data from 001_schema.sql.
-- Adds GTFS feed metadata, schedules (trips, stop_times, shapes),
-- GTFS-Realtime trip_updates, service_alerts, and tightens security settings.

-- Fix mutable search_path warning on skip_old() from 001_schema.sql
create or replace function skip_old() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.gps_at <= old.gps_at then
    return null;
  end if;
  return new;
end $$;

-- Extend existing operators/routes/stops/live_locations additively
alter table operators
  add column if not exists feed_id text,
  add column if not exists agency_url text,
  add column if not exists agency_timezone text default 'Asia/Kolkata';

alter table routes
  add column if not exists feed_id text,
  add column if not exists long_name text,
  add column if not exists route_type int default 3,
  add column if not exists route_color text default '#2563EB',
  add column if not exists updated_at timestamptz not null default now();

alter table stops
  add column if not exists feed_id text,
  add column if not exists location_type smallint default 0;

alter table live_locations
  add column if not exists feed_id text,
  add column if not exists trip_id text,
  add column if not exists route_id text,
  add column if not exists current_stop_id text,
  add column if not exists current_stop_sequence int,
  add column if not exists current_status text,
  add column if not exists occupancy_status text,
  add column if not exists congestion_level text,
  add column if not exists received_at timestamptz not null default now();

-- Feed catalog and sync health metadata
create table if not exists feed_metadata (
  id text primary key,
  name text not null,
  state text not null,
  modes text[] not null default array['bus'],
  agencies text[] not null default '{}',
  source_name text,
  source_url text,
  license text,
  static_zip_url text,
  mirror_zip_url text,
  rt_vehicle_positions_url text,
  rt_trip_updates_url text,
  rt_service_alerts_url text,
  rt_status_url text,
  has_live_feed boolean not null default false,
  service_start text,
  service_end text,
  routes_count int not null default 0,
  stops_count int not null default 0,
  trips_count int not null default 0,
  last_synced_at timestamptz,
  last_rt_feed_at timestamptz,
  last_rt_vehicle_count int not null default 0,
  last_status text not null default 'unavailable'
    check (last_status in ('live', 'delayed', 'scheduled', 'unavailable', 'error')),
  last_error text,
  updated_at timestamptz not null default now()
);

-- GTFS shapes (stored once per shape_id rather than duplicated per route)
create table if not exists shapes (
  id text primary key,
  feed_id text not null references feed_metadata(id) on delete cascade,
  shape_id text not null,
  geometry jsonb not null,
  distance_km numeric check (distance_km >= 0),
  updated_at timestamptz not null default now(),
  unique (feed_id, shape_id)
);

-- GTFS trips
create table if not exists trips (
  id text primary key,
  feed_id text not null references feed_metadata(id) on delete cascade,
  route_id text not null references routes(id) on delete cascade,
  service_id text not null,
  headsign text,
  direction_id smallint check (direction_id in (0, 1)),
  shape_id text references shapes(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- GTFS stop_times
create table if not exists stop_times (
  trip_id text not null references trips(id) on delete cascade,
  stop_sequence int not null check (stop_sequence >= 0),
  stop_id text not null references stops(id) on delete cascade,
  arrival_sec int check (arrival_sec >= 0),
  departure_sec int check (departure_sec >= 0),
  timepoint smallint,
  primary key (trip_id, stop_sequence),
  check (departure_sec is null or arrival_sec is null or departure_sec >= arrival_sec)
);

-- GTFS-Realtime Trip Updates (latest snapshot per trip)
create table if not exists trip_updates (
  id text primary key,
  feed_id text not null references feed_metadata(id) on delete cascade,
  trip_id text not null,
  route_id text,
  vehicle_id text,
  start_date text,
  schedule_relationship text not null default 'SCHEDULED',
  delay_sec int,
  stop_time_updates jsonb not null default '[]'::jsonb,
  feed_timestamp timestamptz not null,
  updated_at timestamptz not null default now(),
  unique (feed_id, trip_id)
);

-- GTFS-Realtime Service Alerts
create table if not exists service_alerts (
  id text primary key,
  feed_id text not null references feed_metadata(id) on delete cascade,
  alert_id text not null,
  header_text text not null,
  description_text text,
  url text,
  cause text,
  effect text,
  severity_level text,
  active_periods jsonb not null default '[]'::jsonb,
  informed_entities jsonb not null default '[]'::jsonb,
  feed_timestamp timestamptz,
  updated_at timestamptz not null default now(),
  unique (feed_id, alert_id)
);

-- Helpful indexes for search, spatial/bbox filtering, and retention cleanup
create index if not exists idx_operators_feed on operators (feed_id);
create index if not exists idx_routes_feed on routes (feed_id);
create index if not exists idx_routes_short_name on routes (lower(short_name));
create index if not exists idx_stops_feed on stops (feed_id);
create index if not exists idx_stops_name_lower on stops (lower(name));
create index if not exists idx_trips_feed_route on trips (feed_id, route_id);
create index if not exists idx_stop_times_stop on stop_times (stop_id);
create index if not exists idx_live_locations_feed on live_locations (feed_id);
create index if not exists idx_live_locations_gps_at on live_locations (gps_at desc);
create index if not exists idx_location_history_gps_at on location_history (gps_at desc);
create index if not exists idx_trip_updates_feed_route on trip_updates (feed_id, route_id);
create index if not exists idx_trip_updates_vehicle on trip_updates (feed_id, vehicle_id);
create index if not exists idx_service_alerts_feed on service_alerts (feed_id);

-- Row Level Security: public read-only; service_role handles backend writes
do $$ declare t text; begin
  foreach t in array array['feed_metadata','shapes','trips','stop_times','trip_updates','service_alerts'] loop
    execute format('alter table %I enable row level security', t);
    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = t and policyname = 'public_read'
    ) then
      execute format('create policy public_read on %I for select using (true)', t);
    end if;
  end loop;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'service_alerts'
    ) then
      alter publication supabase_realtime add table service_alerts;
    end if;
  end if;
end $$;
