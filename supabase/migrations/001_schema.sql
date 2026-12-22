create table operators (id text primary key, name text not null, contact text, region text);
create table routes (
  id text primary key, operator_id text references operators on delete restrict,
  short_name text not null, origin text, destination text,
  distance_km numeric check (distance_km >= 0), duration_min int check (duration_min > 0),
  shape jsonb);
create table stops (
  id text primary key, name text not null, city text, state text,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180));
create table route_stops (
  route_id text references routes on delete cascade, seq int check (seq >= 0),
  stop_id text not null references stops, primary key (route_id, seq));
create table buses (
  id text primary key, registration_no text unique, operator_id text references operators,
  route_id text references routes on delete set null, bus_type text,
  capacity int check (capacity > 0),
  status text not null default 'unknown' check (status in ('active','inactive','maintenance','unknown')));
create table live_locations (
  bus_id text primary key references buses on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  speed_mps real check (speed_mps >= 0), heading real check (heading >= 0 and heading <= 360),
  gps_at timestamptz not null, source text not null);
create table location_history (
  bus_id text references buses on delete cascade, gps_at timestamptz,
  lat double precision not null, lng double precision not null, speed_mps real,
  route_id text references routes on delete set null, primary key (bus_id, gps_at));

create index on routes (operator_id);
create index on buses (route_id);
create index on buses (operator_id);
create index on route_stops (stop_id);
create index on stops (lat, lng);

-- ignore out-of-order GPS updates
create function skip_old() returns trigger language plpgsql as $$
begin if new.gps_at <= old.gps_at then return null; end if; return new; end $$;
create trigger live_skip_old before update on live_locations for each row execute function skip_old();
create function log_location() returns trigger language plpgsql set search_path = public as $$
begin
  insert into location_history
  select new.bus_id, new.gps_at, new.lat, new.lng, new.speed_mps, b.route_id from buses b where b.id = new.bus_id
  on conflict do nothing;
  return new;
end $$;
create trigger live_log after insert or update on live_locations for each row execute function log_location();

-- public may read; only the backend (service role) may write
do $$ declare t text; begin
  foreach t in array array['operators','routes','stops','route_stops','buses','live_locations','location_history'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy public_read on %I for select using (true)', t);
  end loop;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table live_locations;
  end if;
end $$;
