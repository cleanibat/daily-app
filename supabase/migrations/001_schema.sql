-- Daily app : schéma. Tout passe par la fonction "api" (clé service), RLS sans policy = rien d'accessible en direct.
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table config (key text primary key, value text not null);

create table trackers (
  id bigint generated always as identity primary key,
  name text not null,
  emoji text not null default '✅',
  kind text not null check (kind in ('interval','habit')),
  interval_days int,              -- pour kind = interval (2 = un jour sur deux, 30 = lentilles)
  remind boolean not null default true,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

create table logs (
  id bigint generated always as identity primary key,
  tracker_id bigint not null references trackers(id) on delete cascade,
  day date not null,
  done_at timestamptz not null default now(),
  note text
);
create index on logs (tracker_id, day desc);

create table days (
  day date primary key,
  mood int check (mood between 1 and 5),
  energy int check (energy between 1 and 5),
  note text,
  steps int,
  sleep_min int,
  weight numeric(5,2),
  updated_at timestamptz not null default now()
);

create table workouts (
  id bigint generated always as identity primary key,
  day date not null,
  type text not null,
  minutes int,
  kcal int,
  source text not null default 'manuel',
  start_at timestamptz,
  created_at timestamptz not null default now()
);

create table push_subs (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

alter table config enable row level security;
alter table trackers enable row level security;
alter table logs enable row level security;
alter table days enable row level security;
alter table workouts enable row level security;
alter table push_subs enable row level security;

insert into trackers (name, emoji, kind, interval_days, sort) values
  ('Compléments', '💊', 'interval', 2, 1),
  ('Lentilles', '👁️', 'interval', 30, 2);

-- 002
alter table days add column exercise_min int, add column active_kcal int;
insert into config(key,value) values ('push_hours','9,21');

-- 003 doses
alter table trackers add column dose numeric, add column unit text, add column catch_up boolean not null default false;
alter table logs add column amount numeric;
