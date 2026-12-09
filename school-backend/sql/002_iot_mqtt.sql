-- MQTT sensor, RFID access, and ESP32 connectivity events.
-- Run after schema.sql, seed.sql, and 001_missing_tables.sql.

create table if not exists iot_events (
  id         bigserial primary key,
  kind       text not null check (kind in ('sensor', 'rfid', 'status')),
  payload    jsonb not null check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists iot_events_kind_created_idx
  on iot_events (kind, created_at desc);

create table if not exists iot_latest (
  kind       text primary key check (kind in ('sensor', 'status')),
  payload    jsonb not null check (jsonb_typeof(payload) = 'object'),
  updated_at timestamptz not null default now()
);

alter table iot_latest drop constraint if exists iot_latest_kind_check;
alter table iot_latest add constraint iot_latest_kind_check
  check (kind in ('sensor', 'status', 'door', 'lock'));

alter table iot_events enable row level security;
alter table iot_latest enable row level security;

notify pgrst, 'reload schema';
